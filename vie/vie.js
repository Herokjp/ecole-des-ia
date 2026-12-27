'use strict';
// La vie d'un petit monde : quelques persos naissent à leur vrai point de départ et se débrouillent.
// À chaque instant, celui dont l'heure est la plus en retard agit. Il a le choix entre TOUT ce qui est permis là où il est ;
// son cerveau de voyage note chaque choix d'après des faits. Rien ici ne dit ce qu'il faudrait faire.
const { Hasard } = require('../moteur/hasard.js');
const { combattre } = require('../moteur/partie.js');
const { partager, donner, etoiles, REGLAGES } = require('../monde/recompenses.js');
const DROP = 3, BUTIN = { ...REGLAGES, drop: DROP }; // chances de butin multipliées par 3, choix du joueur (1 : comme les monstres du jeu d'origine) ; l'XP, les kamas et le seuil de prospection ne changent pas
const { fiche: ficheObjet } = require('../monde/personnage.js');
const { Savoir } = require('./savoir.js');
const { nomQuete } = require('./quetes.js'), { suivre: suivrePlan } = require('./plans.js'), { meilleure, shabiller, envies, variable, progres } = require('./tenue.js');
const { photographier, ajouterCoups, donjonDuBoss, DONJONS } = require('./photo.js');
const { Releve } = require('./releve.js');
const V = require('./cerveau-voyage.js');
const { T, F, NB_ENTREES } = V;

const HEURE = 3600;
const REFLEXION = 1.5;          // secondes comptées à chaque choix (convention : empêche les choix gratuits en boucle)
const LECTURE = 2;              // secondes par réponse de dialogue (convention)
const OUBLI_DETOUR = 900;       // un chemin fermé est évité un quart d'heure
const ATTENTE = 30, REPOS_MAX = 600;
const PLACEMENT = 45;           // Constant.TIME_START_FIGHT : on peut rejoindre un combat pendant ce temps
const OUBLI_RETOUR = 1800;      // un point gagné une demi-heure plus tard compte environ un tiers dans « ce que ça a rapporté »
const PROMESSE = 600;           // rejoindre un groupe engage pour dix minutes : « rester ou partir ? » se repose ensuite toutes les dix minutes, ou après une défaite (convention)
const GROUPE_MAX = 8;           // GameClient.inviteParty
const DUREE = 6 * HEURE, DECISIONS = 4000;
const MIEUX = 0.01;             // à partir de quel écart une tenue compte comme meilleure (en part de combats gagnés, voir ecole/tenues.js)
const DETOUR = 0.02;            // chances qui restent à un choix qui mène à un donjon que sa classe rate, pour un perso qui a choisi de passer à autre chose (voir freiner)

// ---------------------------------------------------------------- points : barème, lots des donjons, départ d'Incarnam et contrôle des comptes, tout est dans lots.js
const L = require('./lots.js'), { SUITES, SUITES_LARGE, suitesDe, prix, OBJECTIFS, bareme, poids: poidsObjectif } = L, LOTS = L.LOTS.map(l => l.cle).filter(c => c !== 'boss');

// ---------------------------------------------------------------- un perso et ce qui lui arrive
class Ame {
  constructor(p, rang, poids, pilote, donjons) {
    this.donjons = {}; for (const d of donjons) this.donjons[d.cle] = { entre: 0, salles: 0, boss: false, temps: null, clef: d.clef == null ? null : false /* null : porte sans clef */, dons: [], gagnees: 0 /* salles gagnées dans cette vie, une par bit */, paye: false, chrono: null, raccourci: false, douteux: 0 /* salles gagnées avec des PA de trop, une par bit */ };
    this.p = p; this.rang = rang; this.poids = poids; this.pilote = pilote; this.nom = p.nom;
    this.points = 0; this.detail = {}; this.rangs = {}; this.vus = new Set(); this.ici = new Set(); /* carte et espèce déjà aperçues : carte * 10000 + monstre */ this.fait = new Map(); this.faitCarte = new Map(); // carte -> nombre de choses différentes que j'y ai essayées
    this.gestes = []; this.gains = []; this.groupe = null; this.place = null; this.promesse = 0; this.plan = null; this.evite = null; this.refus = new Map();
    this.gardeCarac = 0; this.gardeSort = 0; this.depense = [0, 0, 0, 0, 0, 0]; /* points mis dans chaque caractéristique */ this.aVoir = []; this.eveil = true; this.fini = false; this.bloque = false; this.vide = 0;
    this.decisions = 0; this.combats = 0; this.gagnes = 0; this.morts = 0; this.nouveautes = 0; this.enGroupe = 0 /* combats à plusieurs */; this.regions = {}; this.arrivees = {}; /* région -> première arrivée { temps, niveau } */ this.region = null; this.niveauDepart = null; /* le plus haut niveau auquel il a quitté Incarnam */ this.dernierLot = 0;
    this.lances = {}; this.journal = []; this.lieuxMorts = []; this.enTrainDe = ''; this.carteVue = null; this.niveauVu = p.niveau; this.monstresVus = new Set(); this.cartesVues = new Set(); this.voulus = null; this.gout = null; this.manques = null; this.manquesPour = '';
    this.releve = new Releve(p.niveau); /* son carnet de route, pour la page Statistiques */ this.reveil = null; /* le geste qui a choisi l'endroit où il se réveille après une défaite ; null : là où il est né */ this.passage = null; /* donjon en cours : { d, force, salles } */ this.envies = new Map(); /* donjon -> son tirage de la vie, de 0 à 1 */ this.freins = new Set(); /* donjons qu'il a laissés pour autre chose */ this.echecs = new Map(); /* donjon -> { niveau, force (la somme des niveaux de l'équipe), tenue, revanche } la dernière fois qu'il y a perdu */
  }
  // le donjon d'Incarnam, sous ses noms de toujours
  get donjon() { return this.donjons.incarnam.entre; } get salles() { return this.donjons.incarnam.salles; } get boss() { return this.donjons.incarnam.boss; } get tempsBoss() { return this.donjons.incarnam.temps; } get dons() { return this.donjons.incarnam.dons; }
}
// Les donjons des régions ouvertes ; jeu.json d'avant la version 4 : seulement celui d'Incarnam.
function donjonsDe(D, regions) {
  const l = (D.donjons || []).filter(d => regions.has(d.cle) && d.salles.length); if (l.some(d => d.cle === 'incarnam')) return l;
  const S = D.donjon || []; return [{ cle: 'incarnam', nom: "Donjon d'Incarnam", clef: 8545, salles: S, boss: S.length ? S[S.length - 1].groupe.slice(-1)[0][0] : -1 }, ...l];
}
const duDonjon = d => (d.cle === 'incarnam' ? 'du donjon' : /^donjon/i.test(d.nom) ? 'du d' + d.nom.slice(1) : 'du donjon ' + d.nom);
// Une entrée réglée pour Incarnam garde sa valeur jusqu'à `plein`, puis monte de moins en moins vite : un cerveau appris là-bas reste juste.
const tasse = (x, plein = 1) => (x > plein ? plein * (1 + Math.log(x / plein) / 2) : x < -plein ? -plein * (1 + Math.log(-x / plein) / 2) : x);

function vivre(ctx, persos, options = {}) {
  const { D, M, savoir, hasard } = ctx, battre = ctx.combattre || combattre, duree = options.duree || DUREE, decisionsMax = options.decisions || Math.max(DECISIONS, Math.round(500 * duree / HEURE)), raconter = options.raconter !== false;
  const regions = new Set(ctx.regions || M.options?.regions || M.regions || ['incarnam']), objectifs = { ...OBJECTIFS, ...ctx.objectifs }, B = bareme(objectifs, regions), combatsMax = options.combatsMax ?? 200;
  const poidsDe = i => { const w = options.poids || ctx.voyage; return Array.isArray(w) ? w[i % w.length] : w; };
  const etat = M.nouvelEtat ? M.nouvelEtat() : null; if (etat) for (const p of persos) p.etatMonde = etat; // portes et ressources du petit monde
  const donjons = donjonsDe(D, regions);
  const ames = persos.map((p, i) => new Ame(p, i, poidsDe(i), ctx.pilotes(p), donjons)); if (options.gouts) ames.forEach((a, i) => { a.gout = options.gouts[i] || null; }); // gout : ce que sa classe a appris de l'équipement (ecole/tenues.js) ; null : pas assez de preuves, il choisit comme avant
  const large = regions.size > 1, suites = suitesDe(regions), tasser = large ? tasse : x => x; if (large) savoir.large = true;
  const lieux = new Map(), combats = [], trouvailles = []; let vusCombats = 0;
  const salleDe = new Map(donjons.flatMap(d => d.salles.map((s, i) => [s.carte, { d, n: i + 1 }])));
  const nomMonstre = (id, vu) => (D.monstres.get(id)?.grades.find(Boolean)?.nom || vu || 'monstre ' + id).trim(); // vu : le nom affiché sur la carte (Épouvantail d'Incarnam, sans combat)
  const nomObjet = id => (M.nomObjet ? M.nomObjet(id) : M.objet(id)?.nom) || 'objet ' + id;
  const nomPnj = id => (M.nomPnj && M.nomPnj(id)) || 'PNJ ' + id;
  const nomCarte = id => (M.nomCarte && M.nomCarte(id)) || (c => c && c.x != null ? `carte ${id} (${c.x},${c.y})` : 'carte ' + id)(M.carte(id));

  // ---- points, journal, récits
  function dire(a, phrase, type = 'action') { if (!raconter) return; a.enTrainDe = phrase; a.journal.push([Math.round(a.p.temps), phrase]); if (a.journal.length > 60) a.journal.shift(); if (options.suivre) options.suivre(a, phrase, type); }
  function gagner(a, source, points) { if (!points) return; a.points += points; a.detail[source] = (a.detail[source] || 0) + points; a.gains.push(a.p.temps, points); a.vide = 0; }
  function suite(a, source, part = 1) { const s = suites[source], r = a.rangs[source] || 0; a.rangs[source] = r + 1; gagner(a, source, part * poidsObjectif(objectifs, s.objectif) * prix(s, r)); }
  const premier = a => { if (large) suite(a, 'premier'); }; // jamais vu par personne de l'école : carte, espèce battue, objet, PNJ
  function nouveau(a, source, cle) { const k = source + ':' + cle; if (a.vus.has(k)) return false; a.vus.add(k); a.nouveautes++; suite(a, source); return true; }
  function trouver(a, cle, phrase, genre, choix = cle) { const t = { cle, choix, qui: a.nom, phrase, genre, temps: Math.round(a.p.temps) }; trouvailles.push(t); savoir.trouver(t); dire(a, phrase, 'trouvaille'); }
  function essaye(a, cle, carte, effets) {
    const neuf = savoir.essayer(cle, carte, a.nom, effets), c = savoir.choix.get(cle);
    const n = a.fait.get(c) || 0; a.fait.set(c, n + 1); if (!n && c.carte != null) a.faitCarte.set(c.carte, (a.faitCarte.get(c.carte) || 0) + 1); a.gestes.push(a.p.temps, cle); return neuf;
  }

  // ---- groupes de monstres de ce petit monde
  function lieu(id, temps) {
    let l = lieux.get(id);
    if (!l) { l = { groupes: M.tirerGroupes(id, hasard) || [], retours: [] }; for (const g of l.groupes) g.ne = temps; lieux.set(id, l); }
    for (let i = 0; i < l.retours.length; i++) if (l.retours[i].quand <= temps) {
      const [r] = l.retours.splice(i--, 1), g = r.groupe.fixe && M.retirerGroupe ? M.retirerGroupe(id, r.groupe, hasard) : M.tirerGroupe(id, hasard, l.groupes);
      if (g) { g.ne = g.revenu = r.quand; l.groupes.push(g); }
    }
    return l;
  }
  function retourGroupe(id, groupe, temps) { // compté depuis le début du combat (GameMap.updatable) ; null : ne revient pas
    const d = M.delaiRetour ? M.delaiRetour(id, groupe, hasard) : hasard.entre(120, 300);
    if (d != null) lieu(id, -1).retours.push({ quand: temps + d, groupe });
  }

  // ---- groupes de persos
  const present = (a, b) => a.p.carte === b.p.carte;
  const libre = a => !a.groupe || a.groupe.chef === a || !present(a, a.groupe.chef);
  const suiveurs = a => (a.groupe && a.groupe.chef === a ? a.groupe.membres.filter(m => m !== a && !m.fini && present(a, m) && m.p.temps <= a.p.temps + PLACEMENT) : []);
  function quitter(a) {
    const g = a.groupe; if (!g) return; a.groupe = null; g.membres = g.membres.filter(m => m !== a);
    if (g.membres.length === 1) g.membres[0].groupe = null; else if (g.chef === a) g.chef = g.membres[0]; // Party.leave
    for (const m of g.membres) m.eveil = true;
  }

  // capabilities & 8 = noTp (ScriptMapData) : Player.cantTP y refuse « .savepos ». C'est le cas de tout Incarnam et du donjon ; seules les cartes 6825 et 6826 (île du tutoriel) l'acceptent.
  const sansTeleport = carte => !!(carte.capacites & 8);
  // Des monstres ici, bientôt de retour, ou dans un combat en placement ? Alors le perso a une issue, même sans aucune sortie : gagner (la salle suivante) ou perdre (son point de sauvegarde).
  const monstresAVenir = p => { const l = lieu(p.carte, p.temps); return !!(l.groupes.length || l.retours.length || ouverts.some(o => o.carte === p.carte)) && peutSeBattre(p.carte); };
  // Carte sans sortie, sans PNJ, sans mécanisme et sans monstre à attendre (salle de donjon vidée qui ne se remplit plus) : un vrai joueur y reste enfermé.
  const enferme = p => { const c = M.carte(p.carte); return !!c && !c.sorties.length && !c.pnj.length && !c.mecanismes.length && !c.decors.length && sansTeleport(c) && !monstresAVenir(p); };

  // ---- arrivée sur une carte : on regarde autour de soi
  // Pas d'attaque à l'arrivée : le serveur ne la vérifie qu'à la fin d'une marche (GameClient.actionAck -> GameMap.onPlayerArriveOnCell), jamais après une téléportation (Player.teleport).
  function arriver(a) {
    const p = a.p, id = p.carte;
    if (a.carteVue !== id) {
      a.releve.arriver(M.carte(id), p.temps, p.niveau, p.xp); a.carteVue = id; a.eveil = true; a.vide = 0;
      if (large) { const r = M.carte(id)?.region || 'incarnam'; if (a.region === 'incarnam' && r !== 'incarnam') partir(a); a.region = r; }
      const neuf = savoir.voirCarte(id, a.nom), jamaisVue = !a.cartesVues.has(id) && nouveau(a, 'carte', id);
      if (jamaisVue) { a.cartesVues.add(id); const r = M.carte(id)?.region || 'incarnam'; a.regions[r] = (a.regions[r] || 0) + 1; if (r !== 'incarnam' && !a.arrivees[r]) a.arrivees[r] = { temps: Math.round(p.temps), niveau: p.niveau }; } // pour le tableau de bord
      if (jamaisVue && neuf) premier(a);
      if (jamaisVue && neuf) trouver(a, 'carte:' + id, `${a.nom} a découvert : ${nomCarte(id)}`, 'carte');
    }
    if (a.passage && salleDe.get(id)?.d !== a.passage.d) finirPassage(a, 0);
    const c = M.carte(id); if (!c) return;
    if (c.pnj.length) for (const x of c.pnj) savoir.voirChoix('p|' + id + '|' + x.id, id);
    for (const g of lieu(id, p.temps).groupes) for (const { id: m, nom } of g.grades) if (!a.ici.has(id * 1e4 + m)) { a.ici.add(id * 1e4 + m); if (savoir.voirMonstre(m, id, a.nom)) trouver(a, 'monstre:' + m, `${a.nom} a vu un ${nomMonstre(m, nom)} pour la première fois`, 'monstre'); }
  }
  // Quitter Incarnam : payé selon le niveau. Revenir puis repartir plus fort ne paie que la différence : une vie touche donc son meilleur départ, une seule fois.
  function partir(a) { a.niveauDepart = Math.max(a.niveauDepart || 0, a.p.niveau); const reste = L.pointsDepart(B, a.niveauDepart) - (a.detail.depart || 0); if (reste > 0) gagner(a, 'depart', reste); }
  function decrire(grades) { const m = new Map(); for (const g of grades) m.set(g.id, (m.get(g.id) || 0) + 1); return [...m].map(([id, n]) => (n > 1 ? n + ' ' : '') + nomMonstre(id)).join(', '); }

  // Un passage dans un donjon : du premier combat jusqu'à la défaite, la victoire contre le boss ou la sortie. Ce qui en a été réussi est raconté à ceux de sa classe.
  // Pas plus fort que le jour de cette défaite : ni son niveau, ni son équipe, ni sa tenue (jugée d'après ce que sa classe a appris).
  const pareil = (a, x, force) => a.p.niveau <= x.niveau && force <= x.force && progres(a.p, a.gout, x.tenue) <= MIEUX;
  function finirPassage(a, boss, perdu = false) { const { d, force, salles } = a.passage; a.passage = null; if (boss) a.echecs.delete(d.cle); else if (perdu) { const x = a.echecs.get(d.cle); a.echecs.set(d.cle, { niveau: a.p.niveau, force: Math.max(force, x?.force || 0), tenue: { ...a.p.equipe }, revanche: salles * 2 >= d.salles.length && !(x && pareil(a, x, force)) /* au moins la moitié des salles : une revanche tout de suite, une seule tant qu'il n'est pas plus fort */ }); } savoir.epreuve(a.p.classe, d.cle, force, boss || (salles / d.salles.length) ** 1.5 / 2); }
  // D'abord son propre échec : il a perdu dans ce donjon, il n'y retourne que plus fort qu'à ce moment-là (un niveau de plus, une équipe plus forte ou un meilleur équipement). Dès qu'il l'est, plus rien ne le freine. Passé près (la moitié des salles), il a droit à une revanche tout de suite.
  // Sinon, passer à autre chose : sa classe rate-t-elle souvent le donjon où mène ce choix ? Savoir.frein dit quelle part de ses persos y va quand même ; un tirage par vie et par donjon dit s'il en est.
  // Devenu plus fort que ceux qui ont raté, il y retourne. Dans un groupe, c'est la moyenne de ceux qui y vont. Vaut pour tout donjon, seulement d'après ce que les leurs ont vécu.
  function freiner(a, k, vers) {
    const s = salleDe.get(vers); if (!s || !savoir.epreuves.size || salleDe.get(a.p.carte)?.d === s.d) return;
    const E = [a, ...suiveurs(a)], niveaux = E.reduce((t, m) => t + m.p.niveau, 0); const rate = E.filter(m => m.echecs.has(s.d.cle)), encore = rate.some(m => { const x = m.echecs.get(s.d.cle); return !x.revanche && pareil(m, x, niveaux); });
    if (rate.length && !encore) return; let f = 0; if (!encore) for (const m of E) f += savoir.frein(m.p.classe, s.d.cle, niveaux) / E.length;
    if (!encore) { if (f > 0.99) return; let u = a.envies.get(s.d.cle); if (u === undefined) a.envies.set(s.d.cle, u = hasard.reel()); if (u < f) return; }
    a.freins.add(s.d.cle); if (!freins) freins = new Float64Array(256).fill(1); if (k >= freins.length) { const n = new Float64Array(2 * k).fill(1); n.set(freins); freins = n; } freins[k] = encore ? 0 : DETOUR; /* 0 : son envie d'y aller est souvent si forte que baisser ses chances ne l'arrête pas */ freine = true;
  }

  // ---- ce que le jeu répond : objets, téléportations...
  function digerer(a, evs) {
    const r = { vers: null, prend: [], donne: [], sauve: false }; if (!evs) return r;
    for (const e of evs) {
      if (e.t === 'carte') r.vers = e.carte ?? e.vers ?? a.p.carte;
      else if (e.t === 'objet') { r.donne.push(e.objet); recevoir(a, e.objet, true); }
      else if (e.t === 'perdu') r.prend.push(e.objet);
      else if (e.t === 'quete') { a.releve.quete(nomQuete(e.quete), e.etat); if (nouveau(a, 'reponse', `quete${e.quete}:${e.etat}:${e.etape ?? e.objectif ?? ''}`)) dire(a, `${{ commencee: 'Commence la quête', finie: 'Finit la quête' }[e.etat] || 'Avance dans la quête'} « ${nomQuete(e.quete)} »`, 'quete'); }
      else if (e.t === 'sauvegarde') { r.sauve = true; a.reveil = null; }
      else if (e.t === 'combat') r.combat = e.groupe; // un PNJ ou une dalle impose un combat
    }
    monter(a);
    return r;
  }
  function impose(a, r) { if (!r.combat || !peutSeBattre(a.p.carte)) return; const l = lieu(a.p.carte, a.p.temps); r.combat.ne = a.p.temps; l.groupes.push(r.combat); if (!lancerCombat(a, r.combat)) l.groupes.pop(); }
  function recevoir(a, objet) {
    if (nouveau(a, 'objet', objet)) { for (const d of donjons) if (d.clef === objet) a.donjons[d.cle].clef = true; a.aVoir.push(objet); a.eveil = true; } else if (a.gout && !a.aVoir.length) { const f = ficheObjet(M, objet); if (f && f.places && variable(f)) a.aVoir.push(objet); } /* un autre exemplaire peut avoir de meilleures valeurs */ if (savoir.avoirObjet(objet, a.nom)) premier(a);
  }
  function monter(a) { // un niveau n'est payé qu'une fois : on garde le plus haut atteint
    while (a.niveauVu < a.p.niveau) { a.niveauVu++; a.releve.niveau(a.niveauVu, a.p.temps, a.p.niveau, a.p.xp); suite(a, 'niveau'); a.eveil = true; dire(a, `Passe niveau ${a.niveauVu}`, 'niveau'); if (a.niveauVu === a.p.niveau) for (const o of a.p.sac.keys()) if (!a.aVoir.includes(o)) a.aVoir.push(o); }
  }

  // ---- combat
  const peutSeBattre = id => { const c = D.cartes.get(id); return !!c && c.places && c.places[0].length > 0 && c.places[1].length > 0; };
  const placesDe = id => { const c = D.cartes.get(id); return Math.max(1, Math.min(GROUPE_MAX, c.places[0].filter(x => c.marche[x]).length)); };
  const D30 = Math.round(combatsMax * 0.3), gardes = { donjon: { max: D30, vus: 0, rangs: [] }, reste: { max: combatsMax - D30, vus: 0, rangs: [] } };
  function placeGardee(donjon) { // rang où garder ce combat, ou -1 : tirage juste parmi tous les combats vécus
    if (!large) { const k = combats.length < combatsMax ? combats.length : hasard.sous(vusCombats); return k < combatsMax ? k : -1; }
    const t = donjon ? gardes.donjon : gardes.reste, k = t.vus++ < t.max ? t.rangs.length : hasard.sous(t.vus); if (k >= t.max) return -1; // grand monde : trois places sur dix pour les donjons, sinon trop rares
    if (k === t.rangs.length) t.rangs.push(combats.length); return t.rangs[k];
  }
  function lancerCombat(a, groupe, equipe = null) { // equipe : ceux qui ont rejoint pendant le placement
    const id = a.p.carte, l = lieu(id, a.p.temps), i = l.groupes.indexOf(groupe); if (i < 0 || !peutSeBattre(id) || !groupe.grades.length || groupe.grades.some(g => g.absent)) return false;
    l.groupes.splice(i, 1);
    const E = (equipe || [a, ...suiveurs(a)]).slice(0, placesDe(id)); // Fight.joinFight : tant qu'il reste une case de départ
    const debut = Math.max(...E.map(m => m.p.temps)), grades = groupe.grades, ou = salleDe.get(id), salle = ou ? ou.n : 0, donjon = !!ou;
    if (raconter) for (const m of E) dire(m, `Combat contre ${decrire(grades)}` + (E.length > 1 ? ` à ${E.length}` : ''), 'combat');
    const graine = hasard.brut ? hasard.brut() : hasard.sous(0x7fffffff);
    for (const m of E) m.p.temps = debut;
    let garde = null; vusCombats++;
    if (combatsMax) { // on garde un échantillon juste des combats vécus, pour l'entraînement
      const place = placeGardee(donjon);
      if (place >= 0) { garde = { carte: id, persos: E.map(m => m.p.copier()), grades, graine, donjon, auteurs: E.map(m => m.rang) }; combats[place] = garde; }
    }
    const niveaux = E.reduce((s, m) => s + m.p.niveau, 0), enFace = grades.reduce((s, g) => s + g.niveau, 0);
    if (ou) for (const m of E) if (!m.passage) m.passage = { d: ou.d, force: niveaux, salles: 0 };
    const C = E.map((m, k) => m.p.combattant(k + 1)), r = battre(D.cartes.get(id), E.map((m, k) => ({ combattant: C[k], pilote: m.pilote })), grades, new Hasard(graine), { donjon, salle, temps: debut, rangs: E.map(m => m.rang) }); // les trois derniers ne servent qu'à la caméra des missions
    if (garde) { garde.gagne = r.gagne; garde.tours = r.tours; garde.exces = r.exces || 0; }
    if (ou) for (const m of E) { const x = m.donjons[ou.d.cle]; x.entre = Math.max(x.entre, salle); /* salle la plus loin où il s'est battu */ x.dons.push([salle, E.length, r.gagne ? 1 : 0, grades.length, E.map(x => x.rang)]); }
    const jamaisBattues = r.gagne && large ? [...new Set(grades.map(g => g.id))].filter(s => !savoir.monstres.get(s)?.tues) : [];
    savoir.combat(grades.map(g => g.id), niveaux, enFace, r.gagne);
    E.forEach((m, k) => ajouterCoups(m.lances, C[k].coups));
    if (options.vainqueur && r.gagne && ou && salle === ou.d.salles.length && grades.some(g => g.id === ou.d.boss) && E.some(m => !m.donjons[ou.d.cle].boss)) fixer(ou.d, E, C, r, debut + r.temps, salle, grades);
    const parts = r.gagne ? partager(M, E.map(m => m.p), grades, hasard, { carte: id, etoiles: etoiles(debut - (groupe.ne ?? debut)), reglages: BUTIN }) : null;
    const avant = options.apres ? E.map(m => m.p.niveau) : null; // pour la caméra des missions
    if (mission && !r.gagne && ou) mission.perdu();
    retourGroupe(id, groupe, debut);
    E.forEach((m, k) => {
      const p = m.p; for (const s of new Set(grades.map(g => g.id))) essaye(m, 'c|' + s, null, null);
      m.combats++; if (E.length > 1) m.enGroupe++; m.eveil = true;
      if (r.gagne) {
        m.gagnes++; const evs = donner(p, parts[k]); p.apresCombat(r.pdv[k], true, r.temps); if (raconter) dire(m, `Gagne contre ${decrire(grades)}, +${Math.round(parts[k].xp)} XP`, 'victoire');
        // une victoire facile vaut moins : niveau d'en face comparé au niveau moyen de l'équipe, jamais plus que la valeur pleine ; seul ou à plusieurs, même règle
        const merite = r.exces && !ctx.accepteExces ? 0 : Math.min(1, enFace * E.length / niveaux); // garde-fou : des PA sortis de nulle part ne rapportent rien
        suite(m, 'combat', merite); if (r.pdv[k] > 0) suite(m, 'vie', merite * Math.min(1, r.pdv[k] / p.pdvMax));
        for (const s of new Set(grades.map(g => g.id))) { m.monstresVus.add(s); if (nouveau(m, 'monstre', s) && jamaisBattues.includes(s)) premier(m); }
        for (const e of evs) if (e.t === 'objet') noterButin(m, grades, e.objet);
        digerer(m, evs);
        monter(m);
        if (ou) { const { d } = ou, x = m.donjons[d.cle];
          if (r.exces && !ctx.accepteExces) x.douteux |= 1 << salle; else x.gagnees |= 1 << salle;
          if (m.passage) m.passage.salles = Math.max(m.passage.salles, salle);
          if (salle > x.salles) { x.salles = salle; dire(m, `Passe la salle ${salle} ${duDonjon(d)}`, 'salle'); }
          if (salle === d.salles.length && grades.some(g => g.id === d.boss)) { payerLot(m, d, x, r); if (m.passage) finirPassage(m, 1); if (!x.boss) { x.boss = true; x.temps = p.temps; dire(m, `A battu ${nomMonstre(d.boss)} !`, 'boss'); } }
        }
        if (M.finCombat) digerer(m, M.finCombat(p, true, hasard, grades));
      } else {
        p.apresCombat(r.pdv[k], false, r.temps); m.morts++; m.promesse = 0; m.lieuxMorts.push(id); m.plan = null; if (m.passage) finirPassage(m, 0, true); if (m.reveil && !p.fantome) m.gestes.push(p.temps, m.reveil); /* il se réveille là où ce geste l'a voulu : ce qui suit compte aussi pour lui, même des heures après */ dire(m, `Perd contre ${decrire(grades)}`, 'defaite'); // renvoie au point de sauvegarde
        if (M.finCombat) digerer(m, M.finCombat(p, false, hasard, grades));
      }
    });
    E.forEach((m, k) => m.releve.combat(grades, nomMonstre, r.gagne, r.gagne ? parts[k].xp : 0, 1 / E.length));
    if (options.apres) options.apres(E.map((m, k) => ({ rang: m.rang, avant: avant[k], niveau: m.p.niveau, xp: parts ? Math.round(parts[k].xp) : 0, kamas: parts ? parts[k].kamas || 0 : 0, objets: parts ? parts[k].objets || [] : [] })));
    for (const m of E) arriver(m);
    return true;
  }
  // Le lot d'un donjon : une fois par vie, toutes ses salles gagnées, sans PA sortis de nulle part. La victoire, elle, est comptée de toute façon.
  function payerLot(m, d, x, r) {
    const l = L.lotDe(d.cle); if (!l || x.paye || (r.exces && !ctx.accepteExces)) return;
    if (x.gagnees !== (2 << d.salles.length) - 2 && !(ctx.accepteRaccourcis || []).includes(d.cle)) { if ((x.gagnees | x.douteux) !== (2 << d.salles.length) - 2) x.raccourci = true; return; }
    x.paye = true; x.raccourci = false; x.chrono = m.p.temps - m.dernierLot; m.dernierLot = m.p.temps;
    gagner(m, l.cle, B.max[l.cle]); gagner(m, 'vitesse', L.pointsVitesse(B, l.cle, x.chrono, duree));
  }
  // Le boss vient de tomber : une photo de toute l'équipe, avant l'expérience et le butin. `deja` : il l'avait déjà battu dans cette vie.
  function fixer(d, E, C, r, temps, salle, grades) {
    options.vainqueur({ donjon: donjonDuBoss(d.boss) || { cle: d.cle, nom: d.nom, boss: nomMonstre(d.boss) }, temps, tours: r.tours, exces: r.exces && !ctx.accepteExces ? r.exces : 0, monstres: decrire(grades),
      equipe: E.map((m, k) => ({ rang: m.rang, nom: m.nom, ...photographier(D, M, m.p, m.lances, C[k].coups || {}), pdv: r.pdv[k], morts: m.morts, combats: m.combats, gagnes: m.gagnes, essais: m.donjons[d.cle].dons.filter(x => x[0] === salle).length - 1, deja: m.donjons[d.cle].boss })) });
  }
  // un joueur voit ce qu'il a reçu, pas quel monstre du groupe l'a laissé : le récit vaut pour toutes les espèces battues
  function noterButin(a, grades, objet) {
    const f = savoir.objets.get(objet), neuf = !f || !f.n;
    for (const id of new Set(grades.map(g => g.id))) savoir.butin(id, objet, a.nom);
    if (neuf) trouver(a, 'butin:' + objet, `${a.nom} a eu un nouvel objet en battant ${decrire(grades)} : ${nomObjet(objet)}`, 'butin');
  }

  // ---------------------------------------------------------------- les choix
  let faits = new Float32Array(NB_ENTREES * 64), liste = [];
  let base = null; // faits communs à tous les choix du moment
  let freins = null, freine = false; // voir freiner()
  function ouvrir(a) {
    liste = []; if (freine) { freins.fill(1); freine = false; } const g = a.groupe, p = a.p, la = g ? g.membres.filter(m => present(a, m)) : [a];
    base = [p.pdv / p.pdvMax, la.reduce((s, m) => s + m.p.pdv / m.p.pdvMax, 0) / la.length, tasser(p.niveau / 20), (g ? g.membres.length : 1) / 8, g ? (g.membres.length - la.length) / 8 : 0, g && g.chef === a ? 1 : 0, Math.max(0, 1 - p.temps / duree), large ? trajetRetour(a, p.carte) : 0];
  }
  // Temps de marche entre l'endroit où il se réveille après une défaite et une carte, d'après les chemins racontés ; 1 (cinq minutes) si personne ne connaît de chemin.
  function trajetRetour(a, vers) {
    const s = a.p.sauvegarde, c = s && savoir.cartes.get(s.carte); if (!c || s.carte === vers) return 0;
    if (routesVersion !== savoir.version) itineraires(a); let r = routes.get(c); if (!r) routes.set(c, r = savoir.itineraires(c, null)); return r.a(vers) ? tasser(r.secondes(vers) / 300) : 1;
  }
  // ajoute un choix permis ; `c` = sa fiche dans la mémoire commune (null si rien à en dire) ; rend le début de sa ligne de faits
  function ajouter(a, type, x, c) {
    const k = liste.length, d = k * NB_ENTREES; if (d + NB_ENTREES > faits.length) { const n = new Float32Array(faits.length * 2); n.set(faits); faits = n; }
    faits.fill(0, d, d + NB_ENTREES); x.type = type; liste.push(x); faits[d + T[type]] = 1;
    faits[d + F.maVie] = base[0]; faits[d + F.vieGroupe] = base[1]; faits[d + F.monNiveau] = base[2]; faits[d + F.tailleGroupe] = base[3]; faits[d + F.absents] = base[4]; faits[d + F.meneur] = base[5]; faits[d + F.tempsReste] = base[6]; faits[d + F.retourLoin] = base[7];
    if (c !== undefined) raconter1(a, d, c);
    return d;
  }
  const doux = v => Math.sign(v) * Math.log1p(Math.abs(v) / 20); // les gros nombres sont tassés
  function raconter1(a, d, c) {
    const n = (c && a.fait.get(c)) || 0;
    faits[d + F.neufMoi] = n ? 0 : 1; faits[d + F.foisMoi] = Math.log1p(n) / 3; faits[d + F.neufTous] = c && c.n ? 0 : 1;
    faits[d + F.raconte] = c ? doux(savoir.valeurPour(c, a.p.classe)) : 0; faits[d + F.incertain] = 1 / Math.sqrt(1 + (c ? c.poids : 0));
    if (c && c.prend) for (const o of c.prend) if (a.p.sac.has(o)) { faits[d + F.objetVoulu] = 1; break; }
    if (c && c.sauve && large && a.p.sauvegarde) faits[d + F.changeRetour] = trajetRetour(a, c.carte ?? a.p.carte);
    if (c && c.vers != null) freiner(a, d / NB_ENTREES, c.vers);
  }
  function decider(a) { a.decisions++; a.p.temps += REFLEXION; return liste[V.choisir(a.poids, faits, liste.length, hasard, a.p.classe, freine ? freins : null)]; }
  const parSortie = new Map(); // évite de refabriquer les clés des sorties à chaque choix
  const fiche = (cle, carte) => savoir.voirChoix(cle, carte);

  // butin qui a déjà servi à quelqu'un quelque part et que je n'ai pas
  // (l'ensemble des monstres concernés est refait à chaque fois que le perso regarde ce qu'il peut faire)
  // Mêmes objets dans le sac que la dernière fois ? (les nombres ne comptent pas)
  function memeSac(a, m) { const sac = a.p.sac, l = m.sac; if (l.length !== sac.size) return false; let i = 0; for (const o of sac.keys()) if (l[i++] !== o) return false; return true; }
  function vouloir(a) { // refait seulement si le sac, les récits ou les envies ont changé
    const envies = a.gout ? envier(a) : null, m = a.memoVoulus; if (m && m.usages === savoir.usages && m.envies === envies && memeSac(a, m)) return a.voulus;
    a.memoVoulus = { usages: savoir.usages, envies, sac: [...a.p.sac.keys()] }; return chercherVoulus(a);
  }
  // Les cartes où un objet de son sac a déjà servi à quelqu'un.
  function cartesUtiles(a) {
    const m = a.memoUtiles; if (m && m.usages === savoir.usages && memeSac(a, m)) return m.cartes; const sac = a.p.sac, cartes = new Set();
    if (avecPrises.usages !== savoir.usages) { avecPrises.usages = savoir.usages; avecPrises.l = [...savoir.cartes.values()].filter(c => c.prises.length); }
    for (const c of avecPrises.l) voir: for (const x of c.prises) for (const o of x.prend) if (sac.has(o)) { cartes.add(c); break voir; }
    a.memoUtiles = { usages: savoir.usages, sac: [...sac.keys()], cartes }; return cartes;
  }
  const avecPrises = { usages: -1, l: [] };
  const chercherVoulus = a => { const v = a.voulus = new Set(), sac = a.p.sac; for (const o of savoir.utiles) if (!sac.has(o)) { const f = savoir.objets.get(o); if (f) for (const m of f.de) v.add(m); } if (a.gout) for (const m of envier(a).monstres) v.add(m); return v; };
  // L'équipement qu'il aimerait : ce que son goût dit des objets dont on lui a parlé, et les deux monstres qui le lui laisseraient le plus vite, d'après ce qu'on a vu tomber. Refait une fois par heure de jeu et tous les quatre niveaux : à chaque changement, ce serait trop de calcul pour rien.
  function envier(a) {
    const p = a.p, cle = Math.floor(p.temps / 3600) + '|' + (p.niveau >> 2); if (a.manquesPour === cle) return a.manques; a.manquesPour = cle;
    const connus = [...savoir.objets.values()].filter(o => o.n && ficheObjet(M, o.id)?.places).map(o => o.id), gains = envies(p, a.gout, connus), notes = new Map();
    for (const [o, v] of gains) if (!p.sac.has(o)) for (const id of savoir.objets.get(o).de) { const m = savoir.monstres.get(id); if (m && m.tues) notes.set(id, (notes.get(id) || 0) + v * Math.min(1, (m.butin.get(o) || 0) / m.tues)); }
    return a.manques = { gains, monstres: [...notes].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 2).map(x => x[0]) };
  }

  // Voyages : seulement vers des cartes que l'un des leurs a racontées, par un chemin déjà fait par l'un d'eux.
  let routes = new Map(), routesVersion = -1; // [chemins évités ->] lieu de départ -> itinéraires ; gardés tant qu'aucun chemin nouveau n'est connu
  function itineraires(a) {
    if (a.evite) for (const [k, fin] of a.evite) if (fin <= a.p.temps) { a.evite.delete(k); a.routes = null; if (!a.evite.size) a.evite = null; }
    if (routesVersion !== savoir.version) { routes = new Map(); routesVersion = savoir.version; for (const b of ames) b.routes = null; }
    const calculer = (m, ici, evite) => { let r = m.get(ici); if (!r) m.set(ici, r = savoir.itineraires(ici, evite)); return r; };
    if (!large) return calculer(a.evite ? a.routes || (a.routes = new Map()) : routes, a.p.carte, a.evite);
    // beaucoup de cartes : un chemin évité ne compte que si le trajet passait par là, et les mêmes détours servent à tout le petit monde
    const ici = savoir.lieu(a.p.carte, acces(a.p)); let r = calculer(routes, ici, null), detours = null;
    if (a.evite) for (;;) { let plus = null; for (const k of a.evite.keys()) if (!(detours && detours.has(k)) && r.passe(savoir, k)) (plus || (plus = new Set(detours))).add(k); if (!plus) break; detours = plus; const k = [...plus].sort().join(); let m = routes.get(k); if (!m) routes.set(k, m = new Map()); r = calculer(m, ici, plus); }
    return r;
  }
  const ensembles = new WeakMap(), acces = p => { const l = M.sorties(p); let s = ensembles.get(l); if (!s) ensembles.set(l, s = new Set(l.map(x => x.cle))); return s; }; // les sorties qu'on voit d'ici ; M.sorties rend toujours le même tableau pour une même case
  // le meilleur récit d'une carte : les récits ne changent qu'en fin de vie, on les retient donc pour toute la vie de ce monde
  const recits = Array.from({ length: 13 }, () => new Map()); // par classe : chacun écoute surtout les siens
  function meilleurRecit(c, classe) {
    let r = recits[classe].get(c); if (r && r[2] === c.choses.length + c.monstres.size) return r; r = [0, 0, c.choses.length + c.monstres.size];
    const voir = x => { if (x && x.poids) { const v = savoir.valeurPour(x, classe); if (v > r[0]) { r[0] = v; r[1] = x.poids; } } };
    for (const x of c.choses) voir(x); for (const m of c.monstres.keys()) voir(savoir.choix.get('c|' + m));
    recits[classe].set(c, r); return r;
  }
  function regarder(a, id) { // ce que la mémoire commune dit d'une carte, vu par ce perso
    const c = savoir.cartes.get(id), v = meilleurRecit(c, a.p.classe);
    const r = { id, moi: c.choses.length - (a.faitCarte.get(id) || 0), tous: c.jamais, valeur: v[0], sur: v[1], objet: 0, butin: 0, neuve: a.cartesVues.has(id) ? 0 : 1, neufM: 0 };
    for (const x of c.prises) for (const o of x.prend) if (a.p.sac.has(o)) r.objet = 1;
    for (const m of c.monstres.keys()) { if (a.voulus.has(m)) r.butin = 1; if (!a.monstresVus.has(m)) r.neufM++; }
    return r;
  }
  const classements = [], classement = k => classements[k] || (classements[k] = [...connues].map(c => [c.id, meilleurRecit(c, k)[0]]).filter(x => x[1] > 0).sort((x, y) => y[1] - x[1]).map(x => x[0]));
  const connues = [...savoir.cartes.values()]; // les cartes racontées avant leur naissance
  function voyages(a) {
    const it = itineraires(a), ordre = it.ordre, ici = a.p.carte, fait = a.faitCarte, mv = a.monstresVus, voulus = a.voulus; if (ordre.length < 2) return;
    const pris = new Set(); // quelques destinations de genres différents ; c'est le cerveau qui choisit entre elles
    const garder = (bon, nb) => { for (let i = 1; i < ordre.length; i++) { const c = ordre[i]; if (bon(c) && !pris.has(c.id)) { pris.add(c.id); if (!--nb) return; } } }; // de la plus proche à la plus lointaine
    garder(c => c.jamais > 0, 2);                                                  // il y reste des choses que personne n'a essayées
    garder(c => c.choses.length > (fait.get(c.id) || 0), 2);                       // ... que je n'ai pas essayées
    { let nb = 2; for (const id of classement(a.p.classe)) if (id !== ici && !pris.has(id) && it.a(id)) { pris.add(id); if (!--nb) break; } } // les meilleurs récits
    { const utiles = cartesUtiles(a); if (utiles.size) garder(c => utiles.has(c), 1); } // un objet que j'ai y a déjà servi
    if (voulus.size) garder(c => { for (const m of c.monstres.keys()) if (voulus.has(m)) return true; return false; }, 1); // un monstre y laisse un objet qui a servi ailleurs
    garder(c => { for (const m of c.monstres.keys()) if (!mv.has(m)) return true; return false; }, 1);
    if (a.groupe && !present(a, a.groupe.chef) && it.a(a.groupe.chef.p.carte)) pris.add(a.groupe.chef.p.carte);
    pris.add(ordre[1 + hasard.sous(ordre.length - 1)].id);
    for (const id of pris) {
      const r = regarder(a, id), secondes = it.secondes(id), d = ajouter(a, 'voyager', { vers: id, it });
      faits[d + F.neufMoi] = r.moi ? 1 : 0; faits[d + F.neufTous] = r.tous ? 1 : 0; faits[d + F.raconte] = doux(r.valeur); faits[d + F.incertain] = 1 / Math.sqrt(1 + r.sur);
      faits[d + F.carteNeuveMoi] = r.neuve; faits[d + F.resteMoi] = Math.log1p(r.moi) / 2; faits[d + F.resteTous] = Math.log1p(r.tous) / 2; faits[d + F.distance] = tasser(secondes / 300);
      faits[d + F.objetVoulu] = r.objet; faits[d + F.butinVoulu] = r.butin; faits[d + F.monstreNeuf] = Math.min(1, r.neufM / 4); faits[d + F.groupeLaBas] = a.groupe && id === a.groupe.chef.p.carte ? 1 : 0;
      if (savoir.cartes.get(id).reveil && a.p.sauvegarde) faits[d + F.changeRetour] = trajetRetour(a, id); freiner(a, d / NB_ENTREES, id);
    }
  }

  // les faits visibles d'un combat possible : qui est en face, ce qu'on en sait, la force des deux équipes
  function decrireCombat(a, d, g, niveaux) {
    const especes = [...new Set(g.grades.map(m => m.id))], enFace = g.grades.reduce((s, m) => s + m.niveau, 0);
    let v = 0, poids = 0, neufs = 0, fois = 0, butin = 0, jamais = 0;
    for (const e of especes) { const c = savoir.choix.get('c|' + e); if (c) { v += savoir.valeurPour(c, a.p.classe); poids += c.poids; fois += a.fait.get(c) || 0; } if (!c || !c.n) jamais++; if (!a.monstresVus.has(e)) neufs++; if (a.voulus.has(e)) butin = 1; }
    const n = especes.length, [taux, recits] = savoir.chance(especes, niveaux, enFace);
    faits[d + F.neufMoi] = fois ? 0 : 1; faits[d + F.foisMoi] = Math.log1p(fois / n) / 3; faits[d + F.neufTous] = jamais / n; faits[d + F.raconte] = doux(v / n); faits[d + F.incertain] = 1 / Math.sqrt(1 + poids / n);
    faits[d + F.enFace] = Math.max(-2, Math.min(2, Math.log2(enFace / niveaux) / 2)); faits[d + F.nombreEnFace] = g.grades.length / 8; faits[d + F.chance] = 2 * taux - 1; faits[d + F.chanceSure] = 1 - 1 / Math.sqrt(1 + recits);
    faits[d + F.monstreNeuf] = neufs / n; faits[d + F.butinVoulu] = butin;
  }
  const nomMecanisme = (id, m) => `m|${id}|` + (m.type === 'decor' ? `${m.objet}:${m.cle.split(':')[2]}` : m.cle); // tous les épis de blé d'un champ sont la même chose
  // ---- placement : un combat lancé reste ouvert 45 s (Fight, TIME_START_FIGHT), sauf si tout le monde est prêt
  const ouverts = [], absents = a => (a.groupe ? a.groupe.membres.filter(m => !m.fini && !m.place && !present(a, m)) : []);
  function engager(a, groupe) {
    const id = a.p.carte, l = lieu(id, a.p.temps); if (!absents(a).length || !l.groupes.includes(groupe) || groupe.grades.some(g => g.absent)) return lancerCombat(a, groupe); // personne à attendre : prêt tout de suite
    ouvrir(a); decrireCombat(a, ajouter(a, 'combat', {}), groupe, a.p.niveau + suiveurs(a).reduce((s, m) => s + m.p.niveau, 0)); ajouter(a, 'attendre', {}, fiche('attendre')); // des membres sont ailleurs : prêt, ou on leur laisse le temps d'arriver ?
    if (decider(a).type === 'combat') return lancerCombat(a, groupe);
    const E = [a, ...suiveurs(a)], o = { carte: id, groupe, chef: a, equipe: E, fin: a.p.temps + PLACEMENT, max: placesDe(id) };
    l.groupes.splice(l.groupes.indexOf(groupe), 1); ouverts.push(o); // GameMap.startFightVersusMonstres : le groupe quitte la carte
    for (const m of E) { m.place = o; m.p.temps = Math.max(m.p.temps, o.fin); dire(m, 'Lance un combat et attend les autres', 'groupe'); }
    return true;
  }
  function rejoindre(b, o) {
    if (!ouverts.includes(o) || o.equipe.length >= o.max) return; o.equipe.push(b); b.place = o; b.plan = null; dire(b, `Rejoint le combat de ${o.chef.nom}`, 'groupe');
    if (o.equipe.length >= o.max || !(o.chef.groupe ? o.chef.groupe.membres : []).some(m => !m.fini && !m.place)) for (const m of o.equipe) m.p.temps = b.p.temps; else b.p.temps = o.fin; // tous prêts : ça commence
  }
  function commencer(o) {
    ouverts.splice(ouverts.indexOf(o), 1); for (const m of o.equipe) m.place = null;
    const l = lieu(o.carte, o.chef.p.temps); l.groupes.push(o.groupe); lancerCombat(o.chef, o.groupe, o.equipe);
  }

  function destination(a, d, vers) { const r = regarder(a, vers); faits[d + F.resteMoi] = Math.log1p(r.moi) / 2; faits[d + F.resteTous] = Math.log1p(r.tous) / 2; faits[d + F.objetVoulu] = r.objet; faits[d + F.butinVoulu] = r.butin; }
  const usages = new Map(), utilisable = o => { let u = usages.get(o); if (u === undefined) usages.set(o, u = !!ficheObjet(M, o)?.usages.length); return u; };
  function lister(a) { // tout ce qui est permis ici, maintenant
    ouvrir(a); const p = a.p, id = p.carte, carte = M.carte(id) || {}, seul = libre(a); vouloir(a);
    for (const x of p.fantome ? [] : carte.pnj || []) {
      const c = fiche('p|' + id + '|' + x.id, id), d = ajouter(a, 'parler', { pnj: x.id }, c); let moi = 0, tous = 0, v = 0;
      for (const y of savoir.cartes.get(id)?.reponses?.get(x.id) || []) {
        if (!a.fait.has(y)) moi++; if (!y.n) tous++; v = Math.max(v, savoir.valeurPour(y, a.p.classe)); if (y.prend) for (const o of y.prend) if (p.sac.has(o)) faits[d + F.objetVoulu] = 1;
      }
      faits[d + F.resteMoi] = Math.log1p(moi) / 2; faits[d + F.resteTous] = Math.log1p(tous) / 2; faits[d + F.raconte] = Math.max(faits[d + F.raconte], doux(v));
      if (M.boutique && (M.boutique(p, x.id) || []).length) ajouter(a, 'boutique', { pnj: x.id }, fiche('b|' + id + '|' + x.id, id));
    }
    let nb = 0; if (!p.fantome) for (const o of p.sac.keys()) if (utilisable(o) && !(a.inutile && a.inutile.has(o)) && nb++ < 6) ajouter(a, 'utiliser', { objet: o }, fiche('u|' + o));
    if (M.mecanismes) { // dalles, zaaps, puits, champs : le plus proche de chaque sorte
      const pres = new Map(); for (const m of M.mecanismes(p)) { const k = nomMecanisme(id, m), v = pres.get(k); if (!v || m.pas < v.pas) pres.set(k, m); }
      for (const [k, m] of pres) { const c = fiche(k, id), d = ajouter(a, 'mecanisme', { cle: m.cle, nom: k }, c); faits[d + F.distance] = (m.pas || 0) * 0.3 / 300; if (m.prix) faits[d + F.cher] = m.prix / Math.max(1, p.kamas);
        if (large && c.vers != null && savoir.cartes.has(c.vers)) { destination(a, d, c.vers); faits[d + F.carteNeuveMoi] = a.cartesVues.has(c.vers) ? 0 : 1; } } // zaap, statue... : quelqu'un a raconté où ça mène
    }
    if (a.groupe && p.temps >= a.promesse) { a.promesse = p.temps + PROMESSE; ajouter(a, 'quitter', {}, fiche('g|quitter')); }
    // un combat en placement ici : n'importe qui peut le rejoindre tant qu'il reste une place (GameClient.gameJoinFight -> Fight.joinFight)
    if (!p.fantome) for (const o of ouverts) if (o.carte === id && p.temps <= o.fin && o.equipe.length < o.max) decrireCombat(a, ajouter(a, 'combat', { ouvert: o }), o.groupe, p.niveau + o.equipe.reduce((s, m) => s + m.p.niveau, 0));
    if (!seul) { ajouter(a, 'suivre', {}); return; }
    for (const s of M.sorties(p)) {
      let c = parSortie.get(s.cle); if (!c || c.carte !== id) parSortie.set(s.cle, c = fiche('s|' + id + '|' + s.cle, id));
      const d = ajouter(a, 'sortie', { sortie: s }, c), vers = savoir.cartes.get(id)?.liens.get(s.cle)?.vers; // où elle mène : seulement si quelqu'un l'a prise
      faits[d + F.carteNeuveTous] = vers == null ? 1 : 0; faits[d + F.carteNeuveMoi] = vers == null || !a.cartesVues.has(vers) ? 1 : 0; faits[d + F.distance] = (s.pas || 0) * 0.3 / 300;
      if (vers != null) { destination(a, d, vers); if (c.vers == null) freiner(a, d / NB_ENTREES, vers); }
    }
    const l = lieu(id, p.temps);
    if (l.groupes.length && !p.fantome && peutSeBattre(id)) {
      const niveaux = p.niveau + suiveurs(a).reduce((s, m) => s + m.p.niveau, 0);
      for (const g of l.groupes) {
        if (g.revenu > p.temps || a.loin && a.loin.has(g)) continue; // revenu plus tard que l'heure de ce perso : il ne le voit pas encore
        decrireCombat(a, ajouter(a, 'combat', { groupe: g }), g, niveaux);
      }
    }
    if (p.fantome) { ajouter(a, 'attendre', {}, fiche('attendre')); voyages(a); return; }
    if (p.pdv < p.pdvMax || suiveurs(a).some(m => m.p.pdv < m.p.pdvMax)) ajouter(a, 'repos', {}, fiche('repos'));
    ajouter(a, 'attendre', {}, fiche('attendre'));
    if (p.sauvegarde && p.sauvegarde.carte !== id && !sansTeleport(carte)) ajouter(a, 'retour', {}, fiche('retour'));
    if (!options.solitaires && (!a.groupe || (a.groupe.chef === a && a.groupe.membres.length < GROUPE_MAX))) {
      const peut = b => b !== a && !b.fini && !b.p.fantome && !b.groupe && Math.abs(b.p.temps - p.temps) <= PLACEMENT && !((a.refus.get(b) || 0) > p.temps), proposer = b => { const d = ajouter(a, 'inviter', { qui: b }, fiche('g|inviter')); faits[d + F.mieux] = tasser((b.p.niveau - p.niveau) / 20); return d; };
      const ici = ames.filter(b => peut(b) && present(a, b)); while (ici.length > GROUPE_MAX - 1) ici.splice(hasard.sous(ici.length), 1); // foule : sept propositions au plus, au hasard, sinon « inviter » écraserait tous les autres choix
      for (const b of ici) proposer(b);
      if (large) { // GameClient.inviteParty : on invite par le nom, où que soit l'autre. Une seule proposition à la fois, au hasard.
        const l = ames.filter(b => !b.place && peut(b) && !present(a, b)); if (l.length) { const b = l[hasard.sous(l.length)], d = proposer(b), it = itineraires(a); faits[d + F.absents] = 1 / 8; faits[d + F.distance] = it.a(b.p.carte) ? tasser(it.secondes(b.p.carte) / 300) : 1; }
      }
    }
    voyages(a);
  }

  // ---- petits choix immédiats : points à dépenser, objet neuf à porter
  function menage(a) {
    const p = a.p;
    if (options.plans) { if (p.capital > 0 && a.gardeCarac < p.niveau || p.pointsSort > 0 && a.gardeSort < p.niveau) { a.gardeCarac = a.gardeSort = p.niveau; suivrePlan(options.plans[a.rang], p, a.depense); } }
    else {
    if (p.capital > 0 && a.gardeCarac < p.niveau) {
      ouvrir(a); for (const s of STATS) if (p.coutCarac(s) <= p.capital) { const d = ajouter(a, 'carac', { stat: s }, fiche('k|' + p.classe + '|' + s)); faits[d + F.mieux] = (p.carac[s] || 0) / (5 * p.niveau); }
      if (liste.length) {
        ajouter(a, 'garder', {}, fiche('garder')); const x = decider(a);
        if (x.type === 'carac' && p.monterCarac(x.stat)) { essaye(a, 'k|' + p.classe + '|' + x.stat, null); return true; }
      }
      a.gardeCarac = p.niveau; return true;
    }
    if (p.pointsSort > 0 && a.gardeSort < p.niveau) {
      ouvrir(a); for (const [s, n] of p.sorts) if (p.peutMonterSort(s)) { const d = ajouter(a, 'sort', { sort: s }, fiche('t|' + p.classe + '|' + s)); faits[d + F.mieux] = n / 5; }
      if (liste.length) {
        ajouter(a, 'garder', {}, fiche('garder')); const x = decider(a);
        if (x.type === 'sort' && p.monterSort(x.sort)) { essaye(a, 't|' + p.classe + '|' + x.sort, null); return true; }
      }
      a.gardeSort = p.niveau; return true;
    }
    }
    if (a.gout && a.aVoir.length) { // du neuf, ou un niveau de plus : il cherche la meilleure tenue avec tout ce qu'il a, d'après ce que sa classe a appris
      a.aVoir.length = 0; const voulue = meilleure(p, a.gout); if (!voulue) return false; const { mis, ote } = shabiller(p, voulue); if (!mis.length && !ote.length) return false;
      p.temps += REFLEXION; for (const o of mis) essaye(a, 'e|' + o, null); dire(a, mis.length ? `S'équipe : ${mis.map(nomObjet).join(', ')}` : `Range : ${ote.map(nomObjet).join(', ')}`); return true;
    }
    while (a.aVoir.length) {
      const o = a.aVoir.pop(); if (!p.sac.has(o)) continue; const place = p.peutEquiper(o); if (place == null || place === false) continue;
      const porte = p.equipe[place]; if (porte && porte.objet === o) continue;
      ouvrir(a); const d = ajouter(a, 'equiper', { objet: o }, fiche('e|' + o)); faits[d + F.mieux] = tasser(((M.objet(o)?.niveau || 0) - (porte ? M.objet(porte.objet)?.niveau || 0 : 0)) / 20) + (porte ? 0 : 0.5);
      ajouter(a, 'garder', {}, fiche('garder'));
      if (decider(a).type === 'equiper') { p.equiper(o); essaye(a, 'e|' + o, null); dire(a, `S'équipe : ${nomObjet(o)}`); }
      return true;
    }
    return false;
  }

  // ---- monstres agressifs (Souterrain du Château...) : la marche s'arrête à la première case trop proche d'eux et le combat commence (PathFinding.ValidSinglePath, GameMap.onPlayerArriveOnCell).
  // Rien ne prévient le perso : comme un joueur, il l'apprend en passant. `but` : la case visée, ou le geste à faire. -> vrai si un groupe l'a arrêté : le combat a eu lieu, ou il attend les autres.
  function attaque(a, but) {
    const p = a.p, l = lieu(p.carte, p.temps); if (but == null || !l.groupes.some(g => g.agression > 0) || !peutSeBattre(p.carte)) return false;
    const x = M.attaqueEnRoute(p, typeof but === 'string' ? M.caseMecanisme(p, but) : but, l.groupes.filter(g => !(g.revenu > p.temps) && !g.grades.some(m => m.absent))); if (!x) return false;
    M.arreter(p, x); dire(a, `Se fait attaquer par ${decrire(x.groupe.grades)}`, 'agression'); engager(a, x.groupe); return true;
  }

  // ---------------------------------------------------------------- agir
  function sortir(a, cle) { // le meneur passe, ceux qui le suivent passent s'ils en ont le droit
    const de = a.p.carte, s = M.sorties(a.p).find(x => x.cle === cle); if (!s) return false;
    if (attaque(a, s.case)) return 'attaque'; // pas parti : il se bat d'abord
    const avec = suiveurs(a), debut = a.p.temps; dire(a, `Part vers ${savoir.cartes.get(de)?.liens.get(cle) ? nomCarte(savoir.cartes.get(de).liens.get(cle).vers) : "un endroit inconnu"}`);
    const evs = M.prendre(a.p, s), e = digerer(a, evs); if (a.p.carte === de && (a.p.temps === debut || !evs || evs.some(x => x.t === 'refus'))) return false;
    if (a.p.carte !== de) { savoir.prendreChemin(de, cle, a.p.carte, a.p.case, a.p.temps - debut); if (large) savoir.voirMurs(de, cle, acces(a.p)); }
    essaye(a, 's|' + de + '|' + cle, de, { vers: a.p.carte });
    for (const m of avec) { const t = M.sorties(m.p).find(x => x.cle === cle); if (!t) continue; digerer(m, M.prendre(m.p, t)); m.p.temps = Math.max(m.p.temps, a.p.temps); essaye(m, 's|' + de + '|' + cle, de); dire(m, `Suit ${a.nom}`); arriver(m); }
    arriver(a); impose(a, e); return true;
  }
  function actionner(a, cle, nom) {
    if (attaque(a, cle)) return 'attaque';
    const p = a.p, id = p.carte, debut = p.temps, avec = large ? suiveurs(a) : [], avant = new Set(M.sorties(p).map(s => s.cle)), e = digerer(a, M.actionner(p, cle, suiveurs(a).map(m => m.p), hasard));
    if (p.carte !== id) e.vers = p.carte; else e.ouvre = M.sorties(p).find(s => !avant.has(s.cle))?.cle; // un passage est apparu
    nouveau(a, 'reponse', nom); if (e.sauve) a.reveil = nom;
    const quoi = e.ouvre || e.vers != null ? nom : 'donne:' + e.donne; // un champ de blé de plus n'est pas une trouvaille
    if (essaye(a, nom, id, e) && (e.vers != null || e.donne.length || e.ouvre) && !savoir.trouvailles.some(t => t.cle === quoi)) trouver(a, quoi, `${a.nom} a trouvé, à ${nomCarte(id)}, quelque chose qui ` + (e.ouvre ? 'ouvre un passage' : e.vers != null ? `mène à ${nomCarte(e.vers)}` : `donne : ${e.donne.map(nomObjet).join(', ')}`), 'mecanisme', nom);
    if (large && p.carte !== id) { // une statue est un chemin comme un autre : on raconte où elle mène (pas un zaap : chacun a sa liste et ses kamas). Ceux qui suivent font le même geste s'ils le peuvent
      const cle2 = 'm:' + nom, l = savoir.cartes.get(id)?.liens.get(cle2); if (!cle.startsWith('zaap') && (!l || l.vers === p.carte)) { savoir.prendreChemin(id, cle2, p.carte, p.case, p.temps - debut); savoir.voirMurs(id, cle2, acces(p)); }
      for (const m of avec) { const x = M.mecanismes(m.p).find(y => nomMecanisme(id, y) === nom); if (!x) continue; const f = digerer(m, M.actionner(m.p, x.cle, [], hasard)); m.p.temps = Math.max(m.p.temps, p.temps); if (m.p.carte !== id) f.vers = m.p.carte; essaye(m, nom, id, f); if (f.sauve) m.reveil = nom; if (m.p.carte !== id) { dire(m, `Suit ${a.nom}`); arriver(m); } }
    }
    if (p.carte !== id) arriver(a); impose(a, e);
  }
  function voyager(a) { // une étape du voyage en cours
    const e = a.plan[0]; if (!e || e.de !== a.p.carte) { a.plan = null; return; }
    if (e.cle.startsWith('m:')) { // une statue, par exemple : le geste qu'on lui a raconté
      const nom = e.cle.slice(2), m = M.mecanismes(a.p).find(x => nomMecanisme(e.de, x) === nom); if (m && actionner(a, m.cle, nom) === 'attaque') return; if (!a.plan) return;
      if (a.p.carte === e.vers) { a.plan.shift(); if (!a.plan.length) a.plan = null; } else { if (a.p.carte === e.de) { (a.evite || (a.evite = new Map())).set(e.de + '>' + e.cle, a.p.temps + OUBLI_DETOUR); a.routes = null; a.p.temps += REFLEXION; } a.plan = null; }
      return;
    }
    if (!M.sorties(a.p).some(s => s.cle === e.cle)) { // fermé ? quelqu'un a peut-être raconté comment l'ouvrir
      const c = savoir.cartes.get(e.de).choses.find(x => x.ouvre === e.cle), m = c && M.mecanismes(a.p).find(x => nomMecanisme(e.de, x) === c.cle); if (m && actionner(a, m.cle, c.cle) === 'attaque') return; if (!a.plan || a.p.carte !== e.de) { a.plan = null; return; }
    }
    const parti = sortir(a, e.cle); if (parti === 'attaque') return; // le voyage reprend après le combat (sauf défaite : plus de voyage)
    if (parti) { if (a.plan) { a.plan.shift(); if (!a.plan.length || a.p.carte !== e.vers) a.plan = null; } } else { (a.evite || (a.evite = new Map())).set(e.de + '>' + e.cle, a.p.temps + OUBLI_DETOUR); a.routes = null; a.plan = null; a.p.temps += REFLEXION; }
  }
  function parler(a, pnj) {
    const p = a.p, id = p.carte; let force = null; // le serveur ne demande pas d'être à côté du PNJ (GameClient.npcCreateDialog)
    const inconnu = essaye(a, 'p|' + id + '|' + pnj, id); dire(a, `Parle à ${nomPnj(pnj)}`);
    let d = M.parler(p, pnj, hasard); if (!d) return; if (d.evenements) { const e = digerer(a, d.evenements); if (e.combat) force = e; }
    if (nouveau(a, 'pnj', pnj) && inconnu) premier(a);
    const deja = new Map();
    for (let tour = 0; d && tour < 20; tour++) {
      if (p.carte !== id) break;
      const q = d.question, k = (deja.get(q) || 0) + 1; deja.set(q, k); if (k > 3 || !d.reponses || !d.reponses.length) break; // dialogue qui tourne en rond ou terminé
      ouvrir(a); for (const r of d.reponses) ajouter(a, 'repondre', { rep: r }, fiche(`r|${id}|${pnj}|${q}|${r}`, id));
      ajouter(a, 'fermer', {}, fiche('fermer')); const x = mission ? (p.temps += REFLEXION, liste[mission.reponse(liste, id, pnj, q)]) : decider(a); p.temps += LECTURE; if (x.type === 'fermer') { if (M.fermer) M.fermer(p, d); break; }
      const cle = `r|${id}|${pnj}|${q}|${x.rep}`, suiv = M.repondre(p, d, x.rep, hasard) || {}, e = digerer(a, suiv.evenements); if (p.carte !== id) e.vers = p.carte; if (e.combat) force = e; if (e.sauve) a.reveil = cle;
      const neuf = essaye(a, cle, id, e); nouveau(a, 'reponse', pnj + ':' + q + ':' + x.rep);
      if (neuf && (e.vers != null || e.prend.length || e.donne.length)) trouver(a, cle, `${a.nom} a trouvé que ${nomPnj(pnj)} ` + [e.prend.length && `prend ${e.prend.map(nomObjet).join(', ')}`, e.donne.length && `donne ${e.donne.map(nomObjet).join(', ')}`, e.vers != null && `envoie vers ${nomCarte(e.vers)}`].filter(Boolean).join(' et '), 'pnj');
      d = suiv.suite;
    }
    if (p.carte !== id) { a.plan = null; arriver(a); }
    if (force) impose(a, force);
  }
  const envie = (a, o) => { const g = envier(a).gains; return Math.min(1, 5 * (g.has(o) || savoir.objets.get(o)?.n ? g.get(o) || 0 : envies(a.p, a.gout, [o]).get(o) || 0)); }; // jamais vu par personne : il lit la fiche que montre le vendeur
  function acheter(a, pnj) {
    const p = a.p, id = p.carte; essaye(a, 'b|' + id + '|' + pnj, id);
    for (let k = 0; k < 5; k++) {
      let l = M.boutique(p, pnj).filter(x => x.prix <= p.kamas);
      ouvrir(a); for (let i = 0; i < 12 && l.length; i++) { const [x] = l.splice(hasard.sous(l.length), 1), o = M.objet(x.objet), d = ajouter(a, 'acheter', { objet: x.objet }, fiche(`a|${id}|${pnj}|${x.objet}`, id)); faits[d + F.cher] = x.prix / Math.max(1, p.kamas); faits[d + F.mieux] = a.gout && ficheObjet(M, x.objet)?.places ? envie(a, x.objet) : tasser(((o?.niveau || 0) - p.niveau) / 20); }
      let nb = 0; for (const o of p.sac.keys()) if (nb++ < 8) { const d = ajouter(a, 'vendre', { objet: o }, fiche('x|' + o)); if (a.gout && ficheObjet(M, o)?.places) faits[d + F.mieux] = envie(a, o); } // ce qu'il perdrait
      ajouter(a, 'fermer', {}, fiche('fermer')); const x = decider(a); if (x.type === 'fermer') return;
      if (x.type === 'vendre') { const n = M.vendre(p, pnj, x.objet, p.sac.get(x.objet)); essaye(a, 'x|' + x.objet, null); dire(a, `Vend : ${nomObjet(x.objet)} (${n} kamas)`); continue; }
      if (!M.acheter(p, pnj, x.objet, 1)) return; dire(a, `Achète : ${nomObjet(x.objet)}`); essaye(a, `a|${id}|${pnj}|${x.objet}`, id, { donne: [x.objet] }); recevoir(a, x.objet);
    }
  }
  function inviter(a, b) {
    essaye(a, 'g|inviter', null); ouvrir(b);
    for (const type of ['accepter', 'refuser']) { const d = ajouter(b, type, {}, fiche('g|' + type)); faits[d + F.mieux] = tasser((a.p.niveau - b.p.niveau) / 20); faits[d + F.tailleGroupe] = (a.groupe ? a.groupe.membres.length : 1) / 8; }
    const x = decider(b); essaye(b, 'g|' + x.type, null);
    if (x.type === 'refuser') { a.refus.set(b, a.p.temps + 600); return; }
    if (!a.groupe) a.groupe = { chef: a, membres: [a] };
    a.groupe.membres.push(b); b.groupe = a.groupe; b.plan = null; a.promesse = b.promesse = a.p.temps + PROMESSE; b.p.temps = Math.max(a.p.temps, b.p.temps); dire(b, `Rejoint le groupe de ${a.groupe.chef.nom}`, 'groupe');
  }
  function reposer(a) { // assis, jusqu'à ce que tous soient en forme (10 minutes au plus)
    const E = [a, ...suiveurs(a)], debut = Math.max(...E.map(m => m.p.temps)); for (const m of E) m.p.temps = debut;
    const s = Math.max(5, Math.min(REPOS_MAX, Math.max(...E.map(m => m.p.secondesPourGuerir())))); dire(a, `Se repose à ${nomCarte(a.p.carte)}`);
    for (const m of E) { m.p.reposer(s); essaye(m, 'repos', null); if (m !== a) dire(m, `Se repose avec ${a.nom}`); }
  }
  function agir(a) {
    if (a.place) return commencer(a.place);
    const p = a.p; if (p.fantome && !a.fantome) { a.fantome = true; quitter(a); a.plan = null; const c = large && M.cimetiere && M.cimetiere(p.carte); if (c) { p.carte = c.carte; p.case = c.case; p.temps += c.temps || 0; dire(a, "N'a plus d'énergie : fantôme au cimetière", 'coince'); } }
    if (!p.fantome) a.fantome = false; else if (!large) { a.bloque = true; dire(a, "N'a plus d'énergie : fantôme", 'coince'); return; }
    if (a.carteVue !== p.carte) { arriver(a); return; }
    if (p.fantome && !a.plan) { // le jeu montre aux fantômes où est le phénix (Player.setGhost, paquet « IH ») et ils ne peuvent rien faire d'autre : il y va, si quelqu'un a raconté le chemin
      const [m] = M.mecanismes(p); if (m) { actionner(a, m.cle, nomMecanisme(p.carte, m)); if (!p.fantome) dire(a, 'Ressuscite au phénix'); else p.temps += REFLEXION; return; }
      // fantôme entré dans une salle sans sortie : se reconnecter le ramène au cimetière (Player.OnJoinGame : énergie à 0 -> setGhost -> Constant.tpCim)
      if (!M.sorties(p).length) { const c = M.cimetiere(p.carte); if (c && c.carte !== p.carte) { p.carte = c.carte; p.case = c.case; p.temps += ATTENTE + (c.temps || 0); dire(a, 'Fantôme sans issue : se reconnecte et revient au cimetière'); return; } a.bloque = true; dire(a, `Fantôme coincé à ${nomCarte(p.carte)}`, 'coince'); return; }
      const it = itineraires(a), but = it.ordre.find(c => M.carte(c.id).phenix !== undefined); if (but && but.id !== p.carte) a.plan = it.chemin(but.id);
    }
    if (menage(a)) return;
    if (enferme(p)) { a.bloque = true; dire(a, `Enfermé à ${nomCarte(p.carte)} : plus de monstres et aucune sortie`, 'coince'); return; }
    if (mission && mission.agir(a)) return;
    if (!libre(a) && !a.eveil) { p.temps = Math.max(p.temps, a.groupe.chef.p.temps) + 0.5; return; }
    if (a.plan) { if (libre(a)) return voyager(a); a.plan = null; }
    a.eveil = false; lister(a); const x = decider(a); a.vide++;
    switch (x.type) {
      case 'sortie': if (!sortir(a, x.sortie.cle)) essaye(a, 's|' + p.carte + '|' + x.sortie.cle, p.carte); break;
      case 'voyager': a.plan = x.it.chemin(x.vers); a.gestes.push(p.temps, 'v|' + x.vers); dire(a, `Se met en route vers ${nomCarte(x.vers)}`); break;
      case 'combat': if (x.ouvert) rejoindre(a, x.ouvert); else if (attaque(a, x.groupe.case)) break; else if (M.marcherVers && x.groupe.case != null && M.marcherVers(p, x.groupe.case) == null) (a.loin || (a.loin = new Set())).add(x.groupe); else if (p.temps < duree) engager(a, x.groupe); break;
      case 'parler': parler(a, x.pnj); break;
      case 'boutique': acheter(a, x.pnj); break;
      case 'utiliser': { const id = p.carte, evs = p.utiliser(x.objet), e = digerer(a, evs); if (!evs) { (a.inutile || (a.inutile = new Set())).add(x.objet); break; } essaye(a, 'u|' + x.objet, null, e); dire(a, `Utilise : ${nomObjet(x.objet)}`); if (p.carte !== id) arriver(a); break; }
      case 'mecanisme': actionner(a, x.cle, x.nom); break;
      case 'repos': reposer(a); break;
      case 'retour': // commande « .savepos » du serveur (CommandPlayer.commandStart) : chacun revient à son point de sauvegarde
        for (const m of [a, ...suiveurs(a)]) { const q = m.p; if (!q.sauvegarde) continue; essaye(m, 'retour', null); q.carte = q.sauvegarde.carte; q.case = q.sauvegarde.case; q.temps += REFLEXION; dire(m, 'Retourne à son point de sauvegarde'); arriver(m); }
        break;
      case 'attendre': essaye(a, 'attendre', null); p.temps += ATTENTE; if (a.vide % 4 === 1) dire(a, 'Attend un peu'); break;
      case 'inviter': inviter(a, x.qui); break;
      case 'quitter': essaye(a, 'g|quitter', null); dire(a, 'Quitte le groupe', 'groupe'); quitter(a); break;
      case 'suivre': p.temps = Math.max(p.temps, a.groupe.chef.p.temps) + 0.5; break;
    }
  }

  // Une mission (vie/mission.js) : l'équipe a reçu un ordre. Sans ordre, rien ne change.
  const mission = options.mission ? require('./mission.js').creer({ D, M, savoir, ames, donjons, lieu, salleDe, ordre: options.mission, outils: { peutSeBattre, itineraires, dire, voyager, parler, reposer, engager } }) : null;
  // ---------------------------------------------------------------- la boucle
  for (const a of ames) if (raconter) dire(a, `Naît à ${nomCarte(a.p.carte)}`, 'naissance');
  for (;;) {
    let a = null; for (const b of ames) if (!b.fini && (!a || b.p.temps < a.p.temps || (b.p.temps === a.p.temps && a.groupe && a.groupe === b.groupe && a.groupe.chef === a))) a = b;
    if (!a) break;
    if (!a.place && (a.p.temps >= duree || a.decisions >= decisionsMax || a.bloque || mission && mission.finie())) { a.fini = true; quitter(a); continue; }
    agir(a);
    if (a.vide > 150) { a.bloque = !M.sorties(a.p).length && !(M.mecanismes && M.mecanismes(a.p).length) && (a.p.fantome || !(M.carte(a.p.carte).pnj.length || !sansTeleport(M.carte(a.p.carte)) || monstresAVenir(a.p))); /* un PNJ, son point de sauvegarde ou un combat peuvent encore le faire sortir */ if (a.bloque) dire(a, `Coincé à ${nomCarte(a.p.carte)}`, 'coince'); else a.vide = 0; }
  }

  // ---- fin : chacun raconte ce que ses choix lui ont rapporté ensuite (points à venir, les plus proches comptant davantage)
  for (const a of ames) {
    const G = a.gestes, P = a.gains, fin = a.p.temps - 900; let j = P.length - 2, somme = 0, t = Infinity;
    for (let i = G.length - 2; i >= 0; i -= 2) {
      const ti = G[i]; if (t !== Infinity) somme *= Math.exp((ti - t) / OUBLI_RETOUR); t = ti;
      while (j >= 0 && P[j] >= ti) { somme += P[j + 1] * Math.exp((ti - P[j]) / OUBLI_RETOUR); j -= 2; }
      if (ti < fin && G[i + 1][0] !== 'v') savoir.retour(G[i + 1], somme, a.p.classe);
    }
  }
  savoir._ecrire(s => { s.vies += ames.length; }); savoir.ranger();
  for (const t of trouvailles) { const c = savoir.choix.get(t.choix); if (c && c.poids) t.gain = Math.round(savoir.valeur(c)); }
  return {
    persos: ames.map(a => ({ releve: a.releve.rendre(a.p), id: a.p.id, nom: a.nom, classe: a.p.classe, points: a.points, detailPoints: a.detail, niveauFinal: a.p.niveau, niveauMax: a.niveauVu, xp: a.p.xp, salles: a.salles, boss: a.boss, tempsBoss: a.tempsBoss, enGroupe: a.enGroupe,
      nouveautes: a.nouveautes, cartes: a.rangs.carte || 0, combats: a.combats, gagnes: a.gagnes, morts: a.morts, decisions: a.decisions, bloque: a.bloque, lieu: a.p.carte, enTrainDe: a.enTrainDe, journal: a.journal, tenue: Object.values(a.p.equipe).map(e => e.objet), lieuxMorts: a.lieuxMorts, dons: a.dons,
      temps: a.p.temps, donjon: a.donjon, cle: a.donjons.incarnam.clef, donjons: a.donjons, regionsVues: a.regions, arrivees: a.arrivees, niveauDepart: a.niveauDepart, freins: [...a.freins], arrivee: { astrub: a.arrivees.astrub?.temps ?? null, niveau: a.arrivees.astrub?.niveau ?? null, alentours: a.arrivees.alentours?.temps ?? null }, reprises: (options.suivis || []).filter(k => { const c = savoir.choix.get(k); return c && a.fait.has(c); }) })),
    combats, trouvailles, ...(mission && { mission: { essais: mission.essais, cible: mission.cible, score: mission.score } }),
  };
}
const STATS = ['vita', 'sagesse', 'force', 'intel', 'chance', 'agi'];

// Fait naître `n` persos comme de vrais nouveaux joueurs. `qui(i)` -> { nom, classe }.
function naitre(ctx, n, qui) {
  const { Personnage } = require('../monde/personnage.js'), l = [];
  for (let i = 0; i < n; i++) l.push(Personnage.creer(ctx.D, ctx.M, { id: i + 1, ...qui(i) }, ctx.hasard));
  return l;
}
module.exports = { vivre, naitre, bareme, OBJECTIFS, LOTS, SUITES, SUITES_LARGE, suitesDe, prix, tasse };
