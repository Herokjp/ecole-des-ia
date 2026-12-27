'use strict';
// Deux voies : les « solitaires » (ils ne peuvent pas se grouper) et les « libres » (ils peuvent, rien ne les y pousse).
// Un petit monde entier appartient à une seule voie, et chaque voie a son cerveau de voyage. Le monde découvert et le cerveau de combat sont communs.
// Dans chaque voie, une part des persos naît dans les classes qui vont le plus loin, le reste joue les douze classes.
const { ETAPES, PREMIER, rangDe, chezPremier, rang } = require('./etapes.js'), { lotDe, OBJECTIFS } = require('../vie/lots.js');
const VOIES = ['solitaire', 'libre'], MONDES = { solitaire: 8, libre: 16 }; // persos dans un petit monde, pour chaque voie ; 48 doit rester divisible par les deux
const pgcd = (a, b) => (b ? pgcd(b, a % b) : a), BLOC = MONDES.solitaire * MONDES.libre / pgcd(MONDES.solitaire, MONDES.libre); // une voie se donne par blocs de cette taille
const NB_CLASSES = 12, TETE = [0.6, 0.25, 0.15]; // partage entre les trois meilleures classes
const OUBLI = 0.8;      // chaque génération, les anciennes vies comptent un cinquième de moins
const ASSEZ = 30, RECENTES = 8; // vies qu'il faut dans CHAQUE classe, dont tant de récentes, avant de préférer qui que ce soit. Avec peu de persos, une classe peu jouée n'en a jamais 30 récentes : le classement ne doit pas disparaître pour autant
const PRUDENCE = 24;    // une classe est jugée comme si elle avait en plus 24 vies moyennes : un coup de chance ne suffit pas
const PAS = 0.1;        // au plus un perso sur dix change de classe d'une génération à l'autre, sauf quand le joueur change les classes cochées
const TOUTES = Array.from({ length: NB_CLASSES }, (_, i) => i + 1); // `jouent` : les classes cochées, triées. Une classe décochée garde ses comptes tels quels, comme si le temps s'arrêtait pour elle.

const tableau = () => ({ record: null, etapes: ETAPES.map(([cle, nom]) => ({ cle, nom, vies: 0, premier: null, jour: null })), recentes: [], courbes: [], salles: [], donjons: {} /* les autres donjons : { cle: { etapes, salles, record } } */ });
const voieNeuve = () => ({ ...tableau(), exploit: null, classes: {}, histoire: [] });

// ---------------------------------------------------------------- compter les vies : même calcul pour toute l'école et pour chaque voie
// `autres` : les donjons ouverts en plus de celui d'Incarnam, [{ cle, nombre de salles, etapes }] (ecole/zones.js). Ce qu'un perso y a fait : p.donjons[cle].
function atteindre(etapes, notees, x, p, jour) { let neuf = false; etapes.forEach(([, , ok], i) => { if (!ok(x)) return; const e = notees[i]; e.vies++; if (!e.premier && i) { e.premier = p.nom; e.jour = jour; neuf = true; } }); return neuf; }
function compter(T, p, jour, autres = []) {
  if (atteindre(ETAPES, T.etapes, chezPremier(p), p, jour) && T.record) T.record.jour = jour;
  const R = T.record = T.record || { niveau: 1, niveauPar: p.nom, salle: 0, boss: false, temps: null, tempsPar: null, carte: null, jour };
  if (p.niveauMax > R.niveau) { R.niveau = p.niveauMax; R.niveauPar = p.nom; }
  if (p.donjon > R.salle || !R.carte) { R.salle = Math.max(R.salle, p.donjon); R.carte = p.donjon ? `${PREMIER.nom}, salle ${p.donjon}` : 'Incarnam'; R.jour = jour; }
  if (p.boss && (!R.boss || p.tempsBoss < R.temps)) { R.boss = true; R.temps = p.tempsBoss; R.tempsPar = p.nom; }
  T.recentes.push([p.donjon > 0 ? 1 : 0, p.donjon >= PREMIER.salles ? 1 : 0, p.boss ? 1 : 0, p.tempsBoss]); if (T.recentes.length > 500) T.recentes.shift();
  for (const d of autres) { const x = p.donjons && p.donjons[d.cle], t = T.donjons[d.cle]; if (!x) continue; atteindre(d.etapes, t.etapes, x, p, jour); if (!x.entre) continue;
    const r = t.record = t.record || { salle: 0, boss: false, temps: null, tempsPar: null, jour }; if (x.entre > r.salle) { r.salle = x.entre; r.jour = jour; }
    if (x.boss && (!r.boss || x.temps < r.temps)) { if (!r.boss) r.jour = jour; r.boss = true; r.temps = x.temps; r.tempsPar = p.nom; } }
}
// Une place pour chaque autre donjon ; ce qui était déjà compté reste, même si le jeu ajoute ou enlève une étape.
function aligner(T, autres) {
  T.donjons = T.donjons || {};
  for (const d of autres) { const a = T.donjons[d.cle] || {}, avant = new Map((a.etapes || []).map(e => [e.cle, e])); T.donjons[d.cle] = { salles: a.salles || [], record: a.record || null, etapes: d.etapes.map(([cle, nom]) => ({ vies: 0, premier: null, jour: null, ...avant.get(cle), cle, nom })) }; }
}
// Moyennes où chaque classe pèse pareil : changer la répartition des classes ne fait ni monter ni descendre les courbes.
const court = x => (typeof x === 'number' ? Math.round(x * 1e4) / 1e4 : x); // ces nombres partent à la page chaque seconde
function bilan(P, jour, heures, autres = []) {
  const parClasse = new Map(); for (const p of P) { if (!parClasse.has(p.classe)) parClasse.set(p.classe, []); parClasse.get(p.classe).push(p); }
  const somme = (l, f) => l.reduce((a, p) => a + f(p), 0), moy = l => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0), G = [...parClasse.values()], m = f => moy(G.map(l => somme(l, f) / l.length)), oui = f => court(m(p => (f(p) ? 1 : 0))), numeros = n => Array.from({ length: n }, (_, i) => i + 1);
  const donjons = {}; for (const { cle } of autres) if (P.some(p => p.donjons && p.donjons[cle] && p.donjons[cle].entre)) donjons[cle] = { donjon: oui(p => p.donjons[cle].entre), salle: P.reduce((a, p) => Math.max(a, p.donjons[cle].salles), 0), boss: oui(p => p.donjons[cle].boss) };
  return { jour, heures, niveauMoyen: court(m(p => p.niveauFinal)), niveauMax: P.reduce((a, p) => Math.max(a, p.niveauFinal), 1), gagnes: court(moy(G.map(l => [somme(l, p => p.gagnes), somme(l, p => p.combats)]).filter(x => x[1]).map(x => x[0] / x[1]))), points: court(m(p => p.points)),
    donjon: oui(p => p.donjon), salles: numeros(PREMIER.salles).map(k => oui(p => p.salles >= k)), boss: oui(p => p.boss), ...(Object.keys(donjons).length ? { donjons } : {}) };
}
function salles(P, nombre = PREMIER.salles, chez = chezPremier) { // où ils calent : combats livrés seul ou à plusieurs, salle par salle (un combat à plusieurs compte une fois)
  const X = P.map(chez).filter(Boolean); if (chez !== chezPremier && !X.some(x => x.entre)) return [];
  return Array.from({ length: nombre }, (_, i) => i + 1).map(n => {
    const S = { salle: n, monstres: null, vies: 0, reussies: X.filter(x => x.salles >= n).length, seul: { combats: 0, gagnes: 0 }, groupe: { combats: 0, gagnes: 0 } };
    for (const x of X) { let la = false; for (const [k, taille, gagne, nb] of x.dons) if (k === n) { la = true; const c = taille > 1 ? S.groupe : S.seul; c.combats += 1 / taille; c.gagnes += gagne / taille; S.monstres = S.monstres ? [Math.min(S.monstres[0], nb), Math.max(S.monstres[1], nb)] : [nb, nb]; } if (la) S.vies++; }
    for (const c of [S.seul, S.groupe]) { c.combats = Math.round(c.combats); c.gagnes = Math.round(c.gagnes); }
    return S;
  });
}
function clore(T, P, jour, heures, max, plus = {}, autres = []) { // fin de génération
  if (!P.length) return; T.courbes.push({ ...bilan(P, jour, heures, autres), ...plus }); T.salles = salles(P); for (const { cle, nombre } of autres) T.donjons[cle].salles = salles(P, nombre, p => p.donjons && p.donjons[cle]);
  if (T.courbes.length > max) T.courbes = T.courbes.filter((_, i, t) => i % 2 || i > t.length - max / 5);
}
// Le plus bel exploit : le plus loin tout seul (toutes ses salles gagnées seul), ou le plus loin à plusieurs, avec l'équipe.
function exploit(voie, monde, seul, jour) {
  for (const p of monde) for (const [salle, taille, gagne, , qui] of p.dons) {
    if (!gagne || (taille === 1) !== seul || (seul && p.dons.some(d => d[2] && d[1] > 1 && d[0] <= salle))) continue;
    const boss = salle === 4 && p.boss, temps = boss ? p.tempsBoss : null, A = voie.exploit;
    if (A && (A.salle > salle || (A.salle === salle && !(boss && A.temps !== null && temps < A.temps)))) continue;
    voie.exploit = { salle, boss, temps, jour, equipe: qui.map(r => ({ id: monde[r].id, nom: monde[r].nom, classe: monde[r].classe, niveau: monde[r].niveauFinal })) };
  }
}

// ---------------------------------------------------------------- les classes : qui va le plus loin ?
// Une vie se note sur tous les donjons et sur le niveau. Battre un boss vaut 4, fois la force de son lot (vie/lots.js) et le réglage de son curseur, plus un quart au plus pour la vitesse ;
// s'arrêter avant vaut une part, de plus en plus grosse vers la fin. Quatre niveaux valent autant qu'un quart de Milimilou. En groupe, une salle passée compte pour toute l'équipe : un soigneur est jugé sur ce que son équipe réussit.
const NIVEAUX = 4, avancee = (x, nombre) => (x.boss ? 1 : 0.75 * Math.min(1, x.salles / nombre)); // avancée : de 0 à 1, pour comparer les classes donjon par donjon
const terrainsDe = (donjons, objectifs = OBJECTIFS) => donjons.map(({ cle, nombre }) => { const l = lotDe(cle); return { cle, nombre, poids: l ? l.force * (objectifs[l.cle] ?? 10) / 10 : 0 }; }); // [{ cle, nombre de salles, poids }]
const chez = (p, cle) => (cle === PREMIER.cle ? chezPremier(p) : p.donjons && p.donjons[cle]);
function valeur(p, duree, terrains = terrainsDe([{ cle: PREMIER.cle, nombre: PREMIER.salles }])) {
  let v = p.niveauFinal / NIVEAUX; for (const { cle, nombre, poids } of terrains) { const x = chez(p, cle); if (x) v += poids * (x.boss ? 4 + Math.max(0, 1 - x.temps / duree) : 4 * (x.salles / nombre) ** 1.5); } return v;
}
// Par classe : n (vies récentes, les anciennes comptent de moins en moins), somme et niveaux (totaux sur ces vies), lieux : { donjon: { n: vies qui s'y sont battues, a: avancée totale, salles, boss, evite } } récents, battu : victoires depuis toujours.
const classeNeuve = () => ({ n: 0, somme: 0, salles: 0, niveau: null, loin: 0, boss: 0, vies: 0, niveaux: 0, lieux: {} });
function noterClasses(voie, P, duree, terrains, jouent = TOUTES) {
  for (let c = 1; c <= NB_CLASSES; c++) {
    const k = voie.classes[c] = voie.classes[c] || classeNeuve(), l = P.filter(p => p.classe === c);
    if (!jouent.includes(c) && !l.length) continue; k.n *= OUBLI; k.somme *= OUBLI; k.salles *= OUBLI; k.niveaux *= OUBLI; for (const p of l) { k.n++; k.vies++; k.somme += valeur(p, duree, terrains); k.salles += p.salles; k.niveaux += p.niveauFinal; k.loin = Math.max(k.loin, p.donjon || 0); if (p.boss) k.boss++; }
    for (const { cle, nombre } of terrains || []) { const q = k.lieux[cle] = k.lieux[cle] || { n: 0, a: 0, salles: 0, boss: 0, evite: 0, battu: 0 }; for (const x of ['n', 'a', 'salles', 'boss', 'evite']) q[x] *= OUBLI;
      for (const p of l) { const x = chez(p, cle); if (p.freins && p.freins.includes(cle)) q.evite++; if (!x || !x.entre) continue; q.n++; q.a += avancee(x, nombre); q.salles += x.salles; if (x.boss) { q.boss++; q.battu++; } } }
    if (l.length) k.niveau = l.reduce((a, p) => a + p.niveauFinal, 0) / l.length;
  }
  voie.histoire.push(Array.from({ length: NB_CLASSES }, (_, i) => { const k = voie.classes[i + 1]; return k.n ? k.salles / k.n : null; })); if (voie.histoire.length > 10) voie.histoire.shift();
}
// Une sauvegarde d'avant la version 4.2 ne notait que Milimilou : on ajoute ce que valent les niveaux atteints, et les victoires connues. Les autres donjons se rempliront vite.
function reprendreClasses(voie) {
  for (const k of Object.values(voie.classes)) if (!k.lieux) { k.niveaux = k.n * (k.niveau || 1); k.somme += k.niveaux / NIVEAUX; k.lieux = { [PREMIER.cle]: { n: 0, a: 0, salles: 0, boss: 0, evite: 0, battu: k.boss } }; }
}
// Là où une classe réussit le mieux, comparée aux douze : une classe faible partout a quand même un terrain où elle l'est le moins. Prudent quand elle a peu de vies. Rien tant qu'il est trop tôt.
const UTILE = 0.02; // avancée moyenne d'une vie en dessous de laquelle un donjon n'est encore réussi par personne
function meilleurs(voie, terrains) {
  const K = Object.entries(voie.classes).map(([c, k]) => [+c, k]).filter(([, k]) => connue(k)), r = {}; if (K.length < NB_CLASSES) return r;
  const juger = (type, f) => { const moyenne = K.reduce((a, [, k]) => a + f(k) / k.n, 0) / K.length; if (type.type === 'donjon' && moyenne < UTILE) return; for (const [c, k] of K) { const e = (f(k) - k.n * moyenne) / (k.n + PRUDENCE) / moyenne; if (!r[c] || e > r[c].e) r[c] = { e, ...type }; } };
  juger({ type: 'niveau' }, k => k.niveaux); for (const { cle } of terrains) juger({ type: 'donjon', cle }, k => (k.lieux[cle] ? k.lieux[cle].a : 0)); return r;
}
const connue = k => k.vies >= ASSEZ && k.n >= RECENTES;
// Les classes de tête, ou null tant qu'il n'y a pas assez de vies pour le dire.
function classement(voie, jouent = TOUTES) {
  if (jouent.length <= TETE.length) return null; // trois classes cochées ou moins : à parts égales
  const l = Object.entries(voie.classes).filter(([c]) => jouent.includes(+c)); if (l.length < jouent.length || !l.every(([, k]) => connue(k))) return null;
  const moyenne = l.reduce((a, [, k]) => a + k.somme, 0) / l.reduce((a, [, k]) => a + k.n, 0);
  return l.map(([c, k]) => [+c, (k.somme + PRUDENCE * moyenne) / (k.n + PRUDENCE)]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(x => x[0]);
}
function objectifClasses(n, tete, part, jouent = TOUTES) { // combien de persos par classe ; index 0 = classe 1. Une classe décochée : aucun
  const joue = TOUTES.map(c => jouent.includes(c)), p = tete ? part : 0, v = joue.map(x => (x ? (1 - p) * n / jouent.length : 0)); if (tete) TETE.forEach((t, i) => { v[tete[i] - 1] += p * n * t; });
  const min = n >= jouent.length ? 1 : 0, r = v.map((x, i) => Math.max(joue[i] ? min : 0, Math.floor(x))), ordre = v.map((x, i) => [x - Math.floor(x), i]).filter(x => joue[x[1]]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  let reste = n - r.reduce((a, b) => a + b, 0); for (let i = 0; reste > 0; i++, reste--) r[ordre[i % ordre.length][1]]++;
  while (reste < 0) { r[r.indexOf(Math.max(...r))]--; reste++; } return r;
}
function changerClasses(persos, voie, part, h, jouent = TOUTES, vite = false) { // à la naissance ; doucement, ou d'un coup (vite) quand les classes cochées viennent de changer
  const but = objectifClasses(persos.length, classement(voie, jouent), part, jouent), compte = Array(NB_CLASSES).fill(0); for (const p of persos) compte[p.classe - 1]++;
  const melange = persos.slice(); for (let i = melange.length - 1; i > 0; i--) { const j = h.sous(i + 1); [melange[i], melange[j]] = [melange[j], melange[i]]; }
  let reste = vite ? persos.length : Math.max(2, Math.ceil(PAS * persos.length));
  for (const p of melange) { if (!reste) break; if (compte[p.classe - 1] <= but[p.classe - 1]) continue;
    let vers = 0; for (let c = 1; c < NB_CLASSES; c++) if (but[c] - compte[c] > but[vers] - compte[vers]) vers = c; if (but[vers] <= compte[vers]) break;
    compte[p.classe - 1]--; p.classe = vers + 1; compte[vers]++; reste--; }
}
// Donne à chaque perso sa voie, par petits mondes entiers. `solitaires` : part de 0 à 100.
function placer(persos, solitaires) {
  const t = Math.floor(persos.length / BLOC), s = Math.round(t * solitaires / 100);
  for (let b = 0; b < t; b++) { const v = Math.floor((b + 1) * s / t) > Math.floor(b * s / t) ? 'solitaire' : 'libre'; for (let i = b * BLOC; i < (b + 1) * BLOC; i++) persos[i].voie = v; }
}
function tableauClasses(voie, persos, donjons = [], jouent = TOUTES) { // donjons : les ouverts, [{ cle, nom, boss, nombre }]
  const tete = classement(voie, jouent), avant = voie.histoire.length > 5 ? voie.histoire[voie.histoire.length - 6] : null, M = meilleurs(voie, donjons);
  return Array.from({ length: NB_CLASSES }, (_, i) => { const k = voie.classes[i + 1], m = M[i + 1], n = k ? k.n : 0; return { classe: i + 1, persos: persos.filter(p => p.classe === i + 1).length, vies: k ? k.vies : 0, niveauMoyen: k ? k.niveau : null, salle: k ? k.loin : 0, boss: k ? k.boss : 0, sallesMoyenne: n ? court(k.salles / n) : null, avant: avant && jouent.includes(i + 1) ? court(avant[i]) : null, joue: jouent.includes(i + 1), tete: tete && tete.indexOf(i + 1) < 3 ? tete.indexOf(i + 1) + 1 : null,
    note: n ? court(k.somme / n) : null, meilleur: !m ? null : m.type === 'niveau' ? { type: 'niveau' } : { type: 'donjon', cle: m.cle, nom: donjons.find(d => d.cle === m.cle).nom },
    terrains: donjons.map(d => { const q = k && k.lieux && k.lieux[d.cle], la = q && q.n > 0.3; return { cle: d.cle, nom: d.nom, boss: d.boss, nombre: d.nombre, entres: n ? court(q ? q.n / n : 0) : null, salles: la ? court(q.salles / q.n) : null, victoires: la ? court(q.boss / q.n) : null, battu: q ? q.battu : 0, evite: jouent.includes(i + 1) && !!q && n > 0 && q.evite / n > 1 / 4 }; }) }; });
}
module.exports = { TOUTES, VOIES, MONDES, BLOC, tableau, voieNeuve, aligner, court, valeur, terrainsDe, reprendreClasses, meilleurs, compter, clore, exploit, noterClasses, classement, objectifClasses, changerClasses, placer, tableauClasses, rang, rangDe };
