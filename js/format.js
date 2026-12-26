// Format des fichiers de cartes (dossier « paquets/ »).
//
//   # Nom du paquet
//   Question :: Réponse
//   Autre question :: Ligne 1\nLigne 2
//   // un commentaire
//
// - Une ligne « # ... » commence un paquet (plusieurs paquets possibles par fichier).
// - Le séparateur est « :: ».
// - « \n » dans le texte crée un retour à la ligne.

const SEP = '::';

export function parseText(text, fallbackName = 'Nouveau paquet') {
  const decks = [];
  const errors = [];
  let current = null;
  const clean = (s) => s.trim().replace(/\\n/g, '\n');
  // « //= ancienne question » juste avant une carte : la carte a été reformulée,
  // on garde la progression de l'ancienne version.
  let was = [];

  text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith('//=')) { const old = clean(line.slice(3)); if (old) was.push(old); return; }
    if (!line || line.startsWith('//')) return;

    if (line.startsWith('#') && !line.includes(SEP)) {
      current = { name: line.replace(/^#+\s*/, '').trim() || fallbackName, cards: [] };
      decks.push(current);
      return;
    }

    const idx = line.indexOf(SEP);
    const front = idx < 0 ? '' : clean(line.slice(0, idx));
    const back = idx < 0 ? '' : clean(line.slice(idx + SEP.length));
    if (!front || !back) { errors.push(i + 1); return; }

    if (!current) { current = { name: fallbackName, cards: [] }; decks.push(current); }
    current.cards.push(was.length ? { front, back, was } : { front, back });
    was = [];
  });

  return { decks: decks.filter((d) => d.cards.length), errors };
}
