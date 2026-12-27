'use strict';
// Un ouvrier de l'école : il fait vivre des petits mondes, rejoue des combats avec des idées nouvelles et mesure les progrès.
const fs = require('fs');
const { ouvrier } = require('../outils/ouvriers.js'), { Hasard } = require('../moteur/hasard.js'), { preparer } = require('../moteur/regles.js');
const { creerMonde } = require('../monde/monde.js'), { Personnage, fiche: ficheObjet } = require('../monde/personnage.js'), { vivre, naitre } = require('../vie/vie.js'), { nomQuete } = require('../vie/quetes.js'), { Savoir } = require('../vie/savoir.js');
const C = require('../cerveau/combat.js'), { refaire } = require('../vie/plans.js'), { jouerPaires } = require('./tenues.js'), { creerControle, rejouer, valeur, donneesIA } = require('./controle.js'), { rang, etapesDe, rangDe } = require('./etapes.js'), { ouvrir, ENTIER, sansDepart, DEPART, estDepart, lireDonjons } = require('./zones.js');

require('./poids.js'); // rien ne pèse, pour l'instant
const { fichiers, nbControle } = ouvrier.donnees, brut = JSON.parse(fs.readFileSync(fichiers.jeu, 'utf8')), D = preparer(brut);

// Ce que les persos ont tenté et que les règles du serveur refusent. Ce qui n'est pas simulé (« frontiere », « pas simulé ») n'en fait pas partie.
let refus = 0; const compter = l => { if (Array.isArray(l)) for (const e of l) if (e && e.t === 'refus' && e.raison !== 'frontiere' && e.raison !== 'pas simulé') refus++; };
// Le monde, un par zone, fabriqué la première fois qu'on en a besoin : il ne change jamais ensuite.
const mondes = new Map(); let autres = null; // autres : les donjons en plus de celui d'Incarnam, et leurs étapes
function mondeDe(zone, fermes = []) { // fermes : les donjons fermés par le joueur
  const cle = [zone, ...fermes].join('-'); let M = mondes.get(cle); if (M) return M; const json = JSON.parse(fs.readFileSync(fichiers.monde, 'utf8'));
  if (!autres) autres = lireDonjons(json, brut).filter(d => !estDepart(d.cle)).map(d => ({ cle: d.cle, salles: new Set(d.salles), etapes: etapesDe({ ...d, salles: d.salles.length }) }));
  if (sansDepart(zone)) for (const c of Object.values(json.cartes)) if (!c.region || c.region === DEPART) c.region = 'ferme'; // Incarnam fermé : ses cartes n'existent pour personne
  const regions = ouvrir(json, zone, fermes); mondes.set(cle, M = creerMonde(json, D, { groupesFixes: 'origine', regions })); M.regionsOuvertes = regions;
  for (const k of ['prendre', 'actionner', 'repondre']) { const f = M[k]; M[k] = (...x) => { const r = f.apply(M, x); compter(r && r.evenements || r); return r; }; }
  return M;
}
{ const f = Personnage.prototype.utiliser; Personnage.prototype.utiliser = function (...x) { const r = f.apply(this, x); if (!r) refus++; return r; }; }

const { idee } = require('./idee.js'), { masquer } = require('./portes.js');
const varier = (W, numero, signe, force) => { const e = idee(numero, W.length), w = new Float32Array(W.length); for (let i = 0; i < w.length; i++) w[i] = W[i] + signe * force * e[i]; return w; };

let savoir = null, savoirVersion = -1, controle = null; const combats = new Map();
// Un combat ne dépend pas de la zone : cartes, monstres et objets y sont les mêmes. On prend le monde déjà prêt.
const unMonde = () => mondes.values().next().value || mondeDe(ENTIER);
const mondeEntier = () => mondeDe(ENTIER); // l'examen fait naître ses persos à Incarnam
const lireCombat = (c, M = unMonde()) => ({ carte: c.carte, graine: c.graine, donjon: c.donjon, grades: c.grades.map(([id, g]) => D.monstres.get(id).grades[g]), persos: c.persos.map(p => Personnage.depuisJSON(D, M, p)) });
const ecrireCombat = c => ({ carte: c.carte, graine: c.graine, donjon: c.donjon, gagne: c.gagne, tours: c.tours, exces: c.exces || 0, grades: c.grades.map(g => [g.id, g.grade]), persos: c.persos.map(p => p.versJSON()) });
function lot(t) { if (t.oublier) for (const k of combats.keys()) if (k < t.oublier) combats.delete(k); const M = unMonde(); return t.lot.map(([k, texte]) => { let c = combats.get(k); if (!c) combats.set(k, c = lireCombat(JSON.parse(texte), M)); return c; }); }
const noteDe = (r, c, o) => (r.exces && !o.accepteExces ? 0 : valeur(r, c, o)); // dépenser plus de PA que reçus : rien, tant que le joueur n'a pas dit oui

// La fiche d'un perso, pour le tableau de bord seulement.
const PLACES = { 0: 'Amulette', 1: 'Arme', 2: 'Anneau', 3: 'Ceinture', 4: 'Anneau', 5: 'Bottes', 6: 'Coiffe', 7: 'Cape', 8: 'Familier', 15: 'Bouclier' };
const fiche = (a, M) => { const p = a.p; return { pdv: Math.round(p.pdv), pdvMax: p.pdvMax, kamas: p.kamas, carac: { ...p.carac }, capital: p.capital, pointsSort: p.pointsSort, sac: p.sac.size, objets: [...p.sac].slice(0, 60).map(([id, n]) => ({ id, nom: M.nomObjet(id), n: typeof n === 'number' ? n : 1 })),
  sorts: [...p.sorts].map(([id, n]) => ({ nom: D.sorts.get(id)?.nom || 'sort ' + id, niveau: n })), stuff: Object.entries(p.equipe).filter(([, x]) => x).map(([k, x]) => ({ place: PLACES[k] || 'Autre', id: x.objet, nom: M.nomObjet(x.objet), niveau: M.objet(x.objet)?.niveau || 1 })),
  quetes: [...p.quetes].map(([id, x]) => ({ nom: nomQuete(id), finie: !!x.finie })), gagnes: a.gagnes, morts: a.morts, points: Object.fromEntries(Object.entries(a.detail).map(([k, v]) => [k, Math.round(v)])), histoire: a.journal.slice(-40), temps: Math.round(p.temps) }; };

// jusqu'où il est allé dans chaque autre donjon : { cle: rang de l'étape }, seulement ceux où il a fait quelque chose
function etapesAutres(a) { const r = {}; for (const { cle, etapes } of autres) { const x = a.donjons[cle], k = x ? rangDe(etapes, x) : 0; if (k) r[cle] = k; } return r; }
// Incarnam fermé : ils naissent comme d'habitude (niveau 1, rien dans le sac), mais au zaap d'Astrub, et c'est là qu'ils se réveillent.
const REVEIL = 7411;
function aAstrub(M, persos) { const z = M.carte(REVEIL); for (const p of persos) { p.carte = REVEIL; p.case = z.zaap; p.sauvegarde = { carte: REVEIL, case: z.zaap }; } return persos; }
const cacherPortes = (s, fermes) => { if (fermes && fermes.length) masquer(s, new Set(autres.filter(d => fermes.includes(d.cle)).flatMap(d => [...d.salles]))); return s; };
const TRAVAUX = {
  // Un petit monde : quelques persos naissent et vivent leur vie, chacun avec son plan (caractéristiques et sorts).
  vie(t) {
    const M = mondeDe(t.zone, t.fermes), nomCarte = id => M.nomCarte(id), region = id => { const c = M.carte(id); return c && c.region || DEPART; };
    if (t.savoirVersion !== savoirVersion) { savoir = Savoir.depuisJSON(JSON.parse(t.savoir)); savoirVersion = t.savoirVersion; }
    refus = 0; const hasard = new Hasard(t.graine), local = cacherPortes(savoir.copier(), t.fermes).ouvrirCarnet(), pilote = C.creerPilote(t.combat);
    const ctx = { D, M, regions: M.regionsOuvertes, savoir: local, hasard, pilotes: () => pilote, objectifs: t.objectifs, accepteExces: t.accepteExces, accepteRaccourcis: t.accepteRaccourcis };
    const persos = naitre(ctx, t.persos.length, i => ({ nom: t.persos[i].nom, classe: t.persos[i].classe })); if (sansDepart(t.zone)) aAstrub(M, persos); if (sansDepart(t.zone) || t.fermes && t.fermes.length) local.ferme = id => !M.carte(id);
    let envoi = Date.now(), direct = new Map(), faits = []; const ames = new Map(), envoyer = () => { for (const [id, d] of direct) d.fiche = fiche(ames.get(id), M); ouvrier.dire({ tour: t.tour, direct: [...direct.values()], faits }); direct = new Map(); faits = []; };
    const suivre = (a, phrase, type) => {
      const p = a.p, r = t.persos[a.rang]; ames.set(r.id, a);
      direct.set(r.id, { id: r.id, niveau: p.niveau, xp: Math.max(0, Math.min(1, (p.xp - M.xp[p.niveau - 1]) / ((M.xp[p.niveau] - M.xp[p.niveau - 1]) || 1))), vie: p.pdv / p.pdvMax, carte: p.carte, region: region(p.carte), lieu: nomCarte(p.carte), enTrainDe: phrase, groupe: a.groupe ? 'Groupe de ' + a.groupe.chef.nom : null, points: a.points, combats: a.combats, etape: rang({ cle: a.donjons[DEPART].clef, donjon: a.donjon, salles: a.salles, boss: a.boss }), etapes: etapesAutres(a) });
      if (type === 'trouvaille' || type === 'salle' || type === 'boss' || (type === 'niveau' && p.niveau >= t.niveauRemarquable)) faits.push([type, a.nom, phrase, p.niveau]);
      const n = Date.now(); if (n - envoi > 400) { envoi = n; envoyer(); }
    };
    // une victoire part tout de suite : elle est gardée même si l'école s'arrête avant la fin de ce petit monde
    let victoires = 0; const vainqueur = v => ouvrier.dire({ tour: t.tour, vainqueur: { ...v, cle: t.graine + '-' + ++victoires, voie: t.solitaires ? 'solitaire' : 'libre', equipe: v.equipe.map(({ rang: k, ...q }) => ({ id: t.persos[k].id, ...q })) } });
    const r = vivre(ctx, persos, { poids: t.persos.map(p => (p.idee ? varier(t.voyage, p.idee[0], p.idee[1], t.forceV) : t.voyage)), duree: t.duree, decisions: t.decisions, solitaires: t.solitaires, combatsMax: t.combatsMax, suivre, suivis: t.suivis, vainqueur, plans: t.plans, gouts: t.gouts });
    envoyer();
    return { persos: r.persos.map((p, i) => ({ ...p, id: t.persos[i].id, region: region(p.lieu), etapes: etapesAutres(p), lieu: nomCarte(p.lieu), journal: p.journal.slice(-40) })), trouvailles: r.trouvailles, combats: r.combats.map(c => JSON.stringify(ecrireCombat(c))), carnet: JSON.stringify(local.prendreCarnet().versJSON()), refus };
  },
  // Rejouer les mêmes combats vécus avec des idées différentes : qui s'en sort le mieux ? -> pour chaque idée, sa note sur tout le lot, puis sur les combats de chaque classe (NaN : aucun)
  idees(t) {
    const L = lot(t), qui = L.map(c => [...new Set(c.persos.map(p => p.classe))]);
    return t.idees.map(([n, s]) => { const p = C.creerPilote(varier(t.combat, n, s, t.force)), v = Array(13).fill(0), nb = Array(13).fill(0); L.forEach((c, i) => { const x = noteDe(rejouer(D, c, p), c, t.objectifs); v[0] += x; nb[0]++; for (const k of qui[i]) { v[k] += x; nb[k]++; } }); return v.map((x, k) => x / nb[k]); });
  },
  // Rejouer les mêmes combats vécus comme si ceux de cette classe avaient suivi un autre plan depuis leur naissance : même niveau, même équipement, même hasard.
  plans(t) {
    const L = lot(t), p = C.creerPilote(t.combat);
    return t.plans.map(plan => { let v = 0, g = 0; for (const c of L) { const c2 = { ...c, persos: c.persos.map(q => (q.classe === t.classe ? refaire(plan, q) : q)) }, r = rejouer(D, c2, p); v += noteDe(r, c2, t.objectifs); if (r.gagne) g++; } return [v, g]; });
  },
  // Rejouer les combats serrés de cette classe avec d'autres tenues : une pièce, une panoplie ou tout le reste, avec et sans.
  tenues(t) { const L = lot(t), M = unMonde(), connus = t.connus.filter(o => { const f = ficheObjet(M, o); return f && f.places; }), { r, nus, joues } = jouerPaires(D, L, t.classe, connus, new Hasard(t.graine), C.creerPilote(t.combat), noteDe, t.objectifs, t.favoris); return { r, nus, joues }; },
  // Comparer deux façons de jouer sur les mêmes combats, et dire ce qui change dans la façon de jouer.
  epreuve(t) {
    const L = lot(t), jouer = W => { const compte = { sorts: {}, pas: 0, coups: 0, distance: 0, tours: 0 }, p = C.creerPilote(W, { compte }), v = [], g = []; for (const c of L) { const r = rejouer(D, c, p); v.push(noteDe(r, c, t.objectifs)); g.push(r.gagne ? 1 : 0); } return { v, g, compte }; };
    return [jouer(t.avant), jouer(t.apres)];
  },
  // Combats de contrôle, jamais utilisés pour apprendre.
  controle(t) {
    if (!controle) controle = creerControle(D, mondeEntier(), nbControle);
    const p = t.ia ? require('../moteur/repere/joueur.js')(D, donneesIA(brut), 5) : C.creerPilote(t.combat); let g = 0;
    for (let i = t.de; i < t.a; i++) if (rejouer(D, controle[i], p).gagne) g++;
    return g;
  },
  raconter(t) { return require('./raconter.js')(D, mondeEntier(), lireCombat(JSON.parse(t.combatTexte)), C.creerPilote(t.combat)); },
};
ouvrier.recevoir(async t => TRAVAUX[t.type](t));
