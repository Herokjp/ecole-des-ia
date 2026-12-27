'use strict';
// Le plan de vie d'un perso : où vont ses points de caractéristiques, et dans quel ordre il monte ses sorts. Tiré au hasard ou transmis, jamais conseillé.
// Il le suit toute sa vie : deux vies entières se comparent, un point isolé ne se voit pas.
const { SORTS } = require('../moteur/repere/classes.js');
const STATS = ['vita', 'sagesse', 'force', 'intel', 'chance', 'agi'], MAX = 6;
const sortsDe = classe => Object.entries(SORTS[classe]).filter(x => x[1] <= 60).map(x => +x[0]).sort((a, b) => a - b);
const melanger = (l, h) => { for (let i = l.length - 1; i > 0; i--) { const j = h.sous(i + 1); [l[i], l[j]] = [l[j], l[i]]; } return l; };
const jusque = h => 2 + h.sous(MAX - 1);   // niveau où il s'arrête avant de passer au sort suivant : 2 à 6

// stats : la part de chaque caractéristique, en dixièmes (somme 10). sorts : [[numéro, jusqu'à quel niveau]…], dans l'ordre.
function neuf(classe, h) {
  const parts = Array(6).fill(0), choisies = melanger([0, 1, 2, 3, 4, 5], h).slice(0, 1 + h.sous(3)); for (let k = 0; k < 10; k++) parts[choisies[k < choisies.length ? k : h.sous(choisies.length)]]++;
  return { stats: parts, sorts: melanger(sortsDe(classe), h).map(s => [s, jusque(h)]) };
}
const copier = p => ({ stats: p.stats.slice(), sorts: p.sorts.map(x => x.slice()) });
function varier(plan, h) { // une petite variation : un geste, parfois deux
  const p = copier(plan);
  for (let n = 1 + (h.sous(3) === 0 ? 1 : 0); n > 0; n--) switch (h.sous(4)) {
    case 0: case 1: { const de = p.stats.map((v, i) => [v, i]).filter(x => x[0]), a = de[h.sous(de.length)][1], b = (a + 1 + h.sous(5)) % 6, v = 1 + h.sous(p.stats[a]); p.stats[a] -= v; p.stats[b] += v; break; }
    case 2: { const i = h.sous(p.sorts.length), [s] = p.sorts.splice(i, 1); p.sorts.splice(h.sous(Math.min(8, p.sorts.length + 1)), 0, s); break; } // surtout la tête compte
    case 3: { p.sorts[h.sous(Math.min(8, p.sorts.length))][1] = jusque(h); break; }
  }
  return p;
}
function croiser(a, b, h) { const p = copier(a), q = copier(b); return h.sous(2) ? { stats: p.stats, sorts: q.sorts } : { stats: q.stats, sorts: p.sorts }; } // les stats de l'un, les sorts de l'autre
const cle = p => p.stats.join('') + '|' + p.sorts.slice(0, 6).map(x => x.join(':')).join(',');

// Dépense tout ce qu'il peut selon son plan. `depense` : points déjà mis dans chaque caractéristique (tenu ici). -> vrai si quelque chose a changé
function suivre(plan, p, depense) {
  let fait = false;
  if (p.capital > 0) {
    if (depense.reduce((a, b) => a + b, 0) > (p.niveau - 1) * 5 - p.capital) depense.fill(0); // remis à zéro par un PNJ
    for (;;) { // la caractéristique la plus en retard sur sa part ; trop chère pour l'instant : il garde ses points
      const total = depense.reduce((a, b) => a + b, 0); let k = -1, pire = -Infinity; for (let i = 0; i < 6; i++) if (plan.stats[i]) { const r = plan.stats[i] / 10 * (total + 5) - depense[i]; if (r > pire) { pire = r; k = i; } }
      const c = p.coutCarac(STATS[k]); if (k < 0 || c > p.capital || !p.monterCarac(STATS[k])) break; depense[k] += c; fait = true;
    }
  }
  for (let tour = 0; tour < 2 && p.pointsSort > 0; tour++) { // au deuxième tour, tout jusqu'au bout
    let attend = false;
    for (const [s, haut] of plan.sorts) {
      while ((p.sorts.get(s) || MAX) < (tour ? MAX : haut) && p.peutMonterSort(s)) { p.monterSort(s); fait = true; }
      const n = p.sorts.get(s) || 0; if (n && n < (tour ? MAX : haut) && p.pointsSort < n && p.niveauPour(s, n + 1) <= p.niveau) { attend = true; break; } // il économise pour ce sort-là
    }
    if (attend) break;
  }
  return fait;
}
// Le même perso, au même niveau et avec le même équipement, s'il avait suivi un autre plan depuis sa naissance.
function refaire(plan, perso) {
  const p = perso.copier(), part = perso.pdv / perso.pdvMax, niveau = p.niveau, appris = SORTS[p.classe], depense = [0, 0, 0, 0, 0, 0];
  for (const k of STATS) p.carac[k] = 0; for (const s of [...p.sorts.keys()]) if (appris[s]) p.sorts.delete(s);
  p.capital = 0; p.pointsSort = 0;
  for (p.niveau = 1; ; p.niveau++) {
    for (const s in appris) if (appris[s] === p.niveau) p.sorts.set(+s, 1);
    if (p.niveau > 1) { p.capital += 5; p.pointsSort++; suivre(plan, p, depense); } if (p.niveau === niveau) break;
  }
  p._tot = null; p.pdv = Math.max(1, Math.round(part * p.pdvMax)); return p;
}
module.exports = { refaire, STATS, neuf, varier, croiser, copier, cle, suivre, sortsDe };
