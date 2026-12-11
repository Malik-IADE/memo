(() => {
  const endpoint = 'https://memo-statistiques.malikbm88.workers.dev';
  const identityKey = 'memo-stats-browser-v1';

  function identity() {
    let id = localStorage.getItem(identityKey);
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(identityKey, id);
    }
    return id;
  }

  async function send(path, data) {
    const response = await fetch(endpoint + path, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({browser: identity(), revision: Date.now(), ...data}),
      keepalive: true,
    });
    if (!response.ok) { const err = new Error('Contribution indisponible'); err.status = response.status; throw err; }
  }
  // Refus définitif du serveur (date trop ancienne, annale inconnue…) : inutile de renvoyer.
  // « Trop d'envois » (429), erreur serveur ou réseau : on garde pour plus tard.
  const refused = (err) => err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;

  // Auto-évaluations données chaque jour (jour de Paris), pour les stats par période : 8 derniers jours gardés.
  const joursKey = 'memo-fc-jours-v1';
  const jourParis = (t) => new Date(t).toLocaleDateString('sv-SE', {timeZone: 'Europe/Paris'});
  const readJours = () => { try { const j = JSON.parse(localStorage.getItem(joursKey)); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
  function noteFlashcard(grade) {
    if (!Number.isInteger(grade) || grade < 0 || grade > 3) return;
    try {
      const j = readJours(), d = jourParis(Date.now());
      const g = Array.isArray(j[d]) && j[d].length === 4 ? j[d] : [0, 0, 0, 0];
      g[grade] = Math.min(5000, (Number(g[grade]) || 0) + 1);
      j[d] = g;
      const garder = Object.keys(j).sort().slice(-8);
      localStorage.setItem(joursKey, JSON.stringify(Object.fromEntries(garder.map((k) => [k, j[k]]))));
    } catch {}
  }
  // Au plus un envoi par minute (le décompte remplace le précédent : rien n'est perdu) : une salle
  // de cours partage souvent la même adresse IP, et le Worker limite les envois par adresse.
  let timer, lastSent = 0;
  function shareFlashcards() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      lastSent = Date.now();
      try {
        const data = JSON.parse(localStorage.getItem('memo-data-v1'));
        const grades = [0, 0, 0, 0];
        for (const card of Object.values(data?.cards || {})) {
          const deck = data.decks?.[card.deckId];
          if (!card.deleted && deck && !deck.deleted && !deck.hidden &&
              Number.isInteger(card.lastGrade) && card.lastGrade >= 0 && card.lastGrade <= 3) grades[card.lastGrade]++;
        }
        const snapshot = JSON.stringify(grades);
        const previous = localStorage.getItem('memo-stats-last-grades');
        const jours = readJours(), joursTxt = JSON.stringify(jours);
        const joursChanges = joursTxt !== localStorage.getItem('memo-stats-last-jours') && Object.keys(jours).length > 0;
        if ((snapshot === previous && !joursChanges) || (!previous && grades.every(n => n === 0) && !joursChanges)) return;
        await send('/flashcards', {grades, ...(joursChanges && {jours})});
        localStorage.setItem('memo-stats-last-grades', snapshot);
        localStorage.setItem('memo-stats-last-jours', joursTxt);
      } catch { /* La progression locale reste disponible hors ligne. */ }
    }, Math.max(750, 60_000 - (Date.now() - lastSent)));
  }

  const info = window.MEMO_QUIZ;
  const score = document.getElementById('score');
  const results = document.getElementById('results');
  if (info?.href && score && results) {
    const exam = info.href;
    const pendingKey = 'memo-pending-score:' + exam;
    let pending;
    try { pending = JSON.parse(localStorage.getItem(pendingKey)); } catch {}

    async function submit(note) {
      try {
        try { await send('/annales', {exam, ...note}); }
        catch (err) { if (!refused(err)) throw err; } // refusée pour de bon : on l'oublie
        if (pending === note) pending = null;
        const stored = JSON.parse(localStorage.getItem(pendingKey));
        if (stored?.revision === note.revision) localStorage.removeItem(pendingKey);
      } catch { /* Nouvelle tentative au retour du réseau ou à la prochaine visite. */ }
    }

    let debounce;
    let lastScore;
    // Une tentative = une correction affichée : les ajustements d'auto-évaluation qui suivent gardent la même
    // « revision », et le Worker remplace la note de cette tentative au lieu d'en compter une de plus.
    let tentative;
    function record() {
      clearTimeout(debounce);
      if (results.hidden) {
        lastScore = undefined;
        tentative = undefined;
        return;
      }
      debounce = setTimeout(() => {
        if (results.hidden) return;
        const match = score.textContent.match(/(-?[\d \u202f\u00a0]+(?:[.,]\d+)?)\s*\/\s*20/);
        const value = match ? Number(match[1].replace(/\s/g, '').replace(',', '.')) : NaN;
        const grade = Math.round(value * 100);
        if (!Number.isFinite(grade) || grade <= 0 || grade > 2000 || grade === lastScore) return;
        lastScore = grade;
        tentative ??= Math.max(Date.now(), (pending?.revision || 0) + 1);
        pending = {score: grade, revision: tentative};
        try { localStorage.setItem(pendingKey, JSON.stringify(pending)); } catch {}
        submit(pending);
      }, 300);
    }

    const observer = new MutationObserver(record);
    observer.observe(score, {childList:true, subtree:true, characterData:true});
    observer.observe(results, {attributes:true, attributeFilter:['hidden']});
    window.addEventListener('online', () => { if (pending) submit(pending); });
    if (pending) submit(pending);
  }

  // Visites par navigateur : une visite = ouverture de Mémo (app ou annale) ou retour après
  // 30 min sans activité. Hors ligne, la visite attend (avec sa date) et part au retour du réseau.
  const lastSeenKey = 'memo-visite-vue';
  const waitingKey = 'memo-visites-attente';
  const PAUSE = 30 * 60_000;
  const readWaiting = () => { try { return JSON.parse(localStorage.getItem(waitingKey)) || []; } catch { return []; } };
  let flushing = false;
  // Type d'appareil (pour compter les appareils uniques dans les stats) : rien d'autre n'est envoyé.
  function deviceType() {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPod/.test(ua)) return 'iphone';
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad'; // iPadOS se présente comme un Mac
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'android' : 'android-tablette';
    if (/CrOS/.test(ua)) return 'chromeos';
    if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
    if (/Windows/.test(ua)) return 'windows';
    if (/Linux/.test(ua)) return 'linux';
    return 'autre';
  }
  async function flushVisits() {
    if (flushing || !navigator.onLine) return;
    flushing = true;
    try {
      for (const revision of readWaiting()) {
        try { await send('/visite', {revision, device: deviceType()}); }
        catch (err) { if (!refused(err)) throw err; } // visite refusée pour de bon : retirée de la file
        localStorage.setItem(waitingKey, JSON.stringify(readWaiting().filter((r) => r !== revision)));
      }
    } catch { /* Nouvel essai au prochain retour du réseau ou à la prochaine visite. */ }
    flushing = false;
  }
  function seen() {
    try {
      const now = Date.now();
      const last = Number(localStorage.getItem(lastSeenKey)) || 0;
      localStorage.setItem(lastSeenKey, String(now));
      if (now - last > PAUSE) localStorage.setItem(waitingKey, JSON.stringify([...readWaiting(), now].slice(-50)));
    } catch { return; }
    flushVisits();
  }
  seen();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') seen();
    else try { localStorage.setItem(lastSeenKey, String(Date.now())); } catch {}
  });
  window.addEventListener('online', flushVisits);
  // Activité dans la page : la visite en cours se prolonge (au plus une écriture par minute).
  let touched = 0;
  const touch = () => {
    if (Date.now() - touched < 60_000) return;
    touched = Date.now();
    try { localStorage.setItem(lastSeenKey, String(touched)); } catch {}
  };
  ['pointerdown', 'keydown', 'scroll'].forEach((t) => window.addEventListener(t, touch, {passive: true}));
  window.addEventListener('pagehide', () => { try { localStorage.setItem(lastSeenKey, String(Date.now())); } catch {} });

  // Notes des séries de quiz terminées (sur 20 × 100), rangées par UE (« S1/3.3 ») ou « mix »
  // (quizz aléatoire toutes les UE). Hors ligne, elles attendent dans une file (50 au plus).
  const quizKey = 'memo-quiz-notes-attente';
  const readQuiz = () => { try { return JSON.parse(localStorage.getItem(quizKey)) || []; } catch { return []; } };
  let quizFlushing = false;
  async function flushQuiz() {
    if (quizFlushing || !navigator.onLine) return;
    quizFlushing = true;
    try {
      for (const n of readQuiz()) {
        try { await send('/quiz', n); }
        catch (err) { if (!refused(err)) throw err; } // refusée pour de bon : retirée de la file
        localStorage.setItem(quizKey, JSON.stringify(readQuiz().filter((x) => x.revision !== n.revision)));
      }
    } catch { /* Nouvel essai au prochain retour du réseau ou à la prochaine visite. */ }
    quizFlushing = false;
  }
  // nq : nombre de questions de la série, pour des moyennes par UE pondérées (une série de 2 questions pèse 2).
  function shareQuiz(ue, score, nq) {
    if (typeof ue !== 'string' || !Number.isInteger(score) || score < 0 || score > 2000) return;
    try {
      const q = readQuiz();
      const revision = Math.max(Date.now(), ...q.map((x) => x.revision + 1));
      const n = Number.isInteger(nq) && nq > 0 && nq <= 100 ? {nq} : {};
      localStorage.setItem(quizKey, JSON.stringify([...q, {ue, score, revision, ...n}].slice(-50)));
    } catch { return; }
    flushQuiz();
  }
  flushQuiz();
  window.addEventListener('online', flushQuiz);

  // Contenus consultés (cours, révision, UE, fiche, médicament, quiz terminé) : chaque contenu au plus une fois
  // par jour et par navigateur, envoyés par paquets (30 au plus) pour compter les navigateurs uniques de chaque
  // contenu. Hors ligne, ils attendent (100 au plus) ; seul le chemin déjà envoyé à GoatCounter part.
  const consultKey = 'memo-consultations-v1';
  const jour = (t) => new Date(t).toLocaleDateString('sv-SE', {timeZone: 'Europe/Paris'});
  const readConsult = () => {
    try { const c = JSON.parse(localStorage.getItem(consultKey)); if (c && Array.isArray(c.vus) && Array.isArray(c.attente)) return c; } catch {}
    return {jour: '', vus: [], attente: []};
  };
  let consultTimer, consultFlushing = false;
  async function flushConsult() {
    clearTimeout(consultTimer);
    if (consultFlushing || !navigator.onLine) return;
    consultFlushing = true;
    try {
      for (;;) {
        const lot = readConsult().attente.slice(0, 30);
        if (!lot.length) break;
        try { await send('/consultations', {items: lot}); }
        catch (err) { if (!refused(err)) throw err; } // refusé pour de bon : retiré de la file
        const c = readConsult();
        c.attente = c.attente.filter((x) => !lot.some((y) => y[0] === x[0] && y[1] === x[1]));
        localStorage.setItem(consultKey, JSON.stringify(c));
      }
    } catch { /* Nouvel essai plus tard (réseau, limite d'envois). */ }
    consultFlushing = false;
  }
  function consulter(path) {
    if (typeof path !== 'string' || !path) return;
    try {
      const now = Date.now(), c = readConsult(), j = jour(now);
      if (c.jour !== j) { c.jour = j; c.vus = []; }
      if (c.vus.includes(path)) return;
      c.vus.push(path);
      c.attente = [...c.attente, [path, now]].slice(-100);
      localStorage.setItem(consultKey, JSON.stringify(c));
    } catch { return; }
    clearTimeout(consultTimer);
    consultTimer = setTimeout(flushConsult, 20_000); // plusieurs contenus ouverts à la suite : un seul envoi
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushConsult(); });
  window.addEventListener('online', flushConsult);
  flushConsult();

  window.memoCollectives = {shareFlashcards, noteFlashcard, shareQuiz, consulter, endpoint};
})();
