'use strict';
// La photo d'une victoire : qui a battu le boss d'un donjon, et comment il était à cet instant (juste avant l'expérience et le butin).
// On ne regarde que des copies : prendre une photo ne change ni le perso, ni ses dés, ni la suite de sa vie.
const { fiche } = require('../monde/personnage.js');

// Les donjons dont on garde les vainqueurs. Un donjon de plus = une ligne de plus ; `cle` ne doit plus jamais changer (elle est dans les sauvegardes).
const DONJONS = [{ cle: 'incarnam', nom: "Donjon d'Incarnam", boss: 'Milimilou', monstre: 1001 }, { cle: 'champs', nom: 'Donjon des Champs', boss: 'Tournesol Affamé', monstre: 799 }, { cle: 'ensable', nom: 'Donjon Ensablé', boss: "Mob l'Éponge", monstre: 928 },
  { cle: 'bouftous', nom: 'Donjon des Bouftous', boss: 'Bouftou Royal', monstre: 147 }, { cle: 'larves', nom: 'Donjon des Larves', boss: 'Shin Larve', monstre: 457 }];
const donjonDuBoss = monstre => { const d = DONJONS.find(x => x.monstre === monstre); return d && { cle: d.cle, nom: d.nom, boss: d.boss }; };

// Effets du serveur (kernel/Constant.java, STATS_*) : [nom, signe, unité].
const EFFETS = { 78: ['PM', 1], 110: ['Vie', 1], 111: ['PA', 1], 120: ['PA', 1], 101: ['PA', -1], 168: ['PA', -1], 114: ['Multiplie les dommages', 1], 115: ['Coups critiques', 1], 171: ['Coups critiques', -1], 122: ['Échecs critiques', 1], 117: ['Portée', 1], 116: ['Portée', -1],
  118: ['Force', 1], 157: ['Force', -1], 119: ['Agilité', 1], 154: ['Agilité', -1], 123: ['Chance', 1], 152: ['Chance', -1], 124: ['Sagesse', 1], 156: ['Sagesse', -1], 125: ['Vitalité', 1], 153: ['Vitalité', -1], 126: ['Intelligence', 1], 155: ['Intelligence', -1],
  112: ['Dommages', 1], 121: ['Dommages', 1], 145: ['Dommages', -1], 138: ['Dommages', 1, '%'], 186: ['Dommages', -1, '%'], 142: ['Dommages physiques', 1], 220: ['Dommages renvoyés', 1], 225: ['Dommages aux pièges', 1], 226: ['Dommages aux pièges', 1, '%'], 128: ['PM', 1], 127: ['PM', -1], 169: ['PM', -1],
  158: ['Pods', 1], 159: ['Pods', -1], 160: ['Esquive des pertes de PA', 1, '%'], 161: ['Esquive des pertes de PM', 1, '%'], 162: ['Esquive des pertes de PA', -1, '%'], 163: ['Esquive des pertes de PM', -1, '%'], 174: ['Initiative', 1], 175: ['Initiative', -1], 176: ['Prospection', 1], 177: ['Prospection', -1], 178: ['Soins', 1], 179: ['Soins', -1],
  182: ['Invocations', 1], 183: ['Réduction magique', 1], 184: ['Réduction physique', 1], 210: ['Résistance terre', 1, '%'], 211: ['Résistance eau', 1, '%'], 212: ['Résistance air', 1, '%'], 213: ['Résistance feu', 1, '%'], 214: ['Résistance neutre', 1, '%'], 215: ['Résistance terre', -1, '%'], 216: ['Résistance eau', -1, '%'], 217: ['Résistance air', -1, '%'], 218: ['Résistance feu', -1, '%'], 219: ['Résistance neutre', -1, '%'],
  ...Object.fromEntries(['terre', 'eau', 'air', 'feu', 'neutre'].flatMap((n, i) => [[250 + i, [`Résistance ${n} contre les joueurs`, 1, '%']], [255 + i, [`Résistance ${n} contre les joueurs`, -1, '%']], [260 + i, [`Résistance ${n} contre les joueurs`, 1]]])),
  240: ['Résistance feu', 1], 241: ['Résistance neutre', 1], 242: ['Résistance terre', 1], 243: ['Résistance eau', 1], 244: ['Résistance air', 1], 245: ['Résistance feu', -1], 246: ['Résistance neutre', -1], 247: ['Résistance terre', -1], 248: ['Résistance eau', -1], 249: ['Résistance air', -1] };
const COUPS = { 91: ['Vole de la vie', 'eau'], 92: ['Vole de la vie', 'terre'], 93: ['Vole de la vie', 'air'], 94: ['Vole de la vie', 'feu'], 95: ['Vole de la vie', 'neutre'], 96: ['Dégâts', 'eau'], 97: ['Dégâts', 'terre'], 98: ['Dégâts', 'air'], 99: ['Dégâts', 'feu'], 100: ['Dégâts', 'neutre'], 101: ['PA retirés à la cible', ''], 108: ['Vie rendue', ''] };
const MUETS = new Set([10, 705, 706, 717, 800, 805, 806, 807, 808, 811, 812, 814, 940, 960, 961, 962, 983, 985, 987, 988, 989, 1000, 2102]); // dates, usure, repas du familier, échange, signature : rien qui serve en combat
const PLACES = { 0: 'Amulette', 1: 'Arme', 2: 'Anneau', 3: 'Ceinture', 4: 'Anneau', 5: 'Bottes', 6: 'Coiffe', 7: 'Cape', 8: 'Familier', 9: 'Dofus', 10: 'Dofus', 11: 'Dofus', 12: 'Dofus', 13: 'Dofus', 14: 'Dofus', 15: 'Bouclier' };

// Les lignes de la fiche : [nom, effet, unité, toujours montrée]. La vie, l'initiative et la prospection ont leur propre calcul.
const LIGNES = [['Vie', p => p.pdvMax, '', 1], ['PA', 111, '', 1], ['PM', 128, '', 1], ['Portée', 117], ['Initiative', p => { p.pdv = p.pdvMax; return p.initiative; }, '', 1], ['Prospection', p => p.prospection, '', 1],
  ['Vitalité', 125, '', 1], ['Sagesse', 124, '', 1], ['Force', 118, '', 1], ['Intelligence', 126, '', 1], ['Chance', 123, '', 1], ['Agilité', 119, '', 1],
  ['Dommages', 121], ['Dommages', 138, '%'], ['Dommages physiques', 142], ['Coups critiques', 115], ['Soins', 178], ['Invocations', 182, '', 1], ['Dommages aux pièges', 225], ['Dommages aux pièges', 226, '%'], ['Dommages renvoyés', 220],
  ['Esquive des pertes de PA', 160, '%'], ['Esquive des pertes de PM', 161, '%'], ['Réduction physique', 184], ['Réduction magique', 183],
  ...['neutre', 'terre', 'eau', 'air', 'feu'].flatMap((n, i) => [['Résistance ' + n, [214, 210, 211, 212, 213][i], '%'], ['Résistance ' + n, [241, 242, 243, 244, 240][i]]])];

const bonus = liste => { // [[effet, valeur]] -> [[nom, valeur signée, unité]] ; deux effets de même nom ne font qu'une ligne
  const m = new Map(); for (const [id, v] of liste) { if (MUETS.has(id)) continue; const [nom, signe, unite = ''] = EFFETS[id] || ['Effet ' + id, 1], k = nom + unite, a = m.get(k); if (a) a[1] += signe * v; else m.set(k, [nom, signe * v, unite]); }
  return [...m.values()].filter(x => x[1]);
};
const lireCoups = arme => arme.effets.filter(x => COUPS[x[0]]).map(([id, min, max]) => { const [quoi, element] = COUPS[id]; return { quoi, element, min, max: Math.max(min, max) }; });
function sorts(D, compte) { // les plus lancés d'abord
  return Object.entries(compte).map(([id, n]) => ({ nom: id === 'arme' ? "Coup d'arme" : id === '0' ? 'Coup de poing' : D.sorts.get(+id)?.nom || 'sort ' + id, n })).sort((a, b) => b.n - a.n || (a.nom < b.nom ? -1 : 1));
}

// `p` : le perso, dans l'état où il est entré dans le combat. `lances`, `lancesBoss` : { sort: fois }.
function photographier(D, M, p, lances, lancesBoss) {
  const habille = p.copier(), nu = p.copier(); nu.equipe = {}; nu._tot = null; nu._arme = undefined;
  const stats = []; for (const [nom, quoi, unite = '', toujours] of LIGNES) { const f = typeof quoi === 'function' ? quoi : x => x.total(quoi), sans = f(nu), avec = f(habille); if (toujours || sans || avec) stats.push([nom, sans, avec, unite]); }
  const stuff = [], panos = new Map();
  for (const [place, e] of Object.entries(p.equipe)) {
    const f = fiche(M, e.objet), pano = f.pano > 0 ? M.panoplie(f.pano) : null, piece = { place: PLACES[place] || 'Autre', id: e.objet, nom: f.nom, niveau: f.niveau, bonus: bonus(e.effets), panoplie: pano ? pano.nom : null };
    if (f.arme) piece.arme = { pa: f.arme.pa, min: f.arme.min, max: f.arme.max, cc: f.arme.cc, deuxMains: f.deuxMains, coups: lireCoups(f.arme) };
    if (pano) { const x = panos.get(f.pano) || { nom: pano.nom, pieces: 0, sur: (pano.objets || []).length, bonus: [] }; x.pieces++; panos.set(f.pano, x); }
    stuff.push(piece);
  }
  for (const [id, x] of panos) if (x.pieces > 1) x.bonus = bonus((M.panoplie(id).bonus || [])[x.pieces - 2] || []);
  return { classe: p.classe, niveau: p.niveau, xp: p.xp, pdvMax: habille.pdvMax, kamas: p.kamas, carac: { ...p.carac }, capital: p.capital, pointsSort: p.pointsSort, stats, stuff, panoplies: [...panos.values()],
    sorts: [...p.sorts].map(([id, niveau]) => ({ id, nom: D.sorts.get(id)?.nom || 'sort ' + id, niveau })), lances: sorts(D, lances), lancesBoss: sorts(D, lancesBoss) };
}
// Combien de fois chaque sort est vraiment parti (le cerveau de combat le note sur le combattant).
const ajouterCoups = (total, coups) => { if (coups) for (const k in coups) total[k] = (total[k] || 0) + coups[k]; };

module.exports = { photographier, ajouterCoups, donjonDuBoss, DONJONS };
