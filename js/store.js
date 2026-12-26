// Stockage local (localStorage), limité à environ 5 Mo : seule la progression y est enregistrée.
//   suivi   progression des cours partagés : { « fichier#n » : { nom, c: { empreinte de la question : [échéance,
//           intervalle, répétitions, échecs, facilité, dernière note, date] } } }, cartes déjà vues seulement ;
//   decks, cards   paquets personnels, avec leur texte (ils n'existent nulle part ailleurs) ;
//   meta    réglages et compteurs du jour.
// Le texte des cours partagés vient des fichiers « paquets/ » (gardés hors ligne par le service worker) et ne
// vit qu'en mémoire, dans `cours`. Une progression n'est jamais effacée parce qu'un cours n'a pas pu être lu.

const KEY = 'memo-data-v2';
// Avant la v148, texte et progression étaient enregistrés ensemble, pour toutes les cartes. Cette version est
// convertie à l'ouverture, gardée 30 jours en secours, puis effacée.
const ANCIENNE = 'memo-data-v1';
const SECOURS = 30 * 864e5;

const now = () => Date.now();
const alive = (o) => o && !o.deleted;
const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const today = () => new Date().toLocaleDateString('sv'); // AAAA-MM-JJ

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
/** Identifie une carte dans son cours : changer la réponse ne change rien, « //= » suit une question reformulée. */
const empreinte = (question) => hash(norm(question));
/** Identifiant d'un cours partagé, le même sur tous les appareils. */
const idCours = (source) => `c${hash(source)}`;
const fichier = (source) => source.replace(/#\d+$/, '');

function empty() {
  return { decks: {}, cards: {}, suivi: {}, meta: { settings: { newPerDay: 20, reviewsPerDay: 50 }, daily: {} } };
}

/* ---------- Progression d'une carte : objet en mémoire, liste courte dans le stockage ---------- */

const NEUVE = { seen: false, reps: 0, interval: 0, ease: 2.5, lapses: 0, due: 0, lastGrade: undefined, updated: 0 };
const resume = (c) => [c.due || 0, c.interval || 0, c.reps || 0, c.lapses || 0, c.ease || 2.5, c.lastGrade ?? null, c.updated || 0];
const detail = (t) => (t
  ? { seen: true, due: t[0], interval: t[1], reps: t[2], lapses: t[3], ease: t[4], lastGrade: t[5] ?? undefined, updated: t[6] }
  : NEUVE);

const suiviDe = (source, nom) => (db.suivi[source] ??= { nom, c: {} });
/** Garde la progression la plus récente des deux ; vrai si elle a changé. */
function retenir(source, nom, k, t) {
  const c = suiviDe(source, nom).c;
  if (c[k] && c[k][6] >= t[6]) return false;
  c[k] = t;
  return true;
}

/* ---------- Lecture et enregistrement ---------- */

let db = empty();
const cours = { decks: {}, cards: {} }; // cours partagés lus dans leurs fichiers : jamais enregistrés
if (load()) save();

/** Lit le stockage ; vrai s'il faut réenregistrer (conversion, ménage). */
function load() {
  let lu = null, ancien = null, change = false;
  try { lu = JSON.parse(localStorage.getItem(KEY)); } catch (err) { console.warn('Lecture des données impossible', err); }
  try { ancien = localStorage.getItem(ANCIENNE); } catch {}
  if (lu) {
    const e = empty();
    db = { decks: lu.decks || {}, cards: lu.cards || {}, suivi: lu.suivi || {},
      meta: { ...e.meta, ...lu.meta, settings: { ...e.meta.settings, ...lu.meta?.settings } } };
  }
  if (ancien) {
    // Empreinte de l'ancienne version : si elle a changé depuis la conversion (Mémo d'avant resté ouvert
    // dans un autre onglet), elle est reprise de nouveau, la progression la plus récente l'emportant.
    const marque = `${ancien.length}-${hash(ancien)}`;
    const vu = db.meta.ancienne;
    if (vu?.marque !== marque) {
      try {
        const d = JSON.parse(ancien);
        reprendreV1(d);
        if (!lu) Object.assign(db.meta.settings, d.meta?.settings);
        reprendreCompteurs(d);
        db.meta.ancienne = { marque, t: vu?.t || now() };
        change = true;
      } catch (err) { console.warn('Conversion des données impossible', err); }
    } else if (now() - vu.t > SECOURS) {
      try { localStorage.removeItem(ANCIENNE); } catch {}
      delete db.meta.ancienne;
      change = true;
    }
  }
  return purge() || change;
}

export function save() {
  const texte = JSON.stringify(db);
  try {
    localStorage.setItem(KEY, texte);
  } catch (err) {
    if (faireDeLaPlace(texte)) return;
    console.error('Enregistrement impossible', err);
    // L'app affiche un message : sans lui, la progression était perdue sans que personne le sache.
    try { dispatchEvent(new CustomEvent('memo-enregistrement-impossible')); } catch {}
  }
}
/** Mémoire pleine : la version de secours, déjà convertie, laisse sa place. Remise si cela ne suffit pas. */
function faireDeLaPlace(texte) {
  let ancien = null;
  try {
    ancien = db.meta.ancienne && localStorage.getItem(ANCIENNE);
    if (!ancien) return false;
    localStorage.removeItem(ANCIENNE);
    localStorage.setItem(KEY, texte);
    return true;
  } catch {
    try { if (ancien) localStorage.setItem(ANCIENNE, ancien); } catch {}
    return false;
  }
}

/** Paquets et cartes personnels supprimés : effacés pour de bon après 90 jours. */
function purge() {
  let removed = false;
  const old = now() - 90 * 864e5;
  for (const [id, c] of Object.entries(db.cards)) {
    if (c?.deleted && (c.updated || 0) < old) { delete db.cards[id]; removed = true; }
  }
  const used = new Set(Object.values(db.cards).map((c) => c.deckId));
  for (const [id, d] of Object.entries(db.decks)) {
    if (d?.deleted && (d.updated || 0) < old && !used.has(id)) { delete db.decks[id]; removed = true; }
  }
  return removed;
}

/* ---------- Reprise de l'ancien format (stockage d'avant la v148, anciennes sauvegardes .json) ---------- */

/** Paquets de cours partagés : ancien identifiant → fichier du cours. */
function sourcesV1(d) {
  return new Map(Object.values(d.decks || {}).filter((p) => alive(p) && p.source).map((p) => [p.id, p.source]));
}

/** Cartes des cours partagés : progression seule. Paquets et cartes personnels : tels quels, le plus récent gagne. */
function reprendreV1(d) {
  const sources = sourcesV1(d);
  const decks = d.decks || {};
  const garder = (sorte, o) => {
    const cur = db[sorte][o.id];
    if (!cur || (o.updated || 0) > (cur.updated || 0)) db[sorte][o.id] = o;
  };
  for (const p of Object.values(decks)) {
    if (!p) continue;
    if (!p.source) garder('decks', p);
    else if (alive(p) && p.hidden) masquer(p.source, p.name, true, p.updated || 0);
  }
  for (const c of Object.values(d.cards || {})) {
    if (!c) continue;
    const source = sources.get(c.deckId);
    if (source && c.lib) {
      if (alive(c) && c.seen) retenir(source, decks[c.deckId].name, empreinte(c.front), resume(c));
    } else if (source) garder('cards', { ...c, deckId: idCours(source) }); // ajoutée à la main dans un cours partagé
    else if (!c.lib) garder('cards', c);
  }
}
function reprendreCompteurs(d) {
  const k = today(), jour = d.meta?.daily?.[k];
  if (!jour) return;
  const sources = sourcesV1(d);
  const ici = (db.meta.daily[k] ??= {});
  for (const [id, n] of Object.entries(jour)) {
    const x = (ici[sources.has(id) ? idCours(sources.get(id)) : id] ??= { new: 0, rev: 0 });
    x.new = Math.max(x.new, n.new || 0);
    x.rev = Math.max(x.rev, n.rev || 0);
  }
}

/* ---------- Paquets ---------- */

const byName = (a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
const tous = () => [...Object.values(cours.decks), ...Object.values(db.decks)].filter(alive);

/** Paquets affichés (hors cours partagés masqués). */
export const decks = () => tous().filter((d) => !d.hidden).sort(byName);

/** Cours partagés que l'utilisateur a masqués. */
export const hiddenDecks = () => tous().filter((d) => d.hidden).sort(byName);

/** Vrai dès que le texte des cours partagés a été lu (copie hors ligne ou serveur). */
export const coursLus = () => Object.keys(cours.decks).length > 0;

function masquer(source, nom, oui, t) {
  const s = suiviDe(source, nom);
  if ((s.maj || 0) >= t) return;
  s.maj = t;
  if (oui) s.masque = true; else delete s.masque;
}
export function setHidden(id, hidden) {
  const d = deck(id);
  d.hidden = hidden;
  if (d.source) masquer(d.source, d.name, hidden, now()); else d.updated = now();
  save();
}
export const deck = (id) => cours.decks[id] || (alive(db.decks[id]) ? db.decks[id] : null);

/* ---------- Cartes ---------- */

// Index en mémoire par paquet : évite de parcourir toutes les cartes à chaque appel.
let cardsIndex = null;
const invalidateCards = () => { cardsIndex = null; };
function getCardsIndex() {
  if (!cardsIndex) {
    cardsIndex = new Map();
    for (const c of [...Object.values(cours.cards), ...Object.values(db.cards)]) {
      if (!alive(c)) continue;
      let list = cardsIndex.get(c.deckId);
      if (!list) { list = []; cardsIndex.set(c.deckId, list); }
      list.push(c);
    }
  }
  return cardsIndex;
}

export const cards = (deckId) => getCardsIndex().get(deckId) || [];
export const card = (id) => cours.cards[id] || (alive(db.cards[id]) ? db.cards[id] : null);

/** Sans enregistrer : l'appelant le fait une fois (une note change la carte et le compteur du jour). */
export function updateCard(id, patch) {
  const c = Object.assign(card(id), patch, { updated: now() });
  if (!c.lib) return;
  const d = cours.decks[c.deckId];
  suiviDe(d.source, d.name).c[c.k] = resume(c);
}

/** Après la lecture de tous les cours : retire de l'écran ceux qui ne sont plus dans la liste partagée. */
export function pruneLibraryDecks(files) {
  const keep = new Set(files);
  let n = 0;
  for (const d of Object.values(cours.decks)) {
    if (keep.has(fichier(d.source))) continue;
    for (const c of Object.values(cours.cards)) if (c.deckId === d.id) delete cours.cards[c.id];
    delete cours.decks[d.id];
    n++;
  }
  if (n) invalidateCards();
  if (oublier(keep)) save();
  return n;
}
/** Progression de questions retirées des cours : gardée un an (la question peut revenir), puis effacée. */
function oublier(keep) {
  const old = now() - 365 * 864e5;
  let change = false;
  for (const [source, s] of Object.entries(db.suivi)) {
    const d = cours.decks[idCours(source)];
    if (!d && keep.has(fichier(source))) continue; // dans la liste, mais pas lu cette fois
    const actuelles = new Set(d ? cards(d.id).map((c) => c.k) : []);
    for (const [k, t] of Object.entries(s.c)) if (!actuelles.has(k) && t[6] < old) { delete s.c[k]; change = true; }
    if (!Object.keys(s.c).length && !s.masque && (s.maj || 0) < old) { delete db.suivi[source]; change = true; }
  }
  return change;
}

/**
 * Met à jour en mémoire les paquets d'un cours partagé, lus par parseText(), et leur rend leur progression.
 * source : son fichier dans la Bibliothèque ; files : tous les fichiers de la liste (cours déplacés).
 * `aEnregistrer` : la progression a changé de place (question reformulée, cours déplacé ou renommé). Sans
 * enregistrer : la Bibliothèque le fait une seule fois après tous les cours.
 */
export function importDecks(parsed, source, files = null) {
  let added = 0, updated = 0, removed = 0, changed = false, aEnregistrer = false;
  parsed.forEach((p, i) => {
    const src = `${source}#${i}`, id = idCours(src);
    if (files && !db.suivi[src] && deplacer(src, p.name, files)) aEnregistrer = true;
    const s = db.suivi[src];
    if (s && s.nom !== p.name) { s.nom = p.name; aEnregistrer = true; }
    const d = (cours.decks[id] ??= { id, source: src });
    if (d.name !== p.name || !!d.hidden !== !!s?.masque) { d.name = p.name; d.hidden = !!s?.masque; changed = true; }

    const actuelles = new Map(p.cards.map((c) => [empreinte(c.front), c]));
    // Cartes ajoutées à la main dans ce cours : gardées, sauf si le cours pose maintenant la même question.
    for (const c of cards(id)) {
      if (c.lib || !actuelles.has(empreinte(c.front))) continue;
      if (c.seen) retenir(src, p.name, empreinte(c.front), resume(c));
      delete db.cards[c.id];
      aEnregistrer = changed = true;
    }
    const existing = new Map(cards(id).filter((c) => c.lib).map((c) => [c.k, c]));
    const suivi = db.suivi[src]?.c || {};
    for (const [k, { front, back, was = [] }] of actuelles) {
      // Carte reformulée : on retrouve l'ancienne par sa question d'avant.
      const avant = was.map(empreinte).filter((x) => !actuelles.has(x));
      const suivie = !suivi[k] && avant.find((x) => suivi[x]);
      if (suivie) { suivi[k] = suivi[suivie]; delete suivi[suivie]; aEnregistrer = true; }
      const cle = existing.has(k) ? k : avant.find((x) => existing.has(x));
      let c = existing.get(cle);
      if (c) {
        existing.delete(cle);
        if (c.front !== front || c.back !== back) updated++;
      } else {
        c = { id: `${id}-${k}`, deckId: id, lib: true };
        cours.cards[c.id] = c;
        added++;
      }
      Object.assign(c, { k, front, back }, detail(suivi[k]));
    }
    for (const c of existing.values()) { delete cours.cards[c.id]; removed++; } // plus dans le cours
    invalidateCards();
  });
  changed ||= added + updated + removed > 0;
  return { added, updated, removed, changed, aEnregistrer };
}
/** Fichier déplacé ou renommé : la progression d'un cours du même titre, absent de la liste, passe au nouveau. */
function deplacer(src, nom, files) {
  const avant = Object.keys(db.suivi).find((x) => norm(db.suivi[x].nom) === norm(nom) && !files.includes(fichier(x)));
  if (!avant) return false;
  db.suivi[src] = db.suivi[avant];
  delete db.suivi[avant];
  const jour = db.meta.daily[today()];
  if (jour?.[idCours(avant)]) { jour[idCours(src)] = jour[idCours(avant)]; delete jour[idCours(avant)]; }
  for (const c of Object.values(db.cards)) if (c.deckId === idCours(avant)) c.deckId = idCours(src);
  invalidateCards();
  return true;
}

/* ---------- Compteurs du jour (limites de nouvelles cartes / révisions) ---------- */

/** kind = 'new' (nouvelles cartes vues) ou 'rev' (révisions faites) aujourd'hui. */
export const countToday = (deckId, kind) => db.meta.daily[today()]?.[deckId]?.[kind] || 0;

/** Sans enregistrer, comme updateCard(). */
export function bumpToday(deckId, kind) {
  const k = today();
  db.meta.daily = { [k]: db.meta.daily[k] || {} }; // on ne garde que le jour en cours
  const d = (db.meta.daily[k][deckId] ??= { new: 0, rev: 0 });
  d[kind]++;
}

/* ---------- Réglages & sauvegarde ---------- */

export const settings = () => db.meta.settings;
export function setSetting(key, value) {
  db.meta.settings[key] = value;
  save();
}

export function exportBackup() {
  const { ancienne, ...meta } = db.meta;
  return JSON.stringify({ app: 'memo', version: 2, exported: new Date().toISOString(), ...db, meta });
}

/** Fusionne une sauvegarde, ancienne ou nouvelle : pour chaque objet, la version la plus récente gagne. */
export function importBackup(json) {
  const d = JSON.parse(json);
  if (!d || typeof d.decks !== 'object' || typeof d.cards !== 'object' || !d.decks || !d.cards) {
    throw new Error('Fichier de sauvegarde invalide');
  }
  // Un fichier de sauvegarde peut venir de quelqu'un d'autre : on n'accepte que des objets
  // bien formés (id simples, sans clés réservées, champs autorisés uniquement).
  const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
  const okId = (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v) && !FORBIDDEN.has(v);
  const okStr = (v) => typeof v === 'string' && v.length <= 20000;
  const okSource = (v) => okStr(v) && v.length <= 300 && /#\d+$/.test(v);
  const okNum = (v, def = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  const sanitize = {
    decks: (o, id) => {
      if (o.id !== id || !okStr(o.name) || (o.source != null && !okSource(o.source))) return null;
      const out = {
        id, name: o.name, created: okNum(o.created), updated: okNum(o.updated),
        deleted: !!o.deleted, hidden: !!o.hidden,
      };
      if (o.source != null) out.source = o.source;
      return out;
    },
    cards: (o, id) => {
      if (o.id !== id || !okId(o.deckId) || !okStr(o.front) || !okStr(o.back)) return null;
      const out = {
        id, deckId: o.deckId, front: o.front, back: o.back,
        created: okNum(o.created), updated: okNum(o.updated), deleted: !!o.deleted,
        seen: !!o.seen, reps: okNum(o.reps), interval: okNum(o.interval),
        ease: okNum(o.ease, 2.5), lapses: okNum(o.lapses), due: okNum(o.due),
      };
      if (o.lib) out.lib = true;
      if (Number.isInteger(o.lastGrade) && o.lastGrade >= 0 && o.lastGrade <= 3) out.lastGrade = o.lastGrade;
      return out;
    },
  };
  const propre = { decks: {}, cards: {} };
  for (const kind of ['decks', 'cards']) {
    for (const [id, obj] of Object.entries(d[kind])) {
      const clean = okId(id) && obj && typeof obj === 'object' && sanitize[kind](obj, id);
      if (clean) propre[kind][id] = clean;
    }
  }
  reprendreV1(propre); // les paquets personnels ont le même format dans les deux versions
  for (const [source, s] of Object.entries(d.suivi && typeof d.suivi === 'object' ? d.suivi : {})) {
    if (!okSource(source) || !s || !okStr(s.nom) || !s.c || typeof s.c !== 'object') continue;
    if (Number.isFinite(s.maj)) masquer(source, s.nom, !!s.masque, s.maj);
    for (const [k, t] of Object.entries(s.c)) {
      if (!/^[0-9a-z]{1,7}$/.test(k) || !Array.isArray(t)) continue;
      const [due, interval, reps, lapses, ease, note, maj] = t;
      retenir(source, s.nom, k, [okNum(due), okNum(interval), okNum(reps), okNum(lapses), okNum(ease, 2.5),
        [0, 1, 2, 3].includes(note) ? note : null, okNum(maj)]);
    }
  }
  // Cours déjà à l'écran : leur progression restaurée tout de suite.
  for (const x of Object.values(cours.decks)) x.hidden = !!db.suivi[x.source]?.masque;
  for (const c of Object.values(cours.cards)) Object.assign(c, detail(db.suivi[cours.decks[c.deckId].source]?.c[c.k]));
  invalidateCards();
  save();
}
