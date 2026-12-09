/**
 * Quizz : QCM et QCU rangés par semestre puis par UE, comme les flashcards.
 *
 * « quiz/liste.txt » : une ligne par fichier, ex. « S1/3.3/estomac-plein.txt ».
 * Un fichier de quiz :
 *   # Titre du cours
 *   QCM · Thème            (ou « QCU · Thème » : une seule bonne réponse)
 *   La question, sur une ou plusieurs lignes
 *   + Proposition exacte :: pourquoi elle est exacte
 *   - Proposition fausse :: pourquoi elle est fausse
 *   > Correction (une ligne « > » par paragraphe)
 *   @ Source dans le cours (diapositives, pages)
 * Les questions sont séparées par une ligne vide ; « // » marque un commentaire.
 */

const LIST = 'quiz/liste.txt';
const MEM_KEY = 'memo-quiz-v1';

/** Petite empreinte stable d'un texte : identifie une question sans dépendre de sa position. */
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// Clé de progression indépendante de la rubrique : « S1/3.3/Terrains/x.txt » → « S1/3.3/x.txt »
// (les quiz rangés en rubriques le 27 nov. gardent ainsi leurs auto-évaluations).
const keyFile = (file) => file.replace(/^([^/]+\/[^/]+\/)[^/]+\/(?=[^/]+$)/, '$1');

export function parseQuiz(text, file) {
  const quiz = { file, title: '', questions: [] };
  let q = null;
  const flush = () => {
    if (q && q.stem.length && q.opts.length && q.opts.some((o) => o.ok)) {
      q.stem = q.stem.join('\n');
      q.key = `${keyFile(file)}#${hash(q.stem)}`;
      q.multi = q.type !== 'QCU';
      quiz.questions.push(q);
    }
    q = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('//')) continue;
    if (!line) { flush(); continue; }
    if (line.startsWith('# ') && !quiz.title) { quiz.title = line.slice(2).trim(); continue; }
    const head = line.match(/^(QCM|QCU)\b\s*(?:·\s*(.*))?$/);
    if (head) { flush(); q = { type: head[1], theme: (head[2] || '').trim(), stem: [], opts: [], exp: [], ref: '' }; continue; }
    if (!q) continue;
    const opt = line.match(/^([+-])\s+(.*)$/);
    if (opt) {
      const [text, note = ''] = opt[2].split(' :: ');
      q.opts.push({ text: text.trim(), note: note.trim(), ok: opt[1] === '+' });
    } else if (line.startsWith('>')) q.exp.push(line.slice(1).trim());
    else if (line.startsWith('@')) q.ref = line.slice(1).trim();
    else if (!q.opts.length) q.stem.push(line);
  }
  flush();
  for (const x of quiz.questions) x.quizTitle = quiz.title;
  return quiz;
}

/** Les fichiers de la liste, chargés une seule fois (le service worker les garde pour l'hors-ligne). */
let cache = null;
// Chargement incomplet (réseau coupé ou lent pour certains fichiers) : date du chargement, sinon 0.
// La liste partielle sert tout de suite ; passé RELANCE, les menus de quiz la relisent en arrière-plan
// (aRelire), jamais une série en cours, qui garde ses questions.
// Une liste vide n'est jamais gardée : sans cela, Quizz restait vide jusqu'au rechargement de la page.
let incomplet = 0;
const RELANCE = 60e3;
const perime = () => incomplet && Date.now() - incomplet > RELANCE;
let listCache = null;
const pathInfo = (file) => {
  const parts = file.split('/');
  const [sem, ue] = parts;
  return { sem, ue: /^\d+\.\d+$/.test(ue) ? ue : null, group: parts.length === 4 ? parts[2] : null };
};

export async function loadList() {
  if (listCache) return listCache;
  try {
    const res = await fetch(LIST, { cache: 'no-cache' });
    if (!res.ok) throw new Error();
    const lue = (await res.text()).split(/\r?\n/).map((l) => l.trim())
      .filter((l) => l && !l.startsWith('//')).map((file) => ({ file, ...pathInfo(file) }));
    if (lue.length) {
      listCache = lue;
      try { localStorage.setItem('memo-quiz-list', JSON.stringify(listCache)); } catch {}
    }
  } catch {}
  // Liste injoignable : copie de la dernière visite ; une liste vide n'est pas gardée (relue la fois suivante).
  if (!listCache) { try { listCache = JSON.parse(localStorage.getItem('memo-quiz-list')) || null; } catch {} }
  if (listCache && !listCache.length) listCache = null;
  return listCache || [];
}
export const knownList = () => {
  if (listCache) return listCache;
  try { return JSON.parse(localStorage.getItem('memo-quiz-list')) || []; } catch { return []; }
};

let loading = null;
export async function loadQuizzes() {
  if (cache && !perime()) return cache;
  if (loading) return loading;
  loading = (async () => {
    try {
      const list = await loadList();
      const all = new Array(list.length);
      let next = 0, echecs = 0;
      const worker = async () => {
        while (next < list.length) {
          const i = next++;
          const { file, sem, ue } = list[i];
          try {
            const res = await fetch(`quiz/${file}`, { cache: 'no-cache' });
            if (!res.ok) { echecs++; continue; }
            const quiz = parseQuiz(await res.text(), file);
            quiz.sem = sem; quiz.ue = ue; quiz.group = list[i].group;
            quiz.slug = file.replace(/^.*\//, '').replace(/\.txt$/, '');
            for (const x of quiz.questions) { x.sem = sem; x.ue = ue; }
            if (quiz.questions.length) all[i] = quiz;
          } catch { echecs++; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker));
      const lus = all.filter(Boolean);
      // Rien de lu (hors ligne) : la liste déjà en mémoire reste, la relecture attend RELANCE.
      if (!lus.length) { if (cache) { incomplet = Date.now(); return cache; } return lus; }
      cache = lus;
      incomplet = echecs ? Date.now() : 0;
      return cache;
    } finally {
      loading = null;
    }
  })();
  return loading;
}
export const loadedQuizzes = () => cache;
export const aRelire = () => !!cache && !!perime();

/* ---------- Mémoire locale : dernière auto-évaluation de chaque question ---------- */
// Lue une seule fois puis gardée en mémoire : les menus interrogent chaque question
// (près de 1 000), et relire tout l'historique à chaque fois ralentissait l'affichage.
// Relue si un autre onglet de Mémo la modifie.
let memCache = null;
const readMem = () => {
  if (!memCache) { try { memCache = JSON.parse(localStorage.getItem(MEM_KEY)) || {}; } catch { memCache = {}; } }
  return memCache;
};
addEventListener('storage', (e) => { if (e.key === MEM_KEY || e.key === null) memCache = null; });
export function remember(key, grade) {
  const mem = readMem();
  const prev = mem[key] || { n: 0 };
  mem[key] = { g: grade, n: prev.n + 1, t: Date.now() };
  try { localStorage.setItem(MEM_KEY, JSON.stringify(mem)); } catch {}
}
export const memoryOf = (key) => readMem()[key];

/* ---------- Avancement dans un quiz : 22/54, puis retour à 0/54 quand tout est fait ---------- */
// Un « tour » commence à une date : une question est faite si elle a été notée depuis (dans le quiz
// du cours ou dans un quizz aléatoire). Les auto-évaluations, elles, ne sont jamais effacées.
const TOUR_KEY = 'memo-quiz-tour-v1';
let toursCache = null;
const readTours = () => {
  if (!toursCache) { try { toursCache = JSON.parse(localStorage.getItem(TOUR_KEY)) || {}; } catch { toursCache = {}; } }
  return toursCache;
};
addEventListener('storage', (e) => { if (e.key === TOUR_KEY || e.key === null) toursCache = null; });
/** Après la restauration d'une sauvegarde : notes et tours relus dans le stockage. */
export function relireMemoire() { memCache = null; toursCache = null; }
/** Repart à 0 : les questions déjà faites pourront être reproposées. */
export function newTour(z) {
  const tours = readTours();
  tours[keyFile(z.file)] = Date.now();
  try { localStorage.setItem(TOUR_KEY, JSON.stringify(tours)); } catch {}
}
/** Questions faites, total et questions restantes du tour. Tout est fait : nouveau tour (`fini`). */
export function progress(z) {
  const mem = readMem(), start = readTours()[keyFile(z.file)] || 0;
  const left = z.questions.filter((q) => !(mem[q.key] && (mem[q.key].t || 1) > start));
  const total = z.questions.length;
  if (left.length) return { done: total - left.length, total, left, fini: false };
  newTour(z);
  return { done: 0, total, left: z.questions, fini: true };
}
/** Dernière auto-évaluation de chaque question déjà notée : nombre par niveau (0 à 3). */
export function bilan() {
  const n = [0, 0, 0, 0];
  for (const m of Object.values(readMem())) if (Number.isInteger(m?.g) && m.g >= 0 && m.g <= 3) n[m.g] += 1;
  return n;
}

/* ---------- Série en cours : reprise après avoir quitté ou fermé l'app ---------- */
const RUN_KEY = 'memo-quiz-encours-v1';
const RUN_MAX_AGE = 60 * 24 * 3600 * 1000; // une série abandonnée depuis 60 jours est oubliée
let runsCache = null;
const readRuns = () => {
  if (!runsCache) { try { runsCache = JSON.parse(localStorage.getItem(RUN_KEY)) || {}; } catch { runsCache = {}; } }
  return runsCache;
};
const writeRuns = (runs) => { runsCache = runs; try { localStorage.setItem(RUN_KEY, JSON.stringify(runs)); } catch {} };
addEventListener('storage', (e) => { if (e.key === RUN_KEY || e.key === null) runsCache = null; });

/** Enregistre la série (questions par leur clé, ordre des propositions, position, choix en cours). */
export function saveRun(s) {
  const runs = readRuns();
  if (s.i >= s.items.length) delete runs[s.id];
  else runs[s.id] = {
    keys: s.items.map((it) => it.q.key), orders: s.items.map((it) => it.order),
    i: s.i, chosen: [...s.chosen], validated: s.validated,
    answers: s.items.slice(0, s.i + 1).map((it) => it.answer || null), // cases cochées des questions déjà validées
    results: s.results, grades: s.grades, t: Date.now(),
  };
  writeRuns(runs);
}
export function clearRun(id) { const runs = readRuns(); if (id in runs) { delete runs[id]; writeRuns(runs); } }

/** Série en cours d'un quiz : position et nombre de questions, ou null. */
export function runInfo(id) {
  const r = readRuns()[id];
  return r && Date.now() - r.t < RUN_MAX_AGE && r.i > 0 ? { i: r.i, n: r.keys.length } : null;
}

/** Reconstruit une série enregistrée avec les questions actuelles (une question retirée du fichier est sautée).
    `max` : les anciennes séries plus longues (tout le quiz d'un coup) sont raccourcies. */
export function restoreRun(id, questions, max = Infinity) {
  const r = readRuns()[id];
  if (!r || Date.now() - r.t >= RUN_MAX_AGE) return null;
  const byKey = new Map(questions.map((q) => [q.key, q]));
  const items = [];
  let i = 0;
  r.keys.forEach((k, pos) => {
    const q = byKey.get(k);
    if (!q) return;
    const order = Array.isArray(r.orders[pos]) && r.orders[pos].length === q.opts.length ? r.orders[pos] : optionOrder(q);
    const ans = Array.isArray(r.answers) ? r.answers[pos] : null;
    items.push({ q, order, ...(Array.isArray(ans) ? { answer: ans.filter((k) => Number.isInteger(k) && k >= 0 && k < q.opts.length) } : {}) });
    if (pos < r.i) i++;
  });
  items.length = Math.min(items.length, max);
  if (!items.length || i >= items.length) { clearRun(id); return null; }
  const same = r.keys[r.i] === items[i].q.key; // la question en cours existe toujours
  return {
    id, items, i,
    chosen: new Set(same ? (r.chosen || []).filter((k) => k < items[i].q.opts.length) : []),
    validated: same && !!r.validated && (r.chosen || []).length > 0,
    results: { juste: 0, incomplet: 0, faux: 0, ...r.results }, grades: r.grades || [0, 0, 0, 0],
  };
}

/** Ordre aléatoire (Fisher-Yates). */
export function shuffle(a) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}

/**
 * Ordre d'affichage des propositions : mélangé à chaque fois, sauf pour les QCU
 * « deux affirmations et leur lien », dont l'ordre logique compte.
 * « Aucune / toutes les propositions » restent en dernier.
 */
export function optionOrder(q) {
  const idx = q.opts.map((_, i) => i);
  if (q.opts.some((o) => /affirmation/i.test(o.text))) return idx;
  const last = idx.filter((i) => /^(aucune|toutes) (des|les) propositions/i.test(q.opts[i].text));
  return [...shuffle(idx.filter((i) => !last.includes(i))), ...last];
}

/**
 * Quiz aléatoire : un tirage pondéré dans toutes les questions.
 * Jamais vues et « À revoir » d'abord, « Facile » rarement.
 */
const WEIGHT = { none: 3, 0: 4, 1: 3, 2: 1, 3: 0.4 };
export function randomPick(questions, n = 20) {
  const mem = readMem();
  const pool = questions.map((q) => {
    const m = mem[q.key];
    const w = WEIGHT[m ? m.g : 'none'] ?? 1;
    return { q, k: Math.random() ** (1 / w) }; // tirage pondéré sans remise
  });
  return pool.sort((a, b) => b.k - a.k).slice(0, n).map((x) => x.q);
}

/** Résultat d'une réponse : exacte, incomplète (rien de faux mais un oubli) ou fausse. */
/** Erreurs d'une réponse : propositions cochées à tort + bonnes réponses oubliées. */
export function errors(q, chosen) {
  const c = new Set(chosen);
  return q.opts.reduce((n, o, i) => n + (!!o.ok !== c.has(i) ? 1 : 0), 0);
}
/** Points d'une question pour la note sur 20 : sans erreur 1, une erreur 0,5, deux ou plus 0. */
export function points(q, chosen) {
  const e = errors(q, chosen);
  return e === 0 ? 1 : e === 1 ? 0.5 : 0;
}

export function verdict(q, chosen) {
  const wrong = [...chosen].some((i) => !q.opts[i].ok);
  const missed = q.opts.some((o, i) => o.ok && !chosen.has(i));
  return wrong ? 'faux' : missed ? 'incomplet' : 'juste';
}
