// Bibliothèque : cours partagés hébergés avec l'app, dans le dossier « paquets/ ».
// « paquets/liste.txt » contient un nom de fichier par ligne. À chaque ouverture,
// l'app lit d'abord la copie gardée hors ligne (affichage immédiat), puis télécharge ces fichiers et met à jour
// les paquets (nouvelles questions ajoutées, questions retirées supprimées, progression conservée).

import * as store from './store.js';
import { parseText } from './format.js';

const LIST = 'paquets/liste.txt';
const COPIES = 'memo-contenu-v1'; // même nom que CONTENU dans sw.js
const MIN_DELAY = 5 * 60_000; // pas plus d'une vérification toutes les 5 min

let lastSync = 0;
let running = null;

async function fetchText(url) {
  // Première visite : le service worker ne garde encore rien (il peut s'activer pendant la demande, d'où le test
  // avant). Sans cette copie, pas de cartes hors ligne ensuite.
  const seul = !navigator.serviceWorker?.controller;
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} : ${res.status}`);
  if (seul) garderCopie(res.url, res.clone());
  return res.text();
}
async function garderCopie(url, res) {
  try { await (await caches.open(COPIES)).put(url.split(/[?#]/)[0], res); } catch { /* stockage refusé ou plein */ }
}

/** Copie d'un fichier gardée par le service worker, sans attendre le réseau. */
async function lireCopie(url) {
  const res = await caches.match(new URL(url, document.baseURI).href);
  if (!res) throw new Error(`${url} : pas de copie`);
  return res.text();
}

/** copie : lit seulement les fichiers gardés hors ligne, à l'ouverture de l'app. */
export function syncLibrary({ force = false, copie = false } = {}) {
  if (copie) return lire(lireCopie, () => !lastSync); // le serveur a déjà répondu : sa version reste
  if (running) return running;
  if (!force && Date.now() - lastSync < MIN_DELAY) return Promise.resolve(null);

  running = lire(fetchText).then((r) => { if (r) lastSync = Date.now(); return r; })
    .finally(() => { running = null; });
  return running;
}

async function lire(lireFichier, utile = () => true) {
  try {
    const files = (await lireFichier(LIST))
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('//') && !l.startsWith('#'));

    const total = { added: 0, updated: 0, removed: 0, echecs: 0 };
    let changed = false, aEnregistrer = false;
    // Lectures en parallèle (6 à la fois), puis mise à jour dans l'ordre de la liste.
    const texts = new Array(files.length);
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        texts[i] = await lireFichier(`paquets/${files[i]}`).catch((err) => err);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
    if (!utile()) return null;
    for (const [i, file] of files.entries()) {
      try {
        if (texts[i] instanceof Error) throw texts[i];
        const { decks } = parseText(texts[i], file.replace(/\.[^.]+$/, ''));
        if (!decks.length) continue;
        // [img:images/x.jpg] est relatif au dossier du cours → chemin complet depuis l'app
        const dir = `paquets/${file.replace(/[^/]*$/, '')}`;
        const fix = (s) => s.replace(/\[img:(?!https?:|paquets\/)([^\]]+)\]/g, (_, p) => `[img:${dir}${p.trim()}]`);
        decks.forEach((d) => d.cards.forEach((c) => { c.front = fix(c.front); c.back = fix(c.back); if (c.was) c.was = c.was.map(fix); }));
        const r = store.importDecks(decks, file, files);
        changed ||= r.changed;
        aEnregistrer ||= r.aEnregistrer;
        total.added += r.added;
        total.updated += r.updated;
        total.removed += r.removed;
      } catch (err) {
        total.echecs++;
        console.warn('Cours non chargé :', err.message);
      }
    }
    if (aEnregistrer) store.save(); // une seule fois, après tous les cours
    // Cours retirés de liste.txt : on retire aussi leur paquet de l'app
    if (files.length) total.removed += store.pruneLibraryDecks(files);
    total.changed = changed || total.removed > 0;
    return total;
  } catch {
    return null; // hors ligne, ou pas encore de copie : on garde ce qui est à l'écran
  }
}
