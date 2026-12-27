'use strict';
// Ce qu'un perso porte. Il lit ses bonus comme un joueur (sa fiche, les dégâts annoncés de ses sorts) et compare des tenues entières : panoplies, jets de l'exemplaire et conditions comptent.
// Ce que valent ces bonus n'est écrit nulle part ici : le « goût » vient des combats rejoués avec et sans (ecole/tenues.js).
const { fiche, fabriquer, conditionOk, PLACES } = require('../monde/personnage.js'), { connu } = require('../moteur/regles.js'), { lire } = require('../cerveau/combat.js');
// Ce qui se lit sur la fiche. L'ordre ne doit plus changer : il est dans les sauvegardes.
const TRAITS = ['tape', 'tapeMoyen', 'arme', 'soigne', 'vie', 'pa', 'pm', 'portee', 'critique', 'invocations', 'initiative', 'resistances', 'reductions', 'agilite', 'sagesse', 'pieges'], NB = TRAITS.length;
const CARAC = [118, 118, 123, 126, 119], POING = { pa: 4, effets: [[100, 1, 5]] }, EL = { 91: 2, 92: 1, 93: 4, 94: 3, 95: 0, 96: 2, 97: 1, 98: 4, 99: 3, 100: 0 };

// Ses sorts, lus une fois : ils ne changent pas quand il change de tenue.
function sortsDe(p) {
  const degats = [], soins = [];
  for (const [id, n] of p.sorts) { const s = p._sort(id, n); if (!s || !connu(s)) continue; const L = lire(s), pa = Math.max(1, s.pa), d = L.degats.filter(x => !(x.e && x.e.id === 89)); if (d.length) degats.push([pa, d]); if (L.soins.length) soins.push([pa, L.soins]); }
  return { degats, soins };
}
// La fiche du perso telle qu'il est habillé maintenant, en nombres comparables d'un niveau à l'autre.
function lireFiche(p, S, r = new Float64Array(NB)) {
  const t = i => p.total(i), pct = 100 + t(138), fixe = t(121), phys = t(142), el = CARAC.map(c => Math.max(1, pct + Math.max(0, t(c))) / 100), plus = [fixe + phys, fixe + phys, fixe, fixe, fixe];
  let max = 0, somme = 0; for (const [pa, d] of S.degats) { let v = 0; for (const x of d) v += Math.max(0, x.m * el[x.el] + plus[x.el]); v = Math.max(0.1, v / pa); if (v > max) max = v; somme += Math.log(v); }
  const a = p.arme || POING; let coup = 0; for (const [id, min, haut] of a.effets) if (EL[id] !== undefined) coup += Math.max(0, (haut > min ? (min + haut) / 2 : min) * el[EL[id]] + plus[EL[id]]); coup = Math.max(0.1, coup / a.pa);
  let soin = 0; for (const [pa, l] of S.soins) { let v = 0; for (const x of l) v += x.m * (100 + Math.max(0, t(126))) / 100 + t(178) / 2; soin = Math.max(soin, v / pa); }
  r[0] = Math.log(Math.max(max, coup)); r[1] = S.degats.length ? somme / S.degats.length : Math.log(coup); r[2] = Math.log(coup); r[3] = Math.log(1 + Math.max(0, soin)); r[4] = Math.log(Math.max(1, p.pdvMax)); r[5] = t(111); r[6] = t(128); r[7] = t(117) / 2; r[8] = t(115) / 10; r[9] = t(182); r[10] = t(174) / 100;
  r[11] = (t(210) + t(211) + t(212) + t(213) + t(214)) / 50; r[12] = (t(240) + t(241) + t(242) + t(243) + t(244)) / 25 + (t(183) + t(184)) / 10; r[13] = Math.log(1 + Math.max(0, t(119)) / 100); r[14] = Math.log(1 + (p.niveau / 2 + Math.max(0, t(124))) / 100); r[15] = t(225) / 10 + t(226) / 50;
  return r;
}

// ---------------------------------------------------------------- essayer sans rien changer pour de bon
const remplacer = (p, equipe) => { p.equipe = equipe; p._tot = null; p._arme = undefined; }; // seulement pour lire la fiche : le sac et la vie ne bougent pas
const variable = f => { if (f.variable === undefined) f.variable = f.fixes.some(e => e.max > e.min); return f.variable; }; // deux exemplaires peuvent-ils différer ?
// Les exemplaires du sac qu'il a le droit de porter maintenant : [{ objet, i, places, x }]
function duSac(p) {
  const l = []; for (const [o, n] of p.sac) { const f = fiche(p.M, o); if (!f || !f.places || !n || p.peutEquiper(o) === null) continue;
    const t = p._liste(o, f), max = variable(f) ? 4 : f.pano === -1 && f.places.length > 1 ? 2 : 1; for (let i = Math.max(0, t.length - max); i < t.length; i++) l.push({ objet: o, i, f, x: t[i] }); } // des exemplaires tous pareils : un seul suffit ; sinon les derniers reçus
  return l;
}
// La tenue `equipe` avec cette pièce en plus (à la place `place`), comme le ferait Personnage.equiper ; null si c'est interdit.
function avec(equipe, c, place, M) {
  const e = { ...equipe }, f = c.f; if (f.pano !== -1 || f.type === 23) for (const k in e) if (+k !== place && e[k].objet === c.objet) return null;
  if (place === PLACES.ARME && f.deuxMains) delete e[PLACES.BOUCLIER]; if (place === PLACES.BOUCLIER && e[1] && fiche(M, e[1].objet).deuxMains) delete e[1];
  e[place] = { objet: c.objet, effets: c.x.effets, reste: c.x.reste, de: c }; return e;
}
const sans = (equipe, place) => { const e = { ...equipe }; delete e[place]; return e; };

// Ce que vaut une tenue pour ce goût : { poids: [NB], objets: { objet: correction } }
function valeur(p, S, gout, r) { r = lireFiche(p, S, r); let v = 0; for (let k = 0; k < NB; k++) v += gout.poids[k] * r[k]; for (const k in p.equipe) v += gout.objets[p.equipe[k].objet] || 0; return v; }
// Cherche la meilleure tenue avec ce qu'il a : à chaque pas, le changement qui apporte le plus (mettre, échanger, enlever, ou mettre d'un coup toutes les pièces d'une panoplie).
function meilleure(p, gout) {
  const S = sortsDe(p), r = new Float64Array(NB), depart = p.equipe, sac = duSac(p), M = p.M; let equipe = depart, v = valeur(p, S, gout, r); if (!sac.length && !Object.keys(depart).length) return null;
  const essai = e => { if (!e) return -Infinity; remplacer(p, e); const x = valeur(p, S, gout, r); return x; }, panos = new Map(); for (const c of sac) if (c.f.pano > 0) { if (!panos.has(c.f.pano)) panos.set(c.f.pano, []); panos.get(c.f.pano).push(c); }
  for (let pas = 0; pas < 12; pas++) {
    let mieux = v + 1e-6, choix = null; const pris = new Set(Object.values(equipe).map(e => e.de)), voir = e => { const x = essai(e); if (x > mieux) { mieux = x; choix = e; } };
    for (const c of sac) if (!pris.has(c)) for (const place of c.f.places) { voir(avec(equipe, c, place, M)); if (!equipe[place]) break; }
    for (const k in equipe) voir(sans(equipe, k));
    for (const l of panos.values()) { let e = equipe, n = 0; const la = new Set(); for (const c of l) { if (pris.has(c) || la.has(c.objet)) continue; la.add(c.objet); const libre = c.f.places.find(q => !e[q]) ?? c.f.places[0], w = avec(e, c, libre, M); if (w) { e = w; n++; } } if (n > 1) voir(e); }
    if (!choix) break; equipe = choix; v = mieux;
  }
  remplacer(p, depart); return equipe === depart ? null : equipe;
}
// Met pour de bon la tenue trouvée, par les vrais gestes du jeu -> { mis: [objets], ote: [objets] }
function shabiller(p, voulue) {
  const mis = [], ote = [], reste = [];
  for (const k of Object.keys(p.equipe)) if (!voulue[k]) { ote.push(p.equipe[k].objet); p.desequiper(+k); }
  for (const k of Object.keys(voulue)) if (voulue[k].de) reste.push([+k, voulue[k]]);
  for (let tour = 0; tour < 3 && reste.length; tour++) for (let i = 0; i < reste.length; i++) { // une condition peut attendre une autre pièce
    const [k, e] = reste[i], j = p.sac.get(e.objet) ? p._liste(e.objet).findIndex(x => x.effets === e.effets) : -1; if (j >= 0 && p.equiper(e.objet, k, j)) { mis.push(e.objet); reste.splice(i--, 1); }
  }
  return { mis, ote };
}

// Ce que chaque objet équipable lui apporterait, d'après son goût : seul, ou comme pièce d'une panoplie dont il connaît d'autres pièces (le gain de l'ensemble, partagé entre les pièces qui lui manquent).
// `connus` : objets équipables dont on lui a parlé. -> Map(objet -> gain, au-dessus de zéro). Rien n'est caché ni conseillé : c'est son goût appliqué à la fiche de l'objet.
const moyen = new WeakMap(), ordinaire = f => { let x = moyen.get(f); if (!x) moyen.set(f, x = { effets: f.fixes.map(e => [e.id === 112 ? 121 : e.id, Math.round((e.min + e.max) / 2)]).filter(e => e[1] > 0), reste: f.usure }); return x; };
function envies(p, gout, connus) {
  const S = sortsDe(p), r = new Float64Array(NB), depart = p.equipe, M = p.M, base = valeur(p, S, gout, r), l = new Map(), panos = new Map(), noter = (o, v) => { if (v > 1e-4 && v > (l.get(o) || 0)) l.set(o, v); };
  const mettre = (e, c) => avec(e, c, c.f.places.find(k => !e[k]) ?? c.f.places[0], M);
  for (const o of connus) { const f = fiche(M, o); if (!f || !f.places || f.niveau > p.niveau || !conditionOk(p, f.conditions)) continue; const c = { objet: o, f, x: ordinaire(f) };
    if (f.pano > 0) { if (!panos.has(f.pano)) panos.set(f.pano, []); panos.get(f.pano).push(c); } if (Object.values(depart).some(e => e.objet === o)) continue; const e = mettre(depart, c); if (e) { remplacer(p, e); noter(o, valeur(p, S, gout, r) - base); } }
  for (const x of panos.values()) if (x.length > 1) { let e = depart, manque = 0; for (const c of x) { if (Object.values(depart).some(y => y.objet === c.objet)) continue; const w = mettre(e, c); if (w) { e = w; if (!p.sac.get(c.objet)) manque++; } } if (e === depart) continue;
    remplacer(p, e); const v = (valeur(p, S, gout, r) - base) / Math.max(1, manque); for (const c of x) noter(c.objet, v); }
  remplacer(p, depart); return l;
}

// Sa tenue d'aujourd'hui l'aide-t-elle plus que cette `ancienne` tenue (une copie de p.equipe), d'après son goût ? -> l'écart ; sans goût, l'écart des niveaux d'objets.
function progres(p, gout, ancienne) {
  const e = p.equipe, cles = new Set([...Object.keys(e), ...Object.keys(ancienne)]); if (![...cles].some(k => e[k] !== ancienne[k])) return 0;
  if (!gout) { const total = q => Object.values(q).reduce((s, x) => s + (x ? p.M.objet(x.objet)?.niveau || 1 : 0), 0); return total(e) - total(ancienne); }
  const S = sortsDe(p), v = new Float64Array(NB), la = valeur(p, S, gout, v); remplacer(p, ancienne); const avant = valeur(p, S, gout, v); remplacer(p, e); return la - avant;
}

// ---------------------------------------------------------------- pour les combats rejoués : le même perso, au même instant, habillé autrement
// `connus` : les objets que l'un des leurs a déjà eus. Rend des paires { a, b } : deux tenues à comparer. `cle` : ce qui les sépare, un objet (son numéro) ou une panoplie (« p60 ») ; null si c'est toute la tenue.
// `favoris` : ce qui semble le mieux aider sa classe ; une fois sur deux, on vérifie l'un d'eux plutôt qu'un autre au hasard.
function paires(p, connus, h, nb, favoris = []) {
  const M = p.M, porte = Object.keys(p.equipe).map(Number), sac = duSac(p), ailleurs = [], l = [], panos = new Map(), tirer = t => t[h.sous(t.length)], neuf = o => { const f = fiche(M, o); return { objet: o, f, x: fabriquer(f, h) }; };
  for (const o of connus) { const f = fiche(M, o); if (f && f.places && f.niveau <= p.niveau && conditionOk(p, f.conditions)) { ailleurs.push(o); if (f.pano > 0) { if (!panos.has(f.pano)) panos.set(f.pano, []); panos.get(f.pano).push(o); } } }
  const ensembles = [...panos].filter(x => x[1].length > 1), pieces = ailleurs.filter(o => favoris.includes(o)), beaux = ensembles.filter(x => favoris.includes('p' + x[0])), parmi = (l, mieux) => tirer(mieux.length && h.sous(2) ? mieux : l), mettrePano = (e, [, objets], n) => { const q = objets.slice(); for (; n > 0 && q.length; n--) { const c = neuf(q.splice(h.sous(q.length), 1)[0]), w = avec(e, c, c.f.places.find(k => !e[k]) ?? c.f.places[0], M); if (w) e = w; } return e; };
  for (let essai = 0; l.length < nb && essai < nb * 4; essai++) {
    const de = h.sous(10);
    if (de < 4) { // une seule pièce : avec, puis la place vide
      let place, a; if (!de && porte.length) { place = tirer(porte); a = p.equipe; }
      else { const c = de < 2 && sac.length ? tirer(sac) : ailleurs.length ? neuf(parmi(ailleurs, pieces)) : null; if (!c) continue; place = tirer(c.f.places); a = avec(p.equipe, c, place, M); if (!a) continue; }
      l.push({ a, b: sans(a, place), cle: a[place].objet });
    } else if (de < 7) { // plusieurs pièces d'une même panoplie, puis aucune
      if (!ensembles.length) continue; const x = parmi(ensembles, beaux), a = mettrePano(p.equipe, x, 2 + h.sous(x[1].length - 1)); let b = a; for (const k in a) if (fiche(M, a[k].objet).pano === x[0]) b = sans(b, k); if (a !== b) l.push({ a, b, cle: 'p' + x[0] });
    } else { // toute une tenue au hasard, contre celle qu'il portait
      const choix = [...sac, ...ailleurs.map(neuf)]; if (!choix.length) continue; let a = p.equipe; for (let i = h.sous(16); i > 0; i--) { const c = tirer(choix), w = avec(a, c, tirer(c.f.places), M); if (w) a = w; } for (const k in a) if (h.sous(4) === 0) a = sans(a, k); if (ensembles.length && h.sous(2)) a = mettrePano(a, tirer(ensembles), 6);
      if (a !== p.equipe) l.push({ a, b: p.equipe, cle: null });
    }
  }
  return l;
}
function habiller(p, equipe) { const q = p.copier(), part = p.pdv / p.pdvMax; q.equipe = { ...equipe }; q._tot = null; q._arme = undefined; q.pdv = Math.max(1, Math.round(part * q.pdvMax)); return q; }
module.exports = { progres, variable, envies, paires, habiller, TRAITS, NB, sortsDe, lireFiche, duSac, avec, sans, remplacer, valeur, meilleure, shabiller };
