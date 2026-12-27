'use strict';
// Progression du Crâ : l'IA choisit sa voie, ses caractéristiques et ses sorts.
// Elle compare les options sur des combats SIMULÉS (vrais sorts et monstres du SQL d'origine, simulation simplifiée),
// puis corrige ses prévisions avec les vrais combats. Rien n'est jamais réinitialisé.

const VOIES = {
  intel: { stat: 15, nom: 'Intelligence' }, force: { stat: 10, nom: 'Force' },
  agi: { stat: 14, nom: 'Agilité' }, chance: { stat: 13, nom: 'Chance' },
};
const PARTS_VITA = [0, 0.25, 0.5];
const VITA = 11;
// effet de dégâts -> [voie, indice de résistance (neutre, terre, feu, eau, air)]
const ELEMENTS = { 91: ['chance', 3], 92: ['force', 1], 93: ['agi', 4], 94: ['intel', 2], 95: ['force', 0],
  96: ['chance', 3], 97: ['force', 1], 98: ['agi', 4], 99: ['intel', 2], 100: ['force', 0] };
// Paliers du Crâ (mêmes chiffres que le serveur) : points par +1 selon la valeur de base.
const PALIERS = { 10: [50, 150, 250, 350], 15: [50, 150, 250, 350], 14: [50, 100, 150, 200], 13: [20, 40, 60, 80] };
const CLASSES = require('./classes.js');
// Coût d'un point selon la classe (les paliers du Crâ sont ceux ci-dessus ; les autres classes viennent de classes.js).
const cout = (stat, valeur, classe = 9) => stat === VITA ? 1 : classe === 9 || !CLASSES.cout ? 1 + PALIERS[stat].filter(p => valeur >= p).length : CLASSES.cout(classe, stat, valeur);
// Sorts du Crâ et niveau auquel il les reçoit.
const SORTS_CRA = { 161: 1, 169: 1, 164: 1, 163: 3, 165: 6, 172: 9, 167: 13, 168: 17, 162: 21, 170: 26, 171: 31, 166: 36, 173: 42 };
// Sorts de n'importe quelle classe (classes.js), le Crâ par défaut.
const sortsDe = classe => (classe && CLASSES.SORTS[classe]) || SORTS_CRA;

// ---------- lecture du SQL (en lecture seule) ----------
const chaines = ligne => [...ligne.matchAll(/'((?:[^'\\]|\\.|'')*)'/g)].map(x => x[1]);

// Lit la liste d'effets d'un niveau de sort : « id;min;max;x;durée;x;jet|… »
function lireEffets(texte) {
  const r = { degats: [], recul: 0, retraitPA: 0, retraitPM: 0, retraitPO: 0, buffPO: null, buffDom: null, buffCC: null, renfort: 0, soin: 0 };
  for (const e of texte.split('|')) {
    const f = e.split(';'), id = +f[0], tours = +f[4] || 0;
    const jet = /^(\d+)d(\d+)\+(-?\d+)$/.exec(f[6] || '');
    const moy = jet && (+jet[2] || +jet[3]) ? +jet[3] + +jet[1] * (+jet[2] + 1) / 2 : (+f[2] > +f[1] ? (+f[1] + +f[2]) / 2 : +f[1] || 0);
    if (ELEMENTS[id]) r.degats.push({ effet: id, moy, fois: Math.max(1, tours), vol: id <= 95 });
    else if (id === 5) r.recul = +f[1] || 0;
    else if (id === 101 || id === 168) r.retraitPA = moy;
    else if (id === 77 || id === 127 || id === 169) r.retraitPM = moy;
    else if (id === 116 || id === 320) r.retraitPO = moy;
    else if (id === 117) r.buffPO = { valeur: moy, tours: tours || 1 };
    else if (id === 138) r.buffDom = { valeur: moy, tours: tours || 1 };
    else if (id === 115) r.buffCC = { valeur: moy, tours: tours || 1 };
    else if (id === 293) r.renfort = +f[3] || 0;
    else if (id === 108) r.soin = moy; // soins (sur un allié ou sur soi)
  }
  return r;
}

function niveauDeSort(texte) {
  const s = texte.split(',').map(x => x.trim());
  if (s.length < 20) return null;
  const effets = lireEffets(s[0]), critiques = lireEffets(s[1]);
  return { pa: +s[2] || 6, min: +s[3], max: +s[4], cc: +s[5] || 0, ligne: s[7] === 'true', ldv: s[8] === 'true', caseLibre: s[9] === 'true',
    poModif: s[10] === 'true', parTour: +s[12] || 0, parCible: +s[13] || 0, relance: +s[14] || 0,
    zone: /^(L[b-z]|C[b-z]|X[b-z]|T[b-z])/.test(s[15]), // autre chose qu'une seule case (« Pa »)
    zoneTexte: s[15] || 'Pa',
    niveauRequis: +s[s.length - 2] || 1, ...effets, degatsCC: critiques.degats };
}

// Un sort que l'IA sait utiliser : des dégâts ou un effet qu'elle comprend.
const utile = s => !!s && !s.caseLibre && !!(s.degats.length || s.retraitPA || s.retraitPM || s.retraitPO || s.buffPO || s.buffDom || s.buffCC || s.soin);
// Sort qu'on lance sur soi (bonus).
const surSoi = s => !s.degats.length && !s.soin && !!(s.buffPO || s.buffDom || s.buffCC) && s.min === 0;

function lireSorts(sql) {
  const sorts = new Map();
  for (const m of sql.matchAll(/^INSERT INTO `sorts` VALUES \((\d+), (.*)\);\r?$/gm)) {
    const c = chaines(m[2]); // nom, spriteInfos, lvl1..lvl6, cibles…
    sorts.set(+m[1], { nom: c[0].replace(/\\'/g, "'"), niveaux: c.slice(2, 8).map(niveauDeSort) });
  }
  return sorts;
}

// Monstres : un profil de combat par niveau.
function lireMonstres(sql, ids) {
  const monstres = [];
  for (const m of sql.matchAll(/^INSERT INTO `monsters` VALUES \((\d+), (.*)\);\r?$/gm)) {
    const id = +m[1];
    if (!ids.has(id)) continue;
    const c = chaines(m[2]); // nom, grades, couleurs, stats, statsInfos, sorts, pdvs, points…
    if (c.length < 8) continue;
    const grades = c[1].split('|'), stats = c[3].split('|'), sorts = c[5].split('|'), pdv = c[6].split('|'), points = c[7].split('|');
    const [dom, perdom] = c[4].split(';').map(Number);
    grades.forEach((g, i) => {
      const [niveau, res = ''] = g.split('@');
      const r = res.split(';').map(Number), s = (stats[i] || '').split(',').map(Number), [pa, pm] = (points[i] || '4;3').split(';').map(Number);
      monstres.push({ id, niveau: +niveau, pdv: +pdv[i] || 20, pa, pm, res: r.length > 4 ? r.slice(0, 5) : [0, 0, 0, 0, 0],
        stats: { force: s[0] || 0, intel: s[2] || 0, chance: s[3] || 0, agi: s[4] || 0 }, dom: dom || 0, perdom: perdom || 0,
        sorts: (sorts[i] || '').split(';').map(x => x.split('@').map(Number)).filter(x => x[0]) });
    });
  }
  return monstres;
}

// ---------- dégâts et valeur d'un sort ----------
function degats(sort, stats, res = null) {
  const somme = liste => liste.reduce((total, d) => {
    const [voie, r] = ELEMENTS[d.effet];
    const brut = d.moy * (100 + (stats[voie] || 0) + (stats.perdom || 0)) / 100 + (stats.dom || 0);
    return total + Math.max(0, brut * (1 - (res ? res[r] : 0) / 100)) * d.fois;
  }, 0);
  const p = sort.cc > 1 && sort.degatsCC && sort.degatsCC.length ? 1 / Math.max(2, sort.cc - (stats.cc || 0)) : 0; // coup critique
  return (1 - p) * somme(sort.degats) + (p ? p * somme(sort.degatsCC) : 0);
}

// Combien « vaut » ce lancer, en points de vie (infligés ou évités). La même règle sert en simulation et en jeu.
// c : { stats, res, pvCible, menace (dégâts du monstre par tour), paCible, pmCible, porteeCible, distance,
//       parTour (mes dégâts par tour), actifs (bonus déjà en cours), facteur (utilité constatée) }
const EFFET = 0.5; // gêner un monstre vaut moins que lui faire mal : il esquive souvent, et un monstre mort ne tape plus
function valeur(s, c) {
  const inflige = s.degats.length ? degats(s, c.stats, c.res) : 0;
  let v = Math.min(c.pvCible, inflige);
  if (s.degats.some(d => d.vol)) v += 0.25 * Math.min(c.pvCible, inflige); // vol de vie
  const survit = c.pvCible > inflige;
  // Tuer un monstre supprime aussi ses coups des tours suivants : on vise d'abord ce qui fait mal.
  if (!survit && inflige > 0 && c.restant > c.pvCible) v += 0.5 * (c.menace || 0);
  if (survit) {
    const atteindra = d => d - c.pmCible <= c.porteeCible;
    const deja = c.deja || {}; // un même retrait ne compte qu'une fois par cible et par tour
    if (s.retraitPA && !deja.pa && atteindra(c.distance)) v += EFFET * c.menace * Math.min(s.retraitPA * 0.5, c.paCible) / Math.max(1, c.paCible); // esquive ~1 sur 2
    const tenue = (s.retraitPM * 0.5) + s.recul;
    if (tenue && !deja.pm) v += EFFET * (atteindra(c.distance) && c.distance + s.recul - (c.pmCible - s.retraitPM * 0.5) > c.porteeCible ? c.menace * Math.min(1, tenue) : c.menace * 0.05 * tenue);
    if (s.retraitPO && !deja.po && c.porteeCible > 1) v += EFFET * c.menace * 0.3;
  }
  const dure = c.restant > c.parTour; // le combat dépasse ce tour : un bonus a le temps de servir
  if (s.buffDom && !c.actifs.dom && dure) v += c.parTour * s.buffDom.valeur / 100 * Math.min(s.buffDom.tours, 2);
  if (s.buffCC && !c.actifs.cc && dure) v += c.parTour * 0.005 * s.buffCC.valeur * Math.min(s.buffCC.tours, 2);
  if (s.buffPO && !c.actifs.po && dure && c.porteeCible > 1) v += c.menace * 0.05 * s.buffPO.valeur;
  if (s.renfort && dure) v += s.renfort * 0.5;
  return v * (c.facteur || 1);
}

// Le meilleur enchaînement pour les PA du tour (et non le meilleur sort isolé). Chaque option :
// { cle (sort), cible, pa, v (valeur), inflige, pv (de la cible), max (lancers restants), maxCible, effet (part de v due aux retraits) }.
// Rend { total, suite }, la suite la plus efficace d'abord.
function enchainer(options, pa) {
  const liste = options.filter(o => o.v > 0.05 && o.pa <= pa).sort((a, b) => b.v / b.pa - a.v / a.pa).slice(0, 10);
  let mieux = { total: 0, suite: [] };
  const lances = new Map(), subis = new Map();
  (function suivre(i, reste, total, suite) {
    if (total > mieux.total + 1e-9) mieux = { total, suite: [...suite] };
    if (suite.length >= 5) return;
    for (let j = i; j < liste.length; j++) {
      const o = liste[j], n = lances.get(o.cle) || 0, kc = o.cle + ':' + o.cible, nc = lances.get(kc) || 0, avant = subis.get(o.cible) || 0;
      if (o.pa > reste || n >= o.max || nc >= o.maxCible) continue;
      const utile_ = o.inflige > 0 ? Math.max(0, Math.min(o.pv - avant, o.inflige)) / Math.min(o.pv, o.inflige) : (nc ? 0 : 1);
      const gain = (o.v - o.effet) * utile_ + (nc || avant >= o.pv ? 0 : o.effet);
      if (gain <= 0.05) continue;
      lances.set(o.cle, n + 1); lances.set(kc, nc + 1); subis.set(o.cible, avant + o.inflige); suite.push(o);
      suivre(j, reste - o.pa, total + gain, suite);
      lances.set(o.cle, n); lances.set(kc, nc); subis.set(o.cible, avant); suite.pop();
    }
  })(0, pa, 0, []);
  return mieux;
}

// Profil d'attaque d'un monstre : dégâts par tour et portée.
function attaque(m, sortsMonstres) {
  let pa = m.pa, total = 0, portee = 1;
  const liste = m.sorts.map(([id, n]) => sortsMonstres.get(id)?.niveaux[n - 1]).filter(s => s && s.degats.length);
  for (const s of liste.sort((a, b) => degats(b, m.stats) / b.pa - degats(a, m.stats) / a.pa)) {
    let n = 0;
    while (pa >= s.pa && (!s.parTour || n < s.parTour) && (!s.parCible || n < s.parCible)) { pa -= s.pa; n++; total += degats(s, { ...m.stats, dom: m.dom, perdom: m.perdom }); portee = Math.max(portee, s.max); }
  }
  return { parTour: total, portee };
}

// ---------- simulation ----------
function hasard(graine) { // générateur reproductible : les options sont comparées sur les mêmes combats
  let a = graine >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Combat sur une seule dimension (la distance) : pas d'obstacles ni de tacle.
function simulerCombat(perso, groupe, sortsMonstres, alea) {
  const ennemis = groupe.map(m => ({ m, ...attaque(m, sortsMonstres), pv: m.pdv, d: 5 + Math.floor(alea() * 5), malusPA: 0, malusPM: 0, malusPO: 0, poison: 0, poisonTours: 0 }));
  let pv = perso.pvMax;
  const relances = new Map(), bonus = {}; // dom, cc, po : { valeur, tours }
  const parTourBase = Math.max(1, ...perso.sorts.filter(s => s.degats.length).map(s => degats(s, perso) * Math.floor(perso.pa / s.pa)));
  const porteeDe = s => s.max + (s.poModif ? perso.po + (bonus.po ? bonus.po.valeur : 0) : 0);
  for (let tour = 1; tour <= 25; tour++) {
    let pa = perso.pa, pm = perso.pm;
    for (const k of Object.keys(bonus)) if (--bonus[k].tours < 0) delete bonus[k];
    const fois = new Map(), alignes = new Set(perso.sorts.filter(s => s.ligne && s.min > 0 && alea() < 0.4).map(s => s.id)); // sorts en ligne : pas toujours possibles
    for (let essai = 0; essai < 8; essai++) {
      const vivants = ennemis.filter(e => e.pv > 0).sort((a, b) => a.pv - b.pv);
      if (!vivants.length) return { victoire: true, pv: pv / perso.pvMax, tours: tour };
      const stats = { ...perso, perdom: (perso.perdom || 0) + (bonus.dom ? bonus.dom.valeur : 0), cc: bonus.cc ? bonus.cc.valeur : 0 };
      const restant = vivants.reduce((n, e) => n + e.pv, 0);
      let choix = null;
      for (const s of perso.sorts) {
        if (s.pa > pa || (s.parTour && (fois.get(s.id) || 0) >= s.parTour) || (relances.get(s.id) || 0) > tour) continue;
        if (s.ligne && s.min > 0 && !alignes.has(s.id)) continue;
        for (const e of surSoi(s) ? vivants.slice(0, 1) : vivants) {
          const i = vivants.indexOf(e);
          if (!surSoi(s) && (e.d < s.min || e.d > porteeDe(s) || (s.parCible && (fois.get(s.id + ':' + i) || 0) >= s.parCible))) continue;
          const v = valeur(s, { deja: { pa: e.malusPA > 0, pm: e.malusPM > 0, po: e.malusPO > 0 }, stats, res: e.m.res, pvCible: e.pv, menace: e.parTour, paCible: e.m.pa, pmCible: e.m.pm, porteeCible: e.portee,
            distance: e.d, parTour: parTourBase, restant, actifs: bonus, facteur: s.facteur }) / s.pa;
          if (v > 0.05 && (!choix || v > choix.v)) choix = { s, e, i, v, stats };
        }
      }
      if (choix) {
        const { s, e, i } = choix;
        pa -= s.pa;
        fois.set(s.id, (fois.get(s.id) || 0) + 1); fois.set(s.id + ':' + i, (fois.get(s.id + ':' + i) || 0) + 1);
        if (s.relance) relances.set(s.id, tour + s.relance);
        for (const [cle, b] of [['dom', s.buffDom], ['cc', s.buffCC], ['po', s.buffPO]]) if (b) bonus[cle] = { valeur: b.valeur, tours: b.tours };
        if (surSoi(s)) continue;
        const frappes = [e, ...(s.zone ? vivants.filter(x => x !== e && Math.abs(x.d - e.d) <= 1 && alea() < 0.35) : [])];
        for (const x of frappes) {
          if (!s.degats.length) break;
          const tout = degats(s, choix.stats, x.m.res) * (0.9 + alea() * 0.2), dureeMax = Math.max(...s.degats.map(d => d.fois));
          if (dureeMax > 1) { x.poison = tout / dureeMax; x.poisonTours = dureeMax; } else x.pv -= tout;
          if (s.degats.some(d => d.vol)) pv = Math.min(perso.pvMax, pv + tout / 2);
        }
        if (s.retraitPA) e.malusPA = s.retraitPA * 0.5;
        if (s.retraitPM) e.malusPM = s.retraitPM * 0.5;
        if (s.retraitPO) e.malusPO = s.retraitPO;
        e.d += s.recul;
        continue;
      }
      if (!pm) break;
      const proche = vivants.reduce((a, b) => a.d < b.d ? a : b), but = Math.max(...perso.sorts.filter(s => s.degats.length).map(porteeDe), 1);
      if (proche.d <= but) break;
      const pas = Math.min(pm, proche.d - but);
      for (const e of vivants) e.d = Math.max(1, e.d - pas);
      pm -= pas;
    }
    // Recul avec les PM restants (la carte ne permet pas toujours de s'éloigner).
    if (pm && alea() < 0.7) for (const e of ennemis) e.d = Math.min(9, e.d + pm);
    for (const e of ennemis) {
      if (e.pv <= 0) continue;
      if (e.poisonTours > 0) { e.pv -= e.poison; e.poisonTours--; if (e.pv <= 0) continue; }
      const portee = e.portee > 1 ? Math.max(1, e.portee - e.malusPO) : 1;
      const pas = Math.min(Math.max(0, e.m.pm - e.malusPM), Math.max(0, e.d - portee));
      e.d -= pas;
      if (e.d <= portee) pv -= e.parTour * Math.max(0, e.m.pa - e.malusPA) / Math.max(1, e.m.pa) * (0.9 + alea() * 0.2);
      e.malusPA = e.malusPM = e.malusPO = 0;
      if (pv <= 0) return { victoire: false, pv: 0, tours: tour };
    }
    if (ennemis.every(e => e.pv <= 0)) return { victoire: true, pv: pv / perso.pvMax, tours: tour };
  }
  return { victoire: false, pv: pv / perso.pvMax, tours: 25 };
}

// Groupes d'Incarnam plausibles pour un niveau donné.
function groupesPour(monstres, niveau, n, graine) {
  const alea = hasard(graine);
  let choix = monstres.filter(m => m.niveau >= niveau - 3 && m.niveau <= niveau + 1);
  if (!choix.length) choix = [...monstres].sort((a, b) => Math.abs(a.niveau - niveau) - Math.abs(b.niveau - niveau)).slice(0, 10);
  const max = 1 + Math.floor(niveau / 3);
  return Array.from({ length: n }, () => Array.from({ length: 1 + Math.floor(alea() * Math.min(max, 4)) }, () => choix[Math.floor(alea() * choix.length)]));
}

function noter(perso, groupes, sortsMonstres, graine) {
  const alea = hasard(graine);
  let total = 0;
  for (const g of groupes) {
    const r = simulerCombat(perso, g, sortsMonstres, alea);
    total += r.victoire ? Math.max(0, 0.5 + 0.5 * r.pv - 0.02 * r.tours) : 0; // gagner, garder sa vie, vite
  }
  return total / groupes.length;
}

// ---------- personnage hypothétique ----------
const sortsUtilisables = (sorts, connus) => [...connus].map(([id, niv]) => {
  const s = sorts.get(id)?.niveaux[niv - 1];
  return utile(s) ? { id, ...s } : null;
}).filter(Boolean);

// Au niveau `niveau`, avec la répartition `plan` pour les points pas encore dépensés.
function projeter(etat, plan, niveau, sorts) {
  const h = Math.max(0, niveau - etat.niveau);
  const base = { ...etat.base };
  let capital = etat.capital + 5 * h, enVita = 0, total = 0, pvMax = etat.pvMax + 5 * h;
  const stat = VOIES[plan.voie].stat;
  while (capital > 0) {
    const vita = enVita < plan.vita * (total + 1);
    const c = vita ? 1 : cout(stat, base[plan.voie], etat.classe);
    if (c > capital) break;
    capital -= c; total += c;
    if (vita) { enVita += c; pvMax++; } else base[plan.voie]++;
  }
  const stats = {};
  for (const v of Object.keys(VOIES)) stats[v] = base[v] + (etat.bonus[v] || 0);
  const connus = new Map(etat.sorts);
  for (const [id, n] of Object.entries(sortsDe(etat.classe))) if (n <= niveau && sorts.has(+id) && !connus.has(+id)) connus.set(+id, 1);
  let points = etat.pointsSort + h;
  for (;;) { // montées de sorts hypothétiques : le plus de dégâts gagnés par point
    let mieux = null;
    for (const [id, niv] of connus) {
      const a = sorts.get(id)?.niveaux[niv - 1], b = sorts.get(id)?.niveaux[niv];
      if (niv >= 5 || !a || !b || !a.degats.length || !b.degats.length || b.niveauRequis > niveau || niv > points) continue;
      const gain = (degats(b, stats) / b.pa - degats(a, stats) / a.pa) / niv;
      if (gain > 0 && (!mieux || gain > mieux.gain)) mieux = { id, niv, gain };
    }
    if (!mieux) break;
    connus.set(mieux.id, mieux.niv + 1); points -= mieux.niv;
  }
  return { ...stats, pvMax, pa: etat.pa, pm: etat.pm, po: etat.po, dom: etat.dom, perdom: etat.perdom, connus, sorts: sortsUtilisables(sorts, connus) };
}

// ---------- le stratège ----------
function creerProgression(donnees, memoire, sauver = () => {}, options = {}) {
  const combats = options.combats || 120;
  const classe = options.classe || 9, SC = sortsDe(classe); // classe du personnage suivi par ce stratège
  const { sorts, monstres } = donnees;
  const calib = () => memoire.calibre && memoire.calibre.n >= 5 ? Math.min(1.5, Math.max(0.6, memoire.calibre.reel / memoire.calibre.prevu)) : 1;

  function evaluer(etat, plan) {
    let total = 0;
    for (const niveau of [etat.niveau + 3, etat.niveau + 10]) {
      const p = projeter(etat, plan, niveau, sorts);
      const k = plan.voie === memoire.voie ? calib() : 1; // ce que les vrais combats ont montré pour la voie jouée
      p.dom = 0; p.perdom = 0;
      for (const v of Object.keys(VOIES)) p[v] = Math.max(0, (100 + p[v]) * k - 100);
      total += noter(p, groupesPour(monstres, niveau, combats, niveau * 7 + 1), sorts, niveau);
    }
    return total / 2;
  }

  // Choisit (ou révise) la voie et la part de vitalité.
  function decider(etat, pvPerdus = null) {
    const plans = [];
    for (const voie of Object.keys(VOIES)) for (const vita of PARTS_VITA) plans.push({ voie, vita, note: evaluer(etat, { voie, vita }) });
    plans.sort((a, b) => b.note - a.note);
    let choisi = plans[0];
    const investi = memoire.investi || 0;
    if (memoire.voie) {
      const actuel = plans.filter(p => p.voie === memoire.voie)[0];
      // Les points ne se reprennent pas : on ne change de voie que tôt et pour un net avantage.
      if (choisi.voie !== memoire.voie && !(investi <= 15 && choisi.note > actuel.note * 1.2)) choisi = actuel;
    }
    if (pvPerdus !== null && pvPerdus > 0.45) choisi = { ...choisi, vita: Math.min(0.5, choisi.vita + 0.25) };
    const autre = plans.find(p => p.voie !== choisi.voie);
    const pct = x => Math.round(100 * x);
    Object.assign(memoire, { voie: choisi.voie, vita: choisi.vita, niveauDecision: etat.niveau,
      raison: `${VOIES[choisi.voie].nom} : ${pct(choisi.note)}/100 dans ses combats simulés, contre ${pct(autre.note)} pour ${VOIES[autre.voie].nom}`
        + (choisi.vita ? `, avec ${pct(choisi.vita)} % des points en vitalité` : '')
        + (pvPerdus !== null && pvPerdus > 0.45 ? ' (renforcée car elle perd beaucoup de vie)' : '') + '.' });
    sauver();
    return choisi;
  }

  let rienAFaire = null; // évite de resimuler à chaque instant
  // La prochaine dépense prudente : { paquet, quoi } ou null.
  function prochaine(etat, pvPerdus = null) {
    if (etat.capital <= 0 && etat.pointsSort <= 0) return null;
    if (!memoire.voie || memoire.niveauDecision !== etat.niveau) decider(etat, pvPerdus);
    if (etat.capital > 0) {
      const stat = VOIES[memoire.voie].stat, c = cout(stat, etat.base[memoire.voie], classe);
      const vita = (memoire.enVita || 0) < memoire.vita * ((memoire.investi || 0) + 1);
      if (vita) return { paquet: 'AB' + VITA, quoi: 'vitalite', cout: 1 };
      if (c <= etat.capital) return { paquet: 'AB' + stat, quoi: memoire.voie, cout: c };
    }
    // Sorts : la montée qui aide le plus les combats simulés.
    const situation = [etat.niveau, etat.pointsSort, memoire.voie, ...etat.sorts].join();
    if (etat.pointsSort <= 0 || situation === rienAFaire) return null;
    const simuler = connus => {
      const p = { ...projeter({ ...etat, capital: 0, pointsSort: 0, sorts: connus }, memoire, etat.niveau, sorts) };
      p.connus = connus; p.sorts = sortsUtilisables(sorts, connus);
      p.sorts = p.sorts.map(s => ({ ...s, facteur: facteur(s.id) }));
      let t = 0;
      for (const niveau of [etat.niveau, etat.niveau + 4]) t += noter(p, groupesPour(monstres, niveau, combats * 2, niveau * 13), sorts, niveau);
      return t / 2;
    };
    const avant = simuler(etat.sorts);
    let mieux = null;
    for (const [id, niv] of etat.sorts) {
      const b = sorts.get(id)?.niveaux[niv];
      if (niv >= 5 || !utile(b) || !SC[id] || b.niveauRequis > etat.niveau || niv > etat.pointsSort) continue;
      const gain = (simuler(new Map(etat.sorts).set(id, niv + 1)) - avant) / niv * facteur(id);
      // Des points gardés ne servent à rien : on prend toujours la meilleure montée payable,
      // départagée par ce que le sort gagne sur sa propre fiche quand la simulation ne voit pas de différence.
      const a = sorts.get(id).niveaux[niv - 1], force = s => (degats(s, {}) + s.retraitPA * 4 + s.retraitPM * 4 + s.recul + (s.buffDom?.valeur || 0) / 10 + (s.buffPO?.valeur || 0) + (s.buffCC?.valeur || 0) + (s.soin || 0) + s.max * 0.2) / s.pa;
      const note = gain + 0.001 * Math.max(0, force(b) - force(a)) / niv;
      if (!mieux || note > mieux.note) mieux = { id, niv, note };
    }
    if (!mieux) { rienAFaire = situation; return null; } // rien de payable à ce niveau
    return { paquet: 'SB' + mieux.id, quoi: 'sort', sort: mieux.id, niveau: mieux.niv + 1, cout: mieux.niv };
  }

  // Le serveur a confirmé la dépense.
  function confirmer(d) {
    if (d.quoi === 'sort') {
      memoire.sortsMontes = memoire.sortsMontes || {};
      memoire.sortsMontes[d.sort] = d.niveau;
    } else {
      memoire.depenses = memoire.depenses || {};
      memoire.depenses[d.quoi] = (memoire.depenses[d.quoi] || 0) + d.cout;
      memoire.investi = (memoire.investi || 0) + d.cout;
      if (d.quoi === 'vitalite') memoire.enVita = (memoire.enVita || 0) + d.cout;
    }
    sauver();
  }

  // Dégâts réellement infligés contre dégâts prévus : corrige les prochaines prévisions.
  function calibrer(prevu, reel) {
    if (!(prevu > 0) || !(reel > 0)) return;
    const c = memoire.calibre = memoire.calibre || { n: 0, prevu: 0, reel: 0 };
    c.n++; c.prevu += prevu; c.reel += reel;
    if (c.n > 100) { c.n /= 2; c.prevu /= 2; c.reel /= 2; }
  }

  // ---------- quels sorts aident vraiment ? ----------
  // Un combat sur quatre, l'IA se prive d'un sort (à tour de rôle) ; on compare avec les combats où elle l'a lancé.
  const observation = id => { const u = memoire.utilite = memoire.utilite || {}; return u[id] = u[id] || { avec: 0, noteAvec: 0, sans: 0, noteSans: 0, lances: 0 }; };
  const ecart = id => {
    const u = memoire.utilite?.[id];
    return u && u.avec >= 5 && u.sans >= 5 ? u.noteAvec / u.avec - u.noteSans / u.sans : null;
  };
  const facteur = id => { const e = ecart(id); return e === null ? 1 : Math.min(1.2, Math.max(0.8, 1 + e)); }; // la mesure est bruitée : elle départage, sans écraser les dégâts

  // Un sort tout neuf est favorisé quelques lancers, pour voir ce qu'il vaut.
  const neuf = id => id !== 161 && SC[id] !== undefined && (memoire.utilite?.[id]?.lances || 0) < 5;

  // `garde` : ses sorts qui font le plus mal, dont elle ne se prive jamais.
  function essai(connus, garde = []) {
    const liste = [...(connus || [])].map(x => x[0]).filter(id => id !== 161 && SC[id] && !garde.includes(id)).sort((a, b) => observation(a).sans - observation(b).sans);
    memoire.combatsVus = (memoire.combatsVus || 0) + 1;
    return memoire.combatsVus % 4 === 0 && liste.length ? liste[0] : null;
  }

  function observer({ note, connus, lances, retire }) {
    for (const [id] of connus || []) {
      if (!SC[id]) continue;
      const u = observation(id), n = lances.get(id) || 0;
      u.lances += n;
      if (id === retire) { u.sans++; u.noteSans += note; } else if (n) { u.avec++; u.noteAvec += note; }
    }
    rienAFaire = null;
    sauver();
  }

  function utilite(id) {
    const u = memoire.utilite?.[id], e = ecart(id);
    if (e !== null) return `${e >= 0 ? '+' : ''}${Math.round(100 * e)} points quand elle le lance`;
    if (!u || !u.lances) return 'pas encore lancé';
    return `${u.lances} lancers, à l'étude`;
  }

  function resume(connus) {
    const d = memoire.depenses || {};
    return {
      voie: memoire.voie ? VOIES[memoire.voie].nom : null, raison: memoire.raison || null,
      depenses: Object.entries(d).map(([k, n]) => `${n} en ${k === 'vitalite' ? 'Vitalité' : VOIES[k].nom}`).join(', '),
      sorts: [...(connus || [])].map(([id, n]) => `${sorts.get(id)?.nom || id} niv. ${n} (${SC[id] ? utilite(id) : 'non géré'})`).join(' ; '),
    };
  }

  return { decider, prochaine, confirmer, calibrer, resume, essai, observer, facteur, neuf };
}

module.exports = { creerProgression, lireSorts, lireMonstres, degats, valeur, enchainer, attaque, utile, surSoi, simulerCombat, cout, projeter, VOIES, SORTS_CRA, sortsDe };
