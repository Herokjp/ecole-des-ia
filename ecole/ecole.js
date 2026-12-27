'use strict';
// L'école : fait vivre toute la population jour après jour, mélange les idées qui marchent, mesure les progrès et tient le tableau de bord à jour.
//  - Une « journée » : chaque perso naît à Incarnam au niveau 1 et vit une vie entière (temps de jeu simulé), là où la zone choisie le laisse aller.
//  - Chacun a son idée à lui : une petite variation du cerveau commun. À la fin, les idées de ceux qui ont eu le plus de points sont mélangées
//    au cerveau commun (stratégie d'évolution) : c'est la façon dont ils se passent ce qui marche.
//  - Pour les combats, ils rejouent ensuite ceux qu'ils ont vraiment vécus, chacun avec son idée, et gardent ce qui gagne.
const zlib = require('zlib'), fs = require('fs'), v8 = require('v8'), os = require('os'), path = require('path'), { createHash } = require('crypto');
const { creerOuvriers, partager } = require('../outils/ouvriers.js'), { sauver, lire, mettreAPart } = require('../outils/sauvegarde.js');
const { SECONDES_VIE, GENERATION_MAX, PERSOS_MAX } = require('../outils/puissance.js'), { creerServeur } = require('../tableau/serveur.js'), { creerMissions, limiter } = require('./missions.js'), { Hasard } = require('../moteur/hasard.js'), { Savoir } = require('../vie/savoir.js');
const { OBJECTIFS, LOTS, bareme, louche, reprendreObjectifs, curseurs } = require('../vie/lots.js'), V = require('../vie/cerveau-voyage.js'), C = require('../cerveau/combat.js'), { NOMS: CLASSES, SORTS } = require('../moteur/repere/classes.js');
const { idee } = require('./idee.js'), { PLACES_DU_TYPE } = require('../monde/personnage.js'), { ETAPES, etapesDe, rang } = require('./etapes.js'), { A_FERMER, REGIONS, OU, ZONES, ZONE, SANS, LOIN, ENTIER, sansDepart, HEURES_ZONE, DEPART, ouvrir, estDepart, lireDonjons } = require('./zones.js'), Y = require('./voies.js'), PL = require('./plans.js'), TN = require('./tenues.js'), VQ = require('./vainqueurs.js'), ST = require('./statistiques.js');

const voulu = e => e.code === 'FERME' || e.code === 'ABANDON'; // arrêt demandé : pas une panne
const PAQUET = 12; // numéro de la version livrée : s'il change, les sauvegardes d'avant sont d'abord copiées à part
const VERSION = 1, CONTROLE = 400;
const HEURES = [3, 6, 12, 24, 48, 72]; // durées de vie proposées, en heures de jeu. Pas de « jamais » : ils apprennent en comparant des vies finies.
const DECISIONS_HEURE = Object.fromEntries(Object.keys(ZONES).map(z => [z, 4000 / 6])); // décisions permises par heure de jeu : assez pour ne jamais couper une vie normale
const FORCE_C = 0.08, FORCE_V = 0.15, PAS_C = 0.04, PAS_K = 0.02, PAS_V = 0.05; // taille des idées et vitesse d'apprentissage (combat, partie de chaque classe en combat, voyage)
const CLASSES_NUM = Object.keys(CLASSES).map(Number);
const LOT = 24, COMBATS_GARDES = 4000, COMBATS_SAUVES = 1200, PAR_TACHE = 4;
const PART_PLANS = 0.25, LOT_PLANS = 24, ENTRAINEMENT = 60; // part de l'entraînement qui sert à comparer les plans, combats par comparaison ; entraînement d'une génération, en secondes, au plus
const PART_TENUES = 0.12, LOT_TENUES = 24; // part de l'entraînement qui sert à comparer des tenues, combats regardés par comparaison
const RAPPEL = 0.3, SOUVENIRS = 40; // quand toutes les classes ne jouent pas : part de l'entraînement qui rejoue de vieux combats des absentes, pour que la partie commune du cerveau ne les oublie pas (mesuré) ; combats gardés pour chacune, au plus
const RESERVE = 5; // un combat vécu sur cinq ne sert jamais à s'entraîner : seulement à vérifier les progrès
const lots = n => Object.fromEntries(LOTS.filter(l => l.cle !== 'boss').map(l => [l.cle, n])); // le même réglage pour tous les boss après le Milimilou
const PREREGLAGES = [
  { id: 'boss', nom: 'Battre les boss vite', aide: 'Un gros lot par donjon, plus gros quand le boss est plus dur, avec un bonus de vitesse.', valeurs: { niveau: 5, nouveaute: 5, combat: 5, boss: 10, vitesse: 5, vie: 3, ...lots(10), depart: 5 } },
  { id: 'explorer', nom: 'Explorer', aide: 'Voir du nouveau rapporte plus : cartes, monstres, objets, PNJ.', valeurs: { niveau: 3, nouveaute: 10, combat: 3, boss: 8, vitesse: 0, vie: 3, ...lots(8), depart: 10 } },
  { id: 'costaud', nom: 'Devenir costaud', aide: 'Monter de niveau et gagner ses combats sans perdre de vie.', valeurs: { niveau: 10, nouveaute: 3, combat: 8, boss: 8, vitesse: 0, vie: 8, ...lots(8), depart: 3 } },
];
const presentes = x => x[5] || (x[5] = [...new Set(JSON.parse(x[1]).persos.map(p => p.classe))]); // les classes d'un combat gardé, lues une fois
const pareilles = (a, b) => a.join() === b.join(); // deux listes de classes cochées
const pareil = (p, o) => Object.keys(p.valeurs).every(k => p.valeurs[k] === o[k]); // ce préréglage est-il exactement celui-là ?
function taillesDesMondes() { const { solitaire: a, libre: b } = Y.MONDES; return a === b ? String(b) : `${a} (solitaires) ou ${b} (libres)`; }
const PAS_SIMULE = ['Écart voulu : rien ne pèse, pour l’instant. Dans le vrai jeu, un sac trop lourd empêche de marcher.', 'Écart voulu : les monstres des salles de donjon reviennent 30 secondes après un combat. Dans le code de ton serveur, ils ne reviennent qu’au redémarrage.',
  'Écart voulu : les clefs des donjons des Champs, Ensablé et des Bouftous tombent avec les chances de l’ancienne table du jeu (1 à 1,6 % par monstre). Une mise à jour les avait fait disparaître du jeu de base.',
  'Les donjons des Craqueleurs et des Rats, bien trop hauts, et tout ce qui est plus loin que les zones collées à Astrub (Amakna, Cania, Bonta, Pandala…).',
  'La fabrication (ateliers, forgemagie), les trocs avec les PNJ, les échanges entre joueurs, les hôtels de vente et la banque.', 'Les groupes de monstres ne se promènent pas sur les cartes.', 'Les défis et les étoiles de combat, les familiers et les montures.',
  'Quelques sorts de très haut niveau (90 et plus), et les bonus de sorts des panoplies de classe.', 'Les autres joueurs : chaque petit monde ne contient que ' + taillesDesMondes() + ' persos.', 'Les modules ajoutés au serveur (expérience multipliée, trousseau de clefs, donjons courts, dégâts de zone réduits au loin…) sont coupés : c’est le jeu de base.', 'La vitesse de marche n’est pas dans le code du jeu : elle vient des mesures de l’IA actuelle.'];
const REGLES = ['Le simulateur refuse tout coup que le vrai serveur refuserait.', 'La réussite est comptée sur le résultat réel (combat gagné, salle passée, boss battu), à part des points.', 'Une nouveauté ne paie qu’une fois par vie, et de moins en moins. Un boss aussi : une fois par vie.',
  'Dépenser bien plus de PA que reçus ne rapporte rien tant que tu ne l’as pas accepté.', 'Le lot d’un donjon demande d’avoir gagné toutes ses salles dans la même vie.', 'Quitter Incarnam ne paie qu’une fois, selon le niveau ; y revenir ne repaie que la différence.', 'Les comptes de chaque vie sont refaits à part : une vie aux points impossibles ne sert pas à apprendre.', 'Un progrès trop beau d’un coup est mis de côté : il n’est pas partagé avant ton avis.', 'Les combats de contrôle ne servent jamais à apprendre.'];

const classesDuCombat = c => { const r = {}; for (const p of c.persos) if (p.niveau > 3) r[p.classe] = Math.max(r[p.classe] || 0, p.niveau); return r; }; // classe -> niveau ; avant le niveau 4, un plan ne change presque rien
// Noms inventés, toujours les mêmes pour le même numéro.
function nommer(n) { const a = ['Ka', 'Lo', 'Mi', 'Ra', 'Ty', 'Bel', 'Do', 'Zé', 'Na', 'Fi', 'Gor', 'Su', 'El', 'Vi', 'Pa', 'Oru', 'Ju', 'Ma'], b = ['ri', 'na', 'do', 'mi', 'ka', 'lou', 'sha', 've', 'to', 'ra', 'li', 'zu', 'pe', 'no'], c = ['', 'n', 's', 'ël', 'ko', 'ria', 'mir', 'th', 'dan', 'x']; const k = (n * 1117) % (a.length * b.length * c.length); return a[k % a.length] + b[Math.floor(k / a.length) % b.length] + c[Math.floor(k / a.length / b.length) % c.length]; }

// Les courbes envoyées à la page chaque seconde : les 100 dernières générations en entier, et les plus vieilles de loin en loin. Tout reste dans la sauvegarde.
function alleger(l, max) { if (l.length <= max) return l; const vieilles = l.length - 100, pas = Math.ceil(vieilles / (max - 100)); return l.filter((_, i) => i >= vieilles || i % pas === 0); }

const USURE = 0.98, PROPRES = { de: V.P_CLASSE, taille: V.CACHES };
// Le mélange des idées : on pousse le cerveau commun vers les idées des mieux classés, loin de celles des derniers (pas réglé façon « Adam »).
class Melange {
  constructor(W, pas) { this.W = W; this.pas = pas; this.m = new Float32Array(W.length); this.v = new Float32Array(W.length); this.t = 0; }
  // `propres` : { de, taille } : à partir du poids `de`, un bloc de `taille` poids par classe. Seuls les persos d'une classe disent si ses poids à elle étaient bons : pour les autres, ils n'ont servi à rien.
  avancer(notes, force, propres = null) { // notes : [[valeur, numéro de l'idée, signe, classe]]
    const n = this.W.length, G = new Float32Array(n), l = notes.filter(x => Number.isFinite(x[0])).sort((a, b) => a[0] - b[0]), parIdee = new Map(), parClasse = []; if (l.length < 2 || l[0][0] === l[l.length - 1][0]) return;
    for (let i = 0, j; i < l.length; i = j) { for (j = i + 1; j < l.length && l[j][0] === l[i][0];) j++; // à égalité, même rang
      const u = (i + j - 1) / 2 / (l.length - 1) - 0.5; for (let k = i; k < j; k++) { parIdee.set(l[k][1], (parIdee.get(l[k][1]) || 0) + l[k][2] * u); if (propres && u) parClasse.push([l[k][1], l[k][2] * u, propres.de + (l[k][3] - 1) * propres.taille]); } }
    for (const [num, u] of parIdee) if (u) { const e = idee(num, n), fin = propres ? propres.de : n; for (let k = 0; k < fin; k++) G[k] += u * e[k]; for (const [m, v, de] of parClasse) if (m === num) for (let k = de; k < de + propres.taille; k++) G[k] += v * e[k]; }
    const t = ++this.t, W = Float32Array.from(this.W);
    const absent = k => propres && propres.jouent && k >= propres.de && !propres.jouent.includes(1 + Math.floor((k - propres.de) / propres.taille)); // les poids d'une classe décochée ne bougent plus
    for (let k = 0; k < n; k++) { if (absent(k)) continue; const q = G[k] / l.length / force; this.m[k] = 0.9 * this.m[k] + 0.1 * q; this.v[k] = 0.99 * this.v[k] + 0.01 * q * q; W[k] += this.pas * (this.m[k] / (1 - 0.9 ** t)) / (Math.sqrt(this.v[k] / (1 - 0.99 ** t)) + 1e-8); }
    if (propres) for (let k = propres.de; k < n; k++) if (!absent(k)) W[k] *= USURE; // une habitude de classe qui ne paie pas s'efface
    this.W = W;
  }
  remplacer(W) { this.W = Float32Array.from(W); this.m.fill(0); } // repartir d'autres poids, sans l'élan pris avant
  versJSON() { return { W: this.W, m: this.m, v: this.v, t: this.t, pas: this.pas }; }
  static agrandir(j, f) { return j && j.W ? { ...j, W: f(j.W), m: f(j.m), v: f(j.v) } : j; } // un cerveau d'avant : les poids ajoutés depuis sont à zéro
  static depuisJSON(j) { const x = new this(j.W, j.pas); x.m = j.m; x.v = j.v; x.t = j.t; return x; }
}

// Le cerveau de combat : la partie commune apprend de tous les combats rejoués, la partie d'une classe seulement de ceux où elle jouait. Les mêmes combats servent aux deux : rien de plus à calculer.
class MelangeCombat extends Melange {
  constructor(W, pas) { super(W, pas); this.tp = []; } // tp : pas faits par la partie de chaque classe
  apprendre(notes, parClasse, force, pasClasse) { // notes : comme avancer ; parClasse[c - 1] : les notes de la classe c, ou null (dans aucun de ces combats)
    const vues = new Map(); this.W = Float32Array.from(this.W); this.pousser(notes, force, 0, C.NB_COMMUN, this.pas, () => ++this.t, vues);
    parClasse.forEach((l, i) => { if (l) this.pousser(l, force, C.debutPropre(i + 1), C.debutPropre(i + 2), pasClasse, () => (this.tp[i] = (this.tp[i] || 0) + 1), vues); });
  }
  pousser(notes, force, de, a, pas, compter, vues) { // comme Melange.avancer, pour les poids de `de` à `a` seulement ; vues : idées déjà refaites
    const { W, m, v } = this, l = notes.slice().sort((x, y) => x[0] - y[0]), nb = l.length, parIdee = new Map(), G = new Float32Array(W.length); if (nb < 2 || l[0][0] === l[nb - 1][0]) return;
    for (let i = 0, j; i < nb; i = j) { for (j = i + 1; j < nb && l[j][0] === l[i][0];) j++; const u = (i + j - 1) / 2 / (nb - 1) - 0.5; for (let k = i; k < j; k++) parIdee.set(l[k][1], (parIdee.get(l[k][1]) || 0) + l[k][2] * u); } // à égalité, même rang
    for (const [num, u] of parIdee) if (u) { let e = vues.get(num); if (!e) vues.set(num, e = idee(num, W.length)); for (let k = de; k < a; k++) G[k] += u * e[k]; }
    const t = compter(); for (let k = de; k < a; k++) { const q = G[k] / nb / force; m[k] = 0.9 * m[k] + 0.1 * q; v[k] = 0.99 * v[k] + 0.01 * q * q; W[k] += pas * (m[k] / (1 - 0.9 ** t)) / (Math.sqrt(v[k] / (1 - 0.99 ** t)) + 1e-8); }
  }
  versJSON() { return { ...super.versJSON(), tp: this.tp }; }
  static depuisJSON(j) { const x = super.depuisJSON(j); x.tp = j.tp || []; return x; }
}

// Ce qui identifie les données et les règles lues : si ça change, les vieux combats et l'examen de contrôle ne sont plus comparables.
function signer(fichiers) {
  const h = createHash('sha256'), racine = path.join(__dirname, '..'), codes = ['moteur', 'moteur/repere', 'monde'].flatMap(d => fs.readdirSync(path.join(racine, d)).filter(n => n.endsWith('.js')).sort().map(n => path.join(racine, d, n)));
  const sansEffet = /^ *niveauPour\(.*\r?\n/m; // ajouté en 4.1 pour les plans, ne change aucune règle : les combats et l'examen de la version 4 restent comparables
  for (const f of [fichiers.jeu, fichiers.monde, ...codes, path.join(__dirname, 'controle.js')]) h.update(/personnage\.js$/.test(f) ? fs.readFileSync(f, 'utf8').replace(sansEffet, '') : fs.readFileSync(f));
  return h.digest('hex');
}

const lireJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

async function demarrer({ fichiers, sauvegardes, mesure, choisir, reglage, dire = () => {}, quitter = () => {}, port, graine, reglages: R0 = {} }) {
  const { duree = null, decisions = null, controle: nbControle = CONTROLE, entrainement = ENTRAINEMENT } = R0; // seulement pour les essais : tout en plus petit
  const garde = lire(sauvegardes, { nom: 'ecole' }), S = garde && garde.objet && garde.version === VERSION ? garde.objet : null, signature = signer(fichiers), { plan, donjons, sortsNoms, objetsNoms, panos } = lirePlan(fichiers), autres = donjons.filter(d => !estDepart(d.cle));
  if (garde) for (const a of garde.abimees) dire(`Sauvegarde abîmée laissée de côté : ${a.fichier} (${a.raison}).`);
  if (garde && garde.objet && !S) dire('Sauvegarde d’une autre version, gardée à part : ' + mettreAPart(sauvegardes, { nom: 'ecole', suffixe: '.version-' + garde.version }).join(', ') + '. L’école repart de zéro.');
  if (S && S.paquet !== PAQUET) { // première ouverture avec une nouvelle version : copie telle quelle, avant toute écriture
    const copie = `avant-mise-a-jour-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}`;
    try { fs.mkdirSync(path.join(sauvegardes, copie), { recursive: true }); for (const f of fs.readdirSync(sauvegardes)) if (/^ecole(-\d)?\.(sauve|tmp)$/.test(f)) fs.copyFileSync(path.join(sauvegardes, f), path.join(sauvegardes, copie, f)); }
    catch (e) { throw new Error('La copie de sécurité avant mise à jour a échoué, rien n’a été changé : ' + e.message); }
    dire(`Nouvelle version : tes enregistrements d’avant sont copiés dans sauvegardes/${copie}.`);
  }
  if (S) {
    if (S.jour && !S.courbes.some(c => c.jour === S.jour)) S.jour--; // arrêtée au milieu d'une journée : on refait cette journée-là
    dire(`Reprise après la journée ${S.jour}.`);
    if (S.donnees !== signature) { if (S.donnees) dire('Le jeu ou le simulateur a changé : ils gardent ce qu’ils ont appris, mais l’examen de contrôle repart à zéro.'); S.bassin = []; S.ia = null; S.ecole = []; }
  }
  const h = new Hasard(S ? S.graine : graine ?? (Date.now() & 0x7fffffff)), tirer = () => 1 + h.sous(0x7ffffff0);
  let choix = choisir ? choisir(mesure, reglage || (S && S.reglage) || 'normal') : { ouvriers: 1, persos: 96, raison: '', reglage: 'normal' };
  const neuf = () => ({ jour: 0, secondes: 0, vies: 0, combats: 0, ...Y.tableau(), voies: { solitaire: Y.voieNeuve(), libre: Y.voieNeuve() }, ecole: [], decouvertes: [], fil: [],
    souvenirs: [], misesDeCote: 0, refus: 0, accepteExces: false, accepteRaccourcis: [], persos: [], attente: null, candidat: null, excesVu: false, meilleures: {}, morts: {}, remises: [], regions: {}, vainqueurs: VQ.neuf(), plans: PL.neuf(h, E ? E.plans.neufs : PL.NEUFS), tenues: TN.neuf(), stats: ST.neuf() });
  let E = null; E = S || { ...neuf(), ia: null, numero: 0, objectifs: { ...OBJECTIFS }, prereglage: 'boss', solitaires: 50, specialiser: 50, zone: ZONE, heures: HEURES_ZONE[ZONE], heuresAuto: true };
  const sansPlans = !E.plans; E.plans = PL.reprendre(E.plans, h); const sansTenues = !E.tenues; E.tenues = TN.reprendre(E.tenues); E.stats = ST.reprendre(E.stats); E.effectif = E.effectif || null; E.allure = E.allure || null; // effectif : nombre de persos choisi par le joueur (null : automatique) ; allure : temps mesuré d'une génération
  E.souvenirs = S && S.donnees === signature && E.souvenirs || []; E.jouent = E.jouent || Y.TOUTES.slice(); E.jouentJour = E.jouentJour || E.jouent.slice(); // les classes cochées par le joueur ; celles de la génération en cours
  E.donnees = signature; E.paquet = PAQUET; E.vainqueurs = VQ.reprendre(E); E.refus = E.refus || 0; E.accepteRaccourcis = E.accepteRaccourcis || [];
  { const p = PREREGLAGES.find(x => x.id === E.prereglage); E.objectifs = reprendreObjectifs(E.objectifs, p); if (p && !pareil(p, E.objectifs)) E.prereglage = null; } // les réglages d'avant restent, les nouveaux objectifs prennent leur valeur de départ
  // un cerveau dont la forme a changé avec une nouvelle version repart de zéro ; l'autre, la mémoire commune et les records restent
  const relire = (j, taille, creer, pas, nom, Sorte = Melange) => { if (j && j.W && j.W.length === taille) return Sorte.depuisJSON(j); if (S) dire(`Le cerveau de ${nom} a changé de forme : il repart de zéro.`); return new Sorte(creer(h), pas); };
  const avantVoies = S && !S.voyages; // sauvegarde d'avant les deux voies : chacune part du cerveau de voyage qu'ils avaient
  const voyages = Object.fromEntries(Y.VOIES.map(v => [v, relire(S && Melange.agrandir(S.voyages ? S.voyages[v] : S.voyage && v8.deserialize(v8.serialize(S.voyage)), V.agrandir), V.NB_POIDS, V.creer, PAS_V, 'voyage')])), combat = relire(S && Melange.agrandir(S.combat, C.agrandir), C.NB_POIDS, C.creerPoids, PAS_C, 'combat', MelangeCombat);
  if (S && S.reference) S.reference = C.agrandir(S.reference); if (E.candidat) E.candidat = C.agrandir(E.candidat); for (const d of E.decouvertes) if (d.poids) d.poids = C.agrandir(d.poids);
  let reference = S && combat.t && S.reference && S.reference.length === C.NB_POIDS ? S.reference : Float32Array.from(combat.W);
  if (E.candidat && E.candidat.length !== C.NB_POIDS) E.candidat = null;
  for (const d of E.decouvertes) if (d.enAttente && !(d.poids && d.poids.length === C.NB_POIDS)) { E.attente = null; d.enAttente = false; delete d.poids; if (d.etat === 'à vérifier') { d.etat = 'refusée'; d.raison = 'Le cerveau de combat a changé avec la nouvelle version.'; } }
  let savoir = S ? Savoir.depuisJSON(S.savoir) : new Savoir(), bassin = S ? S.bassin : []; for (const x of bassin) if (!x[4]) x[4] = classesDuCombat(JSON.parse(x[1])); let savoirVersion = 0, savoirTexte = JSON.stringify(savoir.versJSON()); // combats vécus : [numéro, texte, donjon, gagné, { classe: niveau } des persos assez avancés pour comparer des plans]
  let phase = 'joue', activite = E.jour ? 'Ils jouent' : 'Génération 0 : cerveaux neufs, tirés au hasard sur ce PC', message = '' /* si la phase est « arret » ou « erreur » */, arret = false, sauvegarde = { date: garde && garde.date || null, enCours: false, erreur: null }, tableau = null, vitesse = null, debutPas = Date.now(), compteur = { combats: 0, depuis: Date.now() }, rythme = null;
  for (const k of ['voyage', 'voyages', 'combat', 'reference', 'savoir', 'bassin', 'graine', 'reglage']) delete E[k]; // rangés à part, remis au moment d'enregistrer
  const direct = new Map(), reveils = []; const ouverture = Date.now().toString(36); let tour = 0; // change à chaque remise à zéro : ce qui arrive d'avant est oublié
  // la population : chacun garde son nom et sa classe toute son existence
  const peupler = n => { while (E.persos.length < n) { const id = E.persos.length + 1; E.persos.push({ id, nom: nommer(id), classe: 1 + (id - 1) % 12, decouvertes: 0, points: 0 }); } };
  E.morts = E.morts || {}; E.remises = E.remises || []; E.salles = E.salles || []; if (avantVoies) { const { record, etapes, recentes, courbes, salles } = v8.deserialize(v8.serialize({ ...E, persos: 0 })); E.voies = { solitaire: Y.voieNeuve(), libre: { ...Y.voieNeuve(), record, etapes, recentes, courbes: courbes.slice(-300), salles } }; E.solitaires = 50; E.specialiser = 50; }
  for (const v of Y.VOIES) Y.reprendreClasses(E.voies[v]);
  for (const T of tous()) { Y.aligner(T, autres); for (const c of T.courbes) { c.heures = c.heures || 6; for (const k of ['niveauMoyen', 'gagnes', 'points', 'donjon', 'boss']) c[k] = Y.court(c[k]); if (c.salles) c.salles = c.salles.map(Y.court); } } E.enJeu = voulus(); peupler(E.enJeu);
  if (!E.zone) ouvrirLaZone(); else if (S && !E.sansIncarnam && E.zone === ZONE) { E.zone = SANS; fil('Nouvelle version : Incarnam est fermé, ils naissent maintenant à Astrub, au niveau 1. Rien n’est effacé', 'info'); } E.sansIncarnam = true; /* fermé tout seul une seule fois : après, c'est le joueur qui choisit */ if (S && !E.amakna && E.zone === SANS && ouvrir(lireJson(fichiers.monde), LOIN).includes(LOIN)) { E.zone = LOIN; fil('Nouvelle version : Amakna est ouvert jusqu’aux Gelées à partir de la prochaine génération, sans ses donjons. Rien n’est effacé', 'info'); } E.amakna = true; /* pareil : ouvert tout seul une seule fois */ E.zoneJour = E.zoneJour || E.zone; E.fermes = E.fermes || []; E.fermesJour = E.fermesJour || []; E.heuresJour = E.heuresJour || (S ? HEURES_ZONE[DEPART] : E.heures);
  if (S && sansTenues) fil('Nouvelle version : ils apprennent, classe par classe, quel équipement les aide vraiment, en rejouant leurs combats avec et sans. Rien n’est effacé', 'info');
  if (S && sansPlans) fil('Nouvelle version : chacun suit maintenant un plan toute sa vie, pour ses caractéristiques et ses sorts. Les premiers plans sont tirés au hasard. Rien n’est effacé', 'info');

  const equipe = creerOuvriers(path.join(__dirname, 'ouvrier.js'), choix.ouvriers, { fichiers, nbControle }, { memoireMo: 700, delaiMax: 1800, surMessage: ecouter, surPlantage: e => dire('Un ouvrier est reparti : ' + (e && e.message || e)) });
  function tous() { return [E, ...Object.values(E.voies)]; } // l'école, puis chaque voie
  // Sauvegarde d'avant la version 4 : tout s'ouvre d'un coup. La durée de vie suit, sauf si le joueur en avait choisi une autre que celle d'origine.
  function ouvrirLaZone() {
    const avant = E.heures || HEURES_ZONE[DEPART]; E.zone = ZONE; E.zoneJour = DEPART; E.regions = {}; E.heuresAuto = avant === HEURES_ZONE[DEPART]; E.heures = E.heuresAuto ? HEURES_ZONE[ZONE] : avant;
    fil(`Nouvelle version : Astrub, ses alentours et leurs donjons sont ouverts à partir de la prochaine génération${E.heuresAuto ? `. Une vie dure maintenant ${E.heures} h de jeu au lieu de ${avant} h, il y a plus de chemin à faire` : ''}. Rien n’est effacé`, 'info');
  }
  function fil(texte, type) { E.fil.unshift({ jour: E.jour, texte, type }); if (E.fil.length <= 100) return;
    let i = E.fil.length - 1; if (E.fil.filter(x => x.type === 'decouverte').length > 60) i = E.fil.findLastIndex(x => x.type === 'decouverte'); E.fil.splice(i, 1); } // un monde neuf donne des centaines de découvertes : elles ne chassent pas le reste
  function ecouter(m) { // nouvelles en direct
    if (m.tour !== tour) return; if (m.vainqueur) { VQ.ajouter(E.vainqueurs, m.vainqueur, E.jour); return; }
    if (m.direct) for (const d of m.direct) { direct.set(d.id, d); if (gen) gen.temps.set(d.id, d.fiche.temps); }
    if (m.faits) for (const [type, qui, phrase, niveau] of m.faits) {
      if (type === 'niveau') { if (!E.record || niveau > E.record.niveau) { E.record = E.record || { salle: 0, boss: false, temps: null, tempsPar: null, carte: null, jour: null }; E.record.niveau = niveau; E.record.niveauPar = qui; if (!E.record.jour) E.record.jour = E.jour; fil(`${qui} arrive au niveau ${niveau}, le plus haut jamais atteint`, 'niveau'); } }
      else if (type === 'boss') fil(`${qui} : ${phrase}`, 'boss'); else if (type === 'salle') fil(`${qui} : ${phrase}`, 'donjon'); else if (type === 'trouvaille' && !savoir.trouvailles.some(t => t.phrase === phrase)) fil(phrase, 'decouverte');
    }
  }

  // ---------------------------------------------------------------- où en est la génération (la barre du tableau de bord ; jamais enregistré)
  let gen = null; // temps : temps de jeu de chacun depuis sa naissance dans cette génération ; vies, apprendre : place de ces étapes dans la barre, d'après les durées de la génération d'avant
  function commencer(n, vie) { const V = allure().vie * n / choix.ouvriers, A = dureeEntrainement(V), T = V + A + Math.max(1, allure().reste); VQ.commencer(E.vainqueurs, E.jour); return gen = { n, vie, temps: new Map(), vies: V / T, apprendre: A / T, etape: 'vies', vu: { part: 0, etape: 'vies' } }; }
  function passerA(etape, prevu) { if (gen) Object.assign(gen, { etape, prevu: Math.max(1, prevu), depuis: E.secondes }); } // E.secondes ne compte pas les pauses
  function progression() {
    if (!gen || phase === 'arret' || phase === 'erreur') return null; if (phase !== 'joue') return gen.vu; // en pause, elle ne bouge plus
    const { n, vie, temps, vies, apprendre, etape } = gen; let x = 0;
    if (etape === 'vies') { for (const t of temps.values()) x += Math.min(1, t / vie); x *= vies / n; }
    else { const fait = Math.min(1, (E.secondes - gen.depuis) / gen.prevu); x = etape === 'apprendre' ? vies + apprendre * fait : vies + apprendre + (1 - vies - apprendre) * fait; }
    return gen.vu = { part: Y.court(Math.max(gen.vu.part, Math.min(0.99, x))), etape }; // ne recule jamais (un petit monde refait repart de zéro), jamais pleine avant la fin
  }

  // ---------------------------------------------------------------- une journée
  async function vivreUneJournee() {
    E.jour++; const debut = E.secondes, objectifs = { ...E.objectifs }, n = Math.floor((E.enJeu = voulus()) / Y.BLOC) * Y.BLOC, gens = (peupler(n), E.persos.slice(0, n)), WC = partager(combat.W);
    Y.placer(gens, E.solitaires); const mondes = [], change = !pareilles(E.jouent, E.jouentJour); if (change) for (const T of tous()) T.recentes = []; // d'autres classes : la réussite se compte à nouveau
    for (const v of Y.VOIES) { const ordre = gens.filter(p => p.voie === v), W = partager(voyages[v].W); if (!ordre.length) continue;
      Y.changerClasses(ordre, E.voies[v], E.specialiser / 100, h, E.jouent, change);
      ordre.forEach((p, i) => { p.idee = [i % 2 ? ordre[i - 1].idee[0] : tirer(), i % 2 ? -1 : 1]; }); // par deux : une idée et son contraire
      for (let i = ordre.length - 1; i > 0; i--) { const j = h.sous(i + 1); [ordre[i], ordre[j]] = [ordre[j], ordre[i]]; }
      for (let i = 0; i < ordre.length; i += Y.MONDES[v]) mondes.push({ v, W, groupe: ordre.slice(i, i + Y.MONDES[v]) }); }
    E.jouentJour = E.jouent.slice(); if (change) retenir(bassin); PL.distribuer(E.plans, gens, h); const croyances = TN.croire(E.tenues), gouts = new Map(gens.map(p => [p.id, TN.gout(E.tenues, croyances, p, h, { niveau: E.objectifs.niveau })])); // ce que chacun croit de l'équipement, pour toute sa vie
    for (let i = mondes.length - 1; i > 0; i--) { const j = h.sous(i + 1); [mondes[i], mondes[j]] = [mondes[j], mondes[i]]; }
    const suivis = E.decouvertes.filter(d => d.choix).slice(0, 200).map(d => d.choix), remarquable = (E.record ? E.record.niveau : 1) + 1, taches = [], moi = tour, vie = duree || E.heures * 3600; let derniere = null;
    if (E.heuresJour !== E.heures || E.zoneJour !== E.zone || String(E.fermesJour) !== String(E.fermes)) { E.heuresJour = E.heures; E.zoneJour = E.zone; E.fermesJour = E.fermes.slice(); rythme = null; E.allure = null; for (const T of tous()) T.recentes = []; } // des vies de durées ou de zones différentes ne se comparent pas
    const zone = E.zoneJour, fermes = E.fermesJour, G = commencer(gens.length, vie), vecu = groupe => { for (const p of groupe) G.temps.set(p.id, vie); };
    const envois = [];
    for (const { v, W, groupe } of mondes) {
      const rang = taches.length; taches.push(null); envois.push({ rang, groupe, tache: { type: 'vie', tour: moi, zone, fermes, solitaires: v === 'solitaire', accepteExces: E.accepteExces, accepteRaccourcis: E.accepteRaccourcis, graine: tirer(), persos: groupe.map(p => ({ id: p.id, nom: p.nom, classe: p.classe, idee: p.idee })), plans: groupe.map(p => ({ stats: p.plan.stats, sorts: p.plan.sorts })), gouts: groupe.map(p => gouts.get(p.id)), voyage: W, combat: WC, forceV: FORCE_V, savoir: savoirTexte, savoirVersion, objectifs, duree: vie, decisions: decisions || Math.max(4000, Math.round(DECISIONS_HEURE[zone] * vie / 3600)), combatsMax: Math.min(Math.round(7.5 * groupe.length), Math.ceil(COMBATS_GARDES / mondes.length)), suivis, niveauRemarquable: remarquable } });
    }
    // les plus gros petits mondes d'abord : sinon l'un d'eux peut partir en dernier, et tous les autres cœurs l'attendent. Les tirages au hasard sont déjà faits : ça ne change pas ce qu'ils vivent.
    envois.sort((x, y) => y.groupe.length - x.groupe.length || x.rang - y.rang);
    for (const { rang, groupe, tache } of envois) {
      taches[rang] = equipe.faire(tache)
        .then(r => { if (moi === tour) recevoirMonde(r); return r; }).catch(e => { if (!voulu(e)) dire('Un petit monde a été perdu : ' + e.message); derniere = e; return null; }).then(r => { vecu(groupe); return r; }); }
    const R = (await Promise.all(taches)).filter(Boolean); if (arret) return 0; if (moi !== tour) return null;
    if (!R.length) { E.jour--; throw derniere || new Error('aucun perso n’a pu vivre'); }
    finirJournee(R, objectifs, vie, zone, fermes); etat(); return { vies: n, debut };
  }
  const ouvertes = (zone, fermes) => plan.regions[zone].filter(r => !fermes.includes(r));
  const actifs = () => Math.min(E.enJeu, E.persos.length);
  const chezNous = id => E.persos[id - 1];
  function recevoirMonde(r) {
    if (arret) return; E.refus += r.refus || 0;
    savoir.fusionner(Savoir.depuisJSON(JSON.parse(r.carnet)));
    for (const t of r.trouvailles) if (!['carte', 'monstre', 'butin'].includes(t.genre) && !E.decouvertes.some(d => d.cle === t.cle)) {
      const p = r.persos.find(x => x.nom === t.qui); if (p) chezNous(p.id).decouvertes++;
      decouvrir({ cle: t.cle, choix: t.choix, qui: t.qui, classe: p ? CLASSES[p.classe] : '', phrase: t.phrase, etat: 'testée' });
    }
    const lus = r.combats.map(t => JSON.parse(t)); if (r.persos.length) TN.vivre(E.tenues, chezNous(r.persos[0].id).voie, lus);
    for (const [i, t] of r.combats.entries()) { const c = lus[i]; bassin.push([++E.numero, t, c.donjon, c.gagne, classesDuCombat(c)]);
      if (c.exces && !E.excesVu && !E.accepteExces) { E.excesVu = true; mettreDeCote({ qui: c.persos[0].nom, classe: CLASSES[c.persos[0].classe], phrase: `${c.persos[0].nom} a dépensé ${c.exces} PA de plus que prévu en un tour`, raison: 'Dépenser bien plus de PA que reçus ressemble à un défaut des règles. En attendant ton avis, ça ne rapporte rien.', cle: 'exces', combatTexte: t }); } }
    if (bassin.length > COMBATS_GARDES) { const partis = bassin.splice(0, bassin.length - COMBATS_GARDES); if (E.jouentJour.length < Y.TOUTES.length) retenir(partis); }
    for (const p of r.persos) {
      E.vies++; for (const d of autres) { const x = p.donjons[d.cle]; if (x && x.entre && !E.donjons[d.cle].record) fil(`${p.nom} est le premier à se battre dans ${REGIONS[d.cle]}`, 'donjon'); } for (const c of p.lieuxMorts) E.morts[c] = (E.morts[c] || 0) + 1; E.combats += p.combats; compteur.combats += p.combats; const moi = chezNous(p.id); moi.points = p.points; moi.fin = { niveau: p.niveauFinal, lieu: p.lieu, enTrainDe: p.enTrainDe, combats: p.combats, etape: rang(p), etapes: p.etapes, region: p.region };
      p.voie = moi.voie; Y.compter(E, p, E.jour, autres); Y.compter(E.voies[p.voie], p, E.jour, autres); arrivees(p);
    }
    const v = r.persos[0].voie; Y.exploit(E.voies[v], r.persos, v === 'solitaire', E.jour);
  }
  // Premières arrivées d'un perso dans chaque grande région autre qu'Incarnam : { région: { temps, niveau } }. Les salles d'un donjon comptent avec la région de sa porte.
  function arriveesDe(p) { const r = {}; for (const [k, a] of Object.entries(p.arrivees || {})) { const g = plan.grande[k]; if (g && (!r[g] || a.temps < r[g].temps)) r[g] = a; } return r; }
  function arrivees(p) { for (const g of Object.keys(arriveesDe(p))) { const x = E.regions[g] = E.regions[g] || { premier: null, arrivees: null, niveau: null }; if (!x.premier) { x.premier = { nom: p.nom, jour: E.jour }; fil(`${p.nom} est le premier à arriver ${OU[g]}`, 'decouverte'); } } }
  function compterRegions(P) { for (const [g, x] of Object.entries(E.regions)) { const l = P.map(p => arriveesDe(p)[g]).filter(Boolean); x.arrivees = Y.court(l.length / P.length); x.niveau = l.length ? Y.court(l.reduce((t, a) => t + a.niveau, 0) / l.length) : null; } }
  function finirJournee(R, objectifs, vie, zone, fermes) {
    const P = R.flatMap(r => r.persos), B = bareme(objectifs, ouvertes(zone, fermes)), terrains = Y.terrainsDe(donjons.filter(d => ouvertes(zone, fermes).includes(d.cle)), objectifs), bons = [], nbSalles = Object.fromEntries(donjons.map(d => [d.cle, d.salles.length])); // le barème de cette journée-là, même si un curseur a bougé depuis
    for (const p of P) { const l = louche(p, B, vie, nbSalles, E.accepteRaccourcis), grave = l.filter(x => !x.cle.startsWith('raccourci-')); // un raccourci n'a rien rapporté : le reste de cette vie compte
      for (const x of l) mettreDeCote({ qui: p.nom, classe: CLASSES[p.classe], ...x, rejeu: p.journal.map(([t, x]) => `${Math.floor(t / 60)} min : ${x}`) }); if (!grave.length) bons.push(p); }
    // les idées de voyage : on compare chacun aux autres de sa classe (certaines classes ont la vie plus facile)
    for (const v of Y.VOIES) { const l = bons.filter(p => p.voie === v), moyenne = {}; for (const p of l) { const m = moyenne[p.classe] || (moyenne[p.classe] = [0, 0]); m[0] += p.points; m[1]++; }
      voyages[v].avancer(l.map(p => [p.points - moyenne[p.classe][0] / moyenne[p.classe][1], ...chezNous(p.id).idee, p.classe]), FORCE_V, { ...PROPRES, jouent: E.jouentJour }); }
    PL.apprendreDesVies(E.plans, bons.map(p => ({ plan: chezNous(p.id).plan.id, p, voie: p.voie })), vie, terrains, E.jouentJour); for (const x of PL.annoncer(E.plans, nomSort)) fil(x, 'info'); // « info » : les découvertes d'un monde neuf ne les chassent pas
    TN.vieillir(E.tenues, E.jouentJour); TN.compter(E.tenues, P, o => objetsNoms[o]?.pano); for (const x of TN.annoncer(E.tenues, nommerObjet)) fil(x, 'info');
    savoir.ranger(); savoir.vieillir(E.jouentJour); savoirVersion++; savoirTexte = JSON.stringify(savoir.versJSON());
    const reprises = new Map(); for (const p of P) for (const k of p.reprises) reprises.set(k, (reprises.get(k) || 0) + 1);
    for (const d of E.decouvertes) if (d.choix) { const n = reprises.get(d.choix) || 0; if (n > d.adoptePar) d.adoptePar = n; if (d.etat === 'testée' && d.adoptePar >= Math.max(5, P.length * 0.05)) d.etat = 'adoptée'; }
    if (E.courbes.length && !pareilles(E.courbes[E.courbes.length - 1].classes || Y.TOUTES, E.jouentJour)) fil(E.jouentJour.length === Y.TOUTES.length ? 'Les 12 classes jouent de nouveau' : `${E.jouentJour.length > 1 ? 'Seules ces classes jouent' : 'Seule cette classe joue'} maintenant : ${E.jouentJour.map(c => CLASSES[c]).join(', ')}`, 'info');
    const s = f => P.reduce((a, p) => a + f(p), 0); compterRegions(P); const quoi = { zone, ...(fermes.length ? { fermes } : {}), ...(E.jouentJour.length < Y.TOUTES.length ? { classes: E.jouentJour } : {}) }; Y.clore(E, P, E.jour, E.heuresJour, 1000, { ...quoi, cartes: [...savoir.cartes.values()].filter(c => c.n).length }, autres);
    for (const v of Y.VOIES) { const l = P.filter(p => p.voie === v); if (l.length) { Y.clore(E.voies[v], l, E.jour, E.heuresJour, 300, quoi, autres); Y.noterClasses(E.voies[v], l, vie, terrains, E.jouentJour); } }
    ST.noter(E.stats, P, E.jour, E.heuresJour, o => (nommerObjet(o) || { nom: "objet " + o }).nom);
    const c = E.courbes[E.courbes.length - 1];
    fil(`Fin de la journée ${E.jour} : niveau ${c.niveauMoyen.toFixed(1).replace('.', ',')} en moyenne, ${Math.round(100 * c.gagnes)} % des combats gagnés`, 'info');
    dire(`Journée ${E.jour} : niveau moyen ${c.niveauMoyen.toFixed(2)}, max ${c.niveauMax}, gagnés ${(100 * c.gagnes).toFixed(0)} %, points ${c.points.toFixed(0)}, donjon ${s(p => (p.donjon ? 1 : 0))}, salles ${[1, 2, 3, 4].map(k => s(p => (p.salles >= k ? 1 : 0))).join('/')}, clef ${s(p => (p.cle ? 1 : 0))}` + (zone === DEPART ? '' : `, sortis d’Incarnam ${s(p => (Object.keys(arriveesDe(p)).length ? 1 : 0))}` + autres.map(d => [d, P.map(p => p.donjons[d.cle]).filter(x => x && x.entre)]).filter(x => x[1].length).map(([d, l]) => `, ${d.cle} ${l.length} (salle ${Math.max(...l.map(x => x.entre))}, boss ${l.filter(x => x.boss).length})`).join('')) + `, décisions max ${P.reduce((a, p) => Math.max(a, p.decisions), 0)}`);
  }

  // ---------------------------------------------------------------- rejouer ses combats
  // Les classes décochées : quelques vieux combats de chacune restent en mémoire (E.souvenirs), les plus récents d'abord, et sont rejoués avec les autres. Quand elles reviennent, leurs vrais combats reprennent la place.
  const absentes = () => Y.TOUTES.filter(c => !E.jouentJour.includes(c));
  function retenir(combats) {
    const n = {}, la = new Set(absentes()), garde = []; for (const x of new Map([...E.souvenirs, ...combats].map(x => [x[0], x])).values()) garde.push(x); for (const x of garde.splice(0).sort((a, b) => b[0] - a[0])) { if (x[0] % RESERVE === 0) continue; const l = presentes(x).filter(c => la.has(c)); if (!l.some(c => (n[c] || 0) < SOUVENIRS)) continue; for (const c of l) n[c] = (n[c] || 0) + 1; garde.push(x); }
    E.souvenirs = garde.reverse();
  }
  function rappeler(lot) { // remplace une part du lot, selon le nombre de classes absentes
    const la = new Set(absentes()); if (!la.size) return lot; const vieux = [...E.souvenirs, ...bassin.filter(x => x[0] % RESERVE && presentes(x).some(c => la.has(c)))]; if (!vieux.length) return lot;
    const l = new Map(); for (let k = 0, n = Math.min(vieux.length, Math.ceil(LOT * RAPPEL * la.size / Y.TOUTES.length)); l.size < n && k < 4 * n; k++) { const x = vieux[h.sous(vieux.length)]; l.set(x[0], [x[0], x[1]]); }
    for (const x of lot) { if (l.size >= lot.length) break; l.set(x[0], x); } return [...l.values()];
  }
  const piocher = (n, reserve) => { // la moitié au hasard, le reste parmi les plus durs (perdus, donjon)
    const tous = bassin.filter(x => (x[0] % RESERVE === 0) === reserve), durs = tous.filter(x => x[2] || !x[3]), l = new Map(); for (let k = 0; k < n * 3 && l.size < Math.min(n, tous.length); k++) { const de = k % 2 && durs.length ? durs : tous, x = de[h.sous(de.length)]; l.set(x[0], x); }
    return [...l.values()].map(x => [x[0], x[1]]);
  };
  function combatsParlants(classe, n) { // la moitié parmi les combats durs (donjon, perdus), l'autre à partir du niveau 8 : là où deux plans se départagent le plus (mesuré : trois fois moins de combats pour le même doute)
    const G = [[], [], []], r = []; for (const x of bassin) if (x[0] % RESERVE && x[4][classe]) G[x[2] || !x[3] ? 0 : x[4][classe] >= 8 ? 1 : 2].push(x);
    while (r.length < n) { const l = r.length % 2 && G[0].length ? G[0] : G.slice(1).find(g => g.length) || G[0]; if (!l.length) break; const i = h.sous(l.length); r.push([l[i][0], l[i][1]]); l[i] = l[l.length - 1]; l.pop(); } return r;
  }
  const classesParTour = () => Math.min(12, Math.max(2, Math.ceil(equipe.nombre / 2)));
  async function comparerPlans() { // les classes qui ont le plus de retard : tous les plans de leur vivier sur les mêmes combats, puis de nouveaux plans remplacent les moins bons
    const gens = E.persos.slice(0, actifs()), nb = classesParTour(), W = partager(combat.W), objectifs = { ...E.objectifs, accepteExces: E.accepteExces }, moi = E.plans;
    const T = PL.classesARejouer(moi, gens, nb, c => E.jouentJour.includes(c) && bassin.filter(x => x[4][c]).length >= LOT_PLANS).map(V => {
      const lot = combatsParlants(V.classe, LOT_PLANS), essais = PL.completer(moi, V, h), plans = essais.map(x => x.plan), pas = Math.ceil(plans.length / 2), morceaux = []; for (let i = 0; i < plans.length; i += pas) morceaux.push(equipe.faire({ type: 'plans', classe: V.classe, lot, oublier: vieux(), combat: W, plans: plans.slice(i, i + pas), objectifs }));
      return Promise.all(morceaux).then(r => ({ V, essais, notes: r.flat(), n: lot.length })); });
    let R; try { R = await Promise.all(T); } catch (e) { if (!voulu(e)) dire('Comparaison des plans interrompue : ' + e.message); return false; } if (moi !== E.plans) return false;
    for (const { V, essais, notes, n } of R) { PL.apprendreDesCombats(moi, V, essais, notes, n); compteur.combats += n * notes.length; E.combats += n * notes.length; } return true;
  }
  async function comparerTenues() { // les classes qui ont le plus de retard : leurs combats serrés, rejoués avec et sans un objet, une panoplie ou toute une tenue
    const gens = E.persos.slice(0, actifs()), W = partager(combat.W), objectifs = { ...E.objectifs, accepteExces: E.accepteExces }, moi = E.tenues, connus = [...savoir.objets.values()].filter(o => o.n && objetsNoms[o.id]).map(o => o.id);
    const T = TN.classesARejouer(moi, gens, equipe.nombre, c => E.jouentJour.includes(c) && bassin.filter(x => x[4][c]).length >= LOT_TENUES).map(K => equipe.faire({ type: 'tenues', classe: K.classe, lot: combatsParlants(K.classe, LOT_TENUES), oublier: vieux(), combat: W, connus, favoris: TN.favoris(K), graine: tirer(), objectifs }).then(r => ({ K, ...r })));
    let R; try { R = await Promise.all(T); } catch (e) { if (!voulu(e)) dire('Comparaison des tenues interrompue : ' + e.message); return false; } if (moi !== E.tenues) return false;
    for (const { K, r, nus, joues } of R) { TN.apprendre(moi, K.classe, r, nus); if (!r.length) K.rejoues++; compteur.combats += joues; E.combats += joues; } return true;
  }
  const vieux = () => (bassin.length ? bassin[0][0] : 0);
  async function sEntrainer(secondes) {
    const debut = Date.now(), fin = debut + secondes * 1000, part = PART_PLANS * Math.min(1, 1.5 * (E.courbes.length ? E.courbes[E.courbes.length - 1].gagnes : 0)); let tours = 0, pourPlans = 0, pourTenues = 0; const partTenues = PART_TENUES * part / PART_PLANS; // tant qu'ils perdent presque tout, mieux se battre passe d'abord
    while (!arret && phase === 'joue' && bassin.length >= 20 && (Date.now() < fin || tours < 2)) {
      if (pourPlans <= part * (Date.now() - debut)) { const t = Date.now(); if (!await comparerPlans()) return; pourPlans += Date.now() - t; }
      if (pourTenues <= partTenues * (Date.now() - debut)) { const t = Date.now(); if (!await comparerTenues()) return; pourTenues += Date.now() - t; }
      const lot = rappeler(piocher(LOT, false)), depart = combat.W, W = partager(depart), nb = Math.max(48, Math.min(160, equipe.nombre * 24)), idees = [], persos = []; // chaque idée est celle d'un perso
      for (let i = 0; i < nb / 2; i++) { const n = tirer(); idees.push([n, 1], [n, -1]); persos.push(E.persos[h.sous(actifs())], E.persos[h.sous(actifs())]); }
      const T = []; for (let i = 0; i < nb; i += PAR_TACHE) T.push(equipe.faire({ type: 'idees', lot, oublier: vieux(), combat: W, idees: idees.slice(i, i + PAR_TACHE), force: FORCE_C, objectifs: { ...E.objectifs, accepteExces: E.accepteExces } }));
      let notes; try { notes = (await Promise.all(T)).flat(); } catch (e) { if (!voulu(e)) dire('Entraînement interrompu : ' + e.message); return; }
      if (combat.W !== depart) continue; // un verdict vient de changer le cerveau : ces notes ne valent plus
      compteur.combats += nb * lot.length; E.combats += nb * lot.length; tours++;
      const mieux = notes.reduce((a, v, i) => (v[0] > notes[a][0] ? i : a), 0), q = persos[mieux]; E.meilleures[q.id] = (E.meilleures[q.id] || 0) + 1;
      combat.apprendre(notes.map((v, i) => [v[0], ...idees[i]]), CLASSES_NUM.map(c => (Number.isNaN(notes[0][c]) || !E.jouentJour.includes(c) ? null : notes.map((v, i) => [v[c], ...idees[i]]))), FORCE_C, PAS_K);
    }
  }
  // Une vraie progression en combat se vérifie sur des combats vécus mis en réserve, jamais rejoués pour s'entraîner, joués avant et après avec le même hasard.
  async function comparer(W0, W1) {
    const tirage = piocher(240, true), pas = Math.ceil(tirage.length / Math.max(2, equipe.nombre)), lots = []; if (tirage.length < 20) return null;
    for (let i = 0; i < tirage.length; i += pas) lots.push(tirage.slice(i, i + pas));
    const avant = partager(W0), apres = partager(W1); let R; try { R = await Promise.all(lots.map(lot => equipe.faire({ type: 'epreuve', lot, avant, apres, objectifs: { ...E.objectifs, accepteExces: E.accepteExces } }))); } catch (e) { if (!voulu(e)) dire('Vérification ratée : ' + e.message); return null; }
    const A = R.flatMap(r => r[0].g), B = R.flatMap(r => r[1].g), va = R.flatMap(r => r[0].v), vb = R.flatMap(r => r[1].v), n = A.length, moy = l => l.reduce((x, y) => x + y, 0) / l.length, d = vb.map((v, i) => v - va[i]), m = moy(d), e = Math.sqrt(moy(d.map(x => (x - m) ** 2)) / n);
    return { R, m, e, n, ga: moy(A), gb: moy(B), pire: () => tirage[d.indexOf(Math.max(...d))][1] };
  }
  async function verifierProgres() {
    if (E.candidat) { // accepté alors que le cerveau avait déjà avancé autrement : on garde le meilleur des deux
      const W = combat.W, c = await comparer(W, E.candidat); if (!c || combat.W !== W) return;
      if (c.m > 0) { combat.remplacer(E.candidat); reference = Float32Array.from(E.candidat); } E.candidat = null;
    }
    const W = combat.W, c = await comparer(reference, W); if (!c || combat.W !== W) return;
    const { R, m, e, n, ga, gb } = c; if (!(m > 2.5 * e && gb - ga >= 0.02)) return;
    const louche = E.jour > 5 && gb - ga > 0.3; if (louche && E.attente) { combat.remplacer(reference); return; } // encore trop beau, et le premier n'est pas jugé : pas partagé non plus
    const change = decrireChange(R), rangs = Object.entries(E.meilleures).sort((a, b) => b[1] - a[1]).map(x => chezNous(+x[0])), bonne = q => q && (!change.classe || q.classe === change.classe);
    const p = rangs.find(bonne) || E.persos.find(bonne) || chezNous(1), phrase = `${p.nom} joue mieux : ${change.texte}`, // un perso dont c'est vraiment le sort
      gain = { mesure: 'combats gagnés', unite: '%', avant: ga, apres: gb, essais: n };
    E.meilleures = {}; p.decouvertes++;
    if (louche) { E.attente = { avance: false }; combat.remplacer(reference); mettreDeCote({ qui: p.nom, classe: CLASSES[p.classe], phrase, gain, raison: 'Gain trop grand d’un seul coup pour être honnête sans vérifier.', cle: 'combat' + (numeroDecouverte + 1), combatTexte: c.pire(), poids: Float32Array.from(W), enAttente: true }); return; }
    reference = Float32Array.from(W); if (E.attente) E.attente.avance = true; decouvrir({ cle: 'combat' + (numeroDecouverte + 1), qui: p.nom, classe: CLASSES[p.classe], phrase, gain, etat: 'adoptée', adoptePar: E.persos.length });
  }
  const nomSort = id => (id === 'arme' ? 'le coup au contact' : (sortsNoms[id] || 'sort ' + id));
  const nommerObjet = o => { if (o[0] === 'p') { const p = panos[o.slice(1)]; return p ? { nom: p, panoplie: true, niveau: null } : null; } const f = objetsNoms[o]; return f ? { nom: f.nom, panoplie: false, niveau: f.niveau } : null; };
  const classeDe = sort => +(Object.keys(SORTS).find(c => SORTS[c][sort]) || 0);
  function decrireChange(R) {
    const somme = k => { const t = { sorts: {}, pas: 0, coups: 0, distance: 0, tours: 0 }; for (const r of R) { const c = r[k].compte; for (const [i, n] of Object.entries(c.sorts)) t.sorts[i] = (t.sorts[i] || 0) + n; for (const x of ['pas', 'coups', 'distance', 'tours']) t[x] += c[x]; } return t; }, a = somme(0), b = somme(1), l = [], v = x => x.toFixed(1).replace('.', ',');
    const da = a.distance / Math.max(1, a.tours), db = b.distance / Math.max(1, b.tours); if (Math.abs(db - da) >= 0.4) l.push([Math.abs(db - da), db > da ? `finir ses tours plus loin des monstres (${v(da)} → ${v(db)} cases)` : `finir ses tours plus près des monstres (${v(da)} → ${v(db)} cases)`]);
    for (const i of new Set([...Object.keys(a.sorts), ...Object.keys(b.sorts)])) { const x = a.sorts[i] || 0, y = b.sorts[i] || 0; if (Math.max(x, y) < 25) continue; const r = Math.log2((y + 5) / (x + 5)); if (Math.abs(r) > 0.4) l.push([Math.abs(r), `lancer ${r > 0 ? 'plus' : 'moins'} souvent ${nomSort(i)}`.replace('lancer plus souvent le coup au contact', 'frapper plus souvent au contact').replace('lancer moins souvent le coup au contact', 'frapper moins souvent au contact'), classeDe(i)]); }
    l.sort((p, q) => q[0] - p[0]); const classe = (l.find(x => x[2]) || [])[2] || null, dits = l.filter(x => !x[2] || x[2] === classe).slice(0, 2); // une seule classe par phrase
    return { classe: dits.some(x => x[2]) ? classe : null, texte: dits.length ? dits.map(x => x[1]).join(', et ') : 'mieux choisir ses cibles et ses cases' };
  }

  // ---------------------------------------------------------------- découvertes et garde-fous
  let numeroDecouverte = E.decouvertes.reduce((m, d) => Math.max(m, +String(d.id).slice(1) || 0), 0);
  function decouvrir(d) { E.decouvertes.unshift({ id: 'd' + ++numeroDecouverte, jour: E.jour, adoptePar: 1, gain: null, raison: null, rejeu: null, ...d }); if (d.gain) fil(d.phrase, 'decouverte'); if (E.decouvertes.length > 200) { const i = E.decouvertes.findLastIndex(x => x.etat !== 'à vérifier'); E.decouvertes.splice(i, 1); } }
  function mettreDeCote(d) {
    if (E.decouvertes.some(x => x.cle === d.cle)) return; E.misesDeCote++; const x = { etat: 'à vérifier', rejeu: null, ...d }; decouvrir(x); fil(`Mis de côté, à vérifier : ${d.phrase}`, 'info');
    raconter(E.decouvertes[0]);
  }
  const consequences = (cle, enAttente) => String(cle).startsWith('raccourci-') ? { siOui: 'Dans ce donjon, battre le boss paiera le lot même sans avoir gagné toutes les salles.', siNon: 'Ça continuera à ne rien rapporter.' }
    : cle === 'exces' ? { siOui: 'Ces gros tours rapporteront des points normalement, et ils apprendront à en faire.', siNon: 'Ces gros tours continueront à ne rien rapporter.' }
    : enAttente ? { siOui: 'Cette façon de jouer devient celle de tous.', siNon: 'Cette façon de jouer est oubliée, ils gardent l’ancienne.' } : { siOui: 'Tu dis que c’est normal. Rien d’autre ne change : ces points-là n’ont pas compté.', siNon: 'Tu dis que c’est une erreur. Rien d’autre ne change : ces points-là n’ont pas compté.' };
  function raconter(d) { // le combat en toutes lettres ; refait à la reprise si l'école s'est arrêtée avant
    if (d.combatTexte && !d.rejeu) equipe.faire({ type: 'raconter', combatTexte: d.combatTexte, combat: d.poids || Float32Array.from(combat.W) }).then(l => { d.rejeu = l; delete d.combatTexte; }, e => { if (!voulu(e)) { delete d.combatTexte; dire('Combat impossible à raconter : ' + e.message); } });
  }
  E.decouvertes.forEach(raconter);
  async function mesurer() {
    const n = equipe.nombre, pas = Math.ceil(nbControle / (n * 2)), faire = t => { const l = []; for (let i = 0; i < nbControle; i += pas) l.push(equipe.faire({ type: 'controle', de: i, a: Math.min(nbControle, i + pas), ...t })); return Promise.all(l).then(x => x.reduce((a, b) => a + b, 0) / nbControle); };
    try { if (E.ia === null) E.ia = await faire({ ia: true }); E.ecole.push({ jour: E.jour, gagnes: await faire({ combat: partager(combat.W) }) }); if (E.ecole.length > 600) E.ecole = E.ecole.filter((_, i, t) => i % 2 || i > t.length - 100); } catch (e) { if (!voulu(e)) dire('Mesure ratée : ' + e.message); }
  }

  // ---------------------------------------------------------------- les missions : à part, avec une photo des cerveaux (ecole/missions.js)
  // Les films des missions : un fichier chacun, à côté des sauvegardes. On ne garde que ceux des missions encore dans la liste.
  const dossierFilms = path.join(sauvegardes, 'films'), fichierFilm = id => path.join(dossierFilms, `mission-${id}.film`);
  function rangerFilm(film) { try { const id = Date.now(); fs.mkdirSync(dossierFilms, { recursive: true }); fs.writeFileSync(fichierFilm(id), zlib.gzipSync(JSON.stringify(film))); return id; } catch (e) { dire('Le film de la mission n’a pas pu être gardé : ' + e.message); return null; } }
  function trierFilms() { const l = new Set((E.missions || []).map(m => `mission-${m.film}.film`)); try { for (const f of fs.readdirSync(dossierFilms)) if (/^mission-\d+\.film$/.test(f) && !l.has(f)) fs.unlinkSync(path.join(dossierFilms, f)); } catch { /* pas encore de film */ } }
  function lireFilm(id) { if (!(E.missions || []).some(m => m.film === id)) return null; try { return zlib.gunzipSync(fs.readFileSync(fichierFilm(id))).toString('utf8'); } catch { return null; } }
  const missions = creerMissions({ fichiers, tirer: () => 1 + Math.floor(Math.random() * 0x7ffffff0) /* pas le hasard de l'école : une mission ne doit rien y changer */, dire, publier: () => publier(), donjons: plan.portes, faites: () => E.missions || [],
    photographier: () => ({ savoir: savoirTexte, combat: Float32Array.from(combat.W), voyage: Float32Array.from(voyages.libre.W), tenues: E.tenues, plans: E.plans, objectifs: E.objectifs }),
    vainqueurs: cle => E.vainqueurs.liste.filter(v => v.donjon === cle && !v.exces).map(v => ({ temps: v.temps, classes: v.equipe.map(q => q.classe), niveau: v.equipe.reduce((s, q) => s + q.niveau, 0) / v.equipe.length })).sort((a, b) => a.temps - b.temps),
    garder: (r, max, film) => { const id = film ? rangerFilm(film) : null; E.missions = limiter([{ ...r, jour: E.jour, film: id }, ...(E.missions || [])], max); trierFilms(); fil(r.rush ? `Mission ${r.nom} : niveau moyen ${Math.floor(r.note)}` : r.temps ? `Mission ${r.nom} : réussie en ${Math.floor(r.temps / 3600)} h ${String(Math.floor(r.temps % 3600 / 60)).padStart(2, '0')}` : `Mission ${r.nom} : ratée`, 'donjon'); enregistrer(); } });
  // ---------------------------------------------------------------- tableau de bord
  function etat() {
    const maintenant = Date.now(); if (phase === 'joue') E.secondes += Math.min(10, (maintenant - debutPas) / 1000); /* une mise en veille du PC ne compte pas */ debutPas = maintenant;
    if (maintenant - compteur.depuis > 8000) { const s = (maintenant - compteur.depuis) / 1000; vitesse = phase === 'joue' ? { combatsParSeconde: Math.round(compteur.combats / s), viesParHeure: rythme } : null; compteur = { combats: 0, depuis: maintenant }; }
    const n = actifs(), vivants = E.persos.slice(0, n), etapeDe = p => { const d = direct.get(p.id) || p.fin; return d ? d.etape || 0 : -1; };
    const compterIci = (etapes, l, f) => { const ici = etapes.map(() => 0); if (E.jour) for (const p of l) { const e = f(p); if (e >= 0) ici[e]++; }
      const la = etapes.map(() => 0); if (gen) for (const p of l) if (gen.temps.has(p.id) && direct.has(p.id)) for (let e = Math.max(0, f(p)); e >= 0; e--) la[e]++; // la : combien l'ont passée pendant cette génération
      return etapes.map((e, i) => ({ ...e, ici: ici[i], la: la[i] })); }, chemin = (T, l) => compterIci(T.etapes, l, etapeDe);
    const lieuDe = p => { const d = direct.get(p.id) || p.fin; return d && d.region || DEPART; }, large = E.zoneJour !== DEPART, etapeLa = cle => p => { const d = direct.get(p.id) || p.fin; return d ? d.etapes && d.etapes[cle] || 0 : -1; };
    const lesDonjons = (T, l) => donjons.map(d => { const { cle, nom, boss } = d, t = T.donjons[cle]; return estDepart(cle) ? { cle, nom, boss, ouvert: !sansDepart(E.zoneJour), salles: T.salles, etapes: chemin(T, l), record: T.record && T.record.salle ? { salle: T.record.salle, boss: T.record.boss, temps: T.record.temps, tempsPar: T.record.tempsPar, jour: T.record.jour } : null }
      : { cle, nom, boss, ouvert: !E.fermesJour.includes(cle) && (large || !!(E.donjons[cle].record)), salles: t.salles, etapes: compterIci(t.etapes, large ? l : [], etapeLa(cle)), record: t.record }; });
    const reussite = L => { const som = i => L.reduce((a, x) => a + x[i], 0), v = som(2); return L.length ? { surVies: L.length, entres: som(0), essais: som(1), victoires: v, tempsMoyen: v ? L.reduce((a, x) => a + (x[2] ? x[3] : 0), 0) / v : null } : null; };
    const voie = v => { const T = E.voies[v], l = vivants.filter(p => p.voie === v); return { persos: l.length, record: T.record, etapes: chemin(T, l), reussite: reussite(T.recentes), courbes: alleger(T.courbes, 200), salles: T.salles, donjons: lesDonjons(T, l), exploit: T.exploit && { ...T.exploit, equipe: T.exploit.equipe.map(q => ({ ...q, classe: CLASSES[q.classe] })) }, classes: Y.tableauClasses(T, l, large ? donjons : donjons.slice(0, 1), E.jouentJour).map(k => ({ ...k, classe: CLASSES[k.classe] })) }; };
    return { phase, message: phase === 'joue' ? activite : phase === 'pause' ? 'En pause' : message, avancement: null, progression: progression(), jour: E.jour, secondes: Math.round(E.secondes), totaux: { vies: E.vies, combats: E.combats }, remises: E.remises, vitesse,
      puissance: { reglage: choix.reglage, coeurs: mesure ? mesure.coeurs : os.cpus().length, coeursUtilises: equipe.nombre, memoireGo: Math.round(process.memoryUsage().rss / 1e8) / 10, persos: n, raison: choix.raison + (choix.carteGraphique ? ' ' + choix.carteGraphique : '') },
      record: E.record, etapes: chemin(E, vivants), reussite: reussite(E.recentes),
      voies: { solitaires: E.solitaires, specialiser: E.specialiser, jouent: { choix: E.jouent, enCours: E.jouentJour, noms: Y.TOUTES.map(c => CLASSES[c]) }, solitaire: voie('solitaire'), libre: voie('libre') },
      plans: PL.etat(E.plans, nomSort), tenues: TN.etat(E.tenues, nommerObjet), effectif: effectif(),
      duree: { heures: E.heures, enCours: E.heuresJour, choix: HEURES, auto: !!E.heuresAuto, generationsParHeure: rythme ? rythme / n : null }, salles: E.salles, donjons: lesDonjons(E, vivants),
      missions: { possibles: missions.possibles(E.zone, savoir, E.jour), enCours: missions.etat(), faites: E.missions || [] }, zone: { choix: E.zone, enCours: E.zoneJour, donjonsDuBord: E.zone !== DEPART, fermes: E.fermes, fermesJour: E.fermesJour, aFermer: autres.filter(d => A_FERMER.includes(d.cle) && plan.regions[E.zone].includes(d.cle)).map(d => ({ cle: d.cle, nom: d.nom, boss: d.boss })) }, regions: lesRegions(vivants, lieuDe), vainqueurs: VQ.resume(E.vainqueurs, `${ouverture}-${tour}-${E.vainqueurs.numero}-${E.vainqueurs.generation ? E.vainqueurs.generation.jour : ''}`),
      enCours: enCours(), courbes: alleger(E.courbes, 400), comparaison: E.ia === null ? null : { combats: nbControle, ia: E.ia, ecole: E.ecole },
      persos: vivants.map(p => { const d = direct.get(p.id), f = p.fin; return { id: p.id, nom: p.nom, classe: CLASSES[p.classe], voie: p.voie || null, region: lieuDe(p), carte: d ? d.carte : null, niveau: d ? d.niveau : f ? f.niveau : 1, xp: d ? d.xp : 0, vie: d ? d.vie : 1, lieu: d ? d.lieu : f ? f.lieu : 'pas encore né', enTrainDe: d ? d.enTrainDe : f ? f.enTrainDe : 'attend son tour', groupe: d ? d.groupe : null, points: Math.round(d ? d.points : p.points), combats: d ? d.combats : f ? f.combats : 0, decouvertes: p.decouvertes }; }),
      lieux: { visites: Object.fromEntries([...savoir.cartes.values()].filter(c => c.n).map(c => [c.id, c.n])), morts: E.morts },
      decouvertes: E.decouvertes.map(({ cle, choix: _, poids, enAttente, combatTexte, ...d }) => (d.etat === 'à vérifier' ? { ...d, ...consequences(cle, enAttente) } : d)), fil: E.fil, objectifs: E.objectifs, points: curseurs(E.objectifs, ouvertes(E.zone, E.fermes)), prereglages: PREREGLAGES, prereglage: E.prereglage,
      gardeFous: { refus: E.refus, misesDeCote: E.misesDeCote, regles: REGLES }, pasSimule: PAS_SIMULE, sauvegarde };
  }
  // La génération en cours, telle qu'elle est maintenant : seulement ceux qui ont commencé leur vie. null dès qu'elle est finie (elle est alors dans les courbes).
  function enCours() {
    if (!gen || E.courbes.some(c => c.jour === E.jour)) return null; const l = [...gen.temps.keys()].map(id => direct.get(id)).filter(Boolean), n = l.length; if (!n) return { jour: E.jour, partis: 0, persos: actifs() };
    let top = l[0], combats = 0, gagnes = 0, somme = 0, points = 0; for (const d of l) { points += d.points; if (d.niveau > top.niveau) top = d; combats += d.combats; gagnes += d.fiche ? d.fiche.gagnes : 0; somme += d.niveau; }
    const R = {}; for (const d of donjons) { const et = d.etapes, entree = et.findIndex(e => e[0] === 'entree'); let entres = 0, salle = 0, boss = 0; for (const x of l) { const r = estDepart(d.cle) ? x.etape || 0 : x.etapes && x.etapes[d.cle] || 0; if (r < entree) continue; entres++; const c = et[r][0]; if (c === 'boss') { boss++; salle = d.nombre; } else if (c !== 'entree') salle = Math.max(salle, +c.slice(5)); } R[d.cle] = { donjon: entres / n, salle, boss: boss / n }; }
    return { jour: E.jour, partis: n, persos: actifs(), points: points / n, niveauMoyen: somme / n, niveauMax: top.niveau, niveauPar: E.persos[top.id - 1].nom, gagnes: combats ? gagnes / combats : null, donjons: R };
  }
  function lesRegions(vivants, lieuDe) { // une ligne par région que les données connaissent
    const ici = {}, vues = {}; for (const p of vivants) { const r = plan.grande[lieuDe(p)] || DEPART; ici[r] = (ici[r] || 0) + 1; } for (const c of savoir.cartes.values()) if (c.n) { const r = plan.region.get(c.id); if (r) vues[r] = (vues[r] || 0) + 1; } // région : la grande, celle de la porte pour une salle de donjon
    return Object.keys(plan.parRegion).map(cle => { const x = E.regions[cle] || {}, d = estDepart(cle), vecu = E.courbes.length > 0; return { cle, persos: ici[cle] || 0, cartes: plan.parRegion[cle], visitees: vues[cle] || 0,
      arrivees: d ? (vecu ? (sansDepart(E.zoneJour) ? 0 : 1) : null) : E.zoneJour === DEPART || !vecu ? null : x.arrivees ?? 0, niveauArrivee: d ? (vecu ? 1 : null) : x.niveau ?? null, premier: x.premier || null }; });
  }
  function appliquerReglage(r) { choix = choisir(mesure, r); equipe.changerNombre(choix.ouvriers); } // les calculs changent tout de suite, le nombre de persos à la prochaine génération
  // Combien de persos : automatique, ou choisi par le joueur tant que la mémoire du PC le permet.
  function voulus() { return Math.min(E.effectif || Math.min(choix.persos, tenables()), choix.persosMax || Infinity); }
  function allure() { return E.allure || { vie: SECONDES_VIE * E.heures / Math.max(0.3, mesure && mesure.note || 1), reste: 8 }; } // vie : secondes de calcul d'un ouvrier pour une vie ; reste : ce qui ne dépend pas du nombre de persos
  function dureeEntrainement(vies) { return Math.min(entrainement, Math.max(3, 0.8 * vies)); }
  function dureeGeneration(n) { const vies = allure().vie * n / choix.ouvriers; return vies + dureeEntrainement(vies) + allure().reste; }
  function tenables() { let n = 48; while (n + 48 <= (choix.persosMax || PERSOS_MAX) && dureeGeneration(n + 48) <= GENERATION_MAX) n += 48; return n; } // une génération ne doit pas dépasser une dizaine de minutes
  function effectif() { return { choix: E.effectif, enCours: actifs(), auto: Math.min(choix.persos, tenables()), max: Math.max(tenables(), E.effectif || 0), secondes: E.allure ? Math.round(dureeGeneration(actifs())) : null }; }
  function commande(c) {
    switch (c.type) {
      case 'pause': if (phase === 'joue') { phase = 'pause'; equipe.pause(); } break;
      case 'reprendre': if (phase === 'pause') { phase = 'joue'; equipe.reprendre(); reveils.splice(0).forEach(f => f()); } break;
      case 'reglage': appliquerReglage(c.valeur); break;
      case 'objectifs': E.objectifs = { ...E.objectifs, ...c.valeurs }; { const p = PREREGLAGES.find(x => pareil(x, E.objectifs)); E.prereglage = p ? p.id : null; } break;
      case 'prereglage': { const p = PREREGLAGES.find(x => x.id === c.id); if (!p) throw new Error('préréglage inconnu'); E.objectifs = { ...p.valeurs }; E.prereglage = p.id; break; }
      case 'sauvegarder': enregistrer(); publier(); if (sauvegarde.erreur) throw new Error(sauvegarde.erreur); return 'Sauvegardé.';
      case 'zone': { if (!Object.hasOwn(ZONES, c.valeur)) throw new Error('zone inconnue'); const avant = E.heures; E.zone = c.valeur; if (E.heuresAuto) E.heures = HEURES_ZONE[E.zone]; publier();
        const vie = E.heures === avant ? '' : ` Une vie durera ${E.heures} h de jeu.`; return E.zoneJour === E.zone ? 'D’accord, on ne change rien.' : `D’accord, à partir de la prochaine génération : ${E.zone === DEPART ? 'ils restent à Incarnam' : E.zone === LOIN ? 'Amakna est ouvert, et ils naissent à Astrub' : E.zone === SANS ? 'Incarnam est fermé, ils naissent à Astrub, sans Amakna' : 'Astrub, ses alentours et leurs donjons sont ouverts'}.${vie} Rien n’est effacé.`; }
      case 'donjon': { const d = donjons.find(x => x.cle === c.cle); if (!d || !A_FERMER.includes(c.cle) || typeof c.ouvert !== 'boolean') throw new Error('donjon inconnu'); E.fermes = A_FERMER.filter(x => (x === c.cle ? !c.ouvert : E.fermes.includes(x))); publier();
        return E.fermesJour.includes(c.cle) === !c.ouvert ? 'D’accord, on ne change rien.' : `D’accord, à partir de la prochaine génération : ${d.nom} ${c.ouvert ? 'est ouvert' : 'est fermé, plus personne n’y entre'}. Rien n’est effacé.`; }
      case 'duree': if (!HEURES.includes(c.heures)) throw new Error('durée inconnue'); E.heures = c.heures; E.heuresAuto = false; publier(); return E.heuresJour === c.heures ? `Une vie dure ${c.heures} h de jeu.` : `D’accord : ${c.heures} h de jeu par vie, à partir de la prochaine génération.`;
      case 'voies': E.solitaires = c.solitaires; break; // à la prochaine génération ; rien n'est effacé
      case 'classes': E.specialiser = c.specialiser; break;
      case 'jouent': { if (!Array.isArray(c.classes) || !c.classes.length || c.classes.some(x => !Y.TOUTES.includes(x))) throw new Error('il faut au moins une classe'); E.jouent = Y.TOUTES.filter(x => c.classes.includes(x)); publier();
        const n = E.jouent.length, l = E.jouent.map(x => CLASSES[x]), noms = n === Y.TOUTES.length ? 'les 12 classes jouent' : n === 1 ? `seule la classe ${l[0]} joue` : `${n} classes jouent (${l.join(', ')})`;
        return pareilles(E.jouent, E.jouentJour) ? `Rien ne change : ${noms}.` : `D’accord, à partir de la prochaine génération : ${noms}. Rien n’est effacé.`; }
      case 'plans': if (!(Number.isInteger(c.neufs) && c.neufs >= 0 && c.neufs <= 60)) throw new Error('part de plans neufs impossible'); E.plans.neufs = c.neufs; break;
      case 'effectif': { const max = effectif().max; if (c.persos !== null && !(Number.isInteger(c.persos) && c.persos % 48 === 0 && c.persos >= 48 && c.persos <= max)) throw new Error(`nombre de persos impossible : de 48 à ${max}, par 48`);
        E.effectif = c.persos; publier(); const n = voulus(); return n === actifs() ? `Ils sont ${n}.` : `D’accord : ${n} persos à partir de la prochaine génération. Rien n’est effacé.`; }
      case 'mission': { if (c.donjon === 'rush') { if (missions.enCours) throw new Error('une mission est déjà en cours'); missions.lancer({ donjon: null, taille: c.taille, heures: c.heures, zone: E.zone, classes: E.jouent.slice() }).catch(e => dire('Mission : ' + e.message)); return 'Le rush est lancé. Ils répètent d’abord, puis ils y vont pour de vrai.'; }
        const d = missions.possibles(E.zone, savoir, E.jour).find(x => x.cle === c.donjon); if (!d) throw new Error('personne à l’école ne sait encore entrer dans ce donjon'); if (missions.enCours) throw new Error('une mission est déjà en cours');
        missions.lancer({ donjon: plan.portes.find(x => x.cle === c.donjon), taille: c.taille, zone: E.zone, classes: E.jouent.slice() }).catch(e => dire('Mission : ' + e.message)); return 'La mission est lancée. Ils répètent d’abord, puis ils y vont pour de vrai.'; }
      case 'missionStop': missions.arreter(); publier(); return 'La mission est arrêtée.';
      case 'recommencer': return recommencer();
      case 'toutEffacer': return toutEffacer();
      case 'arreter': setTimeout(quitter, 200); return 'L’école s’arrête et enregistre tout.';
      case 'verdict': { const d = E.decouvertes.find(x => x.id === c.id); if (!d || d.etat !== 'à vérifier') throw new Error('découverte introuvable'); const oui = c.valeur === 'accepter'; d.etat = oui ? 'adoptée' : 'refusée'; d.raison = oui ? null : 'Refusée par toi.';
        if (d.cle === 'exces') E.accepteExces = oui; if (oui && String(d.cle).startsWith('raccourci-')) E.accepteRaccourcis = [...new Set([...E.accepteRaccourcis, d.cle.slice(10)])]; if (d.enAttente) {
          if (oui) { d.adoptePar = E.persos.length; if (E.attente && E.attente.avance) E.candidat = d.poids; else { combat.remplacer(d.poids); reference = Float32Array.from(d.poids); } }
          E.attente = null; d.enAttente = false; delete d.poids;
        } break; }
    }
    publier(); return null;
  }
  // Avant toute remise à zéro : une copie complète dans son propre dossier. Si elle échoue, on ne touche à rien.
  function copier(quoi) { const nom = `${quoi}-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}`; try { sauver(path.join(sauvegardes, nom), aSauver(), { nom: 'ecole', version: VERSION }); } catch (e) { throw new Error('La copie de sécurité a échoué, rien n’a été changé : ' + e.message); } return nom; }
  function renaitre() { tour++; gen = null; if (E.jour && !E.courbes.some(c => c.jour === E.jour)) E.jour--; direct.clear(); for (const p of E.persos) { delete p.fin; p.points = 0; } equipe.vider(); E.decouvertes.forEach(raconter); }
  // Tous les comptes repartent au niveau 1 tout de suite ; cerveaux, mémoire commune, découvertes et courbes restent.
  function recommencer() {
    const copie = copier('avant-recommencer'); renaitre(); E.remises.push({ jour: E.jour, vies: E.vies, date: new Date().toISOString() }); if (E.remises.length > 100) E.remises.shift();
    fil('Tous les comptes repartent au niveau 1, avec tout ce qu’ils ont appris', 'info'); enregistrer(); publier(); if (phase === 'pause') return `Tout le monde est revenu au niveau 1, avec tout ce qu’ils ont appris. Appuie sur Reprendre. Copie : sauvegardes/${copie}`; return `C’est reparti au niveau 1. Ils gardent ce qu’ils ont appris. Copie : sauvegardes/${copie}`;
  }
  // Cerveaux neufs, plus aucune découverte : génération 0. Seuls restent les réglages (objectifs, puissance) et la note de l'IA actuelle.
  function toutEffacer() {
    const copie = copier('avant-tout-effacer'); renaitre(); Object.assign(E, neuf()); for (const T of tous()) Y.aligner(T, autres); numeroDecouverte = 0; peupler(E.enJeu = voulus());
    for (const [m, creer] of [...Y.VOIES.map(v => [voyages[v], V.creer]), [combat, C.creerPoids]]) { m.W = creer(h); m.m = new Float32Array(m.W.length); m.v = new Float32Array(m.W.length); m.t = 0; if (m.tp) m.tp = []; }
    reference = Float32Array.from(combat.W); savoir = new Savoir(); savoirVersion++; savoirTexte = JSON.stringify(savoir.versJSON()); bassin.length = 0; vitesse = rythme = null;
    fil('Tout est effacé : génération 0, cerveaux neufs', 'info'); enregistrer(); publier(); return `Tout est effacé : génération 0.${phase === 'pause' ? ' Appuie sur Reprendre.' : ''} Copie : sauvegardes/${copie}`;
  }
  // La fiche complète d'un perso, demandée quand on clique sur lui.
  function fiche(id) {
    const p = E.persos[id - 1], d = direct.get(id); if (!p) return null; const base = { id, nom: p.nom, classe: CLASSES[p.classe], voie: p.voie || null, decouvertes: p.decouvertes, jour: E.jour, plan: p.plan ? PL.decrirePour(E.plans, p.classe, p.plan, nomSort) : null };
    if (!d) return { ...base, niveau: null }; const { fiche: f, etape: _, etapes: __, ...reste } = d; return { ...base, ...reste, ...f, total: Math.round(d.points), histoire: f.histoire.map(([temps, texte]) => ({ temps, texte })) };
  }
  const publier = () => { if (tableau) tableau.publier(etat()); };
  function aSauver() { return { ...E, voyages: Object.fromEntries(Y.VOIES.map(v => [v, voyages[v].versJSON()])), combat: combat.versJSON(), reference, savoir: savoir.versJSON(), bassin: bassin.slice(-COMBATS_SAUVES), graine: tirer(), reglage: choix.reglage }; }
  function enregistrer() {
    try { sauver(sauvegardes, aSauver(), { nom: 'ecole', version: VERSION }); sauvegarde = { date: new Date().toISOString(), enCours: false, erreur: null }; }
    catch (e) { sauvegarde = { ...sauvegarde, erreur: 'La sauvegarde a échoué : ' + e.message }; dire(sauvegarde.erreur); }
  }

  tableau = await creerServeur({ port, surCommande: commande, surFiche: fiche, surVainqueurs: () => VQ.lister(E.vainqueurs), surVainqueur: id => VQ.detail(E.vainqueurs, id), surFilm: lireFilm, surStats: n => ST.lire(E.stats, n, CLASSES), monde: plan.dessin }); publier();
  const horloge = setInterval(publier, 1000), minuterie = setInterval(() => { if (phase === 'joue' && E.jour) enregistrer(); }, 60000);
  const enPause = () => (phase === 'pause' ? new Promise(r => reveils.push(r)) : null);
  let derniereMesure = 0;
  async function unTour() {
    await enPause(); if (arret) return; if (!E.ecole.length) { await mesurer(); derniereMesure = Date.now(); if (arret) return; }
    if (!E.plans.classes.some(V => V.rejoues) && bassin.length >= COMBATS_SAUVES / 2) { // sauvegarde d'avant les plans : deux premiers tris avec les combats qu'ils avaient déjà vécus
      activite = 'Ils comparent leurs premiers plans sur les combats déjà vécus'; for (let k = 0; k < 24 && !arret && phase === 'joue'; k += classesParTour()) if (!await comparerPlans()) break; if (arret) return; etat(); }
    if (!E.tenues.commun.n && bassin.length >= COMBATS_SAUVES / 2) { // sauvegarde d'avant : leurs combats déjà vécus servent tout de suite
      activite = 'Ils comparent leur équipement sur les combats déjà vécus'; etat(); for (let k = 0; k < 36 && !arret && phase === 'joue'; k += equipe.nombre) if (!await comparerTenues()) break; if (arret) return; }
    activite = E.jour ? 'Ils jouent' : 'Génération 0 : cerveaux neufs, tirés au hasard sur ce PC'; const j = await vivreUneJournee(); if (arret || !j) return; await enPause(); if (arret) return;
    activite = 'Ils rejouent leurs combats pour progresser';
    etat(); const vies = E.secondes - j.debut; passerA('apprendre', dureeEntrainement(vies)); await sEntrainer(dureeEntrainement(vies)); if (arret) return;
    passerA('verifier', allure().reste); await verifierProgres(); if (arret) return; if (Date.now() - derniereMesure > 20000 || E.jour < 4) { await mesurer(); derniereMesure = Date.now(); }
    etat(); if (E.secondes > j.debut) { rythme = Math.round(j.vies * 3600 / (E.secondes - j.debut)); E.allure = { vie: vies * equipe.nombre / j.vies, reste: Math.max(0, E.secondes - j.debut - vies - dureeEntrainement(vies)) }; }
  }
  const boucle = (async () => {
    for (let rates = 0; !arret;) try { await unTour(); rates = 0; } catch (e) { // une erreur imprévue : on recommence, trois fois de suite au plus
      if (arret) break; gen = null; dire('Journée ratée : ' + (e.stack || e)); if (++rates >= 3) throw e; await new Promise(f => setTimeout(f, 3000 * rates));
    }
  })().catch(e => { if (!arret) { phase = 'erreur'; message = 'L’école s’est arrêtée : ' + e.message; dire(message + '\n' + e.stack); publier(); return e; } }); // rend l'erreur : le lanceur peut relancer
  return { adresse: tableau.url, etat, commande, fini: boucle, voyages, combat, get reference() { return reference; }, interne: { E, bassin, get savoir() { return savoir; }, decouvrir, mettreDeCote, equipe }, async arreter({ presse } = {}) {
    if (arret) return; arret = true; phase = 'arret'; message = 'L’école est arrêtée'; clearInterval(horloge); clearInterval(minuterie); reveils.splice(0).forEach(f => f()); enregistrer(); publier();
    missions.arreter(); await equipe.fermer(presse ? 0 : 500); await tableau.fermer();
  } };
}

// Ce que l'école garde des données : les cartes à leurs vraies positions et les passages (pour le dessin seulement, les persos ne le reçoivent jamais), les donjons, le nom des sorts.
function lirePlan(fichiers) {
  const monde = lireJson(fichiers.monde), jeu = lireJson(fichiers.jeu), connues = new Set(ouvrir(monde, ENTIER)), region = c => c.region || DEPART, donjonsBruts = lireDonjons(monde, jeu).filter(d => connues.has(d.cle)), l = Object.values(monde.cartes).filter(c => connues.has(region(c))), la = new Set(l.map(c => c.id)), liens = new Set(), parRegion = {};
  const grande = Object.fromEntries([...connues].map(r => { const d = donjonsBruts.find(x => x.cle === r && !estDepart(r)), porte = d && monde.cartes[d.entree]; return [r, porte ? region(porte) : r]; }));
  for (const g of new Set(Object.keys(REGIONS).map(r => grande[r]).filter(Boolean))) parRegion[g] = 0;
  for (const c of l) { parRegion[grande[region(c)]]++; for (const s of c.sorties) if (la.has(s.vers) && s.vers !== c.id) liens.add(Math.min(c.id, s.vers) + '-' + Math.max(c.id, s.vers)); }
  const donjons = donjonsBruts.map(d => ({ ...d, nombre: d.salles.length, etapes: etapesDe({ ...d, salles: d.salles.length }) }));
  const objetsNoms = {}; for (const [id, o] of Object.entries(monde.objets)) if (PLACES_DU_TYPE[o.type]) objetsNoms[id] = { nom: o.nom, niveau: o.niveau || 1, pano: o.pano > 0 ? o.pano : null }; const panos = Object.fromEntries(Object.entries(monde.panoplies || {}).map(([id, p]) => [id, p.nom]));
  return { donjons, objetsNoms, panos, sortsNoms: Object.fromEntries(Object.entries(jeu.sorts).map(([i, s]) => [i, s.nom])), plan: { portes: donjonsBruts.map(d => ({ cle: d.cle, nom: d.nom, nomBoss: d.boss, places: Math.min(8, ...d.salles.map(id => { const c = Object.values(jeu.cartes).find(x => x.id === id); return c && c.places ? c.places[0].filter(x => parseInt(c.cases[x], 16) & 1).length : 8; })), salles: d.salles.map(carte => ({ carte })) })), region: new Map(l.map(c => [c.id, grande[region(c)]])), grande, parRegion, regions: Object.fromEntries(Object.keys(ZONES).map(z => [z, ouvrir(monde, z)])),
    dessin: { cartes: l.map(c => ({ id: c.id, x: c.x, y: c.y, zone: c.zone, region: region(c), lieu: c.lieu || REGIONS[region(c)], pnj: c.pnj.length > 0, monstres: c.especes.length > 0 })), liens: [...liens].map(x => x.split('-').map(Number)), donjons: donjons.map(d => ({ cle: d.cle, nom: d.nom, region: d.cle, entree: d.entree, salles: d.salles, boss: d.boss })) } } };
}

// Un combat type, pour mesurer la vitesse du PC sur ce que l'école fait vraiment (outils/puissance.js).
async function essai({ fichiers }) {
  const D = require('../moteur/regles.js').preparer(lireJson(fichiers.jeu)), M = require('../monde/monde.js').creerMonde(lireJson(fichiers.monde), D);
  const { creerControle, rejouer } = require('./controle.js'), combats = creerControle(D, M, 16, 5), pilote = C.creerPilote(C.creerPoids(new Hasard(1))); let i = 0;
  return () => { rejouer(D, combats[i++ % combats.length], pilote); };
}
module.exports = { demarrer, essai };
