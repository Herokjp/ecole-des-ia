'use strict';
// Le cerveau de combat : un petit réseau qui donne une note à chaque coup permis (sort, coup d'arme, déplacement, fin du tour,
// case de départ). Le perso joue le coup le mieux noté, puis recommence jusqu'à la fin de son tour.
// Le réseau ne reçoit que des FAITS qu'un joueur voit à l'écran (dégâts annoncés, distances, vie…), jamais un conseil.
const { N, VOISIN, DIST } = require('../moteur/geometrie.js');

const NB_G = 22, NB_P = 9, NB_S = 26, NB_T = 4, NB_ENTREES = NB_G + NB_P + NB_S + NB_T, CACHES = 14;
const P0 = NB_G, S0 = NB_G + NB_P, T0 = S0 + NB_S;
const NB_COMMUN = NB_ENTREES * CACHES + CACHES + NB_ENTREES; // la partie commune à toutes les classes : couche cachée, sortie, et un lien direct entrée -> note
// En plus, chaque classe a sa petite partie à elle : une correction des liens directs (sauf la situation, la même pour tous les coups d'un instant) et de la sortie.
// Neutre au départ (que des zéros) : tant qu'une classe n'a rien appris pour elle, elle joue exactement comme la partie commune.
const NB_CLASSES = 12, NB_PROPRE = NB_ENTREES - NB_G + CACHES, NB_POIDS = NB_COMMUN + NB_CLASSES * NB_PROPRE;
const debutPropre = c => NB_COMMUN + (c - 1) * NB_PROPRE; // où commence la partie de la classe c
const ELEMENTS = { 91: 2, 92: 1, 93: 4, 94: 3, 95: 0, 96: 2, 97: 1, 98: 4, 99: 3, 100: 0 }, CARAC = [118, 118, 123, 126, 119];
// bonus et malus : [famille (1 attaque, 2 défense), valeur qui compte pour 1]
const BONUS = { 78: [1, 2], 79: [2, 1], 105: [2, 10], 106: [2, 4], 107: [2, 10], 111: [1, 2], 112: [1, 10], 115: [1, 10], 117: [1, 3], 118: [1, 50], 119: [1, 50], 120: [1, 2], 123: [1, 50], 124: [2, 50], 125: [2, 50], 126: [1, 50],
  128: [1, 2], 138: [1, 50], 142: [1, 10], 150: [2, 2], 160: [2, 20], 161: [2, 20], 178: [2, 10], 182: [1, 2], 183: [2, 10], 184: [2, 10], 210: [2, 20], 211: [2, 20], 212: [2, 20], 213: [2, 20], 214: [2, 20], 265: [2, 10], 293: [1, 10], 765: [2, 1], 788: [1, 50] };
const MALUS = { 116: 3, 145: 10, 152: 50, 153: 50, 154: 50, 155: 50, 156: 50, 157: 50, 162: 20, 163: 20, 215: 20, 216: 20, 217: 20, 218: 20, 219: 20, 268: 50, 269: 50, 270: 50, 271: 50, 320: 3, 140: 1, 131: 2, 132: 1 };

const moyenne = j => !j ? 0 : j[1] === 0 && j[2] === 0 ? j[0] / 2 : j[0] * (j[1] + 1) / 2 + j[2];
// Ce que fait un sort, lu une fois pour toutes sur sa fiche.
function lire(s) {
  if (s.lu) return s.lu;
  const p = s.cc > 1 ? 1 / Math.max(2, s.cc) : 0, r = { degats: [], soins: [], bonus: [], malus: [], pa: 0, pm: 0, recul: 0, bouge: false, pose: false, zone: 0, ec: s.ec ? 1 / s.ec : 0, premier: null };
  const voir = (liste, part) => { for (const e of liste) {
    const q = part * (e.chance > 0 && e.chance < 100 ? e.chance / 100 : 1), m = moyenne(e.jet) || e.a0 || 0, z = e.zone && e.zone.forme !== 'P' ? e.zone.taille : 0;
    if (z > r.zone) r.zone = z;
    if (ELEMENTS[e.id] !== undefined) { r.degats.push({ e, el: ELEMENTS[e.id], m: q * m * Math.max(1, Math.min(3, e.tours)), vol: e.id <= 95 }); r.premier = r.premier || e; }
    else if (e.id === 89) { r.degats.push({ e, el: 0, m: q * m, vol: false }); r.premier = r.premier || e; }
    else if (e.id === 108) r.soins.push({ e, m: q * m });
    else if (e.id === 101 || e.id === 168 || e.id === 84) r.pa += q * m; else if (e.id === 127 || e.id === 169 || e.id === 77) r.pm += q * m;
    else if (e.id === 5) r.recul += q * e.a0; else if (e.id === 6) r.recul -= q * e.a0;
    else if (e.id === 4 || e.id === 8) r.bouge = true; else if (e.id === 180 || e.id === 181 || e.id === 400 || e.id === 401) r.pose = true;
    else if (BONUS[e.id]) r.bonus.push({ e, f: BONUS[e.id][0], m: q * Math.min(2, Math.max(0.2, Math.abs(m)) / BONUS[e.id][1]) });
    else if (MALUS[e.id]) r.malus.push({ e, m: q * Math.min(2, Math.max(0.2, Math.abs(m)) / MALUS[e.id]) });
    r.premier = r.premier || e;
  } };
  voir(s.effets, 1 - p); if (p) voir(s.effetsCC, p);
  return s.lu = r;
}
function lireArme(a) {
  if (a.lu) return a.lu;
  const r = { degats: [], soins: [], bonus: [], malus: [], pa: 0, pm: 0, recul: 0, bouge: false, pose: false, zone: 0, ec: a.ec ? 1 / a.ec : 0, premier: null };
  for (const [id, min, max] of a.effets) if (ELEMENTS[id] !== undefined) r.degats.push({ e: null, el: ELEMENTS[id], m: max > min ? (min + max) / 2 : min, vol: id <= 95 });
  return a.lu = r;
}
const POING = { pa: 4, min: 1, max: 1, cc: 50, ec: 50, effets: [[100, 1, 5]] };
// Le danger d'un monstre : seulement ce qu'on a VU son espèce faire depuis le début de ce combat (plus gros coup, plus longue portée).
const INCONNU = { d: 0, portee: 1 };
const menace = (cb, e) => (e.mob && cb.vus.get(e.mob.id)) || INCONNU;

const X = new Float32Array(NB_ENTREES), GLOBAL = new Float32Array(CACHES), vus = new Int16Array(N), tampon = new Int16Array(N), parent = new Int16Array(N), marque = new Int32Array(N); let sceau = 0;
const borne = (v, m) => v > m ? m : v < -m ? -m : v;

function creerPilote(W, options = {}) {
  let cb, f, D, ennemis, amis, vieMoi, mult, plus, g0; // l'instant en cours
  const parties = Array(NB_CLASSES + 1); let direct, sortie; // liens directs et sortie de sa classe : commun + propre
  function partie(c) { // calculée une fois par classe
    const S = NB_ENTREES * CACHES, DIR = S + CACHES, d = W.slice(DIR, DIR + NB_ENTREES), s = W.slice(S, S + CACHES);
    if (c) { const o = debutPropre(c); for (let j = NB_G; j < NB_ENTREES; j++) d[j] += W[o + j - NB_G]; for (let h = 0; h < CACHES; h++) s[h] += W[o + NB_ENTREES - NB_G + h]; }
    return parties[c] = [d, s];
  }
  const compte = options.compte || null;               // pour raconter comment il joue (facultatif)

  function regarder(C, F) { // lit la situation une fois par décision
    cb = C; f = F; ennemis = []; amis = [];
    for (const x of cb.tous) if (!x.mort) { if (x.equipe === f.equipe) amis.push(x); else if (!x.cache()) ennemis.push(x); }
    vieMoi = Math.max(1, f.vie());
    const p = f.stat(138), d = f.stat(121), phys = f.stat(142), m = f.stat(114);
    mult = CARAC.map(c => (100 + Math.max(0, f.stat(c)) + p + 100 * m) / 100); plus = [d + phys, d + phys, d, d, d];
    let pv = 0, proches = 0; for (const e of ennemis) { pv += e.vie(); if (DIST[f.case * N + e.case] === 1) proches++; }
    X.fill(0); X[0] = 1; X[1] = vieMoi / Math.max(1, f.vieMax()); X[2] = cb.pa / 10; X[3] = cb.pm / 6; X[4] = ennemis.length / 8; X[5] = (amis.length - 1) / 8; X[6] = borne(Math.log2(pv / vieMoi + 0.01) / 3, 2); X[7] = Math.min(1, cb.tour / 15); X[8] = f.niveau / 20; X[9] = proches / 4;
    const classe = f.classe >= 1 && f.classe <= NB_CLASSES ? f.classe : 0; if (classe) X[9 + classe] = 1; [direct, sortie] = parties[classe] || partie(classe);
    g0 = 0; for (let j = 0; j < NB_G; j++) if (X[j]) g0 += direct[j] * X[j];
    for (let h = 0; h < CACHES; h++) { let s = 0; const o = h * NB_ENTREES; for (let j = 0; j < NB_G; j++) if (X[j] !== 0) s += W[o + j] * X[j]; GLOBAL[h] = s; }
  }
  function noter() { // la note du coup décrit dans X
    let r = g0, n = 0;
    for (let j = NB_G; j < NB_ENTREES; j++) if (X[j] !== 0) { vus[n++] = j; r += direct[j] * X[j]; }
    for (let h = 0; h < CACHES; h++) { let s = GLOBAL[h]; const o = h * NB_ENTREES; for (let k = 0; k < n; k++) { const j = vus[k]; s += W[o + j] * X[j]; } r += sortie[h] * (s / (1 + Math.abs(s))); }
    return r;
  }
  const effacer = () => { for (let j = NB_G; j < NB_ENTREES; j++) X[j] = 0; };
  function degatsSur(L) { // dégâts moyens annoncés par la fiche du sort : les résistances d'un monstre ne se voient pas à l'écran
    let t = 0; for (const x of L.degats) { const v = x.e && x.e.id === 89 ? vieMoi * x.m / 100 : x.m * mult[x.el] + plus[x.el]; if (v > 0) t += v; } return t;
  }
  function decrirePlace(k, pas) { // ce que vaut une case : distances, dangers, cibles atteignables
    let pres = 20, somme = 0, contact = 0, danger = 0, mieux = 0, atteints = 0;
    for (const e of ennemis) {
      const d = DIST[k * N + e.case], m = menace(cb, e); if (d < pres) pres = d; somme += d; if (d === 1) contact++;
      if (d - Math.max(0, e.stat(128)) <= m.portee) danger += m.d;
    }
    const occ = cb.occupe[f.case], ici = f.case; cb.occupe[ici] = null;
    for (const e of ennemis) { let touche = false; const v = Math.max(1, e.vie());
      for (const s of f.sorts) { const L = lire(s); if (!L.degats.length || s.vide || s.pa > cb.pa) continue; const d = DIST[k * N + e.case]; if (d < s.min || d > s.max + 6 || !cb.peutLancer(f, s, e.case, k)) continue; touche = true; const u = degatsSur(L) * Math.max(1, Math.floor(cb.pa / Math.max(1, s.pa))) / v; if (u > mieux) mieux = u; }
      if (touche) atteints++; }
    cb.occupe[ici] = occ;
    let allie = 20; for (const a of amis) if (a !== f) { const d = DIST[k * N + a.case]; if (d < allie) allie = d; }
    X[P0] = pres / 10; X[P0 + 1] = ennemis.length ? somme / ennemis.length / 10 : 0; X[P0 + 2] = contact / 4; X[P0 + 3] = borne(danger / vieMoi, 2); X[P0 + 4] = Math.min(2, mieux); X[P0 + 5] = atteints / 4; X[P0 + 6] = amis.length > 1 ? allie / 10 : 0; X[P0 + 7] = pas / 6;
  }
  function decrireSort(s, L, cell, arme) { // ce que le coup ferait, d'après sa fiche
    let blesse = 0, tue = 0, brut = 0, ami = 0, touches = 0; const cible = cb.occupe[cell];
    let derniere = null, liste = null;
    for (const x of L.degats) { const e = x.e, l = arme ? (cible ? [cible] : []) : e === derniere ? liste : (derniere = e, liste = cb.cibles(f, e, cell));
      for (const c of l) { if (c.equipe !== f.equipe && c.cache()) continue; const v = e && e.id === 89 ? vieMoi * x.m / 100 : x.m * mult[x.el] + plus[x.el]; if (v <= 0) continue;
        if (c.equipe === f.equipe) ami += v / Math.max(1, c.vie()); else { brut += v; blesse += Math.min(1, v / Math.max(1, c.vie())); touches++; } } }
    if (cible && cible.equipe !== f.equipe && L.degats.length) tue = degatsSur(L) >= cible.vie() ? 1 : 0;
    X[S0] = Math.min(2, blesse); X[S0 + 1] = tue; X[S0 + 2] = Math.min(2, brut / 30); X[S0 + 3] = Math.min(2, ami); X[S0 + 19] = Math.min(1, touches / 4);
    let soin = 0, perdu = 0; const k = (100 + Math.max(0, f.stat(126))) / 100, b = f.stat(178) / 2;
    for (const x of L.soins) for (const c of cb.cibles(f, x.e, cell)) { const max = Math.max(1, c.vieMax()), v = Math.min(x.m * k + b, max - c.vie()) / max; if (c.equipe === f.equipe) { soin += v; perdu += Math.max(0, (x.m * k + b) / max - v); } else soin -= v; }
    X[S0 + 4] = borne(soin * 2, 2); X[S0 + 5] = Math.min(2, perdu);
    const sens = cible ? (cible.equipe !== f.equipe ? 1 : -1) : 0;
    X[S0 + 6] = sens * L.pa / 3; X[S0 + 7] = sens * L.pm / 3; X[S0 + 8] = sens * L.recul / 4;
    if (cible) { if (sens > 0) X[S0 + 9] = borne(menace(cb, cible).d / vieMoi, 2); X[S0 + 10] = cible.vie() / Math.max(1, cible.vieMax()); X[S0 + 11] = DIST[f.case * N + cell] / 10; if (cible === f) X[S0 + 12] = 1; else if (sens < 0) X[S0 + 13] = 1; }
    X[S0 + 14] = (s ? s.pa : arme.pa) / 6;
    for (const x of L.bonus) { let v = 0; for (const c of cb.cibles(f, x.e, cell)) v += c.equipe === f.equipe ? 1 : -1; if (v > 0) X[S0 + 14 + x.f] += x.m * v; else if (v < 0) X[S0 + 17] += x.m * -v; }
    for (const x of L.malus) for (const c of cb.cibles(f, x.e, cell)) X[S0 + 18] += c.equipe === f.equipe ? -x.m : x.m;
    for (let j = 15; j <= 18; j++) X[S0 + j] = borne(X[S0 + j], 2);
    if (L.pose) X[S0 + 20] = 1;
    if (s) { let n = 0; for (const l of f.lances) if (l.sort === s.id) n++; X[S0 + 21] = Math.min(1, n / 3); const c = cible || f; for (const q of c.buffs) if (q.sort.id === s.id) { X[S0 + 22] = 1; break; } }
    X[S0 + 23] = L.ec * 10; X[S0 + 24] = arme ? 1 : 0; X[S0 + 25] = s && s.relance ? 1 : 0;
  }
  // Cases où il peut aller avec ses PM : on s'arrête au contact d'un ennemi, comme sur le serveur.
  let nbCases = 0;
  function explorer() {
    const s = ++sceau, { marche } = cb.carte, occ = cb.occupe; nbCases = 0; tampon[nbCases++] = f.case; marque[f.case] = s; parent[f.case] = -1; let debut = 0;
    for (let p = 0; p < cb.pm; p++) { const fin = nbCases; for (; debut < fin; debut++) { const c = tampon[debut]; if (c !== f.case && cb.ennemiAuContact(f, c)) continue;
      for (let d = 0; d < 4; d++) { const n = VOISIN[c * 4 + d]; if (n < 0 || marque[n] === s || !marche[n] || occ[n]) continue; marque[n] = s; parent[n] = c; tampon[nbCases++] = n; } } }
  }
  const chemin = k => { const r = []; for (let c = k; c >= 0 && c !== f.case; c = parent[c]) r.push(c); return r.reverse(); };

  return {
    nom: 'école',
    placer(C, F, cases) {
      regarder(C, F); let choix = cases[0], note = -Infinity;
      for (const k of cases) { effacer(); X[T0 + 3] = 1; const pa = cb.pa; cb.pa = f.stat(111); decrirePlace(k, 0); cb.pa = pa; const n = noter(); if (n > note) { note = n; choix = k; } }
      return choix;
    },
    jouer(C, F) {
      const refus = new Set();
      for (let coup = 0; coup < 16 && !C.fini && !F.mort; coup++) {
        regarder(C, F); if (!ennemis.length && !amis.length) return;
        let note, quoi = 0, sort = null, ou = -1;
        // finir son tour ici
        effacer(); X[T0 + 2] = 1; decrirePlace(f.case, 0); note = noter();
        // se déplacer
        if (cb.pm > 0) {
          let risque = 0; for (const e of ennemis) if (DIST[f.case * N + e.case] === 1) risque = 1 - (1 - risque) * Math.max(0, Math.min(1, (cb.esquive(f, e) + 1) / 100));
          if (!refus.has('pas')) { explorer(); const saut = nbCases > 40 ? 2 : 1; for (let i = 1; i < nbCases; i += saut) { const k = tampon[i]; effacer(); X[T0 + 1] = 1; X[P0 + 8] = risque; let p = 0; for (let c = k; c !== f.case; c = parent[c]) p++; decrirePlace(k, p); const n = noter(); if (n > note) { note = n; quoi = 1; ou = k; } } }
        }
        // lancer un sort
        if (cb.pa > 0) for (const s of f.sorts) {
          if (s.pa > cb.pa || refus.has(s.id)) continue; const L = lire(s);
          const essayer = k => { if (!cb.peutViser(f, s, k)) return; effacer(); X[T0] = 1; decrireSort(s, L, k, null); if (L.bouge) decrirePlace(k, 0); const n = noter(); if (n > note) { note = n; quoi = 2; sort = s; ou = k; } };
          if (s.vide) { const max = cb.porteeMax(f, s), l = []; for (let k = 0; k < N; k++) { const d = DIST[f.case * N + k]; if (d >= s.min && d <= max && cb.carte.arret[k] && !cb.occupe[k]) l.push(k); } const saut = Math.max(1, Math.ceil(l.length / 12)); for (let i = (coup + f.id) % saut; i < l.length; i += saut) essayer(l[i]); continue; }
          if (s.max === 0) { essayer(f.case); continue; }
          for (const x of cb.tous) if (!x.mort && (x.equipe === f.equipe || !x.cache())) essayer(x.case);
          if (L.zone > 0) for (const e of ennemis) for (let d = 0; d < 4; d++) { const k = VOISIN[e.case * 4 + d]; if (k >= 0 && !cb.occupe[k]) essayer(k); }
        }
        // frapper avec son arme (ou ses poings)
        const A = f.arme || POING; if (A.pa <= cb.pa && !refus.has('arme')) for (const e of cb.tous) if (!e.mort && e !== f && !e.cache() && DIST[f.case * N + e.case] <= A.max && cb.peutFrapper(f, e.case)) { effacer(); X[T0] = 1; decrireSort(null, lireArme(A), e.case, A); const n = noter(); if (n > note) { note = n; quoi = 3; ou = e.case; } }
        if (quoi === 0) return;
        if (quoi === 1) { const de = f.case; if (compte) compte.pas++; cb.marcher(f, chemin(ou)); if (f.case === de) refus.add('pas'); }
        else { const r = quoi === 2 ? cb.lancer(f, sort, ou) : cb.frapper(f, ou); if (compte) { const id = quoi === 2 ? sort.id : 'arme'; compte.sorts[id] = (compte.sorts[id] || 0) + 1; compte.coups++; } if (r !== 10) { const c = f.coups || (f.coups = {}), id = quoi === 2 ? sort.id : f.arme ? 'arme' : 0; c[id] = (c[id] || 0) + 1; } /* pour la fiche des vainqueurs : ne sert jamais à jouer */ if (r === 5) return; if (r === 10) refus.add(quoi === 2 ? sort.id : 'arme'); }
      }
      if (compte && !F.mort && !C.fini) { let d = 20; for (const e of ennemis) if (!e.mort) d = Math.min(d, DIST[F.case * N + e.case]); if (d < 20) { compte.distance += d; compte.tours++; } }
    },
  };
}
const creerPoids = hasard => { const W = new Float32Array(NB_POIDS); for (let i = 0; i < NB_COMMUN; i++) W[i] = (hasard.reel() - 0.5) * (i >= NB_ENTREES * CACHES ? 0.2 : 0.8); return W; };
// Un cerveau d'avant les parties par classe : on les ajoute, neutres. Les autres formes sont rendues telles quelles.
const agrandir = W => { if (W.length !== NB_COMMUN) return W; const r = new Float32Array(NB_POIDS); r.set(W); return r; };
module.exports = { creerPilote, creerPoids, agrandir, debutPropre, NB_COMMUN, NB_PROPRE, NB_CLASSES, NB_POIDS, NB_ENTREES, CACHES, lire };
