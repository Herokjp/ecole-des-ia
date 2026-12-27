'use strict';
// Un vrai personnage, du premier jour à la mort : mêmes règles que le serveur (client/Player.java, client/other/Stats.java,
// kernel/Constant.java, object/ObjectTemplate.java, object/ObjectAction.java, common/ConditionParser.java, game/GameClient.java).
// Comparé à ces vraies classes Java (essais/personnage.js, /root/w/oracle-perso).
const { SORTS, NOMS, cout } = require('../moteur/repere/classes.js'); // sorts par niveau et coût des caractéristiques, tirés de Constant.java
const { Combattant } = require('../moteur/combat.js');
const { connu } = require('../moteur/regles.js');
const { Hasard } = require('../moteur/hasard.js');

const NB = 330, ent = Math.trunc;
const ENERGIE_MAX = 10000;             // Player.maxEnergy
const DEBOUT = 2, ASSIS = 1;           // Player.setSitted / setFight : secondes par point de vie (2000 et 1000 ms)
const SACRIEUR = 11, ENUTROF = 3;
const PDV = 110, PA = 111, PO = 117, FORCE = 118, AGI = 119, CHANCE = 123, SAGESSE = 124, VITA = 125, INTEL = 126, PM = 128, PODS = 158, INIT = 174, PROSPECTION = 176, USURE = 812;

// Caractéristiques : nom -> [numéro du bouton du client, effet] (Player.boostStat)
const CARACS = { force: [10, FORCE], vita: [11, VITA], sagesse: [12, SAGESSE], chance: [13, CHANCE], agi: [14, AGI], intel: [15, INTEL] };

// Emplacements (Constant.ITEM_POS_*) et types d'objets qui y vont (Constant.isValidPlaceForItem).
const PLACES = { AMULETTE: 0, ARME: 1, ANNEAU1: 2, CEINTURE: 3, ANNEAU2: 4, BOTTES: 5, COIFFE: 6, CAPE: 7, FAMILIER: 8, DOFUS1: 9, BOUCLIER: 15 };
const PLACES_DU_TYPE = { 1: [0], 9: [2, 4], 10: [3], 11: [5], 16: [6], 17: [7], 81: [7], 23: [9, 10, 11, 12, 13, 14], 82: [15], 114: [1] };
for (const t of [2, 3, 4, 5, 6, 7, 8, 19, 20, 21, 22, 83, 99]) PLACES_DU_TYPE[t] = [1];
const TYPE_DOFUS = 23, TYPES_ARMES_USABLES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 19]); // ObjectTemplate.createInitialDurabilityStats
const EFFETS_ARME = new Set([91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 108]);   // Constant.ARMES_EFFECT_IDS
const SANS_VALEUR = new Set([110, 139, 605, 614]);                                 // ObjectTemplate.generateNewStatsFromTemplate

// Stats.getEffect : la valeur d'une caractéristique, ses malus déduits.
const MALUS = { 118: 157, 119: 154, 121: 145, 123: 152, 125: 153, 126: 155, 117: 116, 158: 159, 174: 175, 176: 177, 210: 215, 211: 216, 212: 217, 213: 218, 214: 219, 240: 245, 241: 246, 242: 247, 243: 248, 244: 249 };
function valeur(t, id) {
  switch (id) {
    case PDV: return 110; // bizarrerie du serveur (Stats.getEffect, STATS_ADD_VIE), sans effet : la vie passe par la vitalité
    case PA: return t[111] + t[120] - t[101] - t[168];
    case PM: return t[128] + t[78] - t[127] - t[169];
    case 160: return t[160] - t[162] + ent(t[SAGESSE] / 4);
    case 161: return t[161] - t[163] + ent(t[SAGESSE] / 4);
    default: return MALUS[id] ? t[id] - t[MALUS[id]] : t[id];
  }
}

// ---------- objets ----------
// La fiche de MONDE sous une forme commode, calculée une fois par objet.
const fiches = new WeakMap();
const lireJet = t => { const m = /^(-?\d+)d(-?\d+)\+(-?\d+)$/.exec(t || ''); return m ? [+m[1], +m[2], +m[3]] : null; };
function fiche(M, id) {
  const o = M.objet(id);
  if (!o) return null;
  let f = fiches.get(o);
  if (f) return f;
  // un jet illisible en base vaut 1, comme sur le serveur
  const effets = (o.effets || []).map(e => { const min = e[1] | 0, max = e[2] | 0; return { id: e[0], min, max: max || min, texte: e[3], jet: lireJet(e[3]) || (e.length > 3 ? [0, 0, 1] : null) }; });
  const a = o.arme;
  const pano = o.pano ?? o.panoplie ?? -1;
  f = { id: +id, nom: o.nom, type: o.type | 0, niveau: o.niveau | 0, pods: o.pods ?? o.pod ?? 0, prix: o.prix | 0, pano, conditions: o.conditions || '', effets,
    fixes: effets.filter(e => !EFFETS_ARME.has(e.id) && !(e.id >= 281 && e.id <= 294) && e.id !== USURE && !SANS_VALEUR.has(e.id)),
    usure: TYPES_ARMES_USABLES.has(o.type) ? (effets.find(e => e.id === USURE)?.min ?? 0) : 0,
    deuxMains: !!(a && a.deuxMains), usages: o.usages || o.actions || [], places: PLACES_DU_TYPE[o.type] || null,
    arme: a && PLACES_DU_TYPE[o.type]?.[0] === 1 && a.pa > 0 ? { pa: a.pa, min: a.min ?? a.pomin ?? 1, max: a.max ?? a.pomax ?? 1, cc: a.cc | 0, bonusCC: a.bonusCC ?? a.bonus ?? 0, ec: a.ec | 0,
      effets: effets.filter(e => EFFETS_ARME.has(e.id)).map(e => [e.id, e.min, e.max, e.jet ? e.texte : undefined]), type: o.type | 0, objet: +id } : null };
  fiches.set(o, f);
  return f;
}
// Formulas.getRandomJet ; sans jet connu, un tirage entre le minimum et le maximum.
function tirerJet(e, hasard) {
  const j = e.jet;
  if (!j) return e.max > e.min ? hasard.entre(e.min, e.max) : e.min;
  let n = 0;
  if (j[1] === 0 && j[2] === 0) n = hasard.entre(0, j[0]);
  else if (j[1] > 0) for (let i = 0; i < j[0]; i++) n += hasard.entre(1, j[1]);
  return n + j[2];
}
// Stats.addOneStat : jamais de valeur négative ou nulle, 112 compte comme 121.
function ajouterStat(m, id, v) {
  if (id === 112) id = 121;
  const n = (m.get(id) || 0) + v;
  if (n <= 0) m.delete(id); else m.set(id, n);
}
// Un exemplaire tout neuf d'un objet : ses valeurs sont tirées au sort une fois pour toutes (ObjectTemplate.createNewItem).
function fabriquer(f, hasard, max = false) {
  const m = new Map();
  for (const e of f.fixes) {
    const v = tirerJet(e, hasard);
    ajouterStat(m, e.id, max ? e.max : v);
  }
  return { effets: [...m], reste: f.usure };
}

// ---------- panoplies (ObjectSet) ----------
const bonusPano = new WeakMap();
function bonusPanoplie(M, id, nb) { // getBonusStatByItemNumb(nb) : rien pour un seul objet
  const p = typeof M.panoplie === 'function' ? M.panoplie(id) : M.panoplies?.[id] ?? M.panoplies?.get?.(id);
  if (!p || nb < 2) return [];
  let b = bonusPano.get(p);
  if (!b) { b = (p.bonus || p).map(l => { const m = new Map(); for (const [e, v] of l || []) ajouterStat(m, e, v); return [...m]; }); bonusPano.set(p, b); }
  return b[nb - 2] || [];
}

// ---------- conditions (ConditionParser.validConditions) ----------
// Quêtes : `perso.quetes` Map(id -> { etape, faits, finie }), écrite par MONDE, toujours remplacée et jamais modifiée sur place.
const queteFinie = q => !!q.finie;
const premierNombre = t => { const m = /[=!]=?\s*(-?\d+)/.exec(t); return m ? +m[1] : NaN; };
function variable(p, nom) {
  const t = p._totaux(), C = p.carac;
  switch (nom) {
    case 'CI': return valeur(t, INTEL); case 'CV': return valeur(t, VITA); case 'CA': return valeur(t, AGI); case 'CW': return valeur(t, SAGESSE); case 'CC': return valeur(t, CHANCE); case 'CS': return valeur(t, FORCE); case 'CM': return valeur(t, PM);
    case 'Ci': return C.intel; case 'Cs': return C.force; case 'Cv': return C.vita; case 'Ca': return C.agi; case 'Cw': return C.sagesse; case 'Cc': return C.chance;
    case 'PW': return p.podsMax; case 'PB': return p.M.carte?.(p.carte)?.sousZone; case 'PR': return 0; case 'SI': return p.carte; case 'MiS': return p.id; case 'MA': return 1; case 'CF': return -1;
    case 'Ps': return 0; case 'Pa': return 0; case 'PL': return p.niveau; case 'PK': return p.kamas; case 'PG': return p.classe; case 'PS': return p.sexe; case 'PZ': return 1; case 'PP': return 1; // sans alignement (Player.getGrade rend 1)
    default: return undefined; // inconnue : le serveur refuse
  }
}
function evaluer(p, texte) { // « CS>10&CI>5|PG=8 » : & avant |, parenthèses ; rend null si le serveur n'y comprend rien
  const jetons = texte.match(/\(|\)|&&?|\|\|?|[^()&|]+/g) || [];
  let i = 0, faux = false;
  const atome = () => {
    if (jetons[i] === '(') { i++; const v = ou(); if (jetons[i++] !== ')') faux = true; return v; }
    const m = /^\s*(\w+)\s*(==?|!=?|~|<|>)\s*(-?\d+)\s*$/.exec(jetons[i++] || '');
    if (!m) { faux = true; return false; }
    const a = /^\d+$/.test(m[1]) ? +m[1] : variable(p, m[1]), b = +m[3];
    if (a === undefined) { faux = true; return false; }
    return m[2] === '<' ? a < b : m[2] === '>' ? a > b : m[2][0] === '!' ? a !== b : a === b;
  };
  const et = () => { let v = atome(); while (jetons[i] === '&' || jetons[i] === '&&') { i++; const w = atome(); v = v && w; } return v; };
  const ou = () => { let v = et(); while (jetons[i] === '|' || jetons[i] === '||') { i++; const w = et(); v = v || w; } return v; };
  const r = ou();
  return faux || i < jetons.length ? null : r;
}
function conditionOk(p, req) {
  if (!req || req === '-1') return true;
  if (req.includes('BI')) return false;
  if (req.includes('Sc')) return true;
  if (req.includes('Pg')) return false;                                    // dons d'alignement : jamais codés sur le serveur
  if (req.includes('RA') || req.includes('RO')) {                          // posséder des objets ; RO les prend (seulement le premier cité)
    for (const c of req.split('&')) {
      const m = /=(\d+),(\d+)/.exec(c); if (!m) return req.includes('RA');
      if (!p.possede(+m[1], +m[2], false)) return false;
      if (!req.includes('RA')) { p.retirer(+m[1], +m[2]); return true; }
    }
    return true;
  }
  if (req.includes('Mph')) return req.includes('!');                       // jamais transformé
  if (req.includes('PJ')) { const m = /=([^=]*)/.exec(req); return !m || /^\d+$/.test(m[1]); } // métier : le serveur oublie de regarder (canPJ rend toujours « 1==1 »), mais plante sur « PJ=2,100 »
  if (req.includes('PO')) req = req.replace(/PO\s*([=!]=?)\s*(\d+)/g, (t, op, id) => (p.possede(+id, 1, /[&|]/.test(req)) ? id : 0) + op + id);
  if (/JOB|Pj/.test(req)) return [...req.matchAll(/=(\d+)/g)].some(m => p.metiers[m[1]] !== undefined);
  if (/AM/.test(req)) return Object.keys(p.metiers).length > 0;
  if (/PN|DV|NPC|Ce|Ti/.test(req)) return false;                           // nom réservé, certificats, minuteries : personne n'en a ici
  if (/QEt/.test(req)) { const id = premierNombre(req); return !req.includes('!') && [...p.quetes.values()].some(q => q && !queteFinie(q) && q.etape === id); }
  if (/QE/.test(req)) { const m = /^\s*QE(==?|!=?)(\d+)\s*$/.exec(req); if (!m) return false; const q = p.quetes.get(+m[2]); return (m[1][0] === '=') === (q !== undefined && !queteFinie(q)); }
  if (/QT|Qa/.test(req)) { const q = p.quetes.get(premierNombre(req)), non = req.includes('!'); return q === undefined ? non : !queteFinie(q) || (non && req.includes('Qa')); }
  return evaluer(p, req) === true;
}

// ---------- le personnage ----------
class Personnage {
  // Player.create : inventaire vide, pas un kama, niveau 1, sur la statue de sa classe.
  static creer(D, M, { id, nom, classe, sexe = 0 }, hasard) {
    if (!(classe >= 1 && classe <= 12)) throw new Error('classe inconnue : ' + classe);
    const p = new Personnage(D, M), lieu = M.depart(classe);
    p.id = id; p.nom = nom || NOMS[classe] + ' ' + id; p.classe = classe; p.sexe = sexe;
    p.carte = lieu.carte; p.case = lieu.case; p.sauvegarde = { carte: lieu.carte, case: lieu.case };
    for (const [s, n] of Object.entries(SORTS[classe])) if (n <= 1) p.sorts.set(+s, 1);
    p.graine = hasard ? hasard.sous(4294967296) : (id | 0) * 2654435761 >>> 0;
    p._pdv = p.pdvMax;
    return p;
  }
  constructor(D, M) {
    this.D = D; this.M = M;
    this.id = 0; this.nom = ''; this.classe = 1; this.sexe = 0; this.niveau = 1; this.xp = 0; this.capital = 0; this.pointsSort = 0;
    this.carac = { vita: 0, sagesse: 0, force: 0, intel: 0, chance: 0, agi: 0 };
    this.sorts = new Map(); this.kamas = 0; this.sac = new Map(); this.equipe = {}; this.quetes = new Map();
    this.energie = ENERGIE_MAX; this.fantome = false; this.carte = 0; this.case = 0; this.sauvegarde = null; this.temps = 0;
    this.zaaps = []; this.metiers = {}; this.etatMonde = undefined; this.amis = undefined; this.emotes = undefined; this.clefsUtilisees = undefined; // tenus par MONDE et VIE, toujours remplacés
    this.graine = 0; this.exemplaires = new Map(); // objet -> [exemplaires dans le sac], valeurs déjà tirées
    this._pdv = 1; this._vuVie = 0; this._enCombat = false; this._monte = false; this._tot = null; this._arme = undefined; this._pods = -1; this._podsPour = 0;
  }

  // ----- la vie : elle remonte avec le temps, debout ou assis (Player.refreshLife) -----
  _regenerer(parPoint) {
    const passe = this.temps - this._vuVie;
    if (passe < parPoint) { if (passe < 0) this._vuVie = this.temps; return; }
    const n = Math.floor(passe / parPoint);
    if (!this._enCombat && !this.fantome) this._pdv = Math.min(this.pdvMax, this._pdv + n);
    this._vuVie += n * parPoint;
  }
  get pdv() { this._regenerer(DEBOUT); return this._pdv; }
  set pdv(v) { this._regenerer(DEBOUT); this._pdv = Math.max(0, Math.min(this.pdvMax, v)); }
  get pdvMax() { return (this.niveau - 1) * 5 + 50 + valeur(this._totaux(), VITA); }      // Player.refreshStats
  secondesPourGuerir() { return Math.max(0, this.pdvMax - this.pdv) * ASSIS; }
  reposer(secondes) { // assis (emote 1) ; avance le temps
    if (!(secondes > 0)) return this.pdv;
    this._regenerer(DEBOUT); this._vuVie = this.temps; this.temps += secondes; this._regenerer(ASSIS); this._vuVie = this.temps;
    return this._pdv;
  }
  // Après un changement de vie maximale, le serveur garde la même proportion (Player.refreshStats).
  _changer(action) {
    const avant = this.pdv, max = this.pdvMax, r = action();
    this._tot = null; this._arme = undefined; this._pods = -1;
    const nouveau = this.pdvMax;
    if (nouveau !== max) this._pdv = Math.round(nouveau * (100 * avant / max) / 100);
    return r;
  }

  // ----- caractéristiques -----
  _totaux() {
    if (this._tot) return this._tot;
    const t = new Int32Array(NB), C = this.carac;
    // Stats(addBases) et Player.levelUp (1 PA de plus au niveau 100)
    t[PA] = this.niveau < 100 ? 6 : 7; t[PM] = 3; t[PROSPECTION] = this.classe === ENUTROF ? 120 : 100; t[PODS] = 1000; t[182] = 1; t[INIT] = 1;
    t[FORCE] = C.force; t[VITA] = C.vita; t[SAGESSE] = C.sagesse; t[CHANCE] = C.chance; t[AGI] = C.agi; t[INTEL] = C.intel;
    let panos = null;
    for (const place in this.equipe) { // Player.getStuffStats
      const e = this.equipe[place];
      for (const [id, v] of e.effets) if (id < NB) t[id] += v;
      const pano = fiche(this.M, e.objet)?.pano;
      if (pano > 0) (panos ||= new Map()).set(pano, (panos.get(pano) || 0) + 1);
    }
    if (panos) for (const [id, nb] of panos) for (const [e, v] of bonusPanoplie(this.M, id, nb)) if (e < NB) t[e] += v;
    return this._tot = t;
  }
  total(id) { return valeur(this._totaux(), id); }
  get prospection() { return this.total(PROSPECTION) + ent(Math.max(0, this.total(CHANCE)) / 10); }   // Fighter.prospection
  get initiativeCombat() { return this.total(INIT); }                                                  // Fighter.getInitiative : 1 + équipement, rien d'autre
  get initiative() { // Player.getInitiative : le nombre affiché sur la fiche (ne décide pas de l'ordre en combat)
    const max = this.pdvMax - 55, cur = this.pdv - 55, t = this._totaux();
    const coef = ent(max / (this.classe === SACRIEUR ? 8 : 4)) + valeur(t, INIT) - 1 + valeur(t, AGI) + valeur(t, CHANCE) + valeur(t, INTEL) + valeur(t, FORCE);
    return max === 0 ? 1 : Math.max(0, ent(coef * (cur / max)));
  }
  coutCarac(stat) { const c = CARACS[stat]; return cout(this.classe, c[0], this.carac[stat]); }
  monterCarac(stat) { // Player.boostStat
    if (!CARACS[stat]) return false;
    const c = this.coutCarac(stat);
    if (c > this.capital) return false;
    this._changer(() => { this.capital -= c; this.carac[stat] += stat === 'vita' && this.classe === SACRIEUR ? 2 : 1; });
    return true;
  }

  // Player.resetStats (PNJ 1223) : tout à zéro, parchemins compris (le serveur ne les rend jamais), capital refait. Présent seulement
  // quand le monde va plus loin qu'Incarnam : à Incarnam seul, rien ne change depuis la v3.
  get oublierCaracs() { return this.M.regions?.length > 1 ? this._oublierCaracs : undefined; }
  _oublierCaracs() { this._changer(() => { for (const k in this.carac) this.carac[k] = 0; this.capital = (this.niveau - 1) * 5; }); return true; }

  // ----- sorts (Player.boostSpell) -----
  _sort(id, n) { return this.D.sorts.get(id)?.niveaux[n - 1] || null; }
  coutSort(id) { return this.sorts.get(id) || 0; } // passer du niveau n au suivant coûte n points
  niveauPour(id, n) { const s = this._sort(id, n); return s ? s.niveauRequis : Infinity; } // niveau qu'il faut pour porter ce sort au niveau n
  peutMonterSort(id) {
    const n = this.sorts.get(id);
    if (!n || n >= 6 || this.pointsSort < n) return false;
    const s = this._sort(id, n + 1);
    return !!s && s.niveauRequis <= this.niveau;
  }
  monterSort(id) {
    if (!this.peutMonterSort(id)) return false;
    const n = this.sorts.get(id);
    this.sorts.set(id, n + 1); this.pointsSort -= n;
    return true;
  }

  // ----- expérience (Player.addXp / levelUp, ExperienceTables) -----
  _xpNiveau(n) { const x = this.M.xp, d = x[1] > 0 ? 1 : 0; return x[Math.min(n - d, x.length - 1)]; } // xp totale où commence le niveau n
  get niveauMax() { const x = this.M.xp; return x.length - (x[1] > 0 ? 0 : 1); }
  gagnerXp(n) {
    if (!(n > 0)) return 0;
    this.xp += n;
    let gagnes = 0;
    while (this.niveau < this.niveauMax && this.xp >= this._xpNiveau(this.niveau + 1)) {
      this.niveau++; this.capital += 5; this.pointsSort++; gagnes++;
      for (const s in SORTS[this.classe]) if (SORTS[this.classe][s] === this.niveau) this.sorts.set(+s, 1);
    }
    if (gagnes) { this._tot = null; this._regenerer(DEBOUT); this._pdv = this.pdvMax; this._monte = true; } // toute la vie est rendue
    return gagnes;
  }

  // ----- le sac -----
  possede(objet, n = 1, porte = true) { // Player.hasItemTemplate
    if ((this.sac.get(objet) || 0) >= n) return true;
    if (porte && n <= 1) for (const k in this.equipe) if (this.equipe[k].objet === objet) return true;
    return false;
  }
  _des() { const h = new Hasard(this.graine); this.graine = h.brut(); return h; } // dés propres au personnage : une copie retire les mêmes
  // Les exemplaires du sac dont les valeurs comptent (équipement) ; tirés à la première demande.
  _liste(objet, f = fiche(this.M, objet)) {
    const n = this.sac.get(objet) || 0;
    let l = this.exemplaires.get(objet);
    if (l && l.length === n) return l;
    l = l ? l.slice(0, n) : [];
    while (l.length < n) l.push(fabriquer(f, this._des()));
    if (n) this.exemplaires.set(objet, l); else this.exemplaires.delete(objet);
    return l;
  }
  obtenir(objet, n = 1, max = false) { // `max` : valeurs parfaites. Plusieurs d'un coup : même tirage pour tous, comme le serveur
    const f = fiche(this.M, objet);
    if (!f || !(n > 0)) return false;
    if (f.places) { const l = this._liste(objet, f).slice(), x = fabriquer(f, this._des(), max); for (let i = 0; i < n; i++) l.push(x); this.exemplaires.set(objet, l); }
    this.sac.set(objet, (this.sac.get(objet) || 0) + n); this._pods = -1;
    return true;
  }
  retirer(objet, n = 1, indice = 0) {
    const a = this.sac.get(objet) || 0;
    if (a < n) return false;
    const l = this.exemplaires.get(objet);
    if (l) { const r = this._liste(objet).slice(); r.splice(indice, n); if (r.length) this.exemplaires.set(objet, r); else this.exemplaires.delete(objet); }
    if (a === n) this.sac.delete(objet); else this.sac.set(objet, a - n); this._pods = -1;
    return true;
  }
  get pods() { // gardé en mémoire : remis à calculer par obtenir, retirer et tout changement d'équipement (ou si le nombre de piles a changé)
    if (this._pods >= 0 && this._podsPour === this.sac.size) return this._pods;
    let s = 0; for (const [o, n] of this.sac) s += (fiche(this.M, o)?.pods || 0) * n; for (const k in this.equipe) s += fiche(this.M, this.equipe[k].objet)?.pods || 0;
    this._podsPour = this.sac.size; return this._pods = s;
  }
  get podsMax() { let n = this.total(PODS) + this.total(FORCE) * 5; for (const m in this.metiers) { const v = this.M.niveauMetier?.(this, m) || 0; n += v * 5 + (v === 100 ? 1000 : 0); } return Math.max(1000, n) + 9000; } // Player.getMaxPod
  get tropCharge() { return this.pods > this.podsMax; }                                       // GameClient : on ne peut plus marcher

  // ----- équipement (GameClient.movementObject) -----
  peutEquiper(objet, voulu = null) { // -> emplacement ou null
    const f = fiche(this.M, objet);
    if (!f || !f.places || !this.sac.get(objet) || f.niveau > this.niveau || !conditionOk(this, f.conditions)) return null;
    const unique = f.pano !== -1 || f.type === TYPE_DOFUS; // pas deux fois le même objet de panoplie, ni le même Dofus
    const permis = p => { if (unique) for (const k in this.equipe) if (+k !== p && this.equipe[k].objet === objet) return false; return true; };
    if (voulu !== null) return f.places.includes(voulu) && permis(voulu) ? voulu : null;
    for (const p of f.places) if (!this.equipe[p] && permis(p)) return p;
    for (const p of f.places) if (permis(p)) return p;
    return null;
  }
  equiper(objet, voulu = null, indice = 0) {
    const place = this.peutEquiper(objet, voulu);
    if (place === null) return false;
    const x = this._liste(objet)[indice];
    if (!x) return false;
    this._changer(() => {
      const f = fiche(this.M, objet), arme = this.equipe[1];
      // arme à deux mains et bouclier s'excluent (le serveur retire le premier, puis il faut recliquer)
      if (place === 1 && f.deuxMains) this._ranger(15);
      if (place === 15 && arme && fiche(this.M, arme.objet).deuxMains) this._ranger(1);
      this.retirer(objet, 1, indice);
      this._ranger(place);
      this.equipe[place] = { objet, effets: x.effets, reste: x.reste };
    });
    this._verifierArme();
    return true;
  }
  desequiper(place) {
    if (!this.equipe[place]) return false;
    this._changer(() => this._ranger(place));
    this._verifierArme();
    return true;
  }
  _ranger(place) {
    const e = this.equipe[place];
    if (!e) return;
    const l = this._liste(e.objet).slice(); l.push({ effets: e.effets, reste: e.reste });
    this.sac.set(e.objet, (this.sac.get(e.objet) || 0) + 1); this.exemplaires.set(e.objet, l);
    delete this.equipe[place];
  }
  _verifierArme() { // Player.verifEquiped : seule l'arme est rejugée après un changement
    const a = this.equipe[1];
    if (a && !conditionOk(this, fiche(this.M, a.objet).conditions)) this._changer(() => this._ranger(1));
  }
  _userArme() { // Fight.onPlayerWin / onPlayerLoose : une arme éthérée perd 1 point par combat
    const a = this.equipe[1];
    if (!a || !a.reste) return;
    if (a.reste <= 1) this._changer(() => { delete this.equipe[1]; }); else this.equipe[1] = { objet: a.objet, effets: a.effets, reste: a.reste - 1 };
  }

  // ----- utiliser un objet (GameClient.useObject, ObjectAction.apply) -> null si refusé, sinon les évènements -----
  utiliser(objet) {
    const f = fiche(this.M, objet);
    if (!f || !this.sac.get(objet) || f.niveau > this.niveau || !conditionOk(this, f.conditions) || !f.usages.length) return null;
    const ev = [];
    let pris = false;
    for (const [type, args] of f.usages) {
      const types = String(type).split(';'), morceaux = String(args ?? '').split('|');
      let garde = types.length > 1, arg = '';
      for (let i = 0; i < types.length; i++) {
        if (args && i < morceaux.length) arg = i === 1 ? morceaux.slice(1).join('|') : morceaux[i];
        const r = this._effetObjet(+types[i], arg, f, ev);
        if (r === null) { if (!garde && !ev.length) return null; } else garde = garde || r;
      }
      if (garde && !pris) { this.retirer(objet, 1); pris = true; ev.push({ t: 'perdu', objet, n: 1 }); }
    }
    return pris || ev.length ? ev : null;
  }
  _effetObjet(type, arg, f, ev) { // vrai : l'objet est consommé ; faux : sans effet ; null : pas simulé
    switch (type) {
      case 0: case 1: { // téléportation, ou retour au point de sauvegarde
        const [carte, cellule] = type ? [this.sauvegarde.carte, this.sauvegarde.case] : arg.split(',').map(Number);
        if (!this.M.carte?.(carte)) return null;
        this.carte = carte; this.case = cellule; ev.push({ t: 'carte', carte, case: cellule });
        return true;
      }
      case 2: { const avant = this.kamas; this.kamas = Math.max(0, avant + +arg); ev.push({ t: 'kamas', n: this.kamas - avant }); return true; }
      case 3: { // vie, énergie, expérience
        let fait = false;
        for (const a of arg.split(',')) {
          const id = parseInt(a, 10), e = f.effets.filter(x => x.id === id).pop();
          let v = e ? tirerJet(e, this._des()) : 0;
          if (id === PDV) { const vie = this.pdv; if (vie >= this.pdvMax) continue; v = Math.min(v, this.pdvMax - vie); this._pdv = vie + v; ev.push({ t: 'vie', n: v }); fait = true; }
          else if (id === 139) { if (this.energie >= ENERGIE_MAX) continue; v = Math.min(v, ENERGIE_MAX - this.energie); this.energie += v; ev.push({ t: 'energie', n: v }); fait = true; }
          else if (id === 605) { const g = this.gagnerXp(v); ev.push({ t: 'xp', n: v, niveaux: g }); fait = true; }
        }
        return fait;
      }
      case 4: { // parchemins de caractéristique (1 par point, même pour la vitalité du Sacrieur) et de points de sort
        const noms = [null, 'vita', 'sagesse', 'force', 'intel', 'chance', 'agi'];
        for (const a of arg.split(',')) {
          const [s, v] = a.split(';').map(Number);
          if (s === 7) this.pointsSort += v; else if (noms[s]) this._changer(() => { this.carac[noms[s]] += v; });
          ev.push({ t: 'carac', stat: s === 7 ? 'pointsSort' : noms[s], n: v });
        }
        return true;
      }
      case 6: { const id = +arg; if (this.sorts.has(id) || !this._sort(id, 1)) return null; this.sorts.set(id, 1); ev.push({ t: 'sort', sort: id }); return true; }
      case 7: { const id = +arg, n = this.sorts.get(id) || 0; if (n <= 1) return null; this.sorts.set(id, 1); this.pointsSort += n * (n - 1) / 2; ev.push({ t: 'sort', sort: id }); return true; }
      default: return null;
    }
  }

  // ----- combat -----
  combattant(id) {
    const pdv = this.pdv, t = this._totaux(); // la vie remonte jusqu'au début du combat, puis s'arrête (Player.setFight)
    this._enCombat = true; this._monte = false;
    const f = new Combattant(id, 0, t, this.pdvMax, valeur(t, INIT));
    f.pdv = Math.max(1, pdv); f.niveau = this.niveau; f.classe = this.classe; f.perso = this;
    const s = [];
    for (const [sid, n] of this.sorts) { const x = this._sort(sid, n); if (x && connu(x)) s.push(x); }
    f.sorts = s; f.arme = this.arme;
    return f;
  }
  get arme() { // l'arme portée, prête à frapper (Fight.tryCaC) ; null à mains nues
    if (this._arme !== undefined) return this._arme;
    const a = this.equipe[1] && fiche(this.M, this.equipe[1].objet).arme;
    return this._arme = a ? { ...a, classe: this.classe } : null;
  }
  // Fin du combat. `duree` (secondes) passe sans rendre de vie.
  apresCombat(pdvRestants, gagne, duree = 0) {
    this._enCombat = true; this.temps += duree; this._regenerer(DEBOUT); this._vuVie = this.temps; this._enCombat = false;
    if (!gagne) return this.mourir();
    this._userArme();
    this._pdv = Math.max(1, Math.min(this.pdvMax, pdvRestants));      // mort dans un combat gagné : 1 point de vie
    if (this._monte) this._pdv = this.pdvMax;                         // Fighter.getLevelUp -> fullPDV
    this._monte = false;
    return null;
  }
  // Défaite (Fight.onPlayerLoose) : 10 d'énergie par niveau, 1 point de vie, retour au point de sauvegarde. Rien d'autre n'est perdu.
  mourir() {
    this._enCombat = false; this._monte = false; this._vuVie = this.temps;
    this._userArme();
    const perte = 10 * this.niveau, reste = this.energie - perte;
    this.energie = Math.max(0, reste); this._pdv = 1;
    if (reste <= 0) this.fantome = true;                              // plus d'énergie : fantôme, voir ressusciter()
    else { this.carte = this.sauvegarde.carte; this.case = this.sauvegarde.case; }
    return { perte, energie: this.energie, fantome: this.fantome, carte: this.carte, case: this.case };
  }
  ressusciter() { // Player.setAlive, au phénix
    if (!this.fantome) return false;
    this.fantome = false; this.energie = 1000; this._pdv = 1; this._vuVie = this.temps;
    return true;
  }

  // ----- copies et sauvegarde -----
  copier() {
    const p = new Personnage(this.D, this.M), c = this.carac;
    p.id = this.id; p.nom = this.nom; p.classe = this.classe; p.sexe = this.sexe; p.niveau = this.niveau; p.xp = this.xp; p.capital = this.capital; p.pointsSort = this.pointsSort;
    p.carac = { vita: c.vita, sagesse: c.sagesse, force: c.force, intel: c.intel, chance: c.chance, agi: c.agi };
    p.sorts = new Map(this.sorts); p.kamas = this.kamas; p.energie = this.energie; p.fantome = this.fantome;
    if (this.sac.size) p.sac = new Map(this.sac);
    if (this.quetes.size) p.quetes = new Map(this.quetes);
    if (this.exemplaires.size) p.exemplaires = new Map(this.exemplaires);
    for (const k in this.equipe) p.equipe[k] = this.equipe[k];       // jamais modifiés sur place : partage sans risque
    p.carte = this.carte; p.case = this.case; p.sauvegarde = this.sauvegarde && { carte: this.sauvegarde.carte, case: this.sauvegarde.case }; p.temps = this.temps;
    p.zaaps = this.zaaps; p.metiers = this.metiers; p.etatMonde = this.etatMonde; p.amis = this.amis; p.emotes = this.emotes; p.clefsUtilisees = this.clefsUtilisees;
    p.graine = this.graine; p._pdv = this._pdv; p._vuVie = this._vuVie; p._enCombat = this._enCombat; p._monte = this._monte; p._tot = this._tot; p._arme = this._arme; p._pods = this._pods; p._podsPour = this._podsPour;
    return p;
  }
  versJSON() {
    const { id, nom, classe, sexe, niveau, xp, capital, pointsSort, kamas, energie, fantome, carte, sauvegarde, temps, zaaps, metiers, graine, emotes, clefsUtilisees } = this;
    return { id, nom, classe, sexe, niveau, xp, capital, pointsSort, carac: { ...this.carac }, sorts: [...this.sorts], pdv: this.pdv, vuVie: this._vuVie, kamas, energie, fantome,
      sac: [...this.sac], exemplaires: [...this.exemplaires], equipe: { ...this.equipe }, quetes: [...this.quetes], carte, case: this.case, sauvegarde, temps, zaaps, metiers, graine, emotes, clefsUtilisees }; // emotes et clefs : absentes du JSON tant qu'il n'y en a pas
  }
  toJSON() { return this.versJSON(); }
  static depuisJSON(D, M, j) {
    const p = new Personnage(D, M);
    for (const k of ['id', 'nom', 'classe', 'sexe', 'niveau', 'xp', 'capital', 'pointsSort', 'kamas', 'energie', 'fantome', 'carte', 'case', 'sauvegarde', 'temps', 'graine']) p[k] = j[k];
    p.carac = { ...j.carac }; p.equipe = { ...j.equipe };
    for (const k of ['sorts', 'sac', 'exemplaires', 'quetes']) p[k] = new Map(j[k]);
    p.zaaps = j.zaaps || []; p.emotes = j.emotes; p.clefsUtilisees = j.clefsUtilisees; p.metiers = j.metiers || {};
    p._pdv = j.pdv; p._vuVie = j.vuVie ?? j.temps;
    return p;
  }
}

module.exports = { Personnage, conditionOk, fiche, fabriquer, tirerJet, valeur, CARACS, PLACES, PLACES_DU_TYPE, ENERGIE_MAX, DEBOUT, ASSIS };
