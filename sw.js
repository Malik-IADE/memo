// Service worker : permet à l'app de fonctionner hors ligne.
// Stratégie « réseau d'abord » : la dernière version est utilisée quand il y a
// du réseau, la copie en cache sinon. Changez CACHE à chaque mise en ligne.
const CACHE = 'memo-v127';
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

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Images (schémas, ECG, scans) et polices : elles changent rarement → cache d'abord, affichage immédiat
// (les polices sont copiées à l'installation, avec chaque nouvelle version du cache).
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

function store(req, res) {
  // On ne garde que les vraies réponses du site (pas les erreurs 404/500).
  // Clé sans « ?… » : une seule copie par fichier (la lecture se fait déjà avec ignoreSearch).
  if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req.url.split(/[?#]/)[0], copy)); }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const fallback = () => caches.match(req, { ignoreSearch: true })
    .then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()));

  if (IMAGE.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => store(req, res))));
    return;
  }
  // Cours partagés, quiz et fiches : toujours la version du serveur quand le réseau répond, même lentement
  // (sinon une ancienne copie des cartes peut rester affichée). Cache seulement hors ligne.
  if (url.pathname.includes('/paquets/') || url.pathname.includes('/quiz/') || url.pathname.includes('/fiches/')) {
    e.respondWith(fresh(req).then((res) => store(req, res), fallback));
    return;
  }
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const finish = (p) => { if (!done) { done = true; resolve(p); } };
    const net = fresh(req).then((res) => store(req, res));
    const timer = setTimeout(() => caches.match(req, { ignoreSearch: true }).then((r) => r && finish(r)), TIMEOUT);
    net.then((res) => { clearTimeout(timer); finish(res); }, () => { clearTimeout(timer); finish(fallback()); });
  }));
});
