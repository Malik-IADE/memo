/**
 * Vidéos : les cours expliqués, hébergés sur YouTube et lus dans l'app.
 * « videos/liste.txt » : une ligne « semestre/UE/nom | titre | durée | identifiant YouTube | cours à réviser | quiz voisin ».
 * Adresses : #/videos (toutes, rangées par UE), #/videos/<semestre>/<UE>/<nom> (une vidéo).
 * Rien n'est demandé à YouTube avant d'avoir touché « Lire » : l'image affichée vient du site.
 */

const LIST_KEY = 'memo-videos-list';
const CHEMIN = /^(S\d+)\/(\d+\.\d+)\/([a-z0-9-]+)$/;
const ID = /^[\w-]{11}$/;
const YT = 'https://www.youtube-nocookie.com';

let ctx = null; // outils de l'app (échappement, barre du haut, lignes de menu…)
let lue = false; // liste demandée au serveur (reçue ou non) : avant, une liste vide ne prouve rien

/** Dernière liste connue (hors ligne) ; une copie abîmée est ignorée. */
function readList() {
  try {
    const l = JSON.parse(localStorage.getItem(LIST_KEY));
    return Array.isArray(l) && l.every((v) => v && CHEMIN.test(v.path) && ID.test(v.yt)
      && [v.sem, v.ue, v.slug, v.titre, v.duree, v.cours].every((x) => typeof x === 'string')) ? l : [];
  } catch { return []; }
}
let list = readList();

export function init(tools) { ctx = tools; }
export const knownList = () => list;
export const videosOf = (sem, ue) => list.filter((v) => v.sem === sem && v.ue === ue);
export const titre = (sem, ue, slug) => trouver(sem, ue, slug)?.titre || slug;
/** Une vidéo est ouverte dans le lecteur : redessiner l'écran l'arrêterait. */
export const enLecture = () => !!document.querySelector('.video-lecteur iframe');

const trouver = (sem, ue, slug) => list.find((v) => v.path === `${sem}/${ue}/${slug}`);
const href = (v) => `#/videos/${v.path}`;
const image = (v) => `videos/${v.path}.webp`;

/** Lit « videos/liste.txt » ; renvoie vrai si l'écran est à redessiner. Hors ligne : la dernière liste connue reste. */
export async function loadList() {
  const attendue = !lue && !list.length;
  let changed = false;
  try {
    const res = await fetch('videos/liste.txt', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`liste ${res.status}`);
    const next = (await res.text()).split(/\r?\n/).map((l) => l.trim())
      .filter((l) => l && !l.startsWith('//'))
      .map((l) => {
        const [path, nom = '', duree = '', yt = '', cours = '', voisin = ''] = l.split('|').map((s) => s.trim());
        const m = path.match(CHEMIN);
        return m && ID.test(yt) ? { path, sem: m[1], ue: m[2], slug: m[3], titre: nom || m[3], duree, yt, cours, voisin } : null;
      })
      .filter(Boolean);
    changed = JSON.stringify(next) !== JSON.stringify(list);
    list = next;
    try { localStorage.setItem(LIST_KEY, JSON.stringify(next)); } catch {}
  } catch { /* hors ligne : on garde la dernière liste connue */ }
  lue = true;
  return changed || attendue;
}

/** Lignes d'une liste : image, durée, titre. */
export function rows(vs) {
  const { esc, ico } = ctx;
  return `<ul class="folder-list">${vs.map((v) => `
    <li><a class="video-row" href="${esc(href(v))}">
      <span class="video-vig"><img src="${esc(image(v))}" alt="" loading="lazy">${v.duree ? `<span class="video-duree">${esc(v.duree)}</span>` : ''}</span>
      <span class="folder-text"><span class="folder-name">${esc(v.titre)}</span></span>
      <span class="folder-chev">${ico.chevron}</span>
    </a></li>`).join('')}</ul>`;
}

/** retour : écran d'où l'on vient ; cours(fichier, quiz voisin) : lignes « flashcards » et « quiz » du cours lié. */
export function render(sem, ue, slug, { retour, cours }) {
  const { $app, topbarFolder } = ctx;
  if (!list.length) {
    if (lue) { location.replace('#/'); return; }
    $app.innerHTML = `${topbarFolder('#/', 'Vidéos')}<main class="page"><p class="hint center pad">Chargement…</p></main>`;
    return;
  }
  if (!sem) return renderListe();
  const v = trouver(sem, ue, slug);
  if (v) return renderVideo(v, retour, cours(v.cours, v.voisin));
  if (lue) { location.replace('#/videos'); return; }
  $app.innerHTML = `${topbarFolder('#/videos', 'Vidéos')}<main class="page"><p class="hint center pad">Chargement…</p></main>`;
}

function renderListe() {
  const { $app, esc, topbarFolder } = ctx;
  const plusieurs = new Set(list.map((v) => v.sem)).size > 1; // semestre écrit seulement s'il y en a deux
  const ues = [...new Set(list.map((v) => `${v.sem}/${v.ue}`))];
  $app.innerHTML = `${topbarFolder('#/', 'Vidéos')}
    <main class="page">
      ${ues.map((k) => {
        const [s, u] = k.split('/');
        return `<p class="section-label">${plusieurs ? `Semestre ${esc(s.slice(1))} · ` : ''}UE ${esc(u)}</p>${rows(videosOf(s, u))}`;
      }).join('')}
    </main>`;
}

function renderVideo(v, retour, lignes) {
  const { $app, esc, ico, topbarFolder } = ctx;
  $app.innerHTML = `${topbarFolder(retour, v.titre, `UE ${v.ue}`)}
    <main class="page video">
      <div class="video-lecteur">
        <img src="${esc(image(v))}" alt="">
        <button type="button" class="video-lire" data-action="video-lire" data-yt="${esc(v.yt)}" data-titre="${esc(v.titre)}" aria-label="Lire la vidéo"><span>${ico.play}</span></button>
      </div>
      <a class="btn ghost video-yt" href="https://youtu.be/${esc(v.yt)}" target="_blank" rel="noopener">${ico.sortie}Ouvrir dans YouTube</a>
      ${lignes ? `<p class="section-label">Réviser ce cours</p><ul class="folder-list">${lignes}</ul>` : ''}
    </main>`;
}

// Les vidéos ont déjà leur texte à l'image : les sous-titres automatiques de YouTube s'écrivaient par-dessus.
// Aucun réglage d'adresse ne les coupe : la piste est retirée par message dès que le lecteur l'annonce, une seule
// fois (le bouton « Sous-titres » du lecteur permet de les remettre).
let coupeur = null;
function sansSousTitres(f) {
  if (coupeur) removeEventListener('message', coupeur);
  const dire = (m) => f.contentWindow?.postMessage(JSON.stringify({ id: 1, channel: 'widget', ...m }), YT);
  coupeur = (e) => {
    if (e.origin !== YT || e.source !== f.contentWindow) return;
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    if (d.event !== 'apiInfoDelivery' || !d.info?.captions?.track?.languageCode) return;
    dire({ event: 'command', func: 'setOption', args: ['captions', 'track', {}] });
    removeEventListener('message', coupeur);
    coupeur = null;
  };
  addEventListener('message', coupeur);
  f.addEventListener('load', () => dire({ event: 'listening' }));
}

/** Bouton « Lire » : l'image laisse la place au lecteur YouTube (domaine sans cookie de suivi, autorisé dans la CSP d'index.html). */
export function lire(bouton) {
  if (!navigator.onLine) { ctx.toast('Vidéo indisponible hors ligne'); return; }
  const { yt, titre: nom } = bouton.dataset;
  if (!ID.test(yt)) return;
  const f = document.createElement('iframe');
  f.title = nom;
  f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  f.referrerPolicy = 'strict-origin-when-cross-origin'; // sans l'adresse du site, YouTube refuse la lecture (erreur 153)
  f.src = `${YT}/embed/${yt}?autoplay=1&playsinline=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  sansSousTitres(f);
  bouton.closest('.video-lecteur').replaceChildren(f);
  f.focus();
}
