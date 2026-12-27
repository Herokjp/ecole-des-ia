'use strict';
// Quel équipement aide vraiment chaque classe ? Tout vient des combats qu'ils ont vécus, rejoués avec et sans : mêmes monstres, même hasard, une autre tenue (vie/tenue.js).
// Rien ici ne dit quel objet ou quel bonus est bon. Deux choses sont apprises, de zéro :
//  - ce qu'apporte chaque trait de la fiche (taper plus fort, plus de vie…) : une part commune à tous, et ce que chaque classe a de différent. Ça sert pour un objet qu'elle n'a jamais essayé ;
//  - ce qu'un objet précis apporte en plus ou en moins de ce que sa fiche promet.
const T = require('../vie/tenue.js'), { NB } = T, { fiche } = require('../monde/personnage.js'), { rejouer, valeur } = require('./controle.js'), { NOMS: CLASSES } = require('../moteur/repere/classes.js');
const SAGESSE = T.TRAITS.indexOf('sagesse');
const ECART = 0.2;                               // écart d'une comparaison à l'autre (mesuré, avec ses extrêmes)
const CROIRE = { commun: 0.1, classe: 0.015, objet: 0.005, chezElle: 0.005 }; // de combien ces valeurs s'éloignent d'ordinaire de zéro (ou de la part commune) : plus c'est petit, plus il faut de preuves
const OUBLI = 0.97;                              // par génération : le cerveau de combat change, les vieilles preuves comptent un peu moins
const ASSEZ = 400;                               // comparaisons (oubli compris) avant qu'ils s'habillent d'après elles ; avant, ils font comme avant
const SERRE = 0.5;                               // combat serré : gagné avec moins de la moitié de leur vie, ou perdu après avoir bien entamé l'adversaire
const PAR_COMBAT = 8;                            // comparaisons par combat rejoué
const SUR = 60;                                  // combats rejoués qu'il faut avant de montrer un objet

const somme = () => ({ n: 0, A: new Float64Array(NB * NB), b: new Float64Array(NB), objets: {} /* objet -> [n, somme des écarts, sommes des traits…] : une seule pièce change */ });
const VOIES = ['solitaire', 'libre'], neuf = () => ({ commun: somme(), voies: Object.fromEntries(VOIES.map(v => [v, { n: 0, part: 0, gagne: 0 }])) /* sa part dans l'équipe et ses victoires, en moyenne */, classes: Object.keys(CLASSES).map(c => ({ classe: +c, ...somme(), rejoues: 0, dit: null, preuves: {} /* objet ou panoplie -> [combats, gagnés avec, gagnés sans, écart, écart²] */, nus: [0, 0, 0] /* combats, gagnés habillé, gagnés sans rien */, vies: 0, portes: {} /* objet ou panoplie (deux pièces au moins) -> vies finies avec */ })) });
const reprendre = E => (E && E.classes && E.classes.length === Object.keys(CLASSES).length && E.commun.b.length === NB ? E : neuf());

// ---------------------------------------------------------------- rejouer (dans un ouvrier)
// Pour chaque combat : un perso de cette classe, quelques paires de tenues. -> { r: [[traits en plus, écart de note, objet, panoplie ou null, gagné avec, gagné sans, sa part dans l'équipe]…], joues }
const partDe = (c, i) => c.persos[i].niveau / c.persos.reduce((s, p) => s + p.niveau, 0); // seul : 1. À huit, son équipement ne change le combat que pour un huitième
function jouerPaires(D, L, classe, connus, h, pilote, noteDe, o, favoris = [], nb = PAR_COMBAT) {
  const r = [], nus = [0, 0, 0]; let joues = 0, vus = 0, serres = 0;
  for (const c of L) {
    const l = c.persos.map((p, i) => i).filter(i => c.persos[i].classe === classe); if (!l.length) continue; vus++; const i = l[h.sous(l.length)], p = c.persos[i], notes = new Map(), part = partDe(c, i), S = T.sortsDe(p);
    const jouer = (e, graine = c.graine) => { let x = graine === c.graine && notes.get(e); if (x) return x; const q = T.habiller(p, e), c2 = { ...c, graine, persos: c.persos.map((y, k) => (k === i ? q : y)) }, s = rejouer(D, c2, pilote); joues++; x = { f: T.lireFiche(q, S), g: s.gagne ? 1 : 0, v: noteDe(s, c2, o), serre: s.gagne ? c2.persos.reduce((t, y, k) => t + s.pdv[k] / y.pdvMax, 0) < SERRE * c2.persos.length : s.entame > 1 - SERRE - 0.1 }; if (graine === c.graine) notes.set(e, x); return x; };
    if (!jouer(p.equipe).serre) continue; serres++; { const g = h.brut(); nus[0]++; nus[1] += jouer(p.equipe, g).g; nus[2] += jouer({}, g).g; } /* un autre hasard : le premier a servi à choisir ce combat */ // gagné ou perdu d'avance : une autre tenue n'y changerait rien
    for (const { a, b, cle } of T.paires(p, connus, h, nb, favoris)) { const x = jouer(a), y = jouer(b); r.push([Array.from(x.f, (v, k) => v - y.f[k]), x.v - y.v, cle, x.g, y.g, part]); }
  }
  return { r, nus, joues, vus, serres };
}

// ---------------------------------------------------------------- apprendre
function noterDans(s, d, v, cle, part) {
  s.n++; const p2 = part * part; for (let i = 0; i < NB; i++) if (d[i]) { s.b[i] += part * d[i] * v; for (let j = 0; j < NB; j++) s.A[i * NB + j] += p2 * d[i] * d[j]; }
  if (typeof cle === 'number') { const o = s.objets[cle] || (s.objets[cle] = Array(NB + 2).fill(0)); o[0] += p2; o[1] += part * v; for (let i = 0; i < NB; i++) o[i + 2] += p2 * d[i]; }
}
function apprendre(E, classe, l, nus) {
  const K = E.classes[classe - 1]; if (nus) nus.forEach((v, i) => { K.nus[i] += v; });
  for (const [d, v, cle, ga, gb, part] of l) { noterDans(E.commun, d, v, cle, part); noterDans(K, d, v, cle, part); if (cle) { const p = K.preuves[cle] || (K.preuves[cle] = [0, 0, 0, 0, 0]); p[0]++; p[1] += ga; p[2] += gb; p[3] += v; p[4] += v * v; } }
  K.rejoues += l.length;
}
function vivre(E, voie, combats) { const x = E.voies[voie]; x.n *= 0.98; x.part *= 0.98; x.gagne *= 0.98; for (const c of combats) c.persos.forEach((p, i) => { x.n++; x.part += partDe(c, i); x.gagne += c.gagne ? 1 : 0; }); }
// Ce qu'ils portaient à la fin de leur vie : [{ classe, tenue: [objets] }]
function compter(E, vies, panoDe) { for (const { classe, tenue } of vies) { const K = E.classes[classe - 1], panos = {}; K.vies++; for (const o of new Set(tenue)) { K.portes[o] = (K.portes[o] || 0) + 1; const p = panoDe(o); if (p) panos[p] = (panos[p] || 0) + 1; } for (const p in panos) if (panos[p] > 1) K.portes['p' + p] = (K.portes['p' + p] || 0) + 1; } }
function vieillir(E, jouent = null) { // une classe décochée garde ce qu'elle a appris tel quel
  const la = E.classes.filter(K => !jouent || jouent.includes(K.classe)); for (const K of la) { K.vies *= 0.8; for (const o in K.portes) if ((K.portes[o] *= 0.8) < 0.05) delete K.portes[o]; for (let i = 0; i < 3; i++) K.nus[i] *= OUBLI; }
  for (const s of [E.commun, ...la]) { s.n *= OUBLI; for (const t of [s.A, s.b]) for (let i = 0; i < t.length; i++) t[i] *= OUBLI; for (const o of Object.values(s.objets)) for (let i = 0; i < o.length; i++) o[i] *= OUBLI; if (s.preuves) for (const o of Object.values(s.preuves)) for (let i = 0; i < o.length; i++) o[i] *= OUBLI; } }
// Ce qui semble aider le plus cette classe, ou qu'on connaît encore mal : à vérifier plus souvent que le reste.
const favoris = K => Object.entries(K.preuves).filter(x => x[1][0] >= 3).map(([o, p]) => [o, p[3] / p[0] + 0.15 / Math.sqrt(p[0])]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 6).map(([o]) => (o[0] === 'p' ? o : +o));
const classesARejouer = (E, persos, nb, possible) => { const w = Array(13).fill(persos.length / 24); for (const p of persos) w[p.classe]++; return E.classes.filter(K => possible(K.classe)).sort((a, b) => a.rejoues / w[a.classe] - b.rejoues / w[b.classe] || a.classe - b.classe).slice(0, nb); };

// (A + k I) = L Lᵀ, puis la solution pour b
function resoudre(A, b, k) {
  const L = new Float64Array(NB * NB), x = new Float64Array(NB);
  for (let i = 0; i < NB; i++) for (let j = 0; j <= i; j++) { let s = A[i * NB + j] + (i === j ? k : 0); for (let q = 0; q < j; q++) s -= L[i * NB + q] * L[j * NB + q]; L[i * NB + j] = i === j ? Math.sqrt(Math.max(1e-9, s)) : s / L[j * NB + j]; }
  for (let i = 0; i < NB; i++) { let s = b[i]; for (let q = 0; q < i; q++) s -= L[i * NB + q] * x[q]; x[i] = s / L[i * NB + i]; } retour(L, x); return { L, x };
}
function retour(L, x) { for (let i = NB - 1; i >= 0; i--) { let s = x[i]; for (let q = i + 1; q < NB; q++) s -= L[q * NB + i] * x[q]; x[i] = s / L[i * NB + i]; } }
const k2 = c => ECART * ECART / (c * c);
// Ce qu'on croit aujourd'hui : pour chaque classe { poids, objets }, et de quoi tirer au sort selon le doute.
function croire(E) {
  const C = resoudre(E.commun.A, E.commun.b, k2(CROIRE.commun)), Ko = k2(CROIRE.objet), Kc = k2(CROIRE.chezElle), commun = {};
  const manque = (o, w) => { let r = o[1]; for (let i = 0; i < NB; i++) r -= w[i] * o[i + 2]; return r; };
  for (const [id, o] of Object.entries(E.commun.objets)) commun[id] = manque(o, C.x) / (o[0] + Ko);
  return E.classes.map(K => { const b = K.b.slice(); for (let i = 0; i < NB; i++) for (let j = 0; j < NB; j++) b[i] -= K.A[i * NB + j] * C.x[j];
    const { L, x } = resoudre(K.A, b, k2(CROIRE.classe)), poids = x.map((v, i) => v + C.x[i]), objets = {}, doutes = {};
    for (const id in commun) { const o = K.objets[id], n = o ? o[0] : 0; objets[id] = ((o ? manque(o, poids) : 0) + Kc * commun[id]) / (n + Kc); doutes[id] = ECART / Math.sqrt(n + Kc); }
    return { poids: Array.from(poids), objets, doutes, L }; });
}
const gauss = h => Math.sqrt(-2 * Math.log(1 - h.reel())) * Math.cos(6.283185307179586 * h.reel());
// Le goût d'un perso pour toute sa vie : ce que sait sa classe, plus ou moins selon le doute. null : pas assez de preuves, il fait comme avant.
function gout(E, B, { classe, voie }, h, { doute = 1, niveau = 5 } = {}) { // niveau : l'importance de l'expérience dans les objectifs
  if (E.commun.n < ASSEZ) return null; const b = B[classe - 1], z = new Float64Array(NB), x = E.voies[voie], part = x && x.n ? x.part / x.n : 1, gagne = x && x.n ? x.gagne / x.n : 0.7; for (let i = 0; i < NB; i++) z[i] = doute * ECART * gauss(h); retour(b.L, z);
  const poids = b.poids.map((v, i) => part * (v + z[i])), objets = {}; for (const id in b.objets) objets[id] = part * (b.objets[id] + doute * b.doutes[id] * gauss(h));
  poids[SAGESSE] += gagne * niveau / 5; return { poids, objets }; // un combat gagné rapporte plus d'expérience avec plus de sagesse : la règle du serveur (FormuleOfficiel.getXp), pas un avis
}

// ---------------------------------------------------------------- pour le tableau de bord
// Par classe, ce qui aide le plus, preuves à l'appui : les mêmes combats serrés, gagnés avec et sans. Classés par ce qui est sûr : l'écart moyen moins son doute.
const rond = x => Math.round(x * 1000) / 1000;
function etat(E, nommer) { // nommer(objet ou « p60 ») -> { nom, panoplie, niveau, bonus } ou null
  return { comparaisons: E.classes.reduce((a, K) => a + K.rejoues, 0), pret: E.commun.n >= ASSEZ, classes: E.classes.map(K => ({ classe: CLASSES[K.classe], combats: Math.round(K.nus[0]), habille: K.nus[0] ? rond(K.nus[1] / K.nus[0]) : null, nu: K.nus[0] ? rond(K.nus[2] / K.nus[0]) : null, essayes: Object.keys(K.preuves).length,
    objets: Object.entries(K.preuves).filter(([, p]) => p[0] >= SUR).map(([o, [n, a, b, d, d2]]) => { const m = d / n; return { o, n, a, b, sur: m - Math.sqrt(Math.max(0, d2 / n - m * m) / n) }; }).filter(x => x.sur > 0 && x.a > x.b).sort((x, y) => y.sur - x.sur || (x.o < y.o ? -1 : 1)).slice(0, 5)
      .map(({ o, n, a, b }) => { const f = nommer(o); return f && { ...f, combats: Math.round(n), avec: rond(a / n), sans: rond(b / n), portes: K.vies ? rond((K.portes[o] || 0) / K.vies) : null }; }).filter(Boolean) })) };
}
// Une phrase quand autre chose passe en tête dans une classe, avec assez de preuves ; deux par génération au plus.
const DIRE = 200;
function annoncer(E, nommer) {
  const l = etat(E, nommer).classes.map((c, i) => [E.classes[i], c, c.objets[0]]).filter(([K, , o]) => o && o.combats >= DIRE && K.dit !== o.nom).sort((a, b) => b[2].avec - b[2].sans - a[2].avec + a[2].sans || a[0].classe - b[0].classe).slice(0, 2);
  return l.map(([K, c, o]) => { K.dit = o.nom; return `Les ${c.classe} gagnent plus de combats serrés avec : ${o.nom} (${Math.round(100 * o.avec)} % contre ${Math.round(100 * o.sans)} % sans)`; });
}
module.exports = { favoris, annoncer, compter, etat, neuf, reprendre, jouerPaires, apprendre, vivre, vieillir, classesARejouer, croire, gout, resoudre, ECART, CROIRE, ASSEZ, PAR_COMBAT, SUR };
