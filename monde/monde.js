'use strict';
// Le monde des persos (Incarnam, Astrub, les zones qui l'entourent, leurs donjons) tel que le serveur le fait vivre : trajets, sorties, groupes de monstres, PNJ, quêtes, mécanismes, donjon.
// Les règles des PNJ, des quêtes, des dalles et du donjon ne sont PAS recopiées ici : ce sont les vrais scripts Lua du jeu, exécutés par lua.js.
// Ce fichier joue le rôle du serveur Java autour d'eux (SPlayer, SMap, SWorld, GameMap, PathFinding).
const { Table, table, liste, vrai, SUR, appel, lire } = require('./lua.js');
const { demarrerLua, REGIONS } = require('./extraire-monde.js'); // REGIONS : tout ce qui peut être ouvert, dans l'ordre

// ---------- durées, en secondes ----------
// La vitesse de marche n'est ni dans le serveur (il ne la contrôle pas) ni dans le dépôt (c'est l'animation du client).
// Constantes de l'IA du joueur : camera/relay.js delaiCaseMs = 300 (« au rythme de la marche ») ; camera/ia.js dormirMarche : 500 après une marche, 1200 après un changement de carte, 1000 après un PNJ.
const DUREES = { case: 0.3, arret: 0.5, carte: 1.2, pnj: 1.0 };
const PVM = 4;                       // FightTypes.lua : PVMFightType
const TROUSSEAU = 10207;             // Dungeons.lua : keychainTemplateID
const METIERS_DE_BASE_MAX = 3, NIVEAU_POUR_UN_AUTRE_METIER = 30; // Player.MAX_BASIC_JOBS, MIN_JOB_LVL_FOR_NEW_JOB
const RETOUR_SALLE = 30; // secondes : retour du groupe d'une salle de donjon, choix du joueur (la table dit 30 presque partout, 0,5 dans six salles des Bouftous)
const MINEUR = 118, ZONES_DU_MINEUR = new Set([29, 31, 96]); // MonsterGroup.changeAgro : le Mineur Sombre n'attaque de lui-même que dans ces sous-zones
const SUIVEUR = 32, PLACE_SUIVEUR = 21; // Constant.ITEM_TYPE_PERSO_SUIVEUR, ITEM_POS_ROLEPLAY_BUFF
const SANS_METIER = [62, 44, 114, 183]; // fontaine qui soigne, zaap (sauvegarder, utiliser), statue de classe d'Astrub (ramène à celle d'Incarnam)
const VIDE = Object.freeze([]);

// ---------- géométrie hors combat (PathFinding.GetCaseIDFromDirection, OrthogonalProj) ----------
const orthY = (w, c) => { const t = 2 * w - 1; return (c % t) % w - Math.floor(c / t); };
const orthX = (w, c) => Math.trunc((c + orthY(w, c) * (w - 1)) / w);
const formes = new Map();
function forme(w, h) { // voisins dans les 8 directions ; on n'entre jamais sur une case du bord
  const cle = w * 1000 + h; let f = formes.get(cle); if (f) return f;
  const n = w * h + (w - 1) * (h - 1), X = new Int16Array(n), Y = new Int16Array(n), bord = new Uint8Array(n);
  for (let c = 0; c < n; c++) { const x = X[c] = orthX(w, c), y = Y[c] = orthY(w, c); bord[c] = x - y === 0 || x + y === (w - 1) << 1 || x - y === (h - 1) << 1 || x + y === 0 ? 1 : 0; }
  const pas = [1, w, 2 * w - 1, w - 1, -1, -w, -(2 * w - 1), -w + 1], voisins = [], entrees = [];
  for (let c = 0; c < n; c++) voisins.push(pas.map(p => c + p).filter(v => v >= 0 && v < n && !bord[v]));
  for (let c = 0; c < n; c++) entrees.push([]);
  for (let c = 0; c < n; c++) for (const v of voisins[c]) entrees[v].push(c); // d'où l'on peut venir
  formes.set(cle, f = { n, X, Y, bord, voisins, entrees }); return f;
}

// ---------- ce qui change pendant la partie, partagé par les persos d'un même petit monde ----------
// Portes et ressources (Animations.lua). Un perso range son état dans perso.etatMonde ; M.nouvelEtat() en crée un à partager.
class Etat {
  constructor() { this.animations = new Map(); this.file = []; }
}

function creerMonde(json, D, options = {}) {
  const O = { groupesFixes: 'jamais', trousseau: false, ...options };
  // groupesFixes : 'jamais' = comme le serveur du joueur (World.addGroupFix n'est appelé nulle part : un groupe fixe tué ne revient qu'au redémarrage) ;
  //                'table'  = comme le prévoit la table mobgroups_fix (retour après 30 s dans le donjon).
  //                'origine' = le groupe du donjon d'origine (dungeons/Incarnam.lua) revient, avec le délai prévu par cette table. C'est ce que fait la commande
  //                RMOBS du serveur ; écart voulu et annoncé, sinon chaque salle ne servirait qu'une fois par petit monde.
  // trousseau : module personnel du joueur (un trousseau qui ouvre chaque donjon une fois, donné à la connexion). Coupé : jeu de base.
  // regions : ce qui est ouvert, parmi REGIONS ('incarnam' toujours). Une carte fermée n'existe pas : ni sortie, ni zaap, ni téléportation vers elle.
  const ouvertes = new Set(['incarnam', ...(O.regions || [])]), ouverte = r => ouvertes.has(r || 'incarnam');
  for (const r of ouvertes) if (!REGIONS.includes(r)) throw new Error('région inconnue : ' + r);
  const cartes = new Map(), objets = new Map(), pnjs = new Map(), monstres = new Map();
  for (const k in json.objets) objets.set(+k, json.objets[k]);
  for (const k in json.pnj) pnjs.set(+k, { id: +k, ...json.pnj[k] });
  for (const k in json.monstres) monstres.set(+k, json.monstres[k]);

  for (const k in json.cartes) {
    const j = json.cartes[k]; if (!ouverte(j.region)) continue;
    const f = forme(j.w, j.h), c = { ...j, f, region: j.region || 'incarnam' };
    c.sorties = j.sorties.map(s => (ouverte(json.cartes[s.vers]?.region) && json.cartes[s.vers] ? s : { ...s, frontiere: true }));
    c.sol = Uint8Array.from(j.cases, Number);
    c.fin = new Uint8Array(f.n);                                       // cases qui agissent quand on s'y arrête : un trajet s'y arrête toujours
    c.decorsPar = new Map(j.decors.map(d => [d.case, d]));
    c.sortiesPar = new Map();
    for (const s of j.sorties) { c.fin[s.case] = 1; }
    for (const m of j.mecanismes) c.fin[m.case] = 1;
    c.anims = new Map([...j.decors.map(d => [d.case, d.image]), ...(j.animations || [])]);
    c.portes = (j.animations || []).map(a => a[0]);
    c.distances = new Map(); c.listes = new Map();
    c.libres = []; const pris = new Set(j.pnj.map(p => p.case));       // GameMap.getRandomFreeCellId
    for (let i = 0; i < f.n; i++) if (c.sol[i] && !c.decorsPar.has(i) && !c.fin[i] && !pris.has(i)) c.libres.push(i);
    cartes.set(c.id, c);
  }
  const carteDe = id => { const c = cartes.get(id); if (!c) throw new Error('carte inconnue ' + id); return c; };

  // ---------- trajets ----------
  // Nombre de cases pour aller de chaque case vers une cible (255 : impossible). Calculé une fois par cible.
  // On ne traverse ni décor plein, ni case à effet (le serveur y arrête la marche) ; on ne s'arrête pas sur une ressource prête.
  function parcourir(c, buts, ouverte) {
    const d = new Uint8Array(c.f.n).fill(255), file = [];
    const passe = i => !c.fin[i] && (c.sol[i] === 1 || c.sol[i] === 2 || i === ouverte);
    for (const b of buts) if (!c.f.bord[b] && (c.sol[b] === 1 || b === ouverte)) { d[b] = 0; file.push(b); }
    for (let q = 0; q < file.length; q++) {
      const i = file[q], n = d[i] + 1; if (n >= 255 || (n > 1 && !passe(i))) continue;
      for (const v of c.f.entrees[i]) if (d[v] === 255) { d[v] = n; file.push(v); } // la case de départ peut être n'importe laquelle
    }
    return d;
  }
  function tableau(c, but, ouverte = -1) {
    const cle = ouverte < 0 ? but : but + 1000 * (ouverte + 1);
    let d = c.distances.get(cle); if (!d) { if (c.distances.size >= 96) c.distances.clear(); c.distances.set(cle, d = parcourir(c, [but], ouverte)); } // mémoire bornée : on recalcule au besoin
    return d;
  }
  const pasVers = (c, de, but, ouverte) => { if (de === but) return 0; const n = tableau(c, but, ouverte)[de]; return n === 255 ? null : n; };
  function pasAuDecor(c, de, decor) { // actionner un décor : être sur une des 8 cases voisines (Player.isObjectActionInRange)
    let d = c.distances.get('d' + decor); if (!d) c.distances.set('d' + decor, d = parcourir(c, c.f.voisins[decor].filter(v => !c.fin[v]), -1));
    return d[de] === 255 ? null : d[de];
  }
  function caseAuDecor(c, de, decor) { let m = -1, n = 999; for (const v of c.f.voisins[decor]) { const p = pasVers(c, de, v); if (p !== null && p < n && !c.fin[v] && (c.sol[v] === 1 || v === de)) { n = p; m = v; } } return [m, n]; }
  const ecart = (c, a, b) => Math.abs(c.f.X[a] - c.f.X[b]) + Math.abs(c.f.Y[a] - c.f.Y[b]); // PathFinding.getDistanceBetween

  // ---------- état des portes et ressources ----------
  const etatDe = p => p.etatMonde || (p.etatMonde = new Etat());
  function animation(e, carte, cellule, t) { // -> { nom, fin } état actuel et moment où il change tout seul
    const c = cartes.get(carte), a = c && L().hote.animations.get(c.anims.get(cellule)); if (!a) return null;
    let v = e.animations.get(carte * 1000 + cellule); if (!v) return { a, nom: a.defaut, fin: Infinity };
    let { nom, depuis } = v;
    for (let n = 0; a.etats[nom]?.duree && t >= depuis + a.etats[nom].duree && n < 9; n++) { depuis += a.etats[nom].duree; nom = a.etats[nom].suite; }
    if (nom !== v.nom) e.animations.set(carte * 1000 + cellule, { nom, depuis });
    return { a, nom, fin: a.etats[nom]?.duree ? depuis + a.etats[nom].duree : Infinity };
  }
  // Rattrape les actions différées des scripts (World:delayForMs) jusqu'à l'instant t.
  function rattraper(p, e, t) {
    if (!e.file.length || e.file[0].quand > t) return;
    const avant = [ev, temps, courant]; ev = []; courant = p;
    while (e.file.length && e.file[0].quand <= t) { const x = e.file.shift(); temps = x.quand; try { appel(x.f, 0); } catch (err) { journalErreur(err); } }
    [ev, temps, courant] = avant;
  }
  // Une porte qui s'ouvre ou est ouverte : [case, attente en secondes avant de pouvoir partir], sinon null. Le serveur vérifie le chemin au départ de la marche.
  function porteOuverte(p, c) {
    if (!p.etatMonde) return null;
    const e = p.etatMonde; rattraper(p, e, p.temps);
    for (const cellule of c.portes) {
      const x = animation(e, c.id, cellule, p.temps); if (!x) continue;
      if (x.a.etats[x.nom].ouvre >= 2) return [cellule, 0];
      const s = x.a.etats[x.nom].suite; if (s && x.a.etats[s]?.ouvre >= 2) return [cellule, x.fin - p.temps];
    }
    return null;
  }

  // ---------- la machine Lua, démarrée à la première utilisation ----------
  let vm = null, ev = VIDE, des = null, dialogue = null, temps = 0, courant = null, defaire = null;
  const annulable = f => { (defaire ||= []).push(f); };
  const erreurs = []; const journalErreur = e => { if (erreurs.length < 50) erreurs.push(e.message); }; // le serveur note l'erreur et continue
  const joueurs = new WeakMap(), hote = {};
  const joueur = p => { let j = joueurs.get(p); if (!j) { j = { p, [SUR]: JOUEUR }; joueurs.set(p, j); } return j; };
  const lieu = (e, id) => ({ id, e, [SUR]: CARTE });
  function L() {
    if (vm) return vm;
    hote.Monde = { [SUR]: {
      map: (_, id) => [cartes.has(id) ? lieu(etatDe(courant), id) : undefined],
      delayForMs: (_, ms, f) => { const e = etatDe(courant), x = { quand: temps + ms / 1000, f }; let i = e.file.length; while (i && e.file[i - 1].quand > x.quand) i--; e.file.splice(i, 0, x); },
      clock: () => [Math.round(temps * 1000)],
    } };
    const recoltes = new Map(), sources = json.lua.filter(s => ouverte(s[2])).flatMap(s => (s[0] === 'data/Skills.lua' ? [s, ['#recoltes', 'do local r = registerGatherSkill; registerGatherSkill = function(id, a, d, f, i, q) NoterRecolte(id, q); return r(id, a, d, f, i, q) end end']] : [s]));
    hote.avant = v => v.pose('NoterRecolte', (id, q) => { recoltes.set(id, q ? { metier: q.get('jobID'), niveau: q.get('jobLvl') || 0, outils: q.get('toolIDs') && liste(q.get('toolIDs')), typeOutil: q.get('toolType') } : {}); });
    vm = demarrerLua(sources, () => { if (!des) throw new Error('hasard manquant'); return des; }, hote);
    vm.hote = hote; vm.recoltes = recoltes; vm.gestes = vm.G.get('Handlers').get('players');
    return vm;
  }
  // Exécute un script du jeu pour un perso ; une erreur Lua arrête le script là où il est, comme sur le serveur (ScriptVM.call).
  function script(p, hasard, f) {
    L(); const avant = [ev, des, dialogue, temps, courant];
    ev = []; des = hasard; dialogue = null; temps = p.temps; courant = p; const avantDefaire = defaire; defaire = null;
    try { f(); } catch (e) { journalErreur(e); }
    // Le script voulait envoyer le perso dans une région fermée : tout est refusé, la clef ou les kamas déjà pris sont rendus.
    if (defaire && ev.some(e => e.raison === 'frontiere')) { while (defaire.length) defaire.pop()(); ev = ev.filter(e => e.t === 'refus'); }
    defaire = avantDefaire;
    const r = { evenements: ev, dialogue };
    [ev, des, dialogue, temps, courant] = avant;
    return r;
  }
  const geste = (nom, ...a) => { const f = vm.gestes.get(nom); return f && f(...a); };

  // ---------- SPlayer.java : ce que les scripts savent faire d'un joueur ----------
  const donner = (p, objet, n, max) => { if (!objets.has(objet)) { ev.push({ t: 'refus', raison: 'objet inconnu', objet }); return false; } if (p.obtenir) p.obtenir(objet, n, max); else p.sac.set(objet, (p.sac.get(objet) || 0) + n); ev.push({ t: 'objet', objet, n }); return true; };
  const oter = (p, objet, n) => { const a = p.sac.get(objet) || 0; if (a < n) return false; if (p.retirer) p.retirer(objet, n); else if (a === n) p.sac.delete(objet); else p.sac.set(objet, a - n); annulable(() => { if (p.obtenir) p.obtenir(objet, n); else p.sac.set(objet, (p.sac.get(objet) || 0) + n); }); ev.push({ t: 'perdu', objet, n }); return true; };
  const quete = (p, id) => p.quetes.get(id);
  const poserQuete = (p, id, q) => p.quetes.set(id, q); // { etape, faits:[objectifs], finie } : toujours remplacé, jamais modifié
  const niveauMetier = (p, m) => { const xp = p.metiers?.[m]; if (xp === undefined) return 0; const x = json.xpMetiers; let n = 1; while (n < 100 && xp >= x[n]) n++; return n; };
  function deplacer(p, carte, cellule) { // Player.teleport
    const c = cartes.get(carte);
    if (!c) { ev.push({ t: 'refus', raison: 'frontiere', vers: carte }); return; } // région fermée, ou hors du périmètre
    if (!(cellule >= 0 && cellule < c.f.n)) return;
    const change = p.carte !== carte; p.carte = carte; p.case = cellule; ev.push({ t: 'carte', carte, case: cellule });
    if (change && p.quetes.size) geste('onMapEnter', joueur(p));
  }
  const muet = () => {};
  const JOUEUR = {
    id: j => [j.p.id], name: j => [j.p.nom], level: j => [j.p.niveau], breed: j => [j.p.classe], gender: j => [j.p.sexe | 0], faction: () => [0], isOnline: () => [true],
    kamas: j => [j.p.kamas], energy: j => [j.p.energie], life: j => [j.p.pdv], maxLife: j => [j.p.pdvMax], isGhost: j => [!!j.p.fantome],
    resurrect: j => [!!(j.p.ressusciter && j.p.ressusciter())],
    account: () => [{ [SUR]: { id: () => [0], friends: j => [table(courant.amis || [])] } }], // les amis : perso.amis si la vie en gère
    compassTo: muet, sendAction: muet, sendInfoMsg: muet, showReceivedItem: muet,
    // Panneau ou avis de recherche. Un avis porte un lien qui commence sa quête (GameClient -> onDocQuestHref) : le lire, c'est cliquer dessus.
    openDocument: (j, id) => { ev.push({ t: 'document', document: id }); for (const [quete, q] of vm.G.get('QUESTS').h) if (liste(q.get('startFromDocHref')).includes(id)) geste('onDocQuestHref', j, id, quete); },
    openBank: () => { ev.push({ t: 'refus', raison: 'pas simulé', quoi: 'banque' }); if (dialogue) dialogue.fini = true; },
    hasEmote: (j, id) => [(j.p.emotes || VIDE).includes(id)], learnEmote: (j, id) => { if ((j.p.emotes || VIDE).includes(id)) return [false]; j.p.emotes = [...(j.p.emotes || VIDE), id]; ev.push({ t: 'emote', emote: id }); return [true]; },
    tryBuyItem: (j, id, prix, n = 1) => { const p = j.p, k = prix * n; if (p.kamas < k) return [false]; p.kamas -= k; annulable(() => { p.kamas += k; }); ev.push({ t: 'kamas', n: -k }); donner(p, id, n, true); return [true]; },
    modKamas: (j, n) => { const p = j.p; if (p.kamas + n < 0) return [false]; p.kamas += n; annulable(() => { p.kamas -= n; }); ev.push({ t: 'kamas', n }); return [true]; },
    addXP: (j, n) => { const niveaux = j.p.gagnerXp ? j.p.gagnerXp(n) : (j.p.xp = (j.p.xp || 0) + n, 0); ev.push({ t: 'xp', n, niveaux }); return [true]; },
    setLifePercent: (j, n) => { const p = j.p, max = p.pdvMax, v = Math.trunc(max * 100 / n), avant = p.pdv; if (p._pdv !== undefined) { p._pdv = v; p._vuVie = p.temps; } else p.pdv = v; ev.push({ t: 'vie', n: v - avant }); },
    // dialogues
    ask: (j, question, reponses) => { if (typeof question !== 'number') throw new Error('ask sans question'); if (!dialogue || dialogue.fini) throw new Error('ask hors dialogue'); dialogue.question = question; dialogue.reponses = reponses ? liste(reponses) : []; dialogue.pose = true; },
    endDialog: () => { if (dialogue) dialogue.fini = true; }, pauseDialog: () => { if (dialogue) dialogue.fini = true; },
    // quêtes (QuestProgress)
    _questAvailable: (j, id) => [!quete(j.p, id)], _questFinished: (j, id) => [!!quete(j.p, id)?.finie], _questOngoing: (j, id) => { const q = quete(j.p, id); return [!!q && !q.finie]; },
    _ongoingQuests: j => [table([...j.p.quetes.keys()])],
    _startQuest: (j, id, etape) => { if (quete(j.p, id)) return [false]; poserQuete(j.p, id, { etape, faits: [], finie: false }); ev.push({ t: 'quete', quete: id, etat: 'commencee', etape }); return [true]; },
    _currentStep: (j, id) => { const q = quete(j.p, id); return [q && !q.finie ? q.etape : 0]; },
    _completedObjectives: (j, id) => { const q = quete(j.p, id); if (!q) throw new Error('quête ' + id + ' jamais commencée'); return [q.finie ? undefined : table(q.faits)]; },
    _completeObjective: (j, id, o) => { const q = quete(j.p, id); if (!q) throw new Error('quête ' + id + ' jamais commencée'); if (q.finie || q.faits.includes(o)) return [false]; poserQuete(j.p, id, { ...q, faits: [...q.faits, o] }); ev.push({ t: 'quete', quete: id, etat: 'objectif', objectif: o }); return [true]; },
    _setCurrentStep: (j, id, etape) => { const q = quete(j.p, id); if (!q || q.finie || q.etape === etape) return [false]; poserQuete(j.p, id, { ...q, etape }); ev.push({ t: 'quete', quete: id, etat: 'etape', etape }); return [true]; },
    _completeQuest: (j, id, oublier) => { const q = quete(j.p, id); if (!q || q.finie) return [false]; if (oublier) j.p.quetes.delete(id); else poserQuete(j.p, id, { ...q, finie: true }); ev.push({ t: 'quete', quete: id, etat: 'finie' }); return [true]; },
    // lieux
    mapID: j => [j.p.carte], cell: j => [j.p.case], orientation: () => [1] /* le côté où il regarde n'est pas simulé */, spellLevel: (j, id) => [j.p.sorts?.get(id) || 0], map: j => [lieu(etatDe(j.p), j.p.carte)],
    teleport: (j, carte, cellule) => deplacer(j.p, carte, cellule),
    setSavedPosition: (j, carte, cellule) => sauver(j.p, carte, cellule), savePosition: (j, carte, cellule) => sauver(j.p, carte, cellule),
    openZaap: j => apprendreZaap(j.p),
    // objets
    getItem: (j, id, n = 1) => {
      if (id === TROUSSEAU && O.trousseau) return [{ [SUR]: { id: () => [TROUSSEAU], hasTxtStat: (_, __, clef) => [!(j.p.clefsUtilisees || VIDE).includes(clef)], consumeTxtStat: (_, __, ___, clef) => { if ((j.p.clefsUtilisees || VIDE).includes(clef)) return [false]; j.p.clefsUtilisees = [...(j.p.clefsUtilisees || VIDE), clef]; ev.push({ t: 'trousseau', clef }); return [true]; } } }];
      const a = (j.p.sac.get(id) || 0) >= n || (n === 1 && j.p.equipe && Object.values(j.p.equipe).some(x => x && x.objet === id));
      return [a ? { [SUR]: { id: () => [id], type: () => [objets.get(id)?.type], hasTxtStat: () => [false], consumeTxtStat: () => [false] } } : undefined];
    },
    consumeItem: (j, id, n) => [oter(j.p, id, n)],
    addItem: (j, id, n = 1, _place, max = false) => [n > 0 && donner(j.p, id, n, max)],
    gearAt: (j, place) => { let o = j.p.equipe?.[place]?.objet; if (o === undefined && place === PLACE_SUIVEUR) for (const k of j.p.sac.keys()) if (objets.get(k)?.type === SUIVEUR) o = k; // le serveur pose un suiveur gagné directement sur cette place
      return [o === undefined ? undefined : { [SUR]: { id: () => [o], type: () => [objets.get(o)?.type] } }]; },
    // métiers : perso.metiers = { métier: expérience }
    jobs: j => [table(Object.keys(j.p.metiers || {}).map(Number))], jobLevel: (j, m) => [niveauMetier(j.p, m)],
    tryLearnJob: (j, m) => {
      const p = j.p, l = Object.keys(p.metiers || {});
      if (l.includes(String(m)) || l.length >= METIERS_DE_BASE_MAX || l.some(x => niveauMetier(p, +x) < NIVEAU_POUR_UN_AUTRE_METIER)) return [false];
      p.metiers = { ...p.metiers, [m]: 0 }; ev.push({ t: 'metier', metier: m, niveau: 1 }); return [true];
    },
    tryUnlearnJob: (j, m) => { if (j.p.metiers?.[m] === undefined) return [false]; const { [m]: _, ...reste } = j.p.metiers; j.p.metiers = reste; ev.push({ t: 'metier', metier: m, niveau: 0 }); return [true]; },
    addJobXP: (j, m, n) => { const p = j.p; if (n < 0 || p.metiers?.[m] === undefined) return [false]; const a = niveauMetier(p, m); p.metiers = { ...p.metiers, [m]: p.metiers[m] + n }; const b = niveauMetier(p, m); if (b > a) ev.push({ t: 'metier', metier: m, niveau: b }); return [true]; },
    agressionRecolte: muet, // module personnel « recolte »
    setExchangeAction: j => { if (j.occupe) return [false]; j.occupe = new Map(); return [true]; }, clearExchangeAction: j => { const a = !!j.occupe; j.occupe = null; return [a]; },
    getCtxVal: (j, k) => [j.occupe?.get(k)], setCtxVal: (j, k, v) => { if (!j.occupe) return [false]; j.occupe.set(k, v); return [true]; },
    // combats imposés par un PNJ (GameMap.startFightVersusMonstres) : c'est la vie qui le joue, puis appelle M.finCombat
    forceFight: (j, def) => { ev.push({ t: 'combat', groupe: groupeDe(def.get(1), liste(def.get(2)).map(x => [x.get(1), liste(x.get(2))]), des, true) }); },
    resetStats: (j, parchemins) => { const p = j.p; if (p.oublierCaracs) { p.oublierCaracs(vrai(parchemins)); ev.push({ t: 'caracs' }); } else ev.push({ t: 'refus', raison: 'pas simulé' }); },
    spellResetPanel: j => { ev.push({ t: 'oubliSort' }); },
  };
  function sauver(p, carte, cellule) { if (!cartes.has(carte)) return; const avant = p.sauvegarde; annulable(() => { p.sauvegarde = avant; }); p.sauvegarde = { carte, case: cellule }; ev.push({ t: 'sauvegarde', carte }); }
  function apprendreZaap(p) { if (!(p.zaaps || VIDE).includes(p.carte)) { p.zaaps = [...(p.zaaps || VIDE), p.carte]; ev.push({ t: 'zaap', carte: p.carte }); } } // Player.verifAndAddZaap

  // ---------- SMap.java ----------
  const CARTE = {
    id: m => [m.id], def: m => [vm.G.get('MAPS').get(m.id)], subArea: m => [{ [SUR]: { id: () => [carteDe(m.id).sousZone] } }], area: m => [{ [SUR]: { id: () => [carteDe(m.id).aire ?? 45] } }],
    updateNpcExtraForPlayer: muet, sendAction: muet,
    cellPlayers: (m, cellule) => [table(presents.filter(p => p.carte === m.id && p.case === cellule).map(joueur))],
    getAnimationState: (m, cellule) => [animation(m.e, m.id, cellule, temps)?.nom],
    setAnimationState: (m, cellule, nom) => animer(m, cellule, nom),
    trySetAnimationState: (m, cellule, attendu, nom) => { if (animation(m.e, m.id, cellule, temps)?.nom !== attendu) return [false]; animer(m, cellule, nom); return [true]; },
  };
  let presents = VIDE;
  function animer(m, cellule, nom) { if (animation(m.e, m.id, cellule, temps)?.nom === nom) return; m.e.animations.set(m.id * 1000 + cellule, { nom, depuis: temps }); ev.push({ t: 'mouvement', carte: m.id, case: cellule, etat: nom }); }

  // ---------- groupes de monstres (GameMap, MonsterGroup) ----------
  const grade = (m, g) => D?.monstres?.get(m)?.grades?.[g];
  function groupe(cellule, especes, fixe, mere, zone) { // agression : distance à laquelle il attaque ; 0 = jamais. Un monstre aligné n'attaque pas un perso neutre (GameMap.isAggroAt).
    let agression = 0; for (const [m] of especes) if ((m !== MINEUR || ZONES_DU_MINEUR.has(zone)) && !(monstres.get(m)?.alignement > 0)) agression = Math.max(agression, monstres.get(m)?.agression || 0);
    return { especes, grades: especes.map(([m, g]) => grade(m, g) || { id: m, grade: g, nom: monstres.get(m)?.nom, niveau: monstres.get(m)?.niveaux[g - 1], absent: true }), case: cellule, fixe, agression, origine: mere };
  }
  const groupeDe = (cellule, defs, h, force, zone) => { const g = groupe(cellule, defs.map(([m, gs]) => [m, gs[h.sous(gs.length)]]), true, undefined, zone); if (force) g.force = true; return g; }; // MobGroupDef.randomize
  const occupee = (l, x) => { for (const g of l) if (g.case === x) return true; return false; };
  function caseLibre(c, l, h) { let x; do x = c.libres[h.sous(c.libres.length)]; while (occupee(l, x)); return x; }
  function tirerGroupe(id, h, autres = VIDE) { // MonsterGroup(possibles) : taille au hasard, chaque monstre au hasard parmi les couples monstre-grade permis
    const c = carteDe(id); if (!c.especes.length || !c.libres.length) return null;
    const n = h.entre(c.tailleMin, c.tailleMax), l = [];
    let possibles = c.especes;
    if (c.chances) for (const [m, chance] of c.chances) while (chance > h.sous(100)) { if (possibles === c.especes) possibles = [...possibles]; possibles.push([m, gradeAuHasard(m, h)]); } // GameMap.spawnGroup, mobExtras
    for (let i = 0; i < n; i++) l.push(possibles[h.sous(possibles.length)]);
    return groupe(caseLibre(c, autres, h), l, false, undefined, c.sousZone);
  }
  const gradeAuHasard = (m, h) => 1 + h.sous(monstres.get(m).niveaux.length); // Monster.getRandomGrade
  // GameMap.loadExtraMonsterOnMap : un monstre à part, accompagné d'un groupe ordinaire (il prend la place d'un membre et ne compte pas pour l'agressivité).
  function groupeRare(c, m, h, autres) {
    const l = []; for (let i = h.entre(c.tailleMin, c.tailleMax) - 1; i > 0; i--) l.push(c.especes[h.sous(c.especes.length)]);
    const g = groupe(caseLibre(c, autres, h), l, false, undefined, c.sousZone), seul = groupe(-1, [[m, gradeAuHasard(m, h)]], false);
    g.especes = [...seul.especes, ...g.especes]; g.grades = [...seul.grades, ...g.grades]; g.rare = m; return g;
  }
  function tirerGroupes(id, h) { // GameMap.refreshSpawns : groupes fixes, puis groupesMax groupes au hasard
    const c = carteDe(id), r = c.groupesFixes.map(f => { const g = groupeDe(f.case, f.monstres, h, false, c.sousZone); g.origine = f; return g; });
    if (r.length < c.groupesMax) for (let i = 0; i < c.groupesMax; i++) { const g = tirerGroupe(id, h, r); if (g) r.push(g); }
    // Un exemplaire dans tout le jeu, posé au démarrage sur une carte au hasard : ici, une chance sur le nombre de cartes possibles. `rare` = son numéro ; il ne revient pas.
    if (c.rares) for (const [m, sur] of c.rares) if (h.reel() * sur < 1) r.push(groupeRare(c, m, h, r));
    return r;
  }
  // Secondes entre le DÉBUT du combat et le retour d'un groupe (null : jamais avant le redémarrage du serveur). Un groupe attaqué disparaît, gagné ou perdu.
  // GameMap.updatable passe toutes les 0,1 s et compare le temps écoulé à un nouveau tirage entre 120 et 300 s : le retour tombe donc presque toujours vers 125 s, pas 210 s.
  function delaiRetour(id, g, h) {
    if (g.force || g.rare) return null;
    if (g.fixe && O.groupesFixes === 'origine' && salles.has(id)) return RETOUR_SALLE;
    if (g.fixe) return O.groupesFixes !== 'jamais' && g.origine?.retour ? g.origine.retour.delai : null;
    return 120 + Math.sqrt(-36 * Math.log(1 - h.reel())); // hasard cumulé : (t-120)/180 par passage, 10 passages par seconde
  }
  function retirerGroupe(id, g, h) { // un groupe fixe revient (option 'table') : grades selon les niveaux de mobgroups_fix, un monstre sans grade permis est sauté
    const f = g.origine, l = []; if (O.groupesFixes === 'origine') { const r = groupeDe(f.case, f.monstres, h, false, carteDe(id).sousZone); r.origine = f; return r; }
    for (const [m, a, b] of f.retour.monstres) { const ok = []; (monstres.get(m)?.niveaux || VIDE).forEach((n, i) => { if (n >= a && n <= b) ok.push(i + 1); }); if (ok.length) l.push([m, ok[h.sous(ok.length)]]); }
    return groupe(f.case, l, true, f, carteDe(id).sousZone);
  }

  // ---------- se déplacer ----------
  const surcharge = p => !p.fantome && p.podsMax !== undefined && p.pods > p.podsMax; // trop chargé : le serveur refuse de marcher (Im112)
  function sorties(p) { // sorties utilisables maintenant ; le tableau rendu est partagé : ne pas le modifier
    const c = carteDe(p.carte);
    if (surcharge(p)) return VIDE;
    const porte = c.portes.length ? porteOuverte(p, c) : null, cle = porte ? p.case + 1000 * (porte[0] + 1) : p.case;
    let l = c.listes.get(cle);
    if (!l) {
      l = [];
      for (const s of c.sorties) {
        if (s.frontiere) continue;                                     // mène hors du monde simulé (voir docs/pas-simule/monde.md)
        const pas = pasVers(c, p.case, s.case, porte ? porte[0] : -1);
        if (pas !== null) l.push({ cle: `s:${c.id}:${s.case}`, vers: s.vers, versCase: s.versCase, pas: pas || 2, case: s.case, script: !!s.script }); // déjà dessus : il faut en sortir et revenir
      }
      if (c.listes.size >= 64) c.listes.clear();
      c.listes.set(cle, l);
    }
    return porte && porte[1] > 0 ? l.map(s => ({ ...s, attente: porte[1] })) : l;
  }
  function prendre(p, sortie) { // -> évènements
    const s = sorties(p).find(x => x.cle === sortie.cle); if (!s) return [{ t: 'refus', raison: 'sortie fermée' }];
    p.temps += (s.attente || 0) + s.pas * DUREES.case + DUREES.carte;
    if (!s.script && !p.quetes.size) { p.carte = s.vers; p.case = s.versCase; return [{ t: 'carte', carte: s.vers, case: s.versCase }]; }
    if (!s.script) return script(p, null, () => deplacer(p, s.vers, s.versCase)).evenements;
    p.case = s.case; return marcherSur(p, null);
  }
  // GameMap.onPlayerArriveOnCell : la case où l'on s'arrête exécute son script.
  function marcherSur(p, h, compagnons) {
    presents = compagnons ? [p, ...compagnons] : [p];
    const r = script(p, h, () => { const m = lieu(etatDe(p), p.carte), def = vm.G.get('MAPS').get(p.carte), f = def.get('onMovementEnd').get(p.case); if (f) f(def, m, joueur(p)); });
    presents = VIDE; return r.evenements;
  }
  function marcherVers(p, cellule) { // -> secondes de marche, ou null si on ne peut pas y aller
    const c = carteDe(p.carte); if (surcharge(p)) return null;
    const n = pasVers(c, p.case, cellule); if (n === null) return null;
    const s = n ? n * DUREES.case + DUREES.arret : 0; p.temps += s; p.case = cellule; return s;
  }
  function agression(p, groupes) { // un groupe attaque-t-il le perso là où il vient de s'arrêter ?
    const c = carteDe(p.carte); if (c.places.length < 2 || p.fantome) return null; // Player.setGhost : canAggro faux
    for (const g of groupes) if (g.case >= 0 && ecart(c, p.case, g.case) <= g.agression) return g; // GameMap.onPlayerArriveOnCell
    return null;
  }
  // PathFinding.ValidSinglePath + GameMap.isAggroByMob : en marchant vers `but`, le perso est arrêté dès qu'il passe assez près d'un groupe agressif, et le combat commence là.
  // -> { groupe, case, pas } ou null. Ni la case de départ, ni une case à effet (sortie, dalle : elle arrête la marche avant). Trajet : un des plus courts.
  function attaqueEnRoute(p, but, groupes) {
    if (p.fantome || p.case === but) return null;
    let mechants = null; for (const g of groupes) if (g.agression > 0 && g.case >= 0) (mechants ||= []).push(g);
    if (!mechants) return null;
    const c = carteDe(p.carte); if (c.places.length < 2 || c.sansCombat) return null;
    let d = tableau(c, but); if (d[p.case] === 255 && c.portes.length) { const o = porteOuverte(p, c); if (o) d = tableau(c, but, o[0]); }
    if (d[p.case] === 255) return null;
    for (let i = p.case, pas = 1; d[i] > 0; pas++) {
      let v = -1; for (const x of c.f.voisins[i]) if (d[x] === d[i] - 1) { v = x; break; }
      if (v < 0 || c.fin[v]) return null;
      i = v; for (const g of mechants) if (ecart(c, i, g.case) <= g.agression) return { groupe: g, case: i, pas };
    }
    return null;
  }
  const arreter = (p, x) => { p.temps += x.pas * DUREES.case + DUREES.arret; p.case = x.case; }; // la marche s'arrête là
  function caseMecanisme(p, cle) { const m = mecanismes(p).find(x => x.cle === cle); return !m ? p.case : m.type === 'case' ? m.case : caseAuDecor(carteDe(p.carte), p.case, m.case)[0]; } // où l'on marche pour l'actionner

  // ---------- parler ----------
  const reste = r => { const d = r.dialogue; return d && d.pose && !d.fini ? { pnj: d.pnj, question: d.question, reponses: d.reponses } : null; };
  function parler(p, pnj, h) { // GameClient.npcCreateDialog : le serveur ne demande pas d'être à côté
    if (p.fantome) return null;
    const c = carteDe(p.carte); if (!c.pnj.some(x => x.id === pnj)) return null;
    p.temps += DUREES.pnj;
    const r = script(p, h, () => { dialogue = { pnj, question: null, reponses: VIDE }; geste('onDialog', joueur(p), pnj, 0); }), d = reste(r);
    if (!d && !r.evenements.length) return null;
    return { ...(d || { pnj, question: null, reponses: [] }), evenements: r.evenements };
  }
  function repondre(p, d, reponse, h) { // GameClient.npcResponse : seules les réponses proposées sont acceptées
    if (!d || !d.reponses.includes(reponse) || !carteDe(p.carte).pnj.some(x => x.id === d.pnj)) return { suite: null, evenements: [{ t: 'refus', raison: 'réponse non proposée' }] };
    p.temps += DUREES.pnj;
    const r = script(p, h, () => { dialogue = { pnj: d.pnj, question: d.question, reponses: d.reponses }; geste('onDialog', joueur(p), d.pnj, reponse); });
    return { suite: reste(r), evenements: r.evenements };
  }
  const boutique = (p, pnj) => (carteDe(p.carte).pnj.some(x => x.id === pnj) ? (pnjs.get(pnj)?.vend || VIDE).map(v => ({ objet: v.objet, prix: v.prix ?? objets.get(v.objet)?.prix ?? 0 })) : VIDE);
  function acheter(p, pnj, objet, n = 1) { const v = boutique(p, pnj).find(x => x.objet === objet); if (!v || !(n > 0) || p.kamas < v.prix * n) return false; p.kamas -= v.prix * n; if (p.obtenir) p.obtenir(objet, n); else p.sac.set(objet, (p.sac.get(objet) || 0) + n); return true; }
  function vendre(p, pnj, objet, n = 1) { if (!boutique(p, pnj).length || !(n > 0)) return 0; n = Math.min(n, p.sac.get(objet) || 0); if (!n) return 0; const k = n * Math.trunc((objets.get(objet)?.prix || 0) / 10); script(p, null, () => oter(p, objet, n)); p.kamas += k; return k; } // Player.sellItem
  function troquer(p, pnj, offre, h) { // offre = [[objet, nombre]…] ; Npc:barterOutcome décide, comme en jeu. -> évènements, ou null si le PNJ refuse
    if (!carteDe(p.carte).pnj.some(x => x.id === pnj) || !offre.every(([o, n]) => n > 0 && (p.sac.get(o) || 0) >= n)) return null;
    let bon = false;
    const r = script(p, h, () => { const n = vm.G.get('NPCS').get(pnj), x = lire(n, 'barterOutcome')(n, joueur(p), table(offre.map(([o, q]) => table({ itemID: o, quantity: q }))))?.[0]; if (!x) return; bon = true; for (const [o, q] of offre) oter(p, o, q); donner(p, x.get('itemID'), x.get('quantity')); });
    p.temps += DUREES.pnj; return bon ? r.evenements : null;
  }

  // ---------- dalles, zaaps, fontaines, puits, ressources ----------
  const prixZaap = (a, b) => 10 * Math.abs(Math.abs(b.x - a.x) + Math.abs(b.y - a.y) - 1); // Formulas.calculZaapCost, compte non abonné
  const permis = (p, action) => { // Skills.lua, checkRequirements
    if (SANS_METIER.includes(action)) return true;
    const q = vm.recoltes.get(action); if (!q) return false;            // ateliers : pas simulés
    if (q.metier === undefined) return true;
    const n = niveauMetier(p, q.metier), arme = p.equipe?.[1]?.objet;
    return n > 0 && n >= q.niveau && (!q.outils || q.outils.includes(arme)) && (!q.typeOutil || objets.get(arme)?.type === q.typeOutil);
  };
  // Les gestes simulés d'une carte (ni atelier, ni porte de maison, ni coffre), et s'il faut un métier : [décor, action, métier ?]
  const gestesDe = c => c.decors.flatMap(d => d.actions.filter(a => (a === 0 ? c.usages?.includes(d.case) : SANS_METIER.includes(a) || vm.recoltes.has(a))).map(a => [d, a, vm.recoltes.get(a)?.metier !== undefined]));
  function mecanismes(p) { // ce que le perso peut actionner ici et maintenant
    const c = carteDe(p.carte); if ((!c.mecanismes.length && !c.decors.length) || surcharge(p)) return VIDE;
    const r = []; if (c.decors.length) { L(); if (p.etatMonde) rattraper(p, p.etatMonde, p.temps); }
    for (const m of c.mecanismes) { const pas = pasVers(c, p.case, m.case); if (pas !== null) r.push({ cle: `case:${m.case}`, type: 'case', case: m.case, pas: pas || 2 }); }
    const metiers = p.metiers && Object.keys(p.metiers).length > 0;
    for (const [d, a, metier] of c.gestes ||= gestesDe(c)) {
      if (metier && !metiers) continue;
      if (a === 0 ? (d.case === c.phenix) !== !!p.fantome : p.fantome || !permis(p, a)) continue; // panneau à lire ; le phénix ne sert qu'aux fantômes, et eux ne font rien d'autre
      const pas = pasAuDecor(c, p.case, d.case); if (pas === null) continue;
      if (vm.recoltes.has(a) && animation(p.etatMonde || VIERGE, c.id, d.case, p.temps)?.nom !== 'ready') continue; // déjà récolté
      if (a !== 114) { r.push({ cle: `decor:${d.case}:${a}`, type: 'decor', objet: d.objet, case: d.case, pas }); continue; }
      if (!(p.zaaps || VIDE).includes(c.id)) r.push({ cle: `zaap:${d.case}`, type: 'zaap', objet: d.objet, case: d.case, pas });
      else for (const z of p.zaaps) if (z !== c.id && cartes.has(z) && carteDe(z).superAire === c.superAire) { // Player.parseZaapList : jamais d'une super-aire à l'autre
         const prix = prixZaap(c, carteDe(z)); if (prix <= p.kamas) r.push({ cle: `zaap:${d.case}:${z}`, type: 'zaap', objet: d.objet, case: d.case, vers: z, prix, pas }); }
    }
    return r;
  }
  const VIERGE = new Etat();
  function actionner(p, cle, compagnons, h) { // -> évènements
    const m = mecanismes(p).find(x => x.cle === cle); if (!m) return [{ t: 'refus', raison: 'impossible ici' }];
    const c = carteDe(p.carte), [type, , troisieme] = cle.split(':');
    p.temps += m.pas ? m.pas * DUREES.case + DUREES.arret : 0;
    if (type === 'case') { p.case = m.case; return marcherSur(p, h, compagnons); }
    [p.case] = caseAuDecor(c, p.case, m.case);
    if (m.vers) { p.kamas -= m.prix; p.temps += DUREES.carte; const r = script(p, h, () => { if (m.prix) ev.push({ t: 'kamas', n: -m.prix }); deplacer(p, m.vers, carteDe(m.vers).zaap); }); return r.evenements; } // Player.useZaap
    const e = etatDe(p);
    const r = script(p, h, () => {
      geste('onSkillUse', joueur(p), m.case, type === 'zaap' ? 114 : +troisieme);
      const j = joueur(p); // une récolte dure : on attend sa fin (World:delayForMs dans registerGatherSkill)
      while (j.occupe && e.file.length) { p.temps = Math.max(p.temps, e.file[0].quand); const x = e.file.shift(); temps = x.quand; appel(x.f, 0); }
    });
    joueur(p).occupe = null;
    return r.evenements;
  }

  // ---------- après un combat ----------
  // À appeler une fois par joueur, après partage de l'expérience et du butin. Seuls les gagnants (même tombés pendant le combat) déclenchent les scripts (Fight.endFight) :
  // objectifs « battre X », puis script de la carte (donjon : téléportation dans la salle suivante). `grades` = les monstres battus.
  function finCombat(p, gagne, h, grades = VIDE) {
    if (!gagne) return [];
    return script(p, h, () => {
      const perdants = table(grades.map(g => ({ grade: true, [SUR]: { grade: () => [g.grade], id: () => [g.id], level: () => [g.niveau] } }))), rien = new Table(), j = joueur(p);
      if (p.quetes.size) geste('onFightEnd', j, PVM, true, rien, perdants);
      const f = vm.G.get('MAPS').get(p.carte)?.get('onFightEnd').get(PVM);
      if (f) f(j, true, rien, perdants);
    }).evenements;
  }

  // Vrai si le perso ne peut plus rien faire là où il est (pièges réels du serveur) : île du tutoriel (on y tourne en rond), salle du donjon déjà vidée.
  const sansIssue = (p, groupes = VIDE) => { const c = carteDe(p.carte); return c.zone === 'tutoriel' || (!groupes.length && !c.pnj.length && !c.sorties.length && !mecanismes(p).length); };

  // Constant.tpCim : où va un perso qui n'a plus d'énergie. Le phénix (carte 8534, case 252) le ressuscite avec 1000 d'énergie et 1 PV ; c'est le seul de tout le jeu qui marche.
  // Astrub fermé : null (il est coincé, comme en version 3). Trois cimetières sont hors du monde simulé (celui d'Amakna y est dès que cette région est ouverte) : le fantôme en revient à pied. On le pose là où le plus court trajet
  // entre dans nos cartes, avec les secondes de cette marche (`temps`) ; trajets calculés le 26/12/2026 case par case sur toutes les cartes du jeu (6119), avec les mêmes durées qu'ici.
  const LOIN = { 1174: { carte: 9636, case: 332, temps: 185 }, 4748: { carte: 3615, case: 36, temps: 112 }, 9231: { carte: 8669, case: 216, temps: 192 } };
  function cimetiere(id) {
    const c = carteDe(id), a = c.aire; if (!ouverte('astrub')) return null;
    if (c.superAire === 3 || c.zone === 'tutoriel') return cartes.has(10342) ? { carte: 10342, case: 222 } : null;
    const l = [0, 5, 29, 39, 40, 43, 44].includes(a) ? cartes.has(1174) ? { carte: 1174, case: 279 } : LOIN[1174] : [8, 14, 15, 16, 32].includes(a) ? LOIN[4748] : [28, 34, 35, 36].includes(a) ? LOIN[9231] : { carte: 8534, case: 196 };
    return cartes.has(l.carte) ? { ...l } : null;
  }
  // Donjons ouverts : { cle, nom, entree, gardien, clef, salles:[{carte, groupe}], sortie, boss }.
  const donjons = (json.donjons || VIDE).filter(d => ouverte(d.cle)), salles = new Map(donjons.flatMap(d => d.salles.map((s, i) => [s.carte, [d, i + 1]])));

  const xp = json.xp;
  return {
    options: O, D, xp, xpMetiers: json.xpMetiers, DUREES, cartes, erreurs, quetes: json.quetes, panoplies: json.panoplies, zaaps: [...cartes.values()].filter(c => c.zaap !== undefined).map(c => c.id),
    depart: classe => ({ ...json.depart[classe] }), carte: id => cartes.get(id), objet: id => objets.get(+id), panoplie: id => json.panoplies[id], pnj: id => pnjs.get(id), monstre: id => monstres.get(id),
    butins: m => json.butins[m] || VIDE, butinsPartout: json.butins[0] || VIDE,
    nouvelEtat: () => new Etat(), sorties, prendre, distance: (carte, de, vers) => pasVers(carteDe(carte), de, vers), marcherVers, agression, attaqueEnRoute, arreter, caseMecanisme,
    tirerGroupes, tirerGroupe, delaiRetour, retirerGroupe, finCombat, parler, repondre, fermer: () => {}, boutique, acheter, vendre, troquer, mecanismes, actionner, niveauMetier, sansIssue,
    nomObjet: id => objets.get(+id)?.nom || 'objet ' + id, nomPnj: id => pnjs.get(+id)?.nom || 'PNJ ' + id,
    regions: [...ouvertes], donjons, cimetiere,
    nomCarte: id => {
      const c = cartes.get(+id); if (!c) return 'carte ' + id;
      if (c.region === 'incarnam') return c.zone === 'donjon' && id >= 10360 && id <= 10363 ? `Donjon d'Incarnam, salle ${id - 10359}` : `${c.zone === 'tutoriel' ? 'Île du tutoriel' : c.zone === 'donjon' ? "Grotte du donjon d'Incarnam" : 'Incarnam'} [${c.x},${c.y}] (${id})`;
      const s = salles.get(+id); if (s) return `${s[0].nom}, salle ${s[1]}`;
      const e = c.id === 6684 ? 'larves' : c.id === 10155 ? 'ensable' : null; if (e) return `Entrée du ${json.donjons.find(x => x.cle === e).nom} [${c.x},${c.y}] (${id})`; // deux portes hors de leur zone
      const d = donjons.find(x => x.sortie === +id); if (d) return `${d.nom}, sortie`;
      return `${c.lieu} [${c.x},${c.y}] (${id})`;
    },
  };
}

module.exports = { creerMonde, Etat, DUREES, REGIONS };
if (require.main === module) { const path = require('path'), M = creerMonde(require(path.join(__dirname, '..', 'donnees', 'monde.json')), null); console.log(M.sorties({ carte: 10300, case: 337, quetes: new Map(), temps: 0 })); }
