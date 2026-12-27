'use strict';
// Les objectifs à points : ce que chaque source peut rapporter, le lot de chaque donjon, le départ d'Incarnam, et le contrôle des comptes.
// Les persos ne lisent rien de tout ça : ils découvrent ce qui paie en vivant, comme pour le reste.
const { DONJONS } = require('./photo.js');

// Chaque source est une suite qui diminue (base * baisse^rang) : même répétée sans fin, elle ne peut pas dépasser base / (1 - baisse).
const SUITES = {
  carte: { objectif: 'nouveaute', base: 6, baisse: 0.98 }, monstre: { objectif: 'nouveaute', base: 6, baisse: 0.95 }, objet: { objectif: 'nouveaute', base: 3, baisse: 0.95 },
  pnj: { objectif: 'nouveaute', base: 4, baisse: 0.95 }, reponse: { objectif: 'nouveaute', base: 2, baisse: 0.97 },
  niveau: { objectif: 'niveau', base: 15, baisse: 0.96 }, combat: { objectif: 'combat', base: 5, baisse: 0.97 }, vie: { objectif: 'vie', base: 3, baisse: 0.97 },
};
// Le monde va plus loin qu'Incarnam : la centième carte ou la quarantième espèce doit encore payer. Chaque nouveauté garde donc un prix plancher, pour les `nombre` premières
// (à peu près ce que le monde contient : 759 cartes, 139 espèces, 140 PNJ), ce qui laisse un total fini. `premier` : ce que toute l'école n'avait jamais eu, en plus.
const SUITES_LARGE = { ...SUITES,
  carte: { ...SUITES.carte, plancher: 0.5, nombre: 760 }, monstre: { ...SUITES.monstre, plancher: 2, nombre: 140 }, objet: { ...SUITES.objet, plancher: 1, nombre: 200 }, pnj: { ...SUITES.pnj, plancher: 1.5, nombre: 140 },
  premier: { objectif: 'nouveaute', base: 6, baisse: 0.98 },
};
const prix = (s, rang) => { const x = s.base * s.baisse ** rang; return s.plancher && rang < s.nombre && x < s.plancher ? s.plancher : x; };
const totalSuite = s => { if (!s.plancher) return s.base / (1 - s.baisse); let t = 0; for (let i = 0; i < s.nombre; i++) t += prix(s, i); return t + s.base * s.baisse ** s.nombre / (1 - s.baisse); }; // tout ce qu'elle peut payer
const suitesDe = regions => (new Set(regions).size > 1 ? SUITES_LARGE : SUITES);

// Un lot par donjon, payé une fois par vie. FORCE : combien de fois celui du Milimilou, au même réglage du curseur. Mesurée, pas devinée : voir essais/force-donjons.js.
// Un donjon de plus dans les données = une ligne de plus ici.
const FORCE = { incarnam: 1, champs: 1.5, bouftous: 2.5, ensable: 3, larves: 3.5 };
const LOTS = DONJONS.filter(d => FORCE[d.cle]).map(d => ({ cle: d.cle === 'incarnam' ? 'boss' : d.cle /* nom du curseur, ne doit plus changer */, donjon: d.cle, force: FORCE[d.cle], boss: d.boss }));
const VITESSE = 1 / 4;  // bonus de vitesse au curseur 5 : au plus le quart du lot
// Quitter Incarnam : au plus un vingt-quatrième du lot de Milimilou quand les deux curseurs sont à leur valeur de départ. Rien au niveau 1, tout à partir du niveau 10.
const DEPART = { part: 1 / 12, niveau: 10 };
const OBJECTIFS = { niveau: 5, nouveaute: 5, combat: 5, boss: 10, vitesse: 5, vie: 3, ...Object.fromEntries(LOTS.filter(l => l.cle !== 'boss').map(l => [l.cle, 10])), depart: 5 };
const lotDe = donjon => LOTS.find(l => l.donjon === donjon) || null;
const poids = (o, nom) => Math.max(0, Math.min(10, o[nom] ?? OBJECTIFS[nom] ?? 0)) / 5;

// Le plus que chaque source puisse rapporter dans une vie. Une région fermée ne rapporte rien ; Incarnam seul : exactement comme avant la version 4.
function bareme(objectifs = OBJECTIFS, regions = ['incarnam']) {
  const max = {}, vitesses = {}, ouvertes = new Set(regions); let total = 0, plein = 0;
  for (const [n, s] of Object.entries(suitesDe(regions))) { const t = totalSuite(s); plein += t; total += (max[n] = s.plancher ? poids(objectifs, s.objectif) * t : poids(objectifs, s.objectif) * s.base / (1 - s.baisse)); } // même ordre de calcul qu'en version 3, au bit près
  const G = Math.max(total, plein); max.vitesse = 0; // monter les autres curseurs monte aussi les lots : un boss à 10 vaut toujours plus que tout le reste
  for (const l of LOTS) { const la = ouvertes.has(l.donjon); max[l.cle] = la ? l.force * poids(objectifs, l.cle) * G : 0; vitesses[l.cle] = la ? poids(objectifs, 'vitesse') * max[l.cle] * VITESSE : 0; max.vitesse += vitesses[l.cle]; }
  max.depart = ouvertes.size > 1 && ouvertes.has('incarnam') ? poids(objectifs, 'depart') * G * DEPART.part : 0;
  return { max, vitesses, sansBoss: total };
}
const pointsDepart = (B, niveau) => B.max.depart * Math.max(0, Math.min(1, (niveau - 1) / (DEPART.niveau - 1)));
// Le chrono part à la naissance et repart de zéro à chaque boss payé : enchaîner plusieurs donjons n'est donc jamais puni.
const pointsVitesse = (B, cle, chrono, duree) => (B.vitesses[cle] || 0) * Math.max(0, Math.min(1, 1 - chrono / duree));

// ---------------------------------------------------------------- garde-fous : les comptes d'une vie finie, refaits à part
// -> liste de { cle, phrase, raison } ; vide si tout est normal. `p` : ce que rend vivre() ; B : le barème de sa journée ; duree : d'une vie, en secondes ; salles : { donjon: nombre de salles }.
function louche(p, B, duree, salles = {}, raccourcis = []) {
  const l = [], D = p.donjons || {}, recu = p.detailPoints || {}, trop = (cle, phrase, raison) => l.push({ cle, phrase: `${p.nom} ${phrase}`, raison }), plus = (a, b) => !(a <= 1.02 * b + 1e-6);
  const somme = Object.values(recu).reduce((a, b) => a + b, 0), faille = 'Sûrement une faille dans les récompenses.';
  if (plus(p.points, Object.values(B.max).reduce((a, b) => a + b, 0))) trop('points', 'a gagné plus de points que possible', 'Total au-dessus du maximum prévu : sûrement une faille dans les récompenses.');
  if (!(Math.abs(somme - p.points) <= 1e-6 * Math.max(1, somme))) trop('compte', 'a un total de points qui ne correspond pas à ses gains', faille);
  const bornes = Object.entries(recu).filter(([s, v]) => v < 0 || plus(v, B.max[s] ?? 0)).map(x => x[0]); if (bornes.length) trop('points-' + bornes[0], `a gagné plus de points que possible (${bornes.join(', ')})`, faille);
  let vitesse = 0;
  for (const { cle, donjon, boss } of LOTS) { const x = D[donjon], paye = !!(x && x.paye);
    if (paye) vitesse += pointsVitesse(B, cle, Math.max(0, x.chrono), duree);
    if (recu[cle] > 0 && !(paye && x.boss)) trop('lot-' + donjon, `a touché le lot d’un donjon sans battre son boss (${boss})`, 'Un lot ne se gagne qu’en battant le boss.');
    else if (paye && salles[donjon] && !raccourcis.includes(donjon) && x.gagnees !== (2 << salles[donjon]) - 2) trop('salles-' + donjon, `a touché le lot du boss (${boss}) avec des salles manquantes`, faille);
    if (x && x.raccourci) trop('raccourci-' + donjon, `a battu le boss (${boss}) sans avoir gagné toutes les salles d’avant`, 'Un donjon se fait salle par salle : ça ressemble à un raccourci. Le lot n’a pas été payé.'); }
  if (plus(recu.vitesse || 0, vitesse)) trop('vitesse', 'a touché un bonus de vitesse trop grand', 'Le bonus ne se gagne qu’après une victoire contre un boss, selon le temps mis.');
  if (plus(recu.depart || 0, p.niveauDepart ? pointsDepart(B, p.niveauDepart) : 0)) trop('depart', 'a touché trop de points pour avoir quitté Incarnam', 'Le départ n’est payé qu’une fois, selon le niveau.');
  return l;
}

// ---------------------------------------------------------------- une sauvegarde d'avant : ses réglages restent, les nouveaux objectifs prennent leur valeur de départ
// Un préréglage choisi reste choisi (avec ses nouveaux curseurs) ; réglé à la main, les nouveaux boss prennent le réglage de Milimilou.
function reprendreObjectifs(o, prereglage) {
  const bon = v => Number.isInteger(v) && v >= 0 && v <= 10, r = {}, milimilou = o && bon(o.boss) ? o.boss : null;
  for (const k of Object.keys(OBJECTIFS)) r[k] = o && bon(o[k]) ? o[k] : prereglage && bon(prereglage.valeurs[k]) ? prereglage.valeurs[k] : LOTS.some(l => l.cle === k) ? milimilou ?? OBJECTIFS[k] : OBJECTIFS[k];
  return r;
}

// Pour le tableau de bord : les curseurs, avec ce que chacun peut rapporter au réglage actuel.
function curseurs(objectifs, regions) {
  const B = bareme(objectifs, regions), S = suitesDe(regions), somme = o => Object.entries(S).reduce((t, [n, s]) => t + (s.objectif === o ? B.max[n] : 0), 0), a = Math.round, ouvertes = new Set(regions);
  return [...['niveau', 'nouveaute', 'combat', 'vie'].map(cle => ({ cle, max: a(somme(cle)), ouvert: true })), ...LOTS.map(l => ({ cle: l.cle, donjon: l.donjon, boss: l.boss, force: l.force, max: a(B.max[l.cle]), vitesse: a(B.vitesses[l.cle]), ouvert: ouvertes.has(l.donjon) })),
    { cle: 'vitesse', max: a(B.max.vitesse), ouvert: true }, { cle: 'depart', max: a(B.max.depart), niveau: DEPART.niveau, ouvert: ouvertes.size > 1 && ouvertes.has('incarnam') }];
}
module.exports = { SUITES, SUITES_LARGE, suitesDe, prix, OBJECTIFS, LOTS, DEPART, VITESSE, lotDe, poids, bareme, pointsDepart, pointsVitesse, louche, reprendreObjectifs, curseurs };
