/**
 * Fiches : des résumés courts, rangés par catégorie (« Risques terrains », « Risques positions chirurgicales »…).
 * Contenu dans « fiches/ » :
 * - liste.txt : « == dossier | libellé » pour chaque catégorie, puis « dossier/fichier.txt | titre » pour chaque fiche ;
 * - une fiche : « # titre », « ## fonction », « - risque :: conduite à tenir », « @ source » ;
 * - glossaire.txt : les fenêtres des termes en bleu, appelées dans le texte par [[clé]] ou [[clé|texte affiché]].
 * Fiches de pharmacologie (dossier « Pharmacologie ») : une fiche par famille ; dans liste.txt, un 3e champ donne
 * les molécules (« Pharmacologie/benzodiazepines.txt | Benzodiazépines | midazolam, diazepam »).
 * Format : « ## section » ou « ### Molécule | spécialité », puis « : paragraphe », « * effet ; effet »,
 * « + rubrique », « - ligne » ou « - voie :: dose ». Dans n'importe quelle fiche, {{molécule}} ou {{molécule|texte}}
 * met le médicament en bleu et ouvre la fiche de sa famille, à l'endroit de la molécule.
 * Adresses : #/fiches, #/fiches/<dossier>, #/fiches/<dossier>/<fichier sans .txt>[/<molécule>|/~<clé du glossaire>]
 * (« ~clé » : la fiche s'ouvre avec la fenêtre de ce terme, depuis la recherche).
 */

const LIST_KEY = 'memo-fiches-list';
const DIR = 'fiches';
const EMPTY = { cats: [], fiches: [] };
const PHARMA = 'Pharmacologie';
// « Diazépam » → « diazepam » : identifiant d'une molécule dans les adresses et les liens.
const slugify = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

let ctx = null;          // outils de l'app (échappement, barre du haut, lignes de menu…)
let list = readList();
const textes = new Map(); // chemin → fiche analysée (gardée pendant la session)
let glossaire = null;     // clé → { titre, source, blocs } (objet sans prototype : « constructor » n'est pas une clé)

// Chemin d'une fiche dans liste.txt : « Dossier/fichier.txt », lettres simples (ni « .. » ni sous-dossier).
const CHEMIN = /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\.txt$/;
const texte = (x) => typeof x === 'string' && x !== '';
/** Dernière liste connue (hors ligne) ; une copie abîmée est ignorée plutôt que de casser les Fiches et la recherche. */
function readList() {
  try {
    const l = JSON.parse(localStorage.getItem(LIST_KEY));
    const ok = l && Array.isArray(l.cats) && Array.isArray(l.fiches)
      && l.cats.every((c) => c && texte(c.dir) && texte(c.label))
      && l.fiches.every((f) => f && texte(f.cat) && texte(f.slug) && texte(f.title) && CHEMIN.test(f.path) && Array.isArray(f.mols));
    return ok ? l : EMPTY;
  } catch { return EMPTY; }
}

export function init(tools) {
  ctx = tools;
  // Un seul écouteur, permanent : « close » arrive un peu après la fermeture ; si une fenêtre a déjà été
  // rouverte entre-temps, il ne débloque rien (la pile des fenêtres est remise à zéro à l'ouverture).
  const modal = document.getElementById('modal');
  modal?.addEventListener('close', () => { if (!modal.open) document.documentElement.classList.remove('sans-defilement'); });
  // Espace sur un terme en bleu (rôle « bouton ») : ouvre sa fenêtre au lieu de faire défiler la page.
  document.addEventListener('keydown', (e) => {
    if (e.key === ' ' && e.target.matches?.('[data-gl]')) { e.preventDefault(); e.target.click(); }
  });
}
/** Ce qui se montre dans les menus et l'accueil : sans les fiches des catégories « Bientôt ». */
export const knownList = () => ({ cats: list.cats, fiches: list.fiches.filter((f) => !catOf(f.cat)?.bientot) });

/** Lit « fiches/liste.txt » ; renvoie vrai si la liste a changé. Hors ligne : la dernière liste connue reste. */
let chargement = null; // lecture de liste.txt en cours ou faite pendant cette session
export function loadList() {
  // Échec (hors ligne) sans liste connue : oubliée, pour être relue au prochain passage dans les Fiches.
  const p = lireListe().then((r) => { if (!list.cats.length && chargement === p) chargement = null; return r; });
  chargement = p;
  return p;
}
async function lireListe() {
  try {
    const res = await fetch(`${DIR}/liste.txt`, { cache: 'no-cache' });
    if (!res.ok) return false;
    const cats = [], fiches = [];
    for (const raw of (await res.text()).split(/\r?\n/)) {
      const l = raw.trim();
      if (!l || l.startsWith('//')) continue;
      const cat = l.match(/^==\s*([^|]+?)\s*\|\s*(.+)$/);
      if (cat) {
        // « == dossier | libellé | bientôt » : catégorie fermée (« Bientôt »), ses fiches restent ouvertes par les liens
        const [label, etat = ''] = cat[2].split('|').map((s) => s.trim());
        cats.push({ dir: cat[1], label, bientot: /^bient[oô]t$/i.test(etat) });
        continue;
      }
      const [file, titre = '', mols = ''] = l.split('|').map((s) => s.trim());
      const m = file.match(CHEMIN);
      if (m) fiches.push({ cat: m[1], slug: m[2], path: file, title: titre || m[2], mols: mols.split(',').map(slugify).filter(Boolean) });
    }
    medIndex = null;
    const next = { cats, fiches };
    const changed = JSON.stringify(next) !== JSON.stringify(list);
    list = next;
    try { localStorage.setItem(LIST_KEY, JSON.stringify(next)); } catch {}
    return changed;
  } catch { return false; }
}

const fichesOf = (dir) => list.fiches.filter((f) => f.cat === dir && !catOf(dir)?.bientot)
  .sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base', numeric: true }));
const catOf = (dir) => list.cats.find((c) => c.dir === dir);

/* ---------- Lecture des fichiers ---------- */

function parseFiche(text) {
  const f = { title: '', sections: [], source: '' };
  let sec = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('//')) continue;
    if (l.startsWith('## ')) f.sections.push(sec = { name: l.slice(3).trim(), items: [] });
    else if (l.startsWith('# ')) f.title = l.slice(2).replace(/^Fiche\s*[–-]\s*/, '').trim();
    else if (l.startsWith('@ ')) f.source = l.slice(2).trim();
    else if (l.startsWith('- ') && sec) {
      const [risque, conduite = ''] = l.slice(2).split(' :: ');
      sec.items.push({ risque: risque.trim(), conduite: conduite.trim() });
    }
  }
  return f;
}

// Fiche de pharmacologie : sections (« ## ») et molécules (« ### Nom | spécialité »), faites de parties.
function parsePharma(text) {
  const f = { title: '', blocs: [], source: '' };
  let b = null, rub = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('//')) continue;
    if (l.startsWith('### ')) {
      const [nom, spe = ''] = l.slice(4).split('|').map((s) => s.trim());
      f.blocs.push(b = { mol: slugify(nom), nom, spe, parts: [] }); rub = null;
    } else if (l.startsWith('## ')) { f.blocs.push(b = { mol: '', nom: l.slice(3).trim(), spe: '', parts: [] }); rub = null; }
    else if (l.startsWith('# ')) f.title = l.slice(2).replace(/^Fiche\s*[–-]\s*/, '').trim();
    else if (l.startsWith('@ ')) f.source = l.slice(2).trim();
    else if (!b) continue;
    else if (l.startsWith(': ')) { b.parts.push({ k: 'p', t: l.slice(2).trim() }); rub = null; }
    else if (l.startsWith('* ')) { b.parts.push({ k: 'effets', items: l.slice(2).split(' ; ').map((s) => s.trim()) }); rub = null; }
    else if (l.startsWith('+ ')) b.parts.push(rub = { k: 'rub', titre: l.slice(2).trim(), items: [] });
    else if (l.startsWith('- ')) {
      const [a, d = ''] = l.slice(2).split(' :: ');
      if (!rub) b.parts.push(rub = { k: 'rub', titre: '', items: [] });
      rub.items.push({ a: a.trim(), d: d.trim() });
    }
  }
  return f;
}

function parseGlossaire(text) {
  const g = Object.create(null);
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('//')) continue;
    const head = l.match(/^==\s*([^|]+?)\s*\|\s*(.+)$/);
    if (head) { g[head[1]] = cur = { titre: head[2].trim(), source: '', note: '', blocs: [{ titre: '', items: [] }] }; continue; }
    if (!cur) continue;
    if (l.startsWith('## ')) cur.blocs.push({ titre: l.slice(3).trim(), items: [] });
    else if (l.startsWith('@ ')) cur.source = l.slice(2).trim();
    else if (l.startsWith('> ')) cur.note = l.slice(2).trim();
    else if (l.startsWith('- ')) cur.blocs[cur.blocs.length - 1].items.push(l.slice(2).trim());
  }
  return g;
}

async function fetchText(path) {
  const res = await fetch(`${DIR}/${path}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(String(res.status));
  return res.text();
}

// Une seule lecture à la fois : un terme touché pendant le chargement attend la même réponse.
let glossaireEnCours = null;
function loadGlossaire() {
  if (glossaire) return Promise.resolve(glossaire);
  glossaireEnCours ||= fetchText('glossaire.txt').then(parseGlossaire)
    .then((g) => (glossaire = g), () => Object.create(null)) // hors ligne : relu au prochain toucher
    .finally(() => { glossaireEnCours = null; });
  return glossaireEnCours;
}

/* ---------- Mise en forme ---------- */

// Texte d'une ligne : échappé, typographie française, et [[clé|texte]] → terme en bleu qui ouvre sa fenêtre.
const TERME = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\{\{([^}|]+)(?:\|([^}]+))?\}\}/g;

/** {{clé}} d'un médicament → adresse de la fiche de sa famille (à la molécule), ou null si elle n'existe pas encore. */
let medIndex = null; // clé → adresse, refait quand liste.txt change
function medHref(cle) {
  if (!medIndex) {
    medIndex = new Map();
    const fs = list.fiches.filter((x) => x.cat === PHARMA);
    for (const f of fs) for (const m of f.mols || []) if (!medIndex.has(m)) medIndex.set(m, `#/fiches/${PHARMA}/${encodeURIComponent(f.slug)}/${encodeURIComponent(m)}`);
    for (const f of fs) medIndex.set(f.slug, `#/fiches/${PHARMA}/${encodeURIComponent(f.slug)}`); // nom de la famille : la fiche en haut
  }
  return medIndex.get(slugify(cle)) || null;
}
// Pas de retour à la ligne dans « > 90 % », « 6-8 », « 3 ou 4 » : espaces et tirets insécables.
const insecable = (html) => html.replace(/(&gt;|&lt;|[≥≤]) (?=\d)/g, '$1 ').replace(/(\d) %/g, '$1 %')
  .replace(/(\d)-(?=\d)/g, '$1‑')
  .replace(/ ([−×÷=/]) /g, ' $1 ') // formules : le signe reste collé à ce qui le précède
  // un nombre et son unité restent sur la même ligne (« 48 h », « 0,5 mg/kg », « 30 N »)
  .replace(/(\d) (?=(°C|h|min|s|j|mois|semaines|mL|L|mg|µg|g|G|kg|cm|mmol\/L|µmol\/L|mm|N|ans|SA|mmHg|cmH2O|mEq|kPa|METs|MET)(?![\p{L}\d]))/gu, '$1 ');
function inline(s) {
  const { esc } = ctx;
  const nb = (h) => insecable(ctx.nb(h));
  let out = '', i = 0;
  for (const m of s.matchAll(TERME)) {
    // « < 4 [[mets|MET]] » : le nombre reste collé au terme en bleu qui le suit.
    out += nb(esc(s.slice(i, m.index))).replace(/(\d) $/, '$1 ');
    i = m.index + m[0].length;
    if (m[3]) { // médicament : lien vers la fiche de sa famille (texte simple tant qu'elle n'est pas écrite)
      const texte = (m[4] || m[3]).trim(), href = medHref(m[3].trim());
      out += href ? `<a href="${esc(href)}" class="gl-terme" data-med>${nb(esc(texte))}</a>` : nb(esc(texte));
      continue;
    }
    const cle = m[1].trim(), texte = (m[2] || m[1]).trim();
    // Un lien plutôt qu'un bouton : il reste dans le fil du texte (pas de retour à la ligne avant lui, après une parenthèse).
    out += `<a href="#" role="button" class="gl-terme" data-gl="${esc(cle)}" aria-haspopup="dialog">${nb(esc(texte))}</a>`;
  }
  return out + nb(esc(s.slice(i)));
}
// Pour la recherche et les attributs : le texte sans les crochets.
const plain = (s) => s.replace(TERME, (_, cle, texte, med, medTexte) => texte || cle || medTexte || med);

/* ---------- Écrans ---------- */

// Médicaments en bleu touchés à la suite : pour chacun, la page d'où l'on vient (et sa position), pour que la
// flèche y ramène, d'un cran à la fois (estomac plein → propofol → benzodiazépines → propofol → estomac plein).
let origines = [];
const derniere = () => origines[origines.length - 1];

export async function render(dir, slug, mol) {
  const ici = location.hash;
  // Toutes les fiches lues une fois en arrière-plan : disponibles hors ligne au bloc (copie du service worker).
  if (ctx) setTimeout(precharger, 1500);
  // Première visite (ou fiche toute neuve) : la liste n'est pas encore connue ; l'attendre plutôt que renvoyer ailleurs.
  const connue = !dir || (catOf(dir) && (!slug || list.fiches.some((f) => f.cat === dir && f.slug === slug)));
  if ((!list.cats.length || !connue) && ctx) {
    ctx.$app.innerHTML = `${ctx.topbarFolder('#/', 'Fiches')}<main class="page"><p class="hint center pad">Chargement…</p></main>`;
    await (chargement || loadList());
    if (location.hash !== ici) return; // on a quitté l'écran pendant le chargement
  }
  // Ailleurs que sur la cible du dernier lien ou sa page de départ : ces retours ne servent plus.
  while (origines.length && ici !== derniere().from && !ici.startsWith(derniere().to)) origines.pop();
  if (dir && slug) return renderFiche(dir, slug, mol);
  if (dir) return renderCat(dir);
  return renderMenu();
}

function renderMenu() {
  const { $app, topbarFolder, folderRow, plural, ico } = ctx;
  if (!list.cats.length) { location.hash = '#/'; return; }
  $app.innerHTML = `${topbarFolder('#/', 'Fiches')}
    <main class="page">
      <p class="hint center">L'essentiel des risques et la conduite à tenir, en un coup d'œil.</p>
      <ul class="folder-list">
        ${list.cats.map((c) => {
          const n = fichesOf(c.dir).length;
          return folderRow(`#/fiches/${encodeURIComponent(c.dir)}`, c.label, n ? plural(n, 'fiche') : 'Bientôt', 0, ico.folder);
        }).join('')}
      </ul>
    </main>`;
}

function renderCat(dir) {
  const { $app, topbarFolder, folderRow, ico } = ctx;
  const c = catOf(dir);
  if (!c) { location.hash = '#/fiches'; return; }
  const fs = fichesOf(dir);
  $app.innerHTML = `${topbarFolder('#/fiches', c.label, 'Fiches')}
    <main class="page">
      ${fs.length
        ? `<ul class="folder-list">${fs.map((f) => folderRow(`#/fiches/${encodeURIComponent(dir)}/${encodeURIComponent(f.slug)}`,
            f.title, dir === PHARMA ? 'Mécanisme, posologies, effets indésirables' : 'Risques et conduite à tenir', 0, ico.fiche)).join('')}</ul>`
        : '<p class="hint center pad">Fiches en préparation.</p>'}
    </main>`;
}

async function renderFiche(dir, slug, mol) {
  const { $app, topbarFolder, esc, toast } = ctx;
  // « ~clé » (depuis la recherche) : la fenêtre de ce terme s'ouvre sur la fiche.
  const terme = mol?.startsWith('~') ? mol.slice(1) : null;
  if (terme) mol = null;
  const c = catOf(dir);
  const meta = list.fiches.find((f) => f.cat === dir && f.slug === slug);
  if (!c || !meta) { location.hash = c ? `#/fiches/${encodeURIComponent(dir)}` : '#/fiches'; return; }
  const pharma = dir === PHARMA;
  const ici = `#/fiches/${encodeURIComponent(dir)}/${encodeURIComponent(slug)}`;
  // Retour sur la page de départ d'un lien : on retrouve l'endroit où l'on lisait, et le retour précédent.
  let y = null;
  if (origines.length && derniere().from === location.hash) y = origines.pop().y;
  const o = derniere();
  // Sans page de départ connue : la catégorie, ou les Fiches si elle est fermée (« Bientôt »).
  const back = o && location.hash.startsWith(o.to) && o.to.startsWith(ici) ? o.from
    : c.bientot ? '#/fiches' : `#/fiches/${encodeURIComponent(dir)}`;
  const hash = location.hash;
  loadGlossaire(); // en même temps que la fiche : prête pour le premier toucher sur un terme en bleu
  let f = textes.get(meta.path);
  if (!f) {
    $app.innerHTML = `${topbarFolder(back, meta.title, c.label)}<main class="page"><p class="hint center pad">Chargement de la fiche…</p></main>`;
    try {
      f = (pharma ? parsePharma : parseFiche)(await fetchText(meta.path));
      textes.set(meta.path, f);
    } catch {
      toast('Fiche indisponible hors ligne');
      if (location.hash === hash) location.hash = back;
      return;
    }
    if (location.hash !== hash) return; // on a quitté l'écran pendant le chargement
  }
  if (pharma) { showPharma(f, meta, c, back, mol, y); if (terme) openTerme(terme); return; }

  $app.innerHTML = `${topbarFolder(back, f.title || meta.title, c.label)}
    <main class="page fiche">
      <div class="fiche-legende" aria-hidden="true"><span class="fl-risque">Risque</span><span class="fl-cat">Conduite à tenir</span></div>
      ${f.sections.map((s) => `
        <section class="fiche-sec">
          <h2 class="fiche-h">${esc(s.name)}</h2>
          <ul class="fiche-list">
            ${s.items.map((it) => `
              <li class="fiche-item">
                <span class="fiche-risque">${inline(it.risque)}</span>
                ${it.conduite ? `<span class="fiche-cat"><span class="sr-only">Conduite à tenir : </span>${inline(it.conduite)}</span>` : ''}
              </li>`).join('')}
          </ul>
        </section>`).join('')}
      ${f.source ? `<p class="hint center">Source : ${esc(f.source)}</p>` : ''}
    </main>`;
  if (y != null) window.scrollTo(0, y);
  if (terme) openTerme(terme);
}

function showPharma(f, meta, c, back, mol, y) {
  const { $app, topbarFolder, esc } = ctx;
  const liste = (items) => `<ul class="ph-list">${items.map((it) => `<li>${inline(it.a)}</li>`).join('')}</ul>`;
  const poso = (items) => `<ul class="ph-poso">${items.map((it) => `<li><span class="ph-voie">${inline(it.a)}</span>
    <span class="ph-dose">${inline(it.d)}</span></li>`).join('')}</ul>`;
  const part = (p) => p.k === 'p' ? `<p class="ph-texte">${inline(p.t)}</p>`
    : p.k === 'effets' ? `<ul class="ph-effets">${p.items.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`
    : `${p.titre ? `<h3 class="ph-rub">${esc(p.titre)}</h3>` : ''}${p.items.some((it) => it.d) ? poso(p.items) : liste(p.items)}`;
  $app.innerHTML = `${topbarFolder(back, f.title || meta.title, c.label)}
    <main class="page fiche fiche-pharma">
      ${f.blocs.map((b) => `
        <section class="fiche-sec ph-bloc"${b.mol ? ` id="mol-${esc(b.mol)}"` : ''}>
          <h2 class="fiche-h">${esc(b.nom)}${b.spe ? ` <small>${esc(b.spe)}</small>` : ''}</h2>
          <div class="ph-corps">${b.parts.map(part).join('')}</div>
        </section>`).join('')}
      ${f.source ? `<p class="hint center">Source : ${esc(f.source)}</p>` : ''}
    </main>`;
  const cible = mol && document.getElementById(`mol-${mol}`);
  if (y != null) window.scrollTo(0, y); // retour : là où l'on lisait, sans nouveau flash
  else if (cible) { cible.scrollIntoView({ block: 'start' }); cible.classList.add('ph-flash'); }
  else window.scrollTo(0, 0);
}

/* ---------- Fenêtre d'un terme en bleu ---------- */

// Fenêtres ouvertes à la suite (un terme renvoie vers un autre) : la flèche « retour » remonte d'un cran.
let pile = [];

/** mode : « nouveau » (depuis la fiche), « suivant » (depuis une fenêtre), « retour » (flèche retour). */
async function openTerme(cle, mode = 'nouveau') {
  const { esc, ico, toast } = ctx;
  const ici = location.hash;
  const glo = await loadGlossaire();
  const modal = document.getElementById('modal');
  // Glossaire lent à venir : page quittée entre-temps, ou autre fenêtre ouverte (réglages) : on n'ouvre rien.
  if (location.hash !== ici || (modal.open && !modal.querySelector('.gl-body'))) return;
  const g = glo[cle];
  if (!g) { toast('Définition indisponible'); return; }
  if (!modal.open || mode === 'nouveau') pile = [cle];
  else if (mode === 'suivant') {
    // Terme déjà dans la pile (deux fenêtres qui se citent) : on y remonte au lieu d'empiler sans fin.
    const k = pile.indexOf(cle);
    if (k >= 0) pile = pile.slice(0, k + 1); else pile.push(cle);
  }
  const avant = pile.length > 1 ? glo[pile[pile.length - 2]] : null;
  modal.innerHTML = `
    <div class="modal-body gl-body">
      <div class="gl-head">
        ${avant ? `<button type="button" class="icon-btn gl-retour" data-gl-retour aria-label="Revenir à « ${esc(avant.titre)} »" title="Revenir à « ${esc(avant.titre)} »">${ico.back}</button>` : ''}
        <h2 tabindex="-1">${esc(g.titre)}</h2>
        <button type="button" class="icon-btn gl-fermer" data-gl-fermer aria-label="Fermer">${ico.close}</button>
      </div>
      ${g.note ? `<p class="gl-note">${inline(g.note)}</p>` : ''}
      ${g.blocs.filter((b) => b.items.length).map((b) => `
        ${b.titre ? `<h3 class="gl-sous">${esc(b.titre)}</h3>` : ''}
        <ul class="answer-list">${b.items.map((it) => `<li>${inline(it)}</li>`).join('')}</ul>`).join('')}
      ${g.source ? `<p class="hint">Source : ${esc(g.source)}</p>` : ''}
    </div>`;
  if (!modal.open) {
    // La page derrière ne défile plus tant que la fenêtre est ouverte.
    document.documentElement.classList.add('sans-defilement');
    modal.showModal();
  }
  modal.scrollTop = 0;
  // Le titre prend le focus (lecteurs d'écran), sans cadre visible autour des boutons.
  modal.querySelector('.gl-head h2').focus({ preventScroll: true });
}

// Un seul écouteur pour la page et la fenêtre (un terme peut renvoyer vers un autre).
document.addEventListener('click', (e) => {
  if (!ctx) return;
  const modal = document.getElementById('modal');
  const med = e.target.closest('a[data-med]');
  if (med) {
    // Ouverture dans un autre onglet (Cmd, Ctrl, clic du milieu) : rien à retenir ici.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    origines.push({ from: location.hash, y: window.scrollY, to: med.getAttribute('href') });
    if (modal.open) modal.close(); // lien depuis une fenêtre : elle se ferme, la fiche s'ouvre
    return;
  }
  const terme = e.target.closest('[data-gl]');
  if (terme) {
    e.preventDefault();
    openTerme(terme.dataset.gl, modal.open && modal.contains(terme) ? 'suivant' : 'nouveau');
    return;
  }
  if (e.target.closest('[data-gl-retour]') && pile.length > 1) { pile.pop(); openTerme(pile[pile.length - 1], 'retour'); return; }
  if (e.target.closest('[data-gl-fermer]')) modal.close();
});

/* ---------- Préchargement : toutes les fiches et le glossaire ---------- */

// Fiche qui cite chaque terme du glossaire (de préférence celle du cours de la fenêtre) : la recherche y ouvre la fenêtre.
let citePar = null;
const plie = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let prechargement = null;
/** Lit une fois par session le glossaire et toutes les fiches (environ 60 Ko compressés) ; relu plus tard si le réseau a manqué. */
export function precharger() {
  prechargement ||= (async () => {
    await (chargement || loadList());
    if (!list.fiches.length) throw new Error('liste');
    const [glo] = await Promise.all([loadGlossaire(), ...list.fiches.map(async (f) => {
      if (textes.has(f.path)) return;
      textes.set(f.path, (f.cat === PHARMA ? parsePharma : parseFiche)(await fetchText(f.path)));
    })]);
    if (!glossaire) throw new Error('glossaire');
    citePar = new Map();
    const ordre = [...list.fiches].sort((a, b) => (a.cat === PHARMA) - (b.cat === PHARMA) || a.title.localeCompare(b.title, 'fr'));
    for (const cle of Object.keys(glo)) {
      const cite = ordre.filter((f) => { const t = JSON.stringify(textes.get(f.path)); return t.includes(`[[${cle}|`) || t.includes(`[[${cle}]]`); });
      const duCours = ordre.find((f) => plie(glo[cle].source).includes(plie(f.title)));
      const f = cite.find((x) => x === duCours) || cite[0] || duCours;
      if (f) citePar.set(cle, f);
    }
  })().catch(() => { prechargement = null; }); // une fiche injoignable (hors ligne) : nouvel essai à la prochaine visite
  return prechargement;
}

/* ---------- Recherche : les titres des fiches, des catégories et des fenêtres ---------- */

/** Fiches dont le titre (ou celui de la catégorie) contient tous les mots, puis fenêtres du glossaire (une fois
 *  précharger() fait) ; `fold` vient de la recherche de l'app. */
export function search(q, fold) {
  const mots = fold(q).split(' ').filter(Boolean);
  if (!mots.length) return [];
  const out = [];
  for (const c of list.cats) {
    const fs = fichesOf(c.dir);
    if (fs.length && mots.every((m) => fold(`${c.label} fiches`).includes(m))) {
      out.push({ href: `#/fiches/${encodeURIComponent(c.dir)}`, titre: c.label, sous: 'Fiches' });
    }
    for (const f of fs) {
      if (mots.every((m) => fold(`${plain(f.title)} fiche ${c.label} ${(f.mols || []).join(' ')}`).includes(m))) {
        out.push({ href: `#/fiches/${encodeURIComponent(c.dir)}/${encodeURIComponent(f.slug)}`, titre: f.title, sous: c.label });
      }
    }
  }
  if (glossaire && citePar) {
    for (const [cle, g] of Object.entries(glossaire)) {
      const f = citePar.get(cle);
      // Titre, clé et sous-titres de la fenêtre (« STOP-Bang » est un sous-titre de la fenêtre SAOS).
      const brut = `${g.titre} ${cle} ${g.blocs.map((b) => b.titre).join(' ')}`;
      const cherche = fold(`${brut} ${brut.replace(/-/g, ' ')}`); // « stop bang » comme « stop-bang »
      if (!f || !mots.every((m) => cherche.includes(m))) continue;
      out.push({ href: `#/fiches/${encodeURIComponent(f.cat)}/${encodeURIComponent(f.slug)}/~${encodeURIComponent(cle)}`,
        titre: g.titre, sous: `Définition · ${f.title}`, fenetre: true });
    }
  }
  return out;
}
