'use strict';
// Comment monter ses caractéristiques et ses sorts : chaque classe a un vivier de plans (vie/plans.js), tous partis du hasard. Rien ici ne dit lequel est bon.
// Un plan est jugé sur deux choses, dans la même unité (« ce que vaut une vie », valeurVie) :
//  - les combats vécus par sa classe, rejoués comme si le perso avait suivi ce plan : beaucoup, précis, mais ça ne dit pas tout ;
//  - les vies entières qui l'ont suivi : peu, mais c'est le vrai but.
// Les notes sont relatives : tous les plans d'une classe jouent les mêmes combats, une vie se compare à celles de sa classe et de sa voie dans la même génération.
const P = require('../vie/plans.js'), Y = require('./voies.js'), { NOMS: CLASSES, SORTS } = require('../moteur/repere/classes.js');
const TAILLE = 28, GARDES = 6;     // plans d'un vivier ; les mieux notés qui restent d'un tri à l'autre (plus le meilleur de chaque caractéristique principale)
const NEUFS = 15;                  // part des persos, en %, qui naissent avec un plan jamais essayé
const PENTE = 8;                   // de la note des combats rejoués à la valeur d'une vie : mesuré sur 1 456 vies
const DOUTE = 20, ECART = 0.16;    // un plan est jugé comme s'il avait en plus 20 combats ordinaires ; écart d'un combat à l'autre (mesuré)
const VIE = 0.9, CACHE = 0.25;     // écart d'une vie à l'autre ; ce que les combats rejoués ne peuvent pas voir d'un plan
const OUBLI_VIES = 0.96, OUBLI_COMBATS = 0.95, OUBLI_CLASSE = 0.8; // par génération : le cerveau de combat change, les vieilles notes comptent de moins en moins
const RETENUE = 9;                 // leçon commune des vies (plus bas) : ce qu'il faut de preuves avant d'y croire
const ENFANT = 0.02;               // une variation vaut d'ordinaire un peu moins que son modèle
const SUR = { combats: 200, vies: 8 }, ANNONCES = 3; // preuves qu'il faut avant d'en parler dans le fil ; phrases par génération, au plus
const NOMS = ['Vitalité', 'Sagesse', 'Force', 'Intelligence', 'Chance', 'Agilité'];

// Ce que vaut une vie : comme pour les classes (voies.js), tous les donjons et le niveau, qui départage bien plus tôt.
const valeurVie = Y.valeur;

// ---------------------------------------------------------------- le vivier
function entrer(V, plan, base, parti = false) { // parti : de rien ; base : la note de combat qu'on lui suppose avant de l'avoir vu jouer
  V.essayes++; const x = { id: ++V.numero, plan, base, parti, s: 0, n: 0, g: 0, combats: 0, v: 0, m: 0, vies: 0, niveaux: 0, salles: 0 }; V.plans.push(x); return x; // s, n, g : combats rejoués (oubli compris), v, m : vies (oubli compris)
}
const vivier = (classe, h) => { const V = { classe, numero: 0, essayes: 0, plans: [], n: 0, niveaux: 0, salles: 0, vies: 0, haut: 1, rejoues: 0, dit: null }; while (V.plans.length < TAILLE) entrer(V, P.neuf(classe, h), 0, true); return V; };
const neuf = (h, neufs = NEUFS) => ({ neufs, lecon: { A: Array(36).fill(0), b: Array(6).fill(0) }, classes: Object.keys(CLASSES).map(c => vivier(+c, h)) });

const combat = x => (x.s + DOUTE * x.base) / (x.n + DOUTE); // note de combat rejoué, retenue vers `base` quand il y a peu d'essais
function noter(x, lecon) { // -> [note, doute] : les combats rejoués valent quelques vies (plus il y en a, plus ils pèsent), les vraies vies s'y ajoutent
  let but = PENTE * combat(x); if (lecon) for (let k = 0; k < 6; k++) but += lecon[k] * x.plan.stats[k] / 10;
  const k = VIE * VIE / (PENTE * PENTE * ECART * ECART / (x.n + DOUTE) + CACHE * CACHE); return [(k * but + x.v) / (k + x.m), VIE / Math.sqrt(k + x.m)];
}
// La leçon commune des vies : ce que chaque caractéristique apporte à une vie en plus (ou en moins) de ce que montrent les combats rejoués, toutes classes réunies.
// Sans elle, ce qui ne sert pas en combat ne serait jamais vu : une seule vie est trop incertaine.
function lecon({ A, b }) {
  const M = Array.from({ length: 6 }, (_, i) => [...A.slice(i * 6, i * 6 + 6), b[i]]); for (let i = 0; i < 6; i++) M[i][i] += RETENUE;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if (j !== i) { const q = M[j][i] / M[i][i]; for (let k = i; k < 7; k++) M[j][k] -= q * M[i][k]; }
  return M.map((l, i) => l[6] / l[i]);
}
const gauss = h => Math.sqrt(-2 * Math.log(1 - h.reel())) * Math.cos(6.283185307179586 * h.reel());
const choisir = (V, L, h) => { let r = null, mieux = -Infinity; for (const x of V.plans) { const [n, d] = noter(x, L), t = n + d * gauss(h); if (t > mieux) { mieux = t; r = x; } } return r; }; // un tirage selon ce qu'on croit de chacun : les meilleurs passent le plus souvent
function naitre(V, L, h, part) { // un nouveau plan ; part : chances sur 4 qu'il parte de rien
  const la = new Set(V.plans.map(x => empreinte(V, x.plan)));
  for (let k = 0; ; k++) {
    let plan, base = 0; const rien = h.sous(4) < part; if (rien) plan = P.neuf(V.classe, h);
    else { const a = choisir(V, L, h), b = h.sous(3) ? null : choisir(V, L, h); plan = b && b !== a ? P.croiser(a.plan, b.plan, h) : P.varier(a.plan, h); base = (b ? (combat(a) + combat(b)) / 2 : combat(a)) - ENFANT; }
    if (k > 20 || !la.has(empreinte(V, plan))) return entrer(V, plan, base, rien);
  }
}

// ---------------------------------------------------------------- une génération : un plan par perso
function distribuer(E, persos, h) { // écrit p.plan = { id, stats, sorts }
  const L = lecon(E.lecon), melange = persos.slice(); for (let i = melange.length - 1; i > 0; i--) { const j = h.sous(i + 1); [melange[i], melange[j]] = [melange[j], melange[i]]; }
  const compte = Array.from({ length: 13 }, () => h.reel()); // la part juste, même dans une classe peu jouée
  for (const p of melange) { const V = E.classes[p.classe - 1], avant = compte[p.classe], x = Math.floor(compte[p.classe] += E.neufs / 100) > Math.floor(avant) ? naitre(V, L, h, 2) : choisir(V, L, h); p.plan = { id: x.id, ...P.copier(x.plan) }; }
}
function apprendreDesVies(E, vies, duree, terrains, jouent = Y.TOUTES) { // une classe décochée garde ses notes telles quelles ; vies : [{ plan (son numéro), p: résultat d'une vie, voie }]
  const L = lecon(E.lecon), groupes = new Map(), { A, b } = E.lecon;
  for (const V of E.classes) { if (!jouent.includes(V.classe)) continue; V.n *= OUBLI_CLASSE; V.niveaux *= OUBLI_CLASSE; V.salles *= OUBLI_CLASSE; V.haut = Math.max(1, V.haut * 0.98); for (const x of V.plans) { x.v *= OUBLI_VIES; x.m *= OUBLI_VIES; x.s *= OUBLI_COMBATS; x.n *= OUBLI_COMBATS; x.g *= OUBLI_COMBATS; } }
  for (let i = 0; i < 36; i++) A[i] *= 0.99; for (let i = 0; i < 6; i++) b[i] *= 0.99;
  for (const { plan, p, voie } of vies) {
    const V = E.classes[p.classe - 1]; V.n++; V.vies++; V.niveaux += p.niveauFinal; V.salles += p.salles; V.haut = Math.max(V.haut, p.niveauFinal);
    const x = V.plans.find(y => y.id === plan); if (!x) continue; x.vies++; x.niveaux += p.niveauFinal; x.salles += p.salles;
    const k = p.classe + voie; if (!groupes.has(k)) groupes.set(k, []); groupes.get(k).push({ x, y: valeurVie(p, duree, terrains), note: noter(x, L)[0], c: PENTE * combat(x) });
  }
  for (const G of groupes.values()) { if (G.length < 3) continue; const moy = f => G.reduce((a, q) => a + f(q), 0) / G.length, my = moy(q => q.y), mn = moy(q => q.note), mc = moy(q => q.c), ms = NOMS.map((_, k) => moy(q => q.x.plan.stats[k] / 10));
    for (const { x, y, c } of G) { const reste = y - my - (c - mc), s = x.plan.stats.map((v, k) => v / 10 - ms[k]); for (let i = 0; i < 6; i++) { b[i] += s[i] * reste; for (let j = 0; j < 6; j++) A[i * 6 + j] += s[i] * s[j]; } }
    for (const q of G) { q.x.v += q.y - my + mn; q.x.m++; } } // comparée aux autres, qui suivaient surtout de bons plans : on rajoute ce que valent ceux-là
}

// ---------------------------------------------------------------- entre deux générations : les mêmes combats rejoués avec tous les plans d'une classe
// Quelles classes ont le plus de retard, compte tenu du nombre de persos qui les jouent ?
function classesARejouer(E, persos, nb, possible) {
  const poids = Array(13).fill(persos.length / 24); for (const p of persos) poids[p.classe]++;
  return E.classes.filter(V => possible(V.classe)).sort((a, b) => a.rejoues / poids[a.classe] - b.rejoues / poids[b.classe] || a.classe - b.classe).slice(0, nb);
}
function completer(E, V, h) { const L = lecon(E.lecon); while (V.plans.length < TAILLE) naitre(V, L, h, 1); return V.plans.slice(); }
function apprendreDesCombats(E, V, essais, notes, nb) { // notes[i] = [note totale, gagnés] du plan essais[i] sur ces nb combats
  const connus = essais.map((x, i) => [x, i]).filter(([x]) => x.n >= DOUTE), v = notes.map(q => q[0] / nb), l = connus.length > 2 ? connus : essais.map((x, i) => [x, i]);
  const decalage = l.reduce((a, [x, i]) => a + (x.n + 1) * (v[i] - combat(x)), 0) / l.reduce((a, [x]) => a + x.n + 1, 0); // combats faciles ou durs : on se règle sur les plans déjà bien connus
  // Zéro = un plan tiré au hasard. À force de garder les meilleurs, l'échelle glisse vers le haut et un plan parti de rien n'aurait plus sa chance : on la ramène.
  const partis = essais.map((x, i) => [x, i]).filter(([x]) => x.parti && !x.n), ecart = partis.reduce((a, [, i]) => a + v[i] - decalage, 0) / (partis.length + 20); for (const x of V.plans) { x.base -= ecart; x.s -= ecart * x.n; x.v -= PENTE * ecart * x.m; }
  essais.forEach((x, i) => { x.s += (v[i] - decalage) * nb; x.n += nb; x.g += notes[i][1]; x.combats += nb; }); V.rejoues += nb * essais.length; trier(E, V);
}
const principale = plan => plan.stats.indexOf(Math.max(...plan.stats));
function trier(E, V) { // restent : les mieux notés, et le meilleur de chaque caractéristique principale (pour ne pas s'enfermer trop tôt)
  const L = lecon(E.lecon), l = V.plans.map(x => [x, noter(x, L)[0]]).sort((a, b) => b[1] - a[1] || a[0].id - b[0].id).map(x => x[0]), vues = new Set();
  V.plans = l.filter((x, i) => { const k = principale(x.plan), premier = !vues.has(k); vues.add(k); return i < GARDES || premier; });
}

// ---------------------------------------------------------------- pour le tableau de bord
const enPourcents = stats => stats.map((v, i) => [NOMS[i], v * 10]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
// Les sorts qu'un perso arrivé à ce niveau a montés avec ce plan : un point par niveau, un sort coûte 1, 2, 3… points (comme vie/plans.js, suivre).
function depenser(classe, plan, niveau) {
  const la = new Map(); let points = 0;
  for (let n = 2; n <= niveau; n++) { points++; for (let tour = 0; tour < 2 && points; tour++) { let attend = false;
    for (const [s, haut] of plan.sorts) { if (SORTS[classe][s] > n) continue; const but = Math.min(5, tour ? 5 : haut); let k = la.get(s) || 1; while (k < but && points >= k) { points -= k; la.set(s, ++k); } if (k < but) { attend = true; break; } }
    if (attend) break; } }
  return la;
}
function montes(classe, plan, niveau) { const la = depenser(classe, plan, niveau); return plan.sorts.filter(([s]) => (la.get(s) || 1) > 1).map(([s, haut]) => [s, Math.max(la.get(s), Math.min(5, haut))]).slice(0, 5); }
const rond = x => Math.round(x * 1000) / 1000, atteint = V => Math.max(6, Math.round(V.haut)); // le plus haut niveau vu récemment dans cette classe
// Deux plans qui donnent le même perso jusqu'à ce niveau sont le même plan, quoi qu'ils prévoient pour plus tard.
const empreinte = (V, plan) => plan.stats.join() + [...depenser(V.classe, plan, atteint(V) + 2)].sort((a, b) => a[0] - b[0]).join('|');
const decrire = (classe, plan, niveau, nomSort) => ({ stats: enPourcents(plan.stats), sorts: montes(classe, plan, niveau).map(([s, n]) => [nomSort(s), n]) });
const decrirePour = (E, classe, plan, nomSort) => decrire(classe, plan, atteint(E.classes[classe - 1]), nomSort);
function enTete(E, V, nomSort, L = lecon(E.lecon)) { // les plus sûrs d'abord, ceux que personne n'a encore vécus à la fin ; ceux qui se lisent pareil sont réunis
  const l = V.plans.filter(x => x.combats || x.vies).map(x => { const [n, d] = noter(x, L); return [x, n - 1.5 * d]; }).sort((a, b) => b[1] - a[1] || a[0].id - b[0].id), r = new Map();
  for (const [x] of l) { const dit = decrire(V.classe, x.plan, atteint(V), nomSort), k = JSON.stringify(dit), g = r.get(k) || { x, dit, vies: 0, niveaux: 0, salles: 0, combats: 0, n: 0, g: 0 }; for (const c of ['vies', 'niveaux', 'salles', 'combats', 'n', 'g']) g[c] += x[c]; r.set(k, g); }
  return [...r.values()].sort((a, b) => (b.vies > 0) - (a.vies > 0));
}
function etat(E, nomSort) {
  const L = lecon(E.lecon); return { neufs: E.neufs, classes: E.classes.map(V => ({ classe: CLASSES[V.classe], vies: V.vies, niveau: V.n ? rond(V.niveaux / V.n) : null, salles: V.n ? rond(V.salles / V.n) : null, essayes: V.essayes,
    plans: enTete(E, V, nomSort, L).slice(0, 3).map(g => ({ ...g.dit, vies: g.vies, niveau: g.vies ? rond(g.niveaux / g.vies) : null, salles: g.vies ? rond(g.salles / g.vies) : null, combats: g.combats, victoires: g.n ? rond(g.g / g.n) : null })) })) };
}
function annoncer(E, nomSort) { // -> quelques phrases : un autre plan est passé en tête, avec assez de preuves
  const L = lecon(E.lecon), l = [];
  for (const V of E.classes) {
    const tous = enTete(E, V, nomSort, L); if (!tous.length) continue; const phrase = d => { const s = d.stats.filter(x => x[1] >= 20).slice(0, 2).map(([x, n]) => `${n} % ${x.toLowerCase()}`).join(' et '); return `Les ${CLASSES[V.classe]} vont plus loin avec : ${s}${d.sorts.length ? `, puis ${d.sorts[0][0]}` : ''}`; };
    const { x, dit } = tous[0], texte = phrase(dit), preuves = tous.filter(g => phrase(g.dit) === texte); if (V.dit && V.dit.texte === texte) continue; if (preuves.reduce((a, g) => a + g.combats, 0) < SUR.combats || preuves.reduce((a, g) => a + g.vies, 0) < SUR.vies) continue;
    const [note, doute] = noter(x, L), avant = V.dit && V.plans.find(y => y.id === V.dit.id), gain = avant ? note - noter(avant, L)[0] : 1; if (gain > doute / 2) l.push([gain, V, x.id, texte]);
  }
  return l.sort((a, b) => b[0] - a[0] || a[1].classe - b[1].classe).slice(0, ANNONCES).map(([, V, id, texte]) => { V.dit = { id, texte }; return texte; });
}
// Une sauvegarde d'avant la version 4.1 n'a pas de viviers : ils naissent au hasard.
const reprendre = (E, h) => (E && E.classes && E.classes.length === Object.keys(CLASSES).length ? E : neuf(h, E && E.neufs));
module.exports = { TAILLE, NEUFS, neuf, reprendre, distribuer, apprendreDesVies, classesARejouer, completer, apprendreDesCombats, noter, lecon, valeurVie, montes, decrire, decrirePour, enTete, etat, annoncer };
