'use strict';
// Le simulateur de combat : mêmes règles que le serveur (Fight.java, SpellEffect.java, Formulas.java, PathFinding.java, Trap.java,
// Glyph.java ; les IA sont dans monstres.js), sans affichage ni attente. Vérifié par rejeu exact contre le vrai moteur (essais/).
// Un tour : f = debuterTour() ; monstre, invocation ou double -> jouerMonstre(cb, f) ; joueur -> peutViser / lancer, peutFrapper / frapper,
// marcher ; puis finirTour(f). Ne toucher aux cases que par ajouter() et placer() (la mémoire des chemins en dépend).
const G = require('./geometrie.js');
const { N, VOISIN, DIST, DIR, LIGNE, LIGNE_DEBUT, PAS, BORD, zone } = G;
const f32 = Math.fround, ent = Math.trunc;

const NEUTRE = 0, TERRE = 1, EAU = 2, FEU = 3, AIR = 4, FIXE = -1;
const ELEMENT = { 91: EAU, 92: TERRE, 93: AIR, 94: FEU, 95: NEUTRE, 96: EAU, 97: TERRE, 98: AIR, 99: FEU, 100: NEUTRE };
const CARAC = [118, 118, 123, 126, 119];                 // caractéristique de chaque élément
const RES_POURCENT = [214, 210, 211, 213, 212], RES_FIXE = [241, 242, 243, 240, 244];
const parmi = l => { const t = new Uint8Array(4096); for (const i of l) t[i] = 1; return t; }; // appartenance rapide : t[id]
const DEBUT = parmi([89, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 108]);
const DEBUT_DE_TOUR = [91, 92, 93, 94, 95, 96, 97, 98, 99, 89, 100, 108];
const EST_POISON = parmi([66, 164, 71, 196, 219, 181, 200]);
const ARMURES_FECA = parmi([1, 4, 5, 6, 7, 14, 18, 20]);
const GARDE_APRES_MORT = parmi([78, 431, 433, 437, 441, 443]);
const BLYPHE = 476;                                      // glyphe des Blops : il agit à la fin du tour (Fight.java)
const PORTEUR = 3, ENRACINE = 6, PORTE = 8;
const STATIQUES = new Set([282, 556, 2750, 7000]);      // Constant.STATIC_INVOCATIONS
const CHATIMENTS = parmi([437, 431, 433, 443, 441, 1104, 1105]);
const NON_ENLEVABLES = parmi([101, 127, 788, 950]);     // posés « non désenvoûtables » par SpellEffect.java
const RESTE_CACHE = parmi([66, 71, 181, 196, 200, 219]); // ces poisons ne révèlent pas un invisible (Fighter.unHide)
// Bonus de classe des armes (Constant.getWeaponBonusByClass) : [type à 100 %, type à 95 %], le reste à 90 %.
const ARMES_DE_CLASSE = { 1: [4, 3], 2: [7, 4], 3: [8, 7], 4: [5, 2], 5: [7, 3], 6: [6, 5], 7: [3, 4], 8: [6, 7], 9: [2, 5], 10: [4, 3], 12: [19, 4] };
const ARMES_QUI_SOIGNENT = { 7172: 100, 7156: 80, 1355: 42, 7182: 100, 7040: 10, 6539: 80, 6519: 23, 8118: 30 }; // Constant.getArmeSoin
// Effets qui posent simplement un bonus ou un malus tiré au sort : identifiant posé = identifiant de l'effet.
const BONUS_SIMPLES = parmi([78, 105, 112, 115, 116, 117, 118, 119, 122, 123, 124, 125, 126, 138, 142, 145, 152, 153, 154, 155, 156, 157, 160, 161, 162, 163,
  171, 178, 182, 183, 184, 186, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219, 265, 776]);
const VOLS_DE_CARAC = { 268: [154, 119], 269: [155, 126], 270: [156, 124], 271: [157, 118] };

let versions = 0; // un numéro neuf chaque fois qu'une case change d'occupant, dans n'importe quel combat (mémoire des chemins)

// ---------- un combattant ----------
class Combattant {
  constructor(id, equipe, base, pdvMax, init) {
    this.id = id; this.equipe = equipe; this.base = base; this.pdvBase = pdvMax; this.pdv = pdvMax; this.usure = 0; this.init = init;
    this.case = -1; this.mort = false; this.buffs = []; this.lances = []; this.etats = null; this.chatis = null; this.joue = false;
    this.mob = null; this.sorts = null; this.niveau = 1; this.classe = 0;
    this.arme = null; this.invocateur = null; this.nbInvoc = 0; this.clone = false; this.piege = false; this.vrai = null;
    this.porte = null; this.portePar = null; // Karcham : qui je porte, qui me porte (celui qui est porté n'est pas dans `occupe`)
  }
  buff(id) { let s = 0; const b = this.buffs; for (let i = 0; i < b.length; i++) if (b[i].id === id) s += b[i].valeur; return s; }
  aBuff(id) { const b = this.buffs; for (let i = 0; i < b.length; i++) if (b[i].id === id && b[i].tours > 0) return b[i]; return null; }
  v(id) { // Stats.addOneStat : la somme des bonus, prise dans l'ordre, ne descend jamais sous 0 (un châtiment peut donner un « bonus » négatif)
    let s = 0; const b = this.buffs;
    for (let i = 0; i < b.length; i++) if (b[i].id === id && (s += b[i].valeur) < 0) s = 0;
    return this.base[id] + s;
  }
  stat(id) {
    switch (id) {
      case 111: return this.v(111) + this.v(120) - this.v(101) - this.v(168);
      case 128: return this.v(128) + this.v(78) - this.v(127) - this.v(169);
      case 117: return this.v(117) - this.v(116);
      case 160: return this.v(160) - this.v(162) + ent(this.v(124) / 4);
      case 161: return this.v(161) - this.v(163) + ent(this.v(124) / 4);
      case 118: return this.v(118) - this.v(157);
      case 119: return this.v(119) - this.v(154);
      case 123: return this.v(123) - this.v(152);
      case 126: return this.v(126) - this.v(155);
      case 121: return this.v(121) + this.buff(112) - this.v(145);
      case 210: case 211: case 212: case 213: case 214: return this.v(id) - this.v(id + 5);
      case 240: case 241: case 242: case 243: case 244: return this.v(id) - this.v(id + 5);
      default: return this.v(id);
    }
  }
  vie() { return this.pdv + this.buff(125); }
  vieMax() { return this.pdvBase + this.buff(125) - this.usure; }
  cache() { return this.buffs.length > 0 && this.aBuff(150) !== null; } // invisible
  joueur() { return !this.mob && !this.clone; }
  etat(e) { return !!this.etats && !!this.etats[e]; }
  poserEtat(e, t) { if (!this.etats) this.etats = {}; this.etats[e] = t; }
}

// ---------- le combat ----------
class Combat {
  constructor(carte, hasard) {
    this.carte = carte; this.hasard = hasard; this.tous = []; this.ordre = []; this.rang = -1; this.tour = 0;
    this.occupe = new Array(N).fill(null); this.pa = 0; this.pm = 0; this.paUtilises = 0; this.paGagnes = 0; this.fini = false; this.gagnant = -1;
    this.journal = null; this.mesures = null; this.actions = 0; this.pas = 0; this.departs = 0; this.version = ++versions;
    this.vus = new Map(); this.pieges = []; this.glyphes = []; this.suites = []; this.enSort = false; this.agonie = null; this.sauter = false; this.tiragesDus = 0; this.prochainId = -100;
    this.avance = null; this.debut = false; this.oubli = null; this.file = null; this.instant = 0;
  }
  ajouter(f, cellule) { f.combat = this; f.case = cellule; this.occupe[cellule] = f; this.version = ++versions; this.tous.push(f); }
  courant() { return this.ordre[this.rang]; }
  noter(t) { if (this.journal) this.journal.push(t); }

  // Ordre des tours (Fight.initOrderPlaying) : on alterne les équipes, la meilleure initiative d'abord.
  ordonner() {
    const eq = [this.tous.filter(f => f.equipe === 0), this.tous.filter(f => f.equipe === 1)], pris = new Set();
    let debut0 = 0, debut1 = 0, j = 0, k = 0;
    for (;;) {
      let m0 = 0, m1 = 0, c0 = null, c1 = null;
      for (const f of eq[0]) if (!pris.has(f)) { if (f.init >= m0) { m0 = f.init; c0 = f; } if (m0 > debut0) debut0 = m0; }
      for (const f of eq[1]) if (!pris.has(f)) { if (f.init >= m1) { m1 = f.init; c1 = f; } if (m1 > debut1) debut1 = m1; }
      if (!c0 && !c1) break;
      const met = c => { if (c) { this.ordre.push(c); pris.add(c); } };
      if (debut0 > debut1) { if (eq[0].length > j) { met(c0); j++; } if (eq[1].length > k) { met(c1); k++; } }
      else { if (eq[1].length > j) { met(c1); j++; } if (eq[0].length > k) { met(c0); k++; } }
      if (this.ordre.length === this.tous.length) break;
    }
  }

  // ---------- tours ----------
  debuterTour() { // rend le combattant qui joue, ou null si le combat est fini
    if (this.avance) { const f = this.avance; this.avance = null; if (this.fini) return null; if (!f.mort) return f; } // son tour a déjà commencé (voir mourir)
    this.debut = true; const f = this.commencer(); this.debut = false;
    if (this.oubli) { this.oublier(this.oubli); this.oubli = null; }
    return f;
  }
  commencer() { // Fight.startTurn
    for (;;) {
      if (this.fini) return null;
      if (++this.rang >= this.ordre.length) this.rang = 0;
      if (this.rang === 0) this.tour++;
      const f = this.ordre[this.rang];
      this.pa = f.stat(111); this.pm = f.stat(128); this.paUtilises = 0; this.paGagnes = 0; // paGagnes : bonus de PA normaux reçus pendant le tour (effets 84, 111, 120)
      if (f.mort) continue;
      this.effetsDebut(f);
      if (this.fini) return null;
      if (f.mort) {
        // une invocation morte au début de son tour fait finir une 2e fois le tour du combattant d'avant (Fight.startTurn -> endTurn)
        if (f.invocateur && this.courant() !== f && !this.courant().mort) { this.paUtilises = 0; this.finirTour(this.courant()); }
        continue;
      }
      if (f.vie() <= 0) { this.mourir(f, f); if (this.fini) return null; continue; }
      const l = f.lances;
      let n = 0;
      for (let i = 0; i < l.length; i++) if (--l[i].relance > 0) l[n++] = l[i];
      l.length = n;
      f.chatis = null;
      if (f.buffs.length) { const peau = f.aBuff(149); if (f.aBuff(140) || (peau && peau.sort.id === 197)) { this.finirTour(f); continue; } }
      f.joue = true;
      if (this.glyphes.length) {
        for (const g of this.glyphes.slice()) {
          if (g.lanceur === f && --g.duree === 0) { this.glyphes = this.glyphes.filter(x => x !== g); continue; }
          if (g.pose.id !== BLYPHE && DIST[f.case * N + g.case] <= g.taille) { if (f.mort) this.tiragesDus++; else this.surGlyphe(g, f); }
          if (this.fini) return null;
        }
        this.finirSuites();
        if (this.fini) return null;
        if (f.mort) { if (f.joueur()) this.sauter = true; continue; }
      }
      // un joueur mort dans un glyphe au début de son tour fait aussi perdre son tour au suivant (double endTurn du serveur)
      if (this.sauter) { this.sauter = false; this.finirTour(f); continue; }
      for (; this.tiragesDus > 0; this.tiragesDus--) this.hasard.entre(0, 99); // le serveur tire encore au sort pour le mort, sans effet
      return f;
    }
  }
  effetsDebut(f) {
    let un = false;
    for (let i = 0; i < f.buffs.length; i++) if (DEBUT[f.buffs[i].id]) { un = true; break; }
    if (!un) return;
    const copie = f.buffs.slice();
    for (const id of DEBUT_DE_TOUR) for (const b of copie) if (b.id === id) this.appliquer(b.effet, b.sort, b.faux || b.lanceur, f.case, [f], true);
  }
  finirTour(f) {
    f.joue = false;
    if (this.fini || f.mort) return;
    if (f.buffs.length) for (const b of f.buffs.filter(x => x.id === 131)) {
      let d = b.effet.a1 * Math.floor(this.paUtilises / b.valeur);
      if (b.effet.a1 === -1) continue;
      if (b.sort.id === 200) d = ent((100 + Math.max(0, b.lanceur.stat(126)) + Math.max(0, b.lanceur.stat(138))) / 100) * d;
      const r = f.aBuff(184), im = f.aBuff(105);
      if (r) d -= r.valeur;
      if (im) d -= im.valeur;
      if (d <= 0) continue;
      d = Math.min(d, f.vie());
      this.blesser(b.lanceur, f, d);
    }
    if (this.glyphes.length) for (const g of this.glyphes.slice()) if (g.pose.id === BLYPHE && DIST[f.case * N + g.case] <= g.taille) { this.surGlyphe(g, f); if (this.fini) return; }
    if (f.vie() <= 0) { this.mourir(f, f); return; }
    // durées : les armures du Féca se comptent sur le tour de leur lanceur
    for (let k = 0; k < this.tous.length; k++) {
      const l = this.tous[k].buffs;
      let n = 0;
      while (n < l.length && !ARMURES_FECA[l[n].sort.id]) n++;
      if (n === l.length) continue; // aucune armure
      for (let i = n; i < l.length; i++) { const b = l[i]; if (!(ARMURES_FECA[b.sort.id] && b.lanceur === f && this.decompter(b) === 0)) l[n++] = b; }
      l.length = n;
    }
    if (!f.buffs.length) return;
    const restes = [];
    for (const b of f.buffs) {
      if (ARMURES_FECA[b.sort.id]) { restes.push(b); continue; }
      if (this.decompter(b) === 0 || b.lanceur.mort) { if (b.id === 950 && b.effet.a2 !== -1) f.poserEtat(b.effet.a2, 0); }
      else restes.push(b);
    }
    f.buffs = restes;
  }
  decompter(b) { if (b.tours > 0) b.tours--; return b.tours; }

  // Pose un effet qui dure (Fighter.addBuff).
  poser(cible, id, valeur, tours, sort, effet, lanceur) {
    if (cible.mob && STATIQUES.has(cible.mob.id) && cible.mob.id !== 2750) return; // l'Arbre ne reçoit aucun effet
    let faux = null;
    if (lanceur.vrai) { faux = lanceur; lanceur = lanceur.vrai; } // le poison d'un piège garde le lanceur factice : c'est lui qui prend les renvois de dommages
    let d = tours;
    if (ARMURES_FECA[sort.id] && cible !== lanceur) d++;
    if ((cible === lanceur || cible.vrai === lanceur) && !cible.piege && id !== 84 && id !== 950 && sort.id !== 446) { d++; if (sort.id === 138 || sort.id === 170 || sort.id === 114) d--; }
    if (cible.mob && d === 0) d = -1;
    cible.buffs.push({ id, valeur, tours: d, sort, effet, lanceur, faux });
  }

  blesser(lanceur, cible, d) { // d < 0 : soin
    cible.pdv -= d;
    const m = this.mesures;
    if (m && lanceur && cible.equipe !== lanceur.equipe && d > 0) m[lanceur.equipe].degats += d;
    if (d > 0 && lanceur && lanceur.mob && lanceur.joue && cible.equipe !== lanceur.equipe) { // ce qu'on a vu faire à cette espèce pendant ce combat
      const v = this.vus.get(lanceur.mob.id) || { d: 0, portee: 1 }, l = DIST[lanceur.case * N + cible.case]; if (d > v.d) v.d = d; if (l > v.portee) v.portee = l; this.vus.set(lanceur.mob.id, v);
    }
    if (this.journal && d) this.noter(d > 0 ? { t: 'pv', qui: cible, d } : { t: 'soin', qui: cible, d: -d });
  }
  oublier(mort) { for (const x of this.tous) if (x.buffs.length) x.buffs = x.buffs.filter(b => GARDE_APRES_MORT[b.sort.id] || b.lanceur !== mort); }
  mourir(cible, lanceur) { // Fight.onFighterDie
    if (cible.vrai) return; // le lanceur factice d'un piège
    if (cible.mort) { if (cible.mob && cible.invocateur) cible.invocateur.nbInvoc--; return; }
    // un joueur qui se tue avec son propre sort finit d'abord son sort (le serveur attend 3 s, son tour finit avant)
    if (cible === lanceur && this.enSort && cible.joue && cible.joueur() && this.courant() === cible) { this.agonie = cible; return; }
    cible.mort = true;
    if (this.occupe[cible.case] === cible) this.occupe[cible.case] = null;
    if (cible.porte) this.deposer(cible, cible.case);
    else if (!this.occupe[cible.case]) for (const x of this.tous) if (!x.mort && x !== cible && x.case === cible.case) { this.occupe[x.case] = x; break; } // porté oublié (deux Karcham de suite) : il reste sur la case
    if (cible.portePar) { cible.portePar.poserEtat(PORTEUR, 0); cible.portePar.porte = null; cible.portePar = null; } // le serveur laisse le mort sur les épaules ; ici il disparaît
    this.version = ++versions;
    if (this.journal) this.noter({ t: 'mort', qui: cible });
    for (const x of this.tous) if (x.invocateur === cible && !x.mort && x.vie() !== 0) { // ses invocations meurent avec lui
      this.mourir(x, null);
      if (x.clone) { const i = this.ordre.indexOf(x); if (this.rang >= i) this.rang--; this.ordre.splice(i, 1); this.tous = this.tous.filter(y => y !== x); }
    }
    // tué par un autre pendant son propre tour (renvoi de dommages) : le serveur commence aussitôt le tour du suivant, avant d'enlever les effets du mort
    const suivant = !this.debut && cible.joue && cible !== lanceur && this.courant() === cible && !this.equipeMorte();
    if (suivant && cible.mob && cible.invocateur) this.avancer();
    if (cible.mob && cible.invocateur) {
      cible.invocateur.nbInvoc--;
      const i = this.ordre.indexOf(cible);
      if (i >= 0) { if (this.rang >= i) this.rang--; this.ordre.splice(i, 1); } // l'Arbre n'a pas de tour
      this.tous = this.tous.filter(x => x !== cible);
    }
    if (this.glyphes.length) this.glyphes = this.glyphes.filter(g => g.lanceur !== cible);
    if (this.pieges.length) this.pieges = this.pieges.filter(p => p.lanceur !== cible);
    if (suivant && !(cible.mob && cible.invocateur)) this.avancer();
    // tué par un glyphe au début de son tour : le tour du suivant commence avant que ses effets disparaissent
    if (this.debut && cible.joue && cible !== lanceur && cible.mob && !cible.invocateur && this.courant() === cible && !this.oubli) this.oubli = cible; else this.oublier(cible);
    let a = false, b = false;
    for (const x of this.tous) if (!x.mort && !x.invocateur) { if (x.equipe === 0) a = true; else b = true; }
    if (!a || !b) { this.fini = true; this.gagnant = a ? 0 : 1; }
  }
  equipeMorte() { let a = false, b = false; for (const x of this.tous) if (!x.mort && !x.invocateur) { if (x.equipe === 0) a = true; else b = true; } return !a || !b; }
  avancer() { const f = this.debuterTour(); this.avance = f; }
  finirSuites() { while (this.suites.length) { const l = this.suites; this.suites = []; for (const g of l) if (!this.fini) g(); } } // ce que le serveur fait juste après un sort

  // ---------- pièges, glyphes, invocations ----------
  sortDe(id, niveau) { return this.carte.donnees.sorts.get(id).niveaux[niveau - 1]; }
  verifierPieges(f, delai = 0) { // Fight.checkTraps : le piège répulsif en dernier
    if (!this.pieges.length) return;
    const v = { t: this.instant + delai, f, l: null, i: 0, nb: 0 }; if (delai) this.plusTard(v); else this.unPiege(v);
  }
  // Fight.recursiveCheckTrap : piège après piège, chacun touché retarde les suivants (0,75 s, puis 1,05 s…) ; plusieurs combattants poussés d'un coup avancent en même temps.
  unPiege(v) {
    if (!v.l) v.l = this.pieges.filter(p => p.id !== 73).concat(this.pieges.filter(p => p.id === 73));
    if (v.i >= v.l.length) return;
    const p = v.l[v.i++];
    if (DIST[p.case * N + v.f.case] <= p.taille) { this.surPiege(p, v.f); v.t += 750 + 300 * v.nb++; }
    if (!this.fini && v.i < v.l.length) this.plusTard(v);
  }
  plusTard(v) { if (!this.file) { this.file = []; this.suites.push(() => this.viderPieges()); } this.file.push(v); }
  viderPieges() {
    while (this.file.length && !this.fini) {
      let k = 0; for (let i = 1; i < this.file.length; i++) if (this.file[i].t < this.file[k].t) k = i;
      const v = this.file.splice(k, 1)[0]; this.instant = v.t;
      this.unPiege(v); this.finirSuites();
    }
    this.file = null; this.instant = 0;
  }
  surPiege(p, cible) { // Trap.onTrapped
    if (cible.mort) return;
    const k = this.pieges.indexOf(p); if (k >= 0) this.pieges.splice(k, 1);
    if (this.journal) this.noter({ t: 'piege', qui: cible, sort: p.sort, case: p.case });
    const cases = zone('C', p.taille, p.case), faux = Object.create(p.lanceur), dedans = [], but = cible.case;
    faux.vrai = p.lanceur; faux.case = p.case; faux.piege = false; // copié avant que les cibles soient notées « piégées »
    for (const c of cases) if (this.occupe[c]) { this.occupe[c].piege = true; dedans.push(this.occupe[c]); }
    const jet = this.hasard.entre(0, 99);
    let min = 0;
    for (const e of p.sort.effets) {
      if (e.chance !== 0 && e.chance !== 100) { const non = jet <= min || jet >= e.chance + min; min += e.chance; if (non) continue; }
      const cibles = []; for (const c of cases) if (this.occupe[c]) cibles.push(this.occupe[c]);
      this.appliquer(e, p.sort, faux, but, cibles.reverse(), false);
      if (this.fini) break;
    }
    for (const x of dedans) x.piege = false;
  }
  surGlyphe(g, cible) { // Glyph.onTrapped
    if (cible === g.lanceur && g.pose.cibles.includes(2)) return;
    if (this.journal) this.noter({ t: 'glyphe', qui: cible, sort: g.sort, case: g.case });
    this.effets(g.lanceur, g.sort, g.sort.effets, cible.case);
  }
  ajouterInvoque(x, cellule) { // même ordre que la table (HashMap) du serveur, qui départage les cibles à égale distance
    const place = id => (id > 0 ? id : -id - 1) & 15, p = place(x.id);
    this.ajouter(x, cellule); this.tous.pop();
    let i = 0; while (i < this.tous.length && !(this.tous[i].equipe === x.equipe && place(this.tous[i].id) > p)) i++;
    this.tous.splice(i, 0, x);
  }
  invoquer(f, cellule, id, niveau) { // SpellEffect.applyEffect_181 et SummonFighter.getBaseStats
    if (this.occupe[cellule] || f.nbInvoc >= (f.stat(182) || (f.mob ? 0 : 1))) return;
    const D = this.carte.donnees, m = D.invocations.get(id) || D.monstres.get(id);
    let g = m && m.grades.find(x => x && x.niveau === niveau);
    if (m && !g) g = m.grades[1 + this.hasard.sous(5)]; // niveau absent de la fiche : un grade au hasard (Monster.getRandomGrade)
    if (!g) return;
    const x = this.creerInvoque(f, g);
    this.ajouterInvoque(x, cellule); this.ordre.splice(this.ordre.indexOf(f) + 1, 0, x); f.nbInvoc++;
    if (this.journal) this.noter({ t: 'invocation', qui: f, quoi: x, case: cellule });
    this.suites.push(() => this.verifierPieges(x));
  }
  creerInvoque(f, g) {
    let base = g.base, pdv = g.pdv;
    if (f.joueur()) { // +1 % par niveau de l'invocateur
      let t = g.parNiveau || (g.parNiveau = new Map()), b = t.get(f.niveau);
      if (!b) { const k = 1 + f.niveau / 100; b = { base: g.base.slice(), pdv: Math.floor(g.pdv * k) }; for (const c of [124, 118, 126, 123, 119]) b.base[c] = Math.floor(g.base[c] * k); t.set(f.niveau, b); }
      base = b.base; pdv = b.pdv;
    }
    const x = new Combattant(this.prochainId--, f.equipe, base, pdv, 0);
    x.mob = g; x.niveau = g.niveau; x.invocateur = f;
    return x;
  }
  doubler(f, cellule) { // applyEffect_180 et CloneFighter : même fiche, vie pleine, il ne fait que bloquer
    if (this.occupe[cellule] || !f.joueur()) return;
    const x = new Combattant(-this.prochainId-- - 10000, f.equipe, f.base, f.pdvBase, 0);
    x.clone = true; x.niveau = f.niveau; x.classe = f.classe; x.invocateur = f;
    this.ajouterInvoque(x, cellule); this.ordre.splice(this.ordre.indexOf(f) + 1, 0, x);
    if (this.journal) this.noter({ t: 'invocation', qui: f, quoi: x, case: cellule });
    this.verifierPieges(x);
  }
  decacher(f, sort) { // Fighter.unHide (sort -1 : coup d'arme)
    if (f.vrai) f = f.vrai;
    if (!f.cache() || RESTE_CACHE[sort]) return;
    f.buffs = f.buffs.filter(b => b.id !== 150);
  }
  echanger(a, b) { const c = a.case, d = b.case; a.case = d; b.case = c; this.occupe[c] = b; this.occupe[d] = a; this.version = ++versions; }
  sacrifie(c) { // effet 765 : celui qui s'est sacrifié prend la place et les coups
    const b = c.aBuff(765);
    if (!b || b.lanceur.mort) return c;
    if (!b.lanceur.porte && !b.lanceur.portePar && !c.porte && !c.portePar) this.echanger(b.lanceur, c);
    return b.lanceur;
  }
  desenvouter(c, f) { // Fighter.debuff
    const restes = [];
    for (const b of c.buffs) {
      const s = b.sort.id;
      if (b.id === 293 || CHATIMENTS[s]) { restes.push(b); continue; }
      if (s === 197 || s === 52 || s === 228) continue;
      if (NON_ENLEVABLES[b.id]) { restes.push(b); continue; }
      if (c === f) switch (b.id) { // le serveur ajoute « ce qui reste - le bonus » au lieu de retirer le bonus (setCurPa ajoute)
        case 111: case 120: this.pa += this.pa - b.valeur; break;
        case 128: case 78: this.pm += this.pm - b.valeur; break;
        case 168: this.pa += this.pa + b.valeur; break;
        case 169: this.pm += this.pm + b.valeur; break;
      }
    }
    c.buffs = [];
    if (restes.length) this.suites.push(() => { for (const b of restes) this.poser(c, b.id, b.valeur, b.tours, b.sort, b.effet, b.lanceur); }); // reposés juste après (un tour de plus sur soi-même)
  }

  // ---------- lancer un sort ----------
  vueLibre(de, vers) { // Formulas.checkLos : murs et combattants visibles
    const vue = this.carte.vue, occ = this.occupe, k = de * N + vers;
    for (let i = LIGNE_DEBUT[k], fin = LIGNE_DEBUT[k + 1]; i < fin; i++) { const c = LIGNE[i]; if (!vue[c] || (occ[c] && !occ[c].cache())) return false; }
    return true;
  }
  routeDePeur(de, vers) { // PathFinding.checkLoS(…, isPeur) : entre celui qu'on pousse et la case d'arrivée, personne et rien qui bloque la vue ou la marche
    const d = DIR[de * N + vers];
    let a = d < 0 ? -1 : VOISIN[de * 4 + d], b = vers;
    if (a < 0) return false;
    const ok = c => c < 0 || (this.carte.vue[c] && this.carte.nue[c] && !(this.occupe[c] && !this.occupe[c].cache()));
    while (DIST[a * N + b] > 2) { a = VOISIN[a * 4 + d]; b = VOISIN[b * 4 + (d + 2) % 4]; if (a < 0 || b < 0 || !ok(a) || !ok(b)) return false; }
    return DIST[a * N + b] !== 2 || ok(VOISIN[a * 4 + d]);
  }
  porteeMax(f, s) {
    let max = s.max;
    if (s.poModif) { max += f.stat(117); if (max < s.min) max = s.min + 1; }
    return max < s.min ? s.min : max;
  }
  etatsOk(f, s) {
    if (s.interdits) for (const e of s.interdits) if (f.etat(e)) return false;
    if (s.requis) for (const e of s.requis) if (!f.etat(e)) return false;
    return true;
  }
  limitesOk(f, s, cible) { // relance, lancers par tour et par cible
    let n = 0, nc = 0;
    if (cible && cible.vrai) cible = cible.vrai; // le lanceur factice d'un piège a le même numéro que le vrai
    for (const l of f.lances) if (l.sort === s.id) { if (l.relance > 0) return false; n++; if (cible && l.cible === cible) nc++; }
    return !(s.parTour > 0 && n >= s.parTour) && !(s.parCible > 0 && nc >= s.parCible);
  }
  // Fight.canCastSpell1. `depuis` : case d'où part le sort (celle du lanceur par défaut).
  peutLancer(f, s, cellule, depuis = f.case) {
    if (this.pa < s.pa || cellule < 0 || !this.etatsOk(f, s)) return false;
    if (s.piege && this.pieges.some(p => p.case === cellule)) return false;
    if (s.ligne && depuis !== cellule && DIR[depuis * N + cellule] < 0) return false;
    const d = DIST[depuis * N + cellule];
    if (d < s.min || d > this.porteeMax(f, s)) return false;
    if (s.id === 67 && !this.routeDePeur(depuis, cellule)) return false;
    if (s.ldv && !this.vueLibre(depuis, cellule)) return false;
    return this.limitesOk(f, s, this.occupe[cellule]);
  }
  // Ce que l'écran du jeu ajoute : un sort « case vide » (invocation, piège, bond) ne se lance que sur une case libre où l'on peut s'arrêter.
  // Le serveur ne le vérifie pas : un pilote doit donc passer par ici, sinon il ferait ce qu'un vrai joueur ne peut pas faire.
  // De même, l'écran refuse une invocation quand on a déjà toutes les siennes ; le serveur prendrait les PA sans rien faire (SpellEffect.applyEffect_181).
  peutViser(f, s, cellule) {
    if (s.vide && (this.occupe[cellule] || this.carte.arret[cellule] !== 1)) return false;
    if (s.porter && (f.porte || f.portePar || !this.occupe[cellule] || this.occupe[cellule].porte)) return false; // une seule personne à la fois sur les épaules
    if (s.jeter && !f.porte) return false;
    if (f.nbInvoc && f.nbInvoc >= (f.stat(182) || 1) && s.effets.some(e => e.id === 181)) return false;
    return this.peutLancer(f, s, cellule);
  }
  // Fight.canLaunchSpell : sans regarder la portée ni la vue.
  pourraitLancer(f, s, cellule) { return this.pa >= s.pa && this.etatsOk(f, s) && this.limitesOk(f, s, this.occupe[cellule]); }

  tauxCritique(f, s) {
    if (!s.cc || !f.joueur()) return s.cc;
    return Math.max(2, ent(((s.cc - f.stat(115)) * 2.9901) / Math.log(Math.max(0, f.stat(119)) + 12)));
  }
  // Rend 0 si le sort est parti, 5 si échec critique qui finit le tour, 10 si refusé.
  lancer(f, s, cellule) {
    if (!this.peutLancer(f, s, cellule)) return 10;
    this.pa -= s.pa; this.paUtilises += s.pa; this.actions++;
    const echec = s.ec !== 0 && this.hasard.entre(1, s.ec) === s.ec;
    if (this.journal) this.noter({ t: 'sort', qui: f, sort: s, sur: this.occupe[cellule], case: cellule, echec });
    if (!echec) {
      const cc = this.tauxCritique(f, s), critique = cc !== 0 && this.hasard.entre(1, cc) === cc;
      if (s.id === 0) this.decacher(f, cellule); // Fight.tryCastSpell passe la case au lieu du sort
      this.enSort = true;
      this.effets(f, s, critique ? s.effetsCC : s.effets, cellule);
      { const o = this.occupe[cellule]; f.lances.push({ sort: s.id, cible: o && o.vrai ? o.vrai : o, relance: s.relance }); }
      this.apresSort();
    } else if (s.ecFinTour) return 5;
    return 0;
  }
  apresSort() {
    this.enSort = false;
    if (this.suites.length) this.finirSuites();
    if (this.agonie) { const a = this.agonie; this.agonie = null; if (!this.fini) this.mourir(a, null); }
  }

  // ---------- coup d'arme (Fight.tryCaC) ----------
  // f.arme = { pa, min, max, cc, bonusCC, ec, effets: [[idEffet, min, max, jet?]…], type, classe } ou null : coup de poing (sort 0).
  // Le serveur ne regarde ni la ligne de vue ni si la case est vide.
  peutFrapper(f, cellule) {
    const a = f.arme;
    if (!a) return this.peutLancer(f, this.sortDe(0, 1), cellule);
    const d = DIST[f.case * N + cellule];
    return a.type !== 83 && this.pa >= a.pa && d >= a.min && d <= a.max;
  }
  frapper(f, cellule) { // mêmes réponses que lancer
    const a = f.arme;
    if (!a) return this.lancer(f, this.sortDe(0, 1), cellule);
    if (!this.peutFrapper(f, cellule)) return 10;
    this.actions++; this.paUtilises += a.pa;
    const echec = a.ec !== 0 && this.hasard.entre(1, a.ec) === a.ec;
    if (this.journal) this.noter({ t: 'arme', qui: f, sur: this.occupe[cellule], case: cellule, echec });
    if (echec) return 5;
    let critique = false;
    if (a.cc >= 2) { const t = Math.max(2, ent(((a.cc - f.stat(115)) * 2.9901) / Math.log(Math.max(0, f.stat(119)) + 12))); critique = this.hasard.entre(1, t) === t; }
    this.decacher(f, -1);
    const cibles = this.ciblesArme(f, a.type, cellule), faux = { id: 0, niveau: -1 };
    this.enSort = true;
    for (const [id, min, max, texte] of a.effets) {
      if (this.fini) break;
      let j; // Item : « 1d(max-min+1)+(min-1) » ; en critique, on ajoute le bonus, sauf au retrait de PA
      if (critique && id !== 101) j = [1, max > min ? max - min + 1 : 1 - min, min + (a.bonusCC || 0) - 1];
      else if (texte) j = texte.split(/[d+]/).map(Number);
      else j = max > min ? [1, max - min + 1, min - 1] : [0, 0, min];
      this.coupArme(id, j, f, cibles, faux);
    }
    if (!this.fini) this.soignerArme(f, cibles, critique);
    this.pa -= a.pa;
    this.apresSort();
    return 0;
  }
  ciblesArme(f, type, cellule) { // PathFinding.getCiblesByZoneByWeapon
    const occ = this.occupe, r = [], d = DIR[f.case * N + cellule];
    const met = (c, pas) => { const n = c + pas; if (n >= 0 && n < N && !BORD[n] && occ[n]) r.push(occ[n]); };
    if (d < 0) { if (occ[cellule]) r.push(occ[cellule]); return r; }
    const COTES = [[1, 29], [29, -1], [-1, -29], [-29, 1]]; // les deux cases en biais de chaque côté de la direction (b, d, f, h)
    if (type === 7) { const p = f.case + PAS[d]; if (p >= 0 && p < N && !BORD[p]) met(p, PAS[d]); else met(-1, PAS[d]); met(f.case, COTES[d][0]); met(f.case, COTES[d][1]); }
    else if (type === 4) { const c = DIST[f.case * N + cellule] > 1 ? f.case + PAS[d] : f.case; met(c, COTES[d][0]); met(c, COTES[d][1]); }
    else if (![2, 3, 5, 6, 8, 19, 20, 21, 22].includes(type)) return r;
    if (occ[cellule]) r.push(occ[cellule]);
    return r;
  }
  coupArme(id, jet, f, cibles, sort) {
    if (id >= 91 && id <= 100) {
      const p = ARMES_DE_CLASSE[f.arme.classe || f.classe], bonus = p && p[0] === f.arme.type ? 100 : p && p[1] === f.arme.type ? 95 : 90;
      for (let c of cibles) {
        if (c.buffs.length) c = this.sacrifie(c);
        let d = this.degats(f, c, ELEMENT[id], this.jet(jet), sort, f32(bonus / 100));
        d = Math.min(this.reactions(d, c, f, sort, ELEMENT[id]), c.vie());
        this.blesser(f, c, d);
        if (id <= 95) this.blesser(f, f, -Math.min(ent(d / 2), f.vieMax() - f.vie()));
        if (c.vie() <= 0) this.mourir(c, f);
      }
    } else if (id === 101) for (const c of cibles) {
      const p = this.pointsPerdus('a', this.jet(jet), f, c);
      if (p > 0) this.poser(c, 101, p, -1, sort, { a0: 0, a1: 0, a2: -1 }, f); // durée -1 : jamais retiré, comme sur le serveur
      if (this.courant() === c) this.pa -= p;
    }
    // 108 (soin) : le serveur ne fait rien pour une arme, sauf huit d'entre elles (soignerArme)
  }
  soignerArme(f, cibles, critique) { // Fight.tryCaC, après les coups : ces armes soignent tous ceux qu'elles touchent, ennemis compris
    const a = f.arme, s = ARMES_QUI_SOIGNENT[a.objet];
    if (!s) return;
    const b = critique ? a.bonusCC || 0 : 0, k = 100 + f.stat(126), plus = f.stat(178), min = ent((1 + b) * k / 100) + plus, max = ent((s + b) * k / 100) + plus;
    for (const c of cibles) { const v = Math.min(this.hasard.entre(min, max), c.vieMax() - c.vie()); if (!c.mort) this.blesser(f, c, -v); }
  }
  effets(f, s, liste, cellule) {
    const jet = s.id === 101 ? this.hasard.entre(0, 75) | 1 : this.hasard.entre(0, 99);
    let min = 0;
    for (const e of liste) {
      if (this.fini) return;
      if (e.chance !== 0 && e.chance !== 100) {
        if (jet <= min || jet >= e.chance + min) { min += e.chance; continue; }
        min += e.chance;
      }
      const cibles = this.cibles(f, e, cellule);
      this.appliquer(e, s, f, cellule, cibles, false);
    }
  }
  cibles(f, e, cellule) {
    const z = e.zone, cases = z && z.taille > 0 && z.forme !== 'P' ? zone(z.forme, z.taille, cellule, f.case) : [cellule], TE = e.cible, r = [];
    for (let i = 0; i < cases.length; i++) {
      const F = this.occupe[cases[i]];
      if (!F) continue;
      if (TE) {
        const ami = F.equipe === f.equipe;
        if ((TE & 1) && ami || (TE & 2) && F === f || (TE & 4) && !ami || (TE & 8) && !F.invocateur || (TE & 16) && F.invocateur || (TE & 32) && F !== f || (TE & 64) && (!ami || F === f) || (TE & 1024)) continue;
      }
      r.push(F);
    }
    if ((TE >> 5) & 1 && !r.includes(f)) { const o = this.occupe[f.case]; if (o) r.push(o); } // le serveur ajoute la case du lanceur : plus personne s'il vient de mourir, son porteur s'il est porté
    return r.reverse(); // SpellEffect.applyToFight parcourt les cibles à l'envers
  }
  jet(j) {
    if (!j) return -1;
    let n = 0;
    if (j[1] === 0 && j[2] === 0) n = this.hasard.entre(0, j[0]);
    else for (let i = 0; i < j[0]; i++) n += this.hasard.entre(1, j[1]);
    return n + j[2];
  }

  dommagesEnMoins(c) { return c.buffs.length && c.aBuff(186) ? c.stat(186) : 0; } // Souillure : le serveur le compte sur celui qui reçoit le coup
  // Dégâts finaux (Formulas.calculFinalDommage), en flottants 32 bits comme le serveur.
  degats(lanceur, cible, element, jet, sort, arme = 1) {
    const mult = lanceur.stat(114), perdom = lanceur.stat(138) + (cible.piege ? lanceur.stat(226) : 0);
    if (element === FIXE) { // effet 109 : ni caractéristique ni résistance, mais les dommages du lanceur comptent
      let n = f32(f32(jet * f32((100 + perdom - this.dommagesEnMoins(cible) + mult * 100) / 100)) + lanceur.stat(121));
      n = f32(n - this.armure(cible, FIXE)); if (n < 1) n = 0;
      if (cible.joueur()) { cible.usure += Math.floor(f32(n / 10)); cible.pdv = Math.min(cible.vieMax(), cible.pdv); }
      return ent(n);
    }
    let dom = lanceur.stat(121), stat = Math.max(0, lanceur.stat(CARAC[element]));
    let resP = cible.stat(RES_POURCENT[element]), resF = cible.stat(RES_FIXE[element]) + cible.stat(element <= TERRE ? 184 : 183);
    if (element <= TERRE) dom += lanceur.stat(142);
    if (cible.joueur()) resP = Math.min(50, resP);
    if (cible.piege) { dom += lanceur.stat(225); }
    const poison = sort.id;
    if (EST_POISON[poison]) {
      stat = lanceur.stat(poison === 66 ? 119 : poison === 181 || poison === 200 ? 126 : 118);
      let n = f32(f32(jet * f32((100 + stat + perdom + mult * 100) / 100)) + dom);
      n = f32(n - ent(f32(f32(n / 100) * resP)));
      const r = poison !== 71 && cible.aBuff(184);
      if (r) n = Math.max(0, ent(n) - r.valeur);
      return Math.max(0, ent(n));
    }
    let n = f32(jet * f32((100 + stat + perdom - this.dommagesEnMoins(cible) + mult * 100) / 100));
    if (arme !== 1) n = f32(arme * n);
    n = f32(n + dom);
    if (cible.base[220] > 0 && lanceur !== cible && lanceur.vrai !== cible) n = this.renvoiObjets(n, lanceur, cible);
    const reduction = ent(f32(f32(n / 100) * resP));
    n = f32(f32(f32(n - reduction) - this.armure(cible, element)) - resF);
    if (n < 1) n = 0;
    if (cible.joueur()) { cible.usure += Math.floor(f32(n / 10)); cible.pdv = Math.min(cible.vieMax(), cible.pdv); } // 10 % des coups abaissent la vie maximale d'un joueur
    return ent(n);
  }
  renvoiObjets(n, lanceur, cible) { // dommages renvoyés par l'équipement (Formulas.calculFinalDommage)
    let r = cible.base[220]; if (r > n) r = ent(n);
    n = f32(n - r); r = Math.min(r, lanceur.vie()); if (n < 1) n = 0;
    const im = lanceur.aBuff(105); if (im) r = Math.max(0, r - im.valeur);
    if (r > 0) { this.blesser(cible, lanceur, r); if (lanceur.vie() <= r) this.mourir(lanceur, lanceur); }
    return n;
  }
  armure(cible, element) {
    if (!cible.buffs.length) return 0;
    let total = 0;
    for (const b of cible.buffs) {
      if (b.id !== 265 && b.id !== 105) continue;
      let qui = cible;
      if (b.id === 265) {
        const s = b.sort.id;
        if (s === 1 || s === 452) { if (element !== FEU) continue; qui = b.lanceur; }
        else if (s === 6 || s === 453) { if (element !== TERRE && element !== NEUTRE) continue; qui = b.lanceur; }
        else if (s === 14 || s === 454) { if (element !== AIR) continue; qui = b.lanceur; }
        else if (s === 18 || s === 451) { if (element !== EAU) continue; qui = b.lanceur; }
      }
      const carac = element >= 0 ? qui.stat(CARAC[element]) : 0;
      total += ent(b.valeur * (100 + ent(qui.stat(126) / 2) + ent(carac / 2)) / 100);
    }
    return total;
  }
  // Réactions de la cible (applyOnHitBuffs) : renvoi de dommages, chance de l'Écaflip, châtiments.
  reactions(d, cible, lanceur, sort, element) {
    if (!cible.buffs.length) return d;
    if (!EST_POISON[sort.id]) for (const b of cible.buffs.filter(x => x.id === 9)) { // Dérobade
      if (lanceur === cible || this.hasard.entre(0, 99) + 1 >= b.valeur) continue; // son propre piège compte comme un autre
      if (DIST[cible.case * N + lanceur.case] > 1 || !b.effet.a1) continue;
      const avant = cible.case, nb = b.effet.a1;
      let n = this.apresPoussee(lanceur.case, avant, nb);
      if (n < 0) { n = this.apresPoussee(lanceur.case, avant, nb + n); if (n === 0) { d = this.hasard.entre(28, 33); continue; } if (n < 0) continue; }
      if (n === 0) continue;
      this.placer(cible, n); if (cible.porte) this.deposer(cible, avant); this.verifierPieges(cible); d = 0;
    }
    for (const b of cible.buffs.filter(x => x.id === 79)) d = this.hasard.entre(0, 99) < b.effet.a2 ? -Math.min(d * b.effet.a1, cible.vieMax() - cible.vie()) : d * b.effet.a0;
    if (!(sort.id === 66 || sort.id === 71 || sort.id === 196 || sort.id === 181 || sort.id === 200 || cible === lanceur || lanceur.vrai === cible)) {
      for (const b of cible.buffs.filter(x => x.id === 107)) {
        if (lanceur.buffs.length) lanceur = this.sacrifie(lanceur);
        const k = f32(1 + f32(cible.stat(124) / 100));
        let r = ent(f32(k * (b.effet.a1 !== -1 ? this.hasard.entre(b.effet.a0, b.effet.a1) : b.effet.a0)));
        r = Math.min(r, d); d -= r;
        if (element >= 0) {
          let p = lanceur.stat(RES_POURCENT[element]); if (lanceur.joueur()) p = Math.min(50, p);
          r = ent((r - lanceur.stat(RES_FIXE[element]) - lanceur.stat(element <= TERRE ? 184 : 183)) * (1 - p / 100));
        }
        r = Math.min(r, lanceur.vie()); d = Math.max(0, d);
        r -= this.armure(lanceur, FIXE);
        const peau = lanceur.aBuff(149); if (peau && peau.sort.id === 197) r = 0;
        const im = lanceur.aBuff(105); if (im) r -= im.valeur;
        if (r > 0) { r = Math.min(r, lanceur.vie()); this.blesser(cible, lanceur, r); cible.usure += ent(r / 10); cible.pdv = Math.min(cible.vieMax(), cible.pdv); }
      }
    }
    for (const b of cible.buffs.filter(x => x.id === 788)) {
      if (sort.id === 66 || sort.id === 71 || sort.id === 196 || sort.id === 213 || sort.id === 181 || sort.id === 200) continue;
      const stat = b.valeur; cible.chatis = cible.chatis || {};
      const deja = cible.chatis[stat] || 0, gain = Math.min(lanceur.mob && !lanceur.invocateur ? d : ent(d / 2), b.effet.a1 - deja);
      if (gain === 0) continue;
      if (stat === 125) cible.pdv = Math.min(cible.vieMax(), cible.vie() + gain);
      else this.poser(cible, stat, gain, 5, { id: -1 }, b.effet, lanceur);
      cible.chatis[stat] = deja + gain;
    }
    return d;
  }
  renvoye(cible, s, direct) { return cible.buff(106) >= (direct ? 1 : s.niveau) // un poison qui agit en début de tour compte comme un sort de niveau 1
      && cible.aBuff(106) && s.id !== 0 && !EST_POISON[s.id]; }
  pointsPerdus(type, valeur, lanceur, cible) { // esquive des retraits de PA et de PM
    const a = type === 'a', idE = a ? 160 : 161;
    const sag = ent(lanceur.base[124] / 4);
    let eC = lanceur.base[idE] + sag, eT = cible.stat(idE);
    const max = a ? cible.base[111] : cible.base[128];
    if (eT <= 0) eT = 1; if (eC <= 0) eC = 1;
    const total = a ? cible.stat(111) : cible.stat(128);
    let perdus = 0;
    for (let i = 0; i < valeur; i++) {
      const p = Math.round(f32(f32(f32(f32(f32((total - perdus) / max) * eC) / eT) * 0.5) * 100)) || 0;
      if (p >= this.hasard.entre(0, 100)) perdus++;
    }
    return perdus;
  }

  // Applique un effet (SpellEffect.applyToFight). `direct` : tic de début de tour.
  appliquer(e, s, f, cellule, cibles, direct) {
    const tours = direct ? -1 : e.tours, id = e.id;
    if (id >= 91 && id <= 100) {
      if (f.buffs.length && (tours <= 0 || id === 100 || (id > 91 && id < 96))) this.decacher(f, s.id);
      if (tours > 0) { for (const c of cibles) this.poser(c, id, 0, tours, s, e, f); return; }
      for (let c of cibles) { // pas de baisse par case dans les zones : c'est le module « zonedegats » du joueur, coupé ici
        if (id > 95 && f.mob && !f.invocateur && f.equipe === c.equipe) continue; // les monstres ne se tapent pas entre eux
        if (c.buffs.length) { c = this.sacrifie(c); if (this.renvoye(c, s, direct)) c = f; }
        let j = this.jet(e.jet);
        if (id > 95) for (const b of f.buffs) if (b.id === 293 && b.valeur === s.id && b.effet.a2 > 0) j += b.effet.a2;
        let d = this.degats(f, c, ELEMENT[id], j, s);
        d = Math.min(this.reactions(d, c, f, s, ELEMENT[id]), c.vie());
        this.blesser(f, c, d);
        if (id <= 95) { const soin = Math.min(ent(d / 2), f.vieMax() - f.vie()); this.blesser(f, f, -soin); }
        if (c.vie() <= 0) { this.mourir(c, f); if (this.fini) return; }
      }
      return;
    }
    if (BONUS_SIMPLES[id]) {
      const v = this.jet(e.jet);
      if (s.id === 52) cibles = this.tous; // Cupidité : tout le monde, même porté
      if (v !== -1) for (const c of cibles) this.poser(c, id, v, tours, s, e, f);
      return;
    }
    switch (id) {
      case 666: case 609: return; // 609 : SpellEffect ne le connaît plus, il ne fait rien
      case 202: if (s.id === 113 || s.id === 64) for (const c of cibles) if (c !== f && c.cache()) this.decacher(c, s.id); return; // révèle les invisibles
      case 130: if (tours <= 0) for (let i = 0; i < cibles.length; i++) { this.jet(e.jet); if (f.mob) break; } return; // kamas volés : on tire au sort comme le serveur, sans effet en combat
      case 4: if (tours <= 1 && !f.porte && !f.portePar && cellule >= 0 && this.carte.arret[cellule] && !this.occupe[cellule]) { this.placer(f, cellule); for (const p of this.pieges.slice()) if (DIST[p.case * N + f.case] <= p.taille) this.surPiege(p, f); } return;
      case 5: return this.pousser(e, s, f, cellule, cibles);
      case 6: return this.attirer(e, f, cellule, cibles);
      case 77: case 84: {
        let total = 0;
        for (const c of cibles) {
          const p = this.pointsPerdus('a', this.jet(e.jet), f, c);
          if (p < 1) continue;
          this.poser(c, id === 77 ? 127 : 101, p, tours === 0 ? 1 : tours, s, e, f); total += p;
        }
        if (total) { this.poser(f, id === 77 ? 128 : 111, total, id === 77 ? tours : 0, s, e, f); if (f.joue) { if (id === 77) this.pm += total; else { this.pa += total; this.paGagnes += total; } } }
        return;
      }
      case 79: if (tours >= 1) for (const c of cibles) this.poser(c, id, -1, tours, s, e, f); return;
      case 89: {
        if (tours > 0) { for (const c of cibles) this.poser(c, id, e.a0, tours, s, e, f); return; }
        for (let c of cibles) {
          c = this.sacrifie(c);
          if (this.renvoye(c, s, direct)) c = f;
          let d = ent(f.vie() * this.jet(e.jet) / 100) - c.stat(241);
          d -= ent(f32(d / 100)) * c.stat(214);
          for (const b of c.buffs) if (b.id === 105) d -= ent(b.valeur * (100 + ent(c.stat(126) / 2) + ent(c.stat(118) / 2)) / 100);
          d = Math.min(this.reactions(Math.max(0, d), c, f, s, FIXE), c.vie());
          this.blesser(f, c, d);
          if (c.vie() <= 0) { this.mourir(c, f); if (this.fini) return; }
        }
        return;
      }
      case 85: case 86: case 87: case 88: { // dégâts en % de la vie du lanceur (applyEffect_85 à 88) : eau, terre, air, feu. Avec une durée, le serveur le pose mais ne le fait jamais agir
        if (tours > 0) { for (const c of cibles) this.poser(c, id, 0, tours, s, e, f); return; }
        const el = id === 85 ? EAU : id === 86 ? TERRE : id === 87 ? AIR : FEU;
        for (let c of cibles) {
          c = this.sacrifie(c);
          if (this.renvoye(c, s, direct)) c = f;
          const pc = RES_POURCENT[el]; // un joueur ajoute ses résistances contre les joueurs, ici aussi (250 à 253 et 260 à 263)
          let d = ent(f.vie() * this.jet(e.jet) / 100) - c.stat(RES_FIXE[el]) - (c.mob ? 0 : c.stat(pc + 50));
          d -= ent(f32(d / 100)) * (c.stat(pc) + (c.mob ? 0 : c.stat(pc + 40)));
          d = Math.min(this.reactions(Math.max(0, d), c, f, s, FIXE), c.vie());
          this.blesser(f, c, d);
          if (c.vie() <= 0) { this.mourir(c, f); if (this.fini) return; }
        }
        return;
      }
      case 101: case 127:
        for (let c of cibles) {
          if (id === 101 && this.renvoye(c, s)) c = f;
          const p = this.pointsPerdus(id === 101 ? 'a' : 'm', this.jet(e.jet), f, c);
          if (p > 0) { this.poser(c, id, p, tours, s, e, f); if (id === 101 && this.courant() === c) this.pa -= p; if (this.journal) this.noter({ t: id === 101 ? 'pa' : 'pm', qui: c, d: p }); }
        }
        return;
      case 106: if (e.a1 !== -1) for (const c of cibles) this.poser(c, id, e.a1, tours, s, e, f); return;
      case 107: if (tours >= 1) for (const c of cibles) this.poser(c, id, e.a0, tours, s, e, f); return;
      case 108:
        if (tours > 0) { for (const c of cibles) this.poser(c, id, 0, tours, s, e, f); return; }
        { const h = e.jet ? this.jet(e.jet) : 1;
          for (const c of cibles) {
            if (c.mort) continue;
            const k = h + (f.aBuff(178) ? f.buff(178) : 0);
            let soin = ent(k * ((100 + Math.max(0, f.stat(126))) / 100) + ent(f.stat(178) / 2));
            soin = Math.min(soin, c.vieMax() - c.vie()); if (soin < 1) soin = 0;
            this.blesser(f, c, -soin);
          } }
        return;
      case 111: case 128: {
        let v = this.jet(e.jet); if (v === -1) return;
        if (s.id === 115 && cibles.length) v = this.jet(e.jet); // Odorat : tiré une deuxième fois, le même pour tous
        for (const c of cibles) { this.poser(c, id, v, tours, s, e, f); if (c.joue && c === f) { if (id === 111) { this.pa += v; this.paGagnes += v; } else this.pm += v; } }
        return;
      }
      case 120: { const v = this.jet(e.jet); if (v === -1) return; this.poser(f, id, v, tours, s, e, f); this.pa += v; this.paGagnes += v; return; }
      case 131: case 788: for (const c of cibles) this.poser(c, id, e.a0, tours, s, e, f); return;
      case 140: for (const c of cibles) this.poser(c, id, 0, tours, s, e, f); return;
      case 168: case 169: {
        let v = s.id === 115 ? null : e.a0; // Odorat : un seul tirage pour tous
        for (let c of cibles) {
          if (c.mort) continue;
          if (id === 168 && this.renvoye(c, s)) c = f;
          if (v === null) v = this.jet(e.jet);
          this.poser(c, id, v, tours, s, e, f);
          if (this.courant() === c) { if (id === 168) this.pa -= v; else this.pm -= v; }
        }
        return;
      }
      case 268: case 269: case 270: case 271: {
        const v = this.jet(e.jet); let vole = 0;
        for (const c of cibles) { this.poser(c, VOLS_DE_CARAC[id][0], v, tours, s, e, f); vole += v; }
        if (vole) this.poser(f, VOLS_DE_CARAC[id][1], vole, tours, s, e, f);
        return;
      }
      case 293: this.poser(f, id, e.a0, tours, s, e, f); return;
      case 320: {
        let total = 0;
        for (const c of cibles) { this.poser(c, 116, e.a0, tours, s, e, f); total += e.a0; }
        if (total) this.poser(f, 117, total, tours, s, e, f);
        return;
      }
      case 950: if (e.a2 !== -1) for (const c of cibles) { c.poserEtat(e.a2, tours); if (tours > 0) this.poser(c, 950, e.a0, tours, s, e, c); if (s.id === 686) this.decacher(c, 686); } return;
      case 8: { // échange de places
        const c = cibles[0];
        if (!c || c.porte || c.portePar || f.porte || f.portePar || ((s.id === 438 || s.id === 445 || s.id === 449) && c.etat(ENRACINE)) || (s.id === 438 && c.equipe !== f.equipe) || (s.id === 445 && c.equipe === f.equipe)) return;
        this.echanger(c, f);
        for (const p of this.pieges.slice()) { const a = DIST[p.case * N + c.case] <= p.taille, b = DIST[p.case * N + f.case] <= p.taille; if (a) this.surPiege(p, c); else if (b) this.surPiege(p, f); }
        return;
      }
      case 9: for (const c of cibles) this.poser(c, id, e.a0, tours, s, e, f); return;
      case 109: { // dégâts sur le lanceur
        if (tours > 0) { this.poser(f, id, 0, tours, s, e, f); return; }
        const d = Math.min(this.reactions(this.degats(f, f, FIXE, this.jet(e.jet), s), f, f, s, FIXE), f.vie());
        this.blesser(f, f, d);
        if (f.vie() <= 0) this.mourir(f, f);
        return;
      }
      case 132: for (const c of cibles) { if (c.cache()) this.decacher(c, s.id); this.desenvouter(c, f); } return;
      case 149: for (const c of cibles) if (!c.mort) this.poser(c, id, 0, tours, s, e, f); return; // apparence : ne compte que pour la Puissance Sylvestre (197)
      case 150: if (tours !== 0 && !f.porte && !f.portePar) for (const c of cibles) if (!c.cache() && !c.porte && !c.portePar) this.poser(c, id, 0, tours, s, e, f); return;
      case 180: return this.doubler(f, cellule);
      case 181: return this.invoquer(f, cellule, e.a0, e.a1);
      case 185: { // l'Arbre : il ne joue pas, ne bouge pas, et ne compte pas dans le nombre d'invocations
        const m = this.carte.donnees.invocations.get(e.a0), g = m && m.grades.find(x => x && x.niveau === e.a1);
        if (!g || this.occupe[cellule]) return;
        const x = this.creerInvoque(f, g); x.poserEtat(ENRACINE, 9999);
        this.ajouterInvoque(x, cellule);
        if (this.journal) this.noter({ t: 'invocation', qui: f, quoi: x, case: cellule });
        return;
      }
      case 50: { // Karcham
        const c = this.occupe[cellule];
        if (!c || (c.mob && STATIQUES.has(c.mob.id)) || c.etat(ENRACINE)) return;
        if (this.occupe[c.case] === c) this.occupe[c.case] = null;
        c.case = f.case; c.poserEtat(PORTE, 1); f.poserEtat(PORTEUR, 1); c.portePar = f; f.porte = c; this.version = ++versions;
        return;
      }
      case 51: { // Chamrak
        const c = f.porte;
        if (!this.carte.nue[cellule] || this.occupe[cellule] || !c) return;
        this.placer(c, cellule); this.verifierPieges(c);
        return;
      }
      case 141: for (let c of cibles) { if (c.buffs.length) c = this.sacrifie(c); this.mourir(c, f); if (this.fini) return; } return; // tue
      case 672: { // Punition
        const val = this.jet(e.jet) / 100, taux = Math.pow(Math.cos(2 * Math.PI * (f.vie() / f.vieMax() - 0.5)) + 1, 2) / 4, brut = ent(taux * val * f.pdvBase);
        for (let c of cibles) {
          if (c.buffs.length) { c = this.sacrifie(c); if (this.renvoye(c, s, direct)) c = f; }
          let d = this.reactions(brut, c, f, s, NEUTRE);
          const res = c.stat(214), im = c.aBuff(105);
          if (res > 2) d -= ent(d * res / 100); else if (res < -2) d += ent(-d * -res / 100);
          if (im) d = Math.max(0, d - im.valeur);
          this.blesser(f, c, Math.min(d, c.vie()));
          if (c.vie() <= 0) { this.mourir(c, c); if (this.fini) return; }
        }
        return;
      }
      case 783: { // Peur : pousse le voisin jusqu'à la case visée
        const d = DIR[f.case * N + cellule], v = d < 0 ? -1 : VOISIN[f.case * 4 + d], c = v < 0 ? null : this.occupe[v];
        if (!c || c.etat(ENRACINE) || (c.mob && STATIQUES.has(c.mob.id))) return;
        let k = v;
        while (k !== cellule) { // PathFinding.checkIfCanPushEntity
          const n = VOISIN[k * 4 + d];
          if (n < 0 || this.occupe[n] || !this.carte.nue[n]) break;
          k = n;
          if (this.pieges.some(p => DIST[p.case * N + n] <= p.taille)) break;
        }
        this.placer(c, k);
        if (this.pieges.length) this.verifierPieges(c, 750);
        return;
      }
      case 951: for (const c of cibles) if (c.etat(e.a2)) { c.poserEtat(e.a2, 0); this.suites.push(() => { c.buffs = c.buffs.filter(b => b.id !== 950); }); } return; // le serveur enlève alors tous les effets d'état
      case 400: { const o = this.occupe[cellule];
        if (!this.carte.nue[cellule] && o && !o.cache() || this.pieges.some(p => p.case === cellule)) return;
        this.pieges.push({ lanceur: f, case: cellule, taille: s.taille, sort: this.sortDe(e.a0, e.a1), id: s.id }); return; }
      case 401: case 402: if (!this.carte.nue[cellule] && (id === 402 || this.occupe[cellule])) return;
        this.glyphes.push({ lanceur: f, case: cellule, taille: s.taille, sort: this.sortDe(e.a0, e.a1), pose: s, duree: e.tours }); return;
      case 765: for (const c of cibles) this.poser(c, id, 0, tours, s, e, f); return;
      default: throw new Error('effet non géré : ' + id);
    }
  }

  // ---------- déplacements forcés ----------
  placer(f, cellule) {
    const avant = f.case;
    if (this.occupe[avant] === f) this.occupe[avant] = null;
    f.case = cellule; this.occupe[cellule] = f; this.version = ++versions;
    if (f.portePar) { const p = f.portePar; f.portePar = null; p.porte = null; f.poserEtat(PORTE, 0); p.poserEtat(PORTEUR, 0); } // il quitte celui qui le porte
  }
  deposer(f, cellule) { // celui qui porte est poussé, attiré ou tué : le porté tombe sur la case qu'il occupait
    const t = f.porte;
    if (!t) return;
    f.porte = null; t.portePar = null; t.poserEtat(PORTE, 0); f.poserEtat(PORTEUR, 0);
    t.case = cellule; this.occupe[cellule] = t; this.version = ++versions;
  }
  apresPoussee(de, vers, valeur) { // PathFinding.newCaseAfterPush
    if (de === vers) return 0;
    let d = DIR[de * N + vers], id = vers;
    if (valeur < 0) { d = d < 0 ? d : (d + 2) % 4; valeur = -valeur; }
    for (let a = 0; a < valeur; a++) {
      const n = d < 0 ? -1 : VOISIN[id * 4 + d];
      if (n < 0 || !this.carte.nue[n] || this.occupe[n]) return -(valeur - a);
      id = n;
      if (this.pieges.length) { // un piège arrête la poussée ; en biais du centre, le serveur avance d'une case de plus sans regarder
        const p = this.pieges.find(p => DIST[p.case * N + n] <= p.taille);
        if (p) { if (p.case !== n && DIR[p.case * N + n] < 0) id = VOISIN[n * 4 + d]; break; }
      }
    }
    return id === vers ? 0 : id;
  }
  pousser(e, s, f, cellule, cibles) {
    if (e.tours > 0) return;
    if (s.id === 151 || s.id === 165) { const d = c => DIST[cellule * N + c.case]; cibles = cibles.map((c, i) => [c, i]).sort((a, b) => d(b[0]) - d(a[0]) || a[1] - b[1]).map(x => x[0]); }
    for (const c of cibles) {
      if (c.etat(ENRACINE)) continue;
      const de = c.case === cellule ? f.case : cellule;
      let n = this.apresPoussee(de, c.case, e.a0);
      if (n === 0) return;
      if (n < 0) { // bloqué : dégâts de poussée
        const a = -n, niveau = Math.max(0.1, (f.invocateur || f).niveau / 50);
        let d = Math.min(Math.max(1, ent((8 + this.jet([1, 8, 0]) * niveau) * a)), c.vie());
        const r = c.aBuff(184), im = c.aBuff(105);
        if (r) d -= r.valeur;
        if (im) d -= im.valeur;
        if (d > 0) {
          if (d > 200) d = this.hasard.entre(189, 211);
          this.blesser(f, c, d);
          if (c.vie() <= 0) { this.mourir(c, c); return; }
        }
        const dir = DIR[de * N + c.case];
        n = this.apresPoussee(f.case, c.case, e.a0 - a);
        const mur = dir >= 0 && VOISIN[c.case * 4 + dir] >= 0 ? this.occupe[VOISIN[c.case * 4 + dir]] : null;
        if (mur) {
          d = Math.max(1, ent(d / 2));
          this.blesser(f, mur, d);
          if (mur.vie() <= 0) { this.mourir(mur, c); if (this.fini) return; }
        }
        if (n <= 0) continue;
      }
      const avant = c.case;
      this.placer(c, n); if (c.porte) this.deposer(c, avant);
      if (this.pieges.length) this.verifierPieges(c, 750);
    }
  }
  attirer(e, f, cellule, cibles) {
    if (e.tours > 0) return;
    for (const c of cibles) {
      if (c.etat(ENRACINE)) continue;
      let n = this.apresPoussee(c.case === cellule ? f.case : cellule, c.case, -e.a0);
      if (n === 0) continue;
      if (n < 0) { n = this.apresPoussee(f.case, c.case, -(e.a0 + n)); if (n <= 0) continue; }
      const avant = c.case;
      this.placer(c, n); if (c.porte) this.deposer(c, avant);
      if (this.pieges.length) this.verifierPieges(c, 750);
    }
  }

  // ---------- marcher ----------
  ennemiAuContact(f, cellule) {
    let n = 0;
    for (let d = 0; d < 4; d++) { const v = VOISIN[cellule * 4 + d], x = v >= 0 ? this.occupe[v] : null; if (x && x.equipe !== f.equipe && !x.cache()) n++; }
    return n;
  }
  esquive(f, x) { const a = f.stat(119), b = x.stat(119), div = a + b + 50; return ent(300 * (a + 25) / (div || 1)) - 100; } // Formulas.getTacleChance
  tacle(f) { // vrai si le combattant est retenu : il perd ses PM et une partie de ses PA
    if (f.etat(ENRACINE)) return false;
    for (let d = 0; d < 4; d++) {
      const v = VOISIN[f.case * 4 + d], x = v >= 0 ? this.occupe[v] : null;
      if (!x || x.equipe === f.equipe || x.etat(ENRACINE)) continue;
      const e = this.esquive(f, x);
      if (this.hasard.entre(0, 99) > e) {
        this.pa -= Math.abs(ent(this.pa * e / 100)); this.pm = 0;
        if (this.journal) this.noter({ t: 'tacle', qui: f });
        return true;
      }
    }
    return false;
  }
  // Nombre de pas faits sur ce chemin (PathFinding.isValidPath) : on s'arrête au contact d'un ennemi visible ou dans un piège ; -1 : refusé.
  trajet(f, chemin) {
    let ici = f.case, pas = 0;
    for (let i = 0; i < chemin.length; i++) {
      if (i > 0) { const n = this.ennemiAuContact(f, ici); if (n > 0 && n < 4) break; if (this.pieges.length && this.pieges.some(p => DIST[p.case * N + ici] <= p.taille)) break; }
      const c = chemin[i];
      if (this.occupe[c] || !this.carte.marche[c]) return -1; // le serveur refuse tout le trajet
      ici = c; pas++;
    }
    return pas;
  }
  // Suit un chemin case par case. Rend vrai si le combattant a pu partir.
  marcher(f, chemin) {
    if (!chemin.length) return false;
    for (let i = 0, p = f.case; i < chemin.length; p = chemin[i++]) if (DIR[p * N + chemin[i]] < 0) return false; // d'un bord à l'autre de la carte
    this.departs++;
    if (this.tacle(f)) return false;
    const pas = this.trajet(f, chemin);
    if (pas < 0 || pas > this.pm) return false;
    const ici = chemin[pas - 1];
    this.pm -= pas; this.pas += pas;
    this.placer(f, ici); if (f.porte) f.porte.case = ici;
    if (this.journal) this.noter({ t: 'pas', qui: f, vers: ici, pas });
    if (this.pieges.length) { this.verifierPieges(f); this.finirSuites(); }
    return true;
  }
}

module.exports = { Combat, Combattant, ELEMENT, CARAC, RES_POURCENT, RES_FIXE };
