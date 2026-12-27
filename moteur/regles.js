'use strict';
// Prépare les données du jeu : cartes, sorts et monstres sous une forme rapide à lire pendant un combat.
const { N } = require('./geometrie.js');

const entier = t => { const n = parseInt(t, 10); return Number.isFinite(n) ? n : 0; };

// Jet « 1d5+6 » -> [dés, faces, ajout] ; null si absent.
function lireJet(t) {
  const m = /^(-?\d+)d(-?\d+)\+(-?\d+)$/.exec(t || '');
  return m ? [+m[1], +m[2], +m[3]] : null;
}
function lireEffets(texte) {
  const t = texte.trim();
  if (t === '-1' || !t) return [];
  const morceaux = t.split('|');
  while (morceaux.length && !morceaux[morceaux.length - 1]) morceaux.pop();
  return morceaux.map(e => {
    const f = e.split(';'), a = f.slice(1);
    return { id: +f[0], args: a, a0: entier(a[0]), a1: a[1] === undefined ? -1 : entier(a[1]), a2: a[2] === undefined ? -1 : entier(a[2]),
      tours: entier(a[3]), chance: entier(a[4]), jet: lireJet(a[5]) };
  });
}
const listeEtats = t => t ? t.split(',').map(Number) : null;

function lireSort(id, niveau, brut, texte) {
  const s = texte.split(',').map(x => x.trim());
  if (s.length < 20) return null;
  const effets = lireEffets(s[0]), effetsCC = lireEffets(s[1]);
  const [c1, c2 = ''] = (brut.cibles || '0').split(':');
  const cibles = brut.cibles === '0' ? [0] : c1.split(';').map(entier), ciblesCC = brut.cibles === '0' ? [0] : c2.split(';').map(entier);
  const pa = /^-?\d+$/.test(s[2]) ? +s[2] : 6;
  const bool = x => x.toLowerCase() === 'true';
  const z = s[15];
  const zones = (n, cc) => { const p = n * 2 + (cc ? effets.length * 2 : 0); return z.length < p + 2 ? null : { forme: z[p], taille: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'.indexOf(z[p + 1]) }; };
  // chaque effet connaît sa zone et ses cibles. L'indice avance aussi pour un effet au hasard qui ne sort pas, comme sur le serveur.
  effets.forEach((e, i) => { e.zone = zones(i, false); e.cible = cibles.length > i ? cibles[i] : 0; });
  effetsCC.forEach((e, i) => { e.zone = zones(i, true); e.cible = ciblesCC.length > i ? ciblesCC[i] : 0; });
  return { id, niveau, nom: brut.nom, type: brut.type, pa, min: +s[3], max: +s[4], cc: +s[5] || 0, ec: +s[6] || 0,
    ligne: bool(s[7]), ldv: bool(s[8]), vide: bool(s[9]), poModif: bool(s[10]),
    parTour: +s[12] || 0, parCible: +s[13] || 0, relance: +s[14] || 0,
    niveauRequis: +s[s.length - 2] || 1, ecFinTour: bool(s[19]), effets, effetsCC,
    interdits: listeEtats(brut.interdits), requis: listeEtats(brut.requis), porter: effets.some(e => e.id === 50), jeter: effets.some(e => e.id === 51), attire: effets.filter(e => e.id === 6).length === 1,
    cibles, piege: effets.some(e => e.id === 400), taille: z.length > 1 ? 'abcdefghijklmnopqrstuvwxyz'.indexOf(z[1]) : 0, inconnu: false };
}

// Effets que le simulateur sait appliquer. Un sort qui en contient un autre n'est pas utilisé.
const CONNUS = new Set([4, 5, 6, 8, 9, 50, 51, 77, 78, 79, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 105, 106, 107, 108, 109, 111, 112, 115, 116, 117, 118, 119,
  120, 122, 123, 124, 125, 126, 127, 128, 130, 131, 132, 138, 140, 141, 142, 145, 149, 150, 152, 153, 154, 155, 156, 157, 160, 161, 162, 163, 168, 169, 171, 178, 180, 181, 182, 183, 184, 185, 186,
  202, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219, 265, 268, 269, 270, 271, 293, 320, 400, 401, 402, 609, 666, 672, 765, 776, 783, 788, 950, 951]);
// `inconnu` : posé par preparer() quand un sort invoque un monstre ou déclenche un sort que le simulateur ne sait pas jouer.
const connu = s => !!s && !s.inconnu && [...s.effets, ...s.effetsCC].every(e => CONNUS.has(e.id));

function preparer(brut) {
  const cartes = new Map(), sorts = new Map(), monstres = new Map();
  for (const c of brut.cartes) {
    if (c.w !== 15 || c.h !== 17 || c.cases.length !== N) continue;
    const marche = new Uint8Array(N), nue = new Uint8Array(N), vue = new Uint8Array(N), arret = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const v = parseInt(c.cases[i], 16); arret[i] = (v & 9) === 1 ? 1 : 0; marche[i] = v & 1; nue[i] = (v >> 1) & 1; vue[i] = (v >> 2) & 1; }
    cartes.set(c.id, { id: c.id, zone: c.zone, region: c.region || (c.zone === 'astrub' ? 'astrub' : 'incarnam'), marche, nue, vue, arret, places: c.places, monstres: c.monstres, groupeMax: c.groupeMax });
  }
  for (const [id, s] of Object.entries(brut.sorts)) sorts.set(+id, { id: +id, nom: s.nom, type: s.type, niveaux: s.niveaux.map((t, i) => lireSort(+id, i + 1, s, t)) });
  const lireMonstre = (id, m) => {
    const res = m.grades.split('|'), st = m.stats.split('|'), so = m.sorts.split('|'), pv = m.pdv.split('|'), pts = m.points.split('|'), ini = m.inits.split('|'), xp = m.xp.split('|');
    const infos = m.infos.split(';').map(Number), grades = [];
    res.forEach((g, i) => {
      const [niveau, r = ''] = g.split('@'), R = r.split(';').map(Number), s = (st[i] || '').split(',').map(Number), [pa, pm] = (pts[i] || '').split(';').map(Number);
      if (R.length < 7 || s.length < 5 || !(+pv[i] > 0) || !(pa >= 0)) return;
      const base = new Int32Array(330);
      base[214] = R[0]; base[210] = R[1]; base[213] = R[2]; base[211] = R[3]; base[212] = R[4]; base[160] = R[5]; base[161] = R[6];
      base[111] = pa; base[128] = pm; base[118] = s[0]; base[126] = s[2]; base[123] = s[3]; base[119] = s[4]; base[124] = R[5] * 3;
      base[121] = infos[0] || 0; base[138] = infos[1] || 0; base[178] = infos[2] || 0; base[182] = infos[3] || 0;
      // ordre des sorts : celui d'un HashMap Java (petits identifiants), qui décide ce que le monstre essaie en premier
      const liste = (so[i] || '').split(';').filter(Boolean).map(x => x.split('@').map(Number)).map(([sid, n]) => sorts.get(sid)?.niveaux[n - 1]).filter(Boolean);
      const parId = new Map(liste.map(x => [x.id, x]));
      const ordre = [...parId.values()].map((x, k) => [x.id & 15, k, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
      grades[i + 1] = { id: +id, nom: m.nom, grade: i + 1, niveau: +niveau, pdv: +pv[i], pa, pm, base, init: +ini[i] || 0, xp: +xp[i] || 0, ia: m.ia,
        attaques: ordre.filter(x => x.type === 0), aides: ordre.filter(x => x.type === 1), genes: ordre.filter(x => x.type === 2), soins: ordre.filter(x => x.type === 3),
        appels: ordre.filter(x => x.effets.some(e => e.id === 181)), // AbstractEasyIA, « INVOCATION » : quel que soit le type du sort
        tous: ordre, jouable: false };
    });
    return { id: +id, nom: m.nom, ia: m.ia, grades };
  };
  for (const [id, m] of Object.entries(brut.monstres)) monstres.set(+id, lireMonstre(id, m));
  const invocations = new Map(); // les invocations des classes, à part : on ne les rencontre pas sur les cartes
  for (const [id, m] of Object.entries(brut.invocations || {})) invocations.set(+id, lireMonstre(id, m));
  // 2 et 3 : IA des monstres ; 102 : Lapino.java (Lapino, Gonflable, Sac Animé). Effet 4 : aucune de ces IA ne sait se téléporter ici.
  // Un niveau absent de la fiche : le serveur prend un grade au hasard (applyEffect_181), tous doivent donc être jouables.
  const saitJouer = g => (g.ia === 2 || g.ia === 3 || g.ia === 102) && g.tous.every(s => connu(s) && s.type <= 3 && !s.effets.some(e => e.id === 4));
  const invocable = (id, niveau) => { const m = invocations.get(id) || monstres.get(id), g = m && m.grades.find(x => x && x.niveau === niveau);
    return !!g ? saitJouer(g) : !!m && m.grades.length > 5 && m.grades.every(x => !x || saitJouer(x)); };
  for (let change = true; change;) { // un sort refusé peut en faire refuser un autre
    change = false;
    for (const s of sorts.values()) for (const n of s.niveaux) if (n && !n.inconnu) for (const e of n.effets.concat(n.effetsCC)) {
      if (e.id === 181 && !invocable(e.a0, e.a1)
        || e.id === 185 && !invocations.get(e.a0)?.grades.some(x => x && x.niveau === e.a1) // l'Arbre ne joue pas
        || (e.id === 400 || e.id === 401 || e.id === 402) && !connu(sorts.get(e.a0)?.niveaux[e.a1 - 1])) { n.inconnu = true; change = true; }
    }
  }
  for (const m of monstres.values()) for (const g of m.grades) if (g) g.jouable = g.ia !== 102 && g.tous.length > 0 && saitJouer(g.ia === 1 ? { ...g, ia: 2 } : g); // 1 : la Crocodaille
  const D = { cartes, sorts, monstres, invocations, donjon: brut.donjon || [], donjons: brut.donjons || [{ cle: 'incarnam', nom: "Donjon d'Incarnam", entree: 10359, clef: 8545, salles: brut.donjon || [], boss: 1001 }] };
  for (const c of cartes.values()) c.donnees = D; // le combat y trouve le coup de poing, les invocations et les sorts des pièges
  return D;
}

module.exports = { preparer, connu, CONNUS, lireSort };
