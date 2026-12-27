'use strict';
// Les monstres jouent comme sur le serveur : portage de IA2.java (agressif) et IA3.java (mi-distance), de leurs « esprits »
// (attaque, aide, soin), de Function.moveToAttack / moveFarIfPossible et de AStarPathFinding.
const { N, VOISIN, DIST, DIR, PAS } = require('./geometrie.js'), ent = Math.trunc;

// Chemin du serveur : une recherche qui fonce vers la cible (le coût déjà parcouru vaut toujours 0), avec l'ordre d'un HashMap Java.
// Chaque case ouverte porte une seule clé entière : distance à l'arrivée, puis rang dans le HashMap, puis ordre d'ajout ; la plus petite
// sort en premier (tas binaire).
const vue = new Int32Array(N), parent = new Int16Array(N), tas = new Int32Array(N + 1), ajoutee = new Int16Array(N + 1);
let passe = 0;
function descendre(i, nb) {
  const x = tas[i];
  for (let e = 2 * i + 1; e < nb; e = 2 * i + 1) {
    if (e + 1 < nb && tas[e + 1] < tas[e]) e++;
    if (tas[e] >= x) break;
    tas[i] = tas[e]; i = e;
  }
  tas[i] = x;
}
function calculerChemin(cb, depart, arrivee) {
  passe++;
  let nb = 1, masque = 15, seuil = 12, ordre = 1, dernier = -1;
  tas[0] = 0; ajoutee[0] = depart; parent[depart] = -1; vue[depart] = passe;
  const marche = cb.carte.marche, occ = cb.occupe, D = arrivee * N;
  while (nb > 0) {
    const c = ajoutee[tas[0] & 2047];
    if (c === arrivee) { // arrivée entièrement entourée : le serveur s'arrête sans l'ajouter
      let ha = 0;
      for (let d = 0; d < 4; d++) { const v = VOISIN[c * 4 + d]; if (v >= 0 && occ[v]) ha++; }
      if (ha < 4) dernier = c;
      break;
    }
    if (--nb > 0) { tas[0] = tas[nb]; descendre(0, nb); }
    dernier = c;
    for (let d = 0; d < 4; d++) {
      const n = c + PAS[d];
      if (n < 0 || n >= N || vue[n] === passe || (n !== arrivee && (!marche[n] || occ[n]))) continue;
      const k = DIST[D + n] << 20 | (n & masque) << 11 | ordre;
      ajoutee[ordre++] = n; vue[n] = passe; parent[n] = c;
      let i = nb++;
      if (nb > seuil) { // le HashMap double sa taille : les rangs changent
        tas[i] = k; masque = masque * 2 + 1; seuil *= 2;
        for (let j = 0; j < nb; j++) tas[j] = (tas[j] & ~(511 << 11)) | (ajoutee[tas[j] & 2047] & masque) << 11;
        for (let j = (nb >> 1) - 1; j >= 0; j--) descendre(j, nb);
      } else {
        for (let p; i > 0 && tas[p = (i - 1) >> 1] > k; i = p) tas[i] = tas[p];
        tas[i] = k;
      }
    }
  }
  const r = [];
  for (let c = dernier; c >= 0 && c !== depart; c = parent[c]) r.push(c);
  return r.reverse();
}
// Les derniers chemins calculés restent valables tant que personne n'a bougé (cb.version). Ne pas modifier le tableau rendu.
const MEMO = 16, mVersion = new Float64Array(MEMO).fill(-1), mCle = new Int32Array(MEMO), mChemin = new Array(MEMO).fill(null);
let mSuivant = 0;
function chemin(cb, depart, arrivee) {
  const cle = depart * N + arrivee, v = cb.version;
  for (let i = 0; i < MEMO; i++) if (mCle[i] === cle && mVersion[i] === v) return mChemin[i];
  const r = calculerChemin(cb, depart, arrivee);
  mCle[mSuivant] = cle; mVersion[mSuivant] = v; mChemin[mSuivant] = r; mSuivant = (mSuivant + 1) % MEMO;
  return r;
}

const ennemis = (cb, f) => cb.tous.filter(x => x.equipe !== f.equipe && !x.mort);
const amis = (cb, f) => cb.tous.filter(x => x.equipe === f.equipe && !x.mort && !x.cache());
const colle = (a, b) => { const d = Math.abs(a - b); return d === 14 || d === 15; };

function caseEnLigne(cb, f, s, depart, arrivee) { // Function.getCellToBeInTheSameLine
  const parTaille = new Map();
  for (let d = 0; d < 4; d++) {
    const cases = [];
    let id = depart + PAS[d];
    for (let i = 0; i < s.max; i++) {
      if (id < 0 || id >= N) break;
      if (!cb.occupe[id] && cb.carte.marche[id] && id !== arrivee) {
        const dir = DIR[id * N + arrivee];
        cases.push(id);
        if (dir >= 0 && DIST[id * N + arrivee] <= s.max) {
          if (s.ldv && !cb.vueLibre(id, arrivee)) { cases.pop(); break; }
          parTaille.set(cases.length, cases);
          break;
        }
        id += PAS[d];
      }
    }
  }
  let taille = 99, choix = -1;
  for (const [n, c] of [...parTaille].sort((a, b) => a[0] - b[0])) if (n < taille) { taille = n; choix = c[c.length - 1]; }
  return choix;
}

// Function.moveToAttack : `faire` à faux répond seulement « est-ce utile de bouger ? ».
function allerAttaquer(cb, f, vers, s, faire) {
  if (cb.pm <= 0) return false;
  const ici = f.case;
  if (s && cb.peutLancer(f, s, ici, vers)) return false;
  if (s && !cb.pourraitLancer(f, s, vers)) return false;
  if (colle(ici, vers)) return false;
  let but = vers;
  if (s && s.min > 1 && distanceDroite(ici, vers) < s.min) {
    let temp = ici, dist = distanceDroite(ici, vers), n = 0;
    do {
      for (let d = 0; d < 4; d++) {
        const c = VOISIN[temp * 4 + d]; if (c < 0) continue;
        const t = distanceDroite(c, vers);
        if (t > dist && cb.peutLancer(f, s, c, vers)) { temp = c; dist = t; break; }
      }
      n++;
    } while (dist < s.min && n < 30);
    if (temp !== ici && cb.peutLancer(f, s, temp, vers)) {
      const c = chemin(cb, ici, temp);
      for (let i = 0, p = ici; i < c.length; p = c[i++]) if (DIR[p * N + c[i]] < 0) return false;
      const pas = cb.trajet(f, c);
      if (pas <= 0 || pas > cb.pm) return false;
      return faire ? cb.marcher(f, c) : true;
    }
  }
  if (s && s.ligne && (ici === vers || (DIR[ici * N + vers] >= 0 && DIST[ici * N + vers] <= s.max))) {
    const c = caseEnLigne(cb, f, s, ici, vers);
    if (c !== -1) but = c;
  }
  const route = chemin(cb, ici, but);
  if (!route.length) return false;
  let arret = -1, avant = -1, n = 0;
  for (const c of route) {
    if (++n > cb.pm) { arret = avant; break; }
    if (s && cb.peutLancer(f, s, c, but)) { arret = c; break; }
    avant = c;
  }
  if (!faire) return arret !== -1;
  const pas = [];
  for (let a = 0; a < cb.pm && a < route.length; a++) { pas.push(route[a]); if (route[a] === arret) break; }
  return cb.marcher(f, pas);
}
// PathFinding.getDistanceBetweenTwoCase : nombre de pas en ligne droite ; pas en ligne, le serveur compte 0.
const distanceDroite = (a, b) => a === b ? 0 : DIR[a * N + b] >= 0 ? DIST[a * N + b] : 0;

const INTERDITS_COTES = (de, vers) => {
  if ((de - 15) % 29 === 0 && de >= 15 && de <= 450 && (vers === de + 14 || vers === de - 15)) return true;
  if ((de - 28) % 29 === 0 && de >= 28 && de <= 463 && (vers === de + 15 || vers === de - 14)) return true;
  if (de >= 451 && de <= 462 && (vers === de + 15 || vers === de + 14)) return true;
  return de >= 16 && de <= 27 && (vers === de - 15 || vers === de - 14);
};
function fuir(cb, f) { // Function.moveFarIfPossible
  const cases = [], dist = [];
  for (const x of [...cb.tous].filter(x => !x.mort && x.equipe !== f.equipe)) if (!cases.includes(x.case)) { cases.push(x.case); }
  // le serveur range les distances en les relisant dans l'ordre : la plus proche d'abord, sans doublon de case
  const reste = cases.slice(), rangees = [];
  while (reste.length && rangees.length < 10) {
    let k = 0;
    for (let i = 1; i < reste.length; i++) if (DIST[f.case * N + reste[i]] < DIST[f.case * N + reste[k]]) k = i;
    rangees.push(reste[k]); dist.push(DIST[f.case * N + reste[k]]); reste.splice(k, 1);
  }
  let depart = f.case, dest = f.case;
  const vues = new Set([depart]), PM = cb.pm;
  for (let i = 0; i <= PM; i++) {
    if (dest > 0) depart = dest;
    let mieux = 0;
    for (const pas of [15, 14, -15, -14]) {
      const c = depart + pas;
      if (c < 15 || c > 463) continue;
      let infl = 0;
      for (let a = 0; a < rangees.length && dist[a] !== 0; a++) if (DIST[c * N + rangees[a]] > dist[a]) infl++;
      if (infl > mieux && !INTERDITS_COTES(dest, c) && cb.carte.nue[c] && !cb.occupe[c] && !vues.has(c)) { mieux = infl; dest = c; }
    }
    vues.add(dest);
  }
  if (dest < 15 || dest > 463 || dest === f.case || !cb.carte.nue[dest] || f.stat(128) <= 0) return;
  cb.marcher(f, chemin(cb, f.case, dest).slice(0, Math.max(0, cb.pm)));
}

// ---------- cibles invisibles (FighterCase.getFighterCell) : le monstre vise une case au hasard autour ----------
const VIDE = { sorts: null };
function caseDevinee(cb, x) {
  const t = x.c;
  if (x.trouve || !t.cache()) return t.case;
  const une = t.stat(128) === 1, cases = [], libre = c => !cb.occupe[c] && cb.carte.arret[c] && !cb.pieges.some(p => p.case === c);
  for (let d = 0; d < 4; d++) { const c = VOISIN[t.case * 4 + d]; if (une || (c >= 0 && libre(c))) cases.push(c); }
  if (!une) for (let d = 0; d < 4; d++) { const c = VOISIN[t.case * 4 + d]; if (c >= 0) for (let e = 0; e < 4; e++) { const n = VOISIN[c * 4 + e]; if (n >= 0 && libre(n)) cases.push(n); } }
  if (!cases.length) return t.case;
  if (cases.length === 1) throw VIDE; // le serveur demande un nombre au hasard sous 0 : son IA s'arrête là pour ce tour
  const c = cases[cb.hasard.sous(cases.length - 1)];
  if (c < 0) return t.case;
  if (c === t.case) x.trouve = true;
  return c;
}
function enLigneLibre(cb, de, vers, max) { // PathFinding.casesAreInSameLine : la case de départ compte comme prise, donc seule la case voisine passe
  const d = DIR[de * N + vers];
  if (d < 0) return false;
  for (let c = de, a = 0; a < max; a++) {
    const n = VOISIN[c * 4 + d];
    if (n === vers) return true;
    if (n < 0 || !cb.carte.nue[c] || cb.occupe[c]) return false;
    c = n;
  }
  return false;
}
function agirCache(cb, f, sorts, cibles, approcher) { // AttackFighterMind, tirages au hasard compris
  const cas = cibles.map(c => { const x = { c, l: [], d: 0, trouve: false }, v = caseDevinee(cb, x), n = chemin(cb, f.case, v).length;
    for (const s of sorts) if (!(s.attire && n - 1 <= cb.pm) && cb.pourraitLancer(f, s, c.case)) x.l.push(s); // il n'attire que ceux qu'il ne peut pas rejoindre
    x.d = n + (c.cache() ? c.stat(128) : 0); return x; });
  cas.sort((a, b) => a.d - b.d);
  let r = null, attirer = null;
  for (const x of cas) { const v = caseDevinee(cb, x);
    for (const s of x.l) if (s.attire) { if (enLigneLibre(cb, f.case, v, s.max)) attirer = { s, case: v }; } else if (!r) { if (s.max === 0 && DIST[f.case * N + v] === 1 && cb.peutLancer(f, s, f.case)) r = { s, case: f.case }; else if (cb.peutLancer(f, s, v)) r = { s, case: v }; } }
  if (attirer) return attirer; // le dernier trouvé passe devant tout le reste
  if (r) return r;
  for (const x of cas) { const v = caseDevinee(cb, x); for (const s of x.l) if (!r && cb.pourraitLancer(f, s, v) && allerAttaquer(cb, f, v, s, false)) r = { aller: true, s, case: v }; }
  return approcher ? r : null;
}

// InvocationFighterMind : une case au hasard autour de chaque ennemi visible (ou autour de soi pour un sort de contact).
const TOURS = [2, 1, 0, 3]; // ordre de départ du mélange : f, d, b, h
function caseAutour(cb, cellule) { // PathFinding.getAvailableCellArround ; rend la case 0 si rien n'est libre
  const t = TOURS.slice();
  for (let i = 3; i > 0; i--) { const k = cb.hasard.sous(i + 1), a = t[k]; t[k] = t[i]; t[i] = a; }
  for (const d of t) { const c = VOISIN[cellule * 4 + d]; if (c >= 0 && !cb.occupe[c] && cb.carte.nue[c]) return c; }
  return 0;
}
function appeler(cb, f) {
  if (f.nbInvoc >= f.stat(182)) return null;
  const cas = [];
  for (const c of ennemis(cb, f)) if (!c.cache()) cas.push({ c, l: f.mob.appels.filter(s => cb.pourraitLancer(f, s, c.case)), d: chemin(cb, f.case, c.case).length });
  cas.sort((a, b) => a.d - b.d);
  const libre = k => !cb.occupe[k] && cb.carte.nue[k];
  let pres = null, loin = null;
  for (const { c, l } of cas) for (const s of l) {
    const k = caseAutour(cb, s.max <= 1 ? f.case : c.case);
    if (!libre(k) || !cb.peutLancer(f, s, k)) continue;
    if (s.max <= 1) pres = { s, case: k }; else if (!loin) loin = { s, case: k };
  }
  if (pres || loin) return pres || loin;
  let aller = null;
  for (const { c, l } of cas) for (const s of l) {
    const k = caseAutour(cb, c.case);
    if (libre(k) && cb.pourraitLancer(f, s, k) && allerAttaquer(cb, f, k, s, false) && !aller) aller = { aller: true, s, case: k };
  }
  return aller;
}

// Un « esprit » : la première action possible (attaquer tout de suite, sinon s'approcher pour attaquer).
function agir(cb, f, sorts, cibles, genre, approcher) {
  if (!cibles.length) return null;
  if (sorts.attire === undefined) sorts.attire = sorts.some(s => s.attire);
  if (genre === 'attaque' && (sorts.attire || cibles.some(c => c.cache()))) return agirCache(cb, f, sorts, cibles, approcher);
  if (sorts.paMin === undefined) sorts.paMin = sorts.reduce((m, s) => Math.min(m, s.pa), 1e9);
  if (cb.pa < sorts.paMin) return null; // aucun sort payable (vrai aussi pour une liste vide)
  const cas = [];
  for (const c of cibles) {
    if (genre === 'soin' && Math.trunc(c.vie() * 100 / c.vieMax()) >= 100) continue;
    let l = null;
    for (const s of sorts) if (cb.pourraitLancer(f, s, c.case)) { if (l) l.push(s); else l = [s]; }
    if (l) cas.push({ c, l, d: -1, a: null });
  }
  if (!cas.length) return null;
  if (genre !== 'attaque') { // sorts sur soi-même en premier (le dernier trouvé passe devant)
    let soi = null;
    for (const { c, l } of cas) for (const s of l) if (s.max === 0 && c === f && cb.peutLancer(f, s, f.case)) soi = { s, case: f.case };
    if (soi) return soi;
  }
  // les cibles sont prises par longueur de chemin ; on ne calcule les chemins que s'il faut départager
  const ranger = l => { if (l.length > 1) { for (const x of l) x.d = chemin(cb, f.case, x.c.case).length; l.sort((a, b) => a.d - b.d); } return l; };
  const possibles = [];
  for (const x of cas) {
    const c = x.c;
    for (const s of x.l) {
      if (genre === 'attaque' && s.max === 0 && DIST[f.case * N + c.case] === 1 && cb.peutLancer(f, s, f.case)) x.a = { s, case: f.case };
      else if ((genre === 'attaque' || s.max !== 0 || c !== f) && cb.peutLancer(f, s, c.case)) x.a = { s, case: c.case };
      if (x.a) { possibles.push(x); break; }
    }
  }
  if (possibles.length) return ranger(possibles)[0].a;
  if (!approcher || cb.pm <= 0) return null;
  for (const { c, l } of ranger(cas)) for (const s of l) if (allerAttaquer(cb, f, c.case, s, false)) return { aller: true, s, case: c.case };
  return null;
}

function plusProche(cb, f) { // Function.getNearestEnnemy
  let r = null, m = 1000;
  for (const x of cb.tous) if (x.equipe !== f.equipe && !x.mort && !x.cache()) { const d = DIST[f.case * N + x.case]; if (d < m) { m = d; r = x; } }
  return r;
}

// Le double du Sram (Blocker.java) : il va au contact du plus proche et ne fait rien d'autre.
function jouerDouble(cb, f) {
  const x = plusProche(cb, f);
  if (!x || cb.pm <= 0 || colle(f.case, x.case)) return;
  cb.marcher(f, chemin(cb, f.case, x.case).slice(0, cb.pm));
}
// Lapino, La Gonflable et le Sac Animé (Lapino.java) : va près de l'ami le plus proche, l'aide, le soigne, puis s'éloigne des ennemis.
const centieme = c => ent(c.vie() * 100 / c.vieMax());
function soigner(cb, f, s, soi) { // Function.HealIfPossible(…, 95) avec un seul sort de soin : le premier ami blessé à portée
  for (const c of soi ? [f] : cb.tous) if ((soi || c !== f) && !c.mort && c.equipe === f.equipe && centieme(c) < 95 && cb.peutLancer(f, s, c.case)) return cb.lancer(f, s, c.case) === 0;
  return false;
}
function jouerSac(cb, f) {
  const soin = f.mob.soins.find(s => s.effets.every(e => e.id === 108));
  let bloque = false, n = 0; // un sort refusé « occupe » 0,6 s : le suivant est refusé aussi, sauf s'il a bougé entre-temps (curAction)
  const tenter = (s, c) => { if (bloque) return false; const ok = cb.lancer(f, s, c); bloque = ok !== 0; return ok === 0; };
  for (let compte = 4, etape = 0; compte > 0 && !cb.fini && !f.mort; compte--, etape++) {
    let ami = null, m = 1000;
    for (const x of cb.tous) if (x !== f && x.equipe === f.equipe && !x.mort && !x.invocateur) { const d = DIST[f.case * N + x.case]; if (d < m) { m = d; ami = x; } }
    if (!ami) { fuir(cb, f); continue; }
    const s = f.mob.aides[0];
    if (etape === 0 && s && cb.pourraitLancer(f, s, ami.case)) { if (allerAttaquer(cb, f, ami.case, s, true)) { compte = 4; etape = -1; bloque = false; } else tenter(s, ami.case); }
    else if ((etape === 1 || etape === 2) && soin) {
      n = cb.departs;
      if (soin.max === 0 && tenter(soin, f.case)) { compte = 4; etape = 0; }
      else if (allerAttaquer(cb, f, ami.case, soin, true)) { compte = 3; etape = 0; bloque = false; }
      else {
        if (n !== cb.departs) bloque = false;
        if (!bloque && soigner(cb, f, soin, false)) { compte = 3; etape = 0; }
        else if (!bloque && soigner(cb, f, soin, true)) return;
      }
    } else if (etape === 3) fuir(cb, f);
  }
}
// Joue le tour de tout combattant que le serveur pilote : monstre, invocation ou double.
function jouerMonstre(cb, f) {
  if (f.clone) return jouerDouble(cb, f);
  if (f.mob.ia === 102) return jouerSac(cb, f);
  try { jouerIA(cb, f); } catch (e) { if (e !== VIDE) throw e; }
}
function voisinAFrapper(cb, f, sansAmis) { // RandomAttackFighterMind : le plus proche, ami ou ennemi, s'il est juste à côté
  const cas = [...amis(cb, f), ...ennemis(cb, f)].map(c => ({ c, d: c === f ? 0 : chemin(cb, f.case, c.case).length })).sort((a, b) => a.d - b.d);
  for (const { c } of cas) if (!(sansAmis && c.equipe === f.equipe) && DIST[f.case * N + c.case] === 1) for (const s of f.mob.attaques) if (cb.pourraitLancer(f, s, c.case) && cb.peutLancer(f, s, c.case)) return { s, case: c.case };
  return null;
}
function jouerIA(cb, f) {
  const g = f.mob, distance = g.ia === 3;
  if (g.ia === 0) return; // Blank.java (Poutch) : il passe son tour
  let etape = 0, compte = g.ia === 1 ? 4 : 7, dernier = null, sansAmis = false;
  const vivant = () => !cb.fini && !f.mort;
  for (let securite = 0; compte > 0 && vivant() && securite < 200; securite++) {
    if (cb.pa <= 0 && cb.pm <= 0) break;
    const essayer = (sorts, cibles, genre, approcher, e, c) => { // rend vrai si l'étape a agi
      const a = agir(cb, f, sorts, cibles, genre, approcher);
      if (!a) return;
      if (a.aller) { if (allerAttaquer(cb, f, a.case, a.s, true)) { etape = e; compte = c; } return; }
      if (cb.lancer(f, a.s, a.case) !== 0) return;
      const cible = cb.occupe[a.case];
      dernier = { s: a.s, cible };
      etape = e; compte = c;
    };
    if (dernier && dernier.cible) { // il relance le même sort sur la même cible tant qu'il peut
      etape--; compte++;
      if (cb.lancer(f, dernier.s, dernier.cible.case) !== 0) dernier = null;
    } else {
      dernier = null;
      if (g.ia === 1) { // IA1.java (Crocodaille) : aider, frapper un voisin, sinon s'approcher
        if (etape === 1 && cb.pa > 0) essayer(g.aides, amis(cb, f), 'aide', true, 0, 4);
        else if (etape === 2 && cb.pa > 0) { const a = voisinAFrapper(cb, f, sansAmis); if (a && cb.lancer(f, a.s, a.case) === 0) { const cible = cb.occupe[a.case]; if (!cible || cible.equipe === f.equipe) sansAmis = true; dernier = { s: a.s, cible }; etape = 1; compte = 3; } }
        else if (etape === 3) { const cible = plusProche(cb, f); if (cible) allerAttaquer(cb, f, cible.case, null, true); }
      } else switch (etape) {
        case 1: if (g.appels.length && cb.pa > 0) { const a = appeler(cb, f); if (a && (a.aller ? allerAttaquer(cb, f, a.case, a.s, true) : cb.lancer(f, a.s, a.case) === 0)) { etape = 0; compte = 7; } } break;
        case 2: if (cb.pa > 0) essayer(g.aides, amis(cb, f), 'aide', true, 1, 6); break;
        case 3: if (cb.pa > 0) essayer(g.attaques, ennemis(cb, f), 'attaque', false, 2, 5); break;
        case 4: if (cb.pa > 0) essayer(g.soins, amis(cb, f), 'soin', true, 3, 4); break;
        case 5: if (cb.pa > 0 || cb.pm > 0) essayer(g.attaques, ennemis(cb, f), 'attaque', true, 4, 3); break;
        case 6: {
          const cible = plusProche(cb, f);
          if (!cible) { if (distance) fuir(cb, f); break; }
          let gene = false, bloque = false; // un essai refusé « occupe » le monstre : les essais suivants du même instant sont refusés aussi (curAction)
          if (g.genes.length) for (const x of cb.tous) { if (x.equipe === f.equipe) continue; for (const s of g.genes) { // le serveur vise aussi la case des morts
            const n = cb.departs;
            if (allerAttaquer(cb, f, x.case, s, true)) { etape = 2; compte = 3; gene = true; break; }
            if (n !== cb.departs) bloque = false;
            if (!bloque) { if (cb.lancer(f, s, x.case) === 0) { etape = 0; compte = 5; gene = true; break; } bloque = true; }
          } if (gene) break; }
          if (gene || cb.pm <= 0) break;
          if (distance) { const pm = cb.pm; fuir(cb, f); if (pm !== cb.pm && cb.pm > 0) { etape = 5; compte = 2; } }
          else if (allerAttaquer(cb, f, cible.case, null, true) && cb.pm > 0) { etape = 5; compte = 2; }
          break;
        }
      }
    }
    etape++; compte--;
  }
}

module.exports = { jouerMonstre, chemin, allerAttaquer, plusProche };
