// Service worker : permet à l'app de fonctionner hors ligne.
// Stratégie « réseau d'abord » : la dernière version est utilisée quand il y a
// du réseau, la copie en cache sinon. Changez CACHE à chaque mise en ligne.
// Deux caches : CACHE pour l'app (ASSETS, fichiers du site), remplacé à chaque version ; CONTENU pour
// les cours, quiz, fiches, annales et images, gardé d'une version à l'autre (avant, une mise à jour
// effaçait tout le hors-ligne). Changer CONTENU seulement pour tout jeter (format des fichiers changé).
const CACHE = 'memo-v128';
const CONTENU = 'memo-contenu-v1';
const estContenu = (url) => /\/(paquets|quiz|fiches|annales|annales-nf)\//.test(new URL(url).pathname);
const ASSETS = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/store.js', 'js/srs.js', 'js/format.js', 'js/library.js', 'js/collectives.js', 'js/quiz.js', 'js/duel.js', 'js/fiches.js', 'js/reprise-annale.js', 'js/count.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-512.png',
  'fonts/ibm-plex-sans-latin.woff2', 'fonts/ibm-plex-sans-italic-latin.woff2',
  'exemples/capitales.txt',
];

self.addEventListener('install', (e) => {
  // « reload » : copie prise sur le serveur, pas dans le cache HTTP du navigateur.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

// Anciennes versions : leurs contenus passent dans CONTENU (une seule fois, à la première version à deux
// caches ; ensuite il n'y a plus rien à reprendre), puis elles sont effacées.
async function reprendre(ancien) {
  const [vieux, neuf] = await Promise.all([caches.open(ancien), caches.open(CONTENU)]);
  for (const req of await vieux.keys()) {
    if (!estContenu(req.url) || await neuf.match(req)) continue;
    const res = await vieux.match(req);
    if (res) await neuf.put(req, res);
  }
}
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k === CACHE || k === CONTENU) continue;
      if (k.startsWith('memo-v')) { try { await reprendre(k); } catch {} }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

// Images (schémas, ECG, scans) et polices : elles changent rarement → cache d'abord, affichage immédiat.
// Polices et icônes sont recopiées à l'installation de chaque version ; les images des cours, gardées
// d'une version à l'autre, sont revérifiées en arrière-plan après affichage (304 si rien n'a changé).
// Le reste : réseau d'abord, mais copie en cache si le réseau traîne plus de 4 s (wifi d'hôpital…).
const IMAGE = /\.(webp|jpe?g|png|svg|gif|woff2)$/i;
const TIMEOUT = 4000;

// GitHub Pages autorise le navigateur à garder chaque fichier 10 min (max-age=600) : sans
// « no-cache », le « réseau d'abord » recevait encore l'ancienne version pendant 10 min après
// une publication. « no-cache » redemande au serveur, qui répond 304 si rien n'a changé.
function fresh(req) {
  const r = req.mode === 'navigate'
    ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }) // une navigation ne peut pas être recopiée telle quelle
    : new Request(req, { cache: 'no-cache' });
  return fetch(r);
}

function store(e, req, res) {
  // On ne garde que les vraies réponses du site (pas les erreurs 404/500).
  // Clé sans « ?… » : une seule copie par fichier (la lecture se fait déjà avec ignoreSearch).
  // waitUntil : sur mobile, le service worker peut sinon s'arrêter avant la fin de l'écriture.
  if (res.ok && res.type === 'basic') {
    const copy = res.clone();
    const ecrit = caches.open(estContenu(req.url) ? CONTENU : CACHE)
      .then((c) => c.put(req.url.split(/[?#]/)[0], copy)).catch(() => {}); // stockage plein : tant pis pour la copie
    try { e.waitUntil(ecrit); } catch {} // événement déjà terminé : l'écriture continue sans garantie
  }
  return res;
}

// Page d'une annale jamais ouverte, demandée hors ligne : index.html servi à sa place cassait
// (chemins relatifs faux dans un sous-dossier). Courte page d'explication à la place.
function horsLigne() {
  const accueil = self.registration.scope;
  return new Response(`<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hors ligne · Mémo</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:48px 24px;text-align:center;background:#0f0f17;color:#ececf1}
@media (prefers-color-scheme:light){body{background:#f5f4f0;color:#1c1b22}}a{color:#8b85ff;font-weight:600}</style>
<h1 style="font-size:1.3em">Page indisponible hors ligne</h1><p>Elle n'a pas encore été ouverte sur cet appareil.<br>Elle sera gardée dès que vous l'ouvrirez avec du réseau.</p>
<p><a href="${accueil}">Retour à Mémo</a></p></html>`, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const racine = [self.registration.scope, `${self.registration.scope}index.html`].includes(url.origin + url.pathname);
  const fallback = () => caches.match(req, { ignoreSearch: true })
    .then((r) => r || (req.mode !== 'navigate' ? Response.error() : racine ? caches.match('index.html') : horsLigne()));

  if (IMAGE.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit && estContenu(req.url)) e.waitUntil(fresh(req).then((res) => store(e, req, res)).catch(() => {}));
      return hit || fetch(req).then((res) => store(e, req, res));
    }));
    return;
  }
  // Cours partagés et quiz : toujours la version du serveur quand le réseau répond, même lentement
  // (sinon une ancienne copie des cartes peut rester affichée). Cache seulement hors ligne.
  // Les fiches, sans progression à protéger, suivent la règle générale : copie en cache après 4 s (wifi d'hôpital).
  if (url.pathname.includes('/paquets/') || url.pathname.includes('/quiz/')) {
    e.respondWith(fresh(req).then((res) => store(e, req, res), fallback));
    return;
  }
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const finish = (p) => { if (!done) { done = true; resolve(p); } };
    const net = fresh(req).then((res) => store(e, req, res));
    e.waitUntil(net.catch(() => {})); // la copie arrivée après les 4 s (cache déjà affiché) est quand même gardée
    const timer = setTimeout(() => caches.match(req, { ignoreSearch: true }).then((r) => r && finish(r)), TIMEOUT);
    net.then((res) => { clearTimeout(timer); finish(res); }, () => { clearTimeout(timer); finish(fallback()); });
  }));
});
