'use strict';
// Ce qu'un combat gagné contre des monstres rapporte : expérience, kamas, objets.
// Sources : dynamic/FormuleOfficiel.getXp, fight/Fight.getGE (butin), common/Formulas.getKamasWin, database/data/game/DropData.
const { conditionOk } = require('./personnage.js');
const ent = Math.trunc;

// Taux de installation/game/game.config.modele : tout est à 1. Les modules personnels du jeu d'origine (module/…) sont coupés ici :
// xpPalier = son module « xppalier » (XP x4 jusqu'au niveau 59, x3 jusqu'à 119, x2 jusqu'à 189), sansSeuil = son module « drops ».
const REGLAGES = { xp: 1, drop: 1, seuil: 1, kamas: 1, xpPalier: false, sansSeuil: false, abonne: false };
// Lit un game.config.properties (ou .modele). `modules` : suivre aussi les modules, actifs quand la ligne manque (module/Modules.java).
function lireReglages(texte, modules = false) {
  const v = new Map(texte.split(/\r?\n/).filter(l => l && !/^\s*[#!]/.test(l)).map(l => { const m = /^\s*([^\s=:]+)\s*[=:\s]\s*(.*?)\s*$/.exec(l); return m ? [m[1], m[2]] : [l, '']; }));
  const nb = (k, d) => { const n = parseFloat(v.get('system.server.game.rate.' + k)); return Number.isFinite(n) ? n : d; };
  const actif = k => modules && !/^(false|0|non|no|off)$/i.test(v.get('system.server.game.module.' + k) ?? 'true');
  return { ...REGLAGES, xp: nb('xp', 1), drop: nb('drop', 1), seuil: nb('dropThreshold', 1), kamas: nb('kamas', 1), xpPalier: actif('xppalier'), sansSeuil: actif('drops') };
}

const BONUS_GROUPE = [0.5, 0.5, 2.1, 3.2, 4.3, 5.4, 6.5, 7.8, 9];
// Niveaux des deux équipes -> ce qui est commun à tous les gagnants (Fight.getGE).
function bilan(niveaux, grades) {
  let gagnants = 0, perdants = 0, haut = 0, xp = 0, bonus = 0;
  for (const n of niveaux) { gagnants += n; if (n > haut) haut = n; }
  for (const g of grades) { perdants += g.niveau; xp += g.xp || 0; } // un monstre absent des données de combat ne rapporte rien
  for (const n of niveaux) if (n > ent(haut / 3)) bonus++;             // les tout petits niveaux ne comptent pas dans le bonus de groupe
  return { gagnants, perdants, xp, bonus: Math.min(8, bonus), nb: niveaux.length };
}
// FormuleOfficiel.getXp : l'expérience d'un joueur. `etoiles` et `defi` en % ; sans le module « etoiles », ils ne comptent que par centaines entières.
function xpCombat(b, niveau, sagesse, { etoiles = 0, defi = 0, reglages = REGLAGES } = {}) {
  const max = Math.max(b.gagnants, b.perdants), min = Math.min(b.gagnants, b.perdants);
  if (min <= 0) return 0;
  let rapport = b.perdants / b.gagnants, ecart = max / min;
  if (b.nb === 1) rapport = 0.6;
  else if (rapport <= 1.1 && rapport >= 0.9) rapport = 1;
  else { if (rapport > 1) rapport = 1 / rapport; if (rapport < 0.01) rapport = 0.01; }
  ecart = ecart < 3 ? 1 : 1 / ecart;                                     // trop d'écart entre les deux équipes : l'XP est divisée d'autant
  const sage = niveau * 0.5 + sagesse, taille = Math.min(8, b.nb);
  const total = ent((1 + sage / 100) * (1 + ent(defi / 100)) * (1 + ent(etoiles / 100)) * (BONUS_GROUPE[b.bonus] + rapport) * ecart * ent(b.xp / taille) * (niveau !== 199 ? reglages.xp : 1));
  return niveau !== 199 && reglages.abonne ? ent(total * 1.2) : total;
}
// Module du joueur (module/XpPalier.appliquer) : seulement si reglages.xpPalier. `seuils` : xp de début des niveaux 60, 120 et 190.
function xpPalier(exp, gain, seuils) {
  let total = 0, position = exp, reste = gain;
  for (let i = 0; i < seuils.length; i++) {
    if (position >= seuils[i]) continue;
    const facteur = 4 - i, place = seuils[i] - position;
    if (reste * facteur <= place) return total + Math.round(reste * facteur);
    total += place; position = seuils[i]; reste -= place / facteur;
  }
  return total + Math.round(reste);
}
// Formulas.getKamasWin, appelé à l'envers par Fight (min et max échangés) : entre min+2 et max. Chaque gagnant touche la somme entière.
function kamasGagnes(min, max, hasard, taux = 1) { return Math.round((ent(hasard.reel() * (min + 1 - max)) + max) * taux); }

// Bonus d'âge d'un groupe (MonsterGroup.addStarBonus) : +5 % à chaque sauvegarde du monde (20 min), 150 % au plus.
const etoiles = secondesDepuisApparition => Math.min(150, 5 * Math.floor(secondesDepuisApparition / 1200));

function kamasMonstre(M, g) {
  if (g.kamas) return g.kamas;
  const k = typeof M.kamas === 'function' ? M.kamas(g.id) : M.kamas?.[g.id] ?? M.monstre?.(g.id)?.kamas ?? M.monstres?.[g.id]?.kamas ?? M.monstres?.get?.(g.id)?.kamas;
  return k || AUCUN;
}
const AUCUN = [0, 0], RIEN = [];
function melanger(l, hasard) { for (let i = l.length - 1; i > 0; i--) { const j = hasard.sous(i + 1), t = l[i]; l[i] = l[j]; l[j] = t; } return l; }

/* Partage la récompense d'un combat gagné.
   persos : tous les membres de l'équipe, même morts pendant le combat (ils touchent leur part comme les autres).
   grades : tous les monstres vaincus. options : { carte, etoiles (%), defi:{xp, butin} (%), reglages }.
   Rend [{ xp, kamas, objets:[[id, n], …] }, …] dans l'ordre des persos ; rien n'est encore donné : voir donner(). */
function partager(M, persos, grades, hasard, options = {}) {
  const reglages = options.reglages || REGLAGES, stars = options.etoiles || 0, defi = options.defi || {};
  const b = bilan(persos.map(p => p.niveau), grades);
  const gains = persos.map(p => {
    let xp = xpCombat(b, p.niveau, p.total(124), { etoiles: stars, defi: defi.xp || 0, reglages });
    if (reglages.xpPalier) xp = xpPalier(p.xp, xp, [60, 120, 190].map(n => p._xpNiveau(n)));
    return { xp, kamas: 0, objets: [] };
  });
  // prospection de l'équipe, comparée au seuil de chaque butin
  const facteurDefi = 1 + Math.max(1, defi.butin || 0) / 100, facteurEtoiles = Math.max(1, 1 + stars / 100);
  let equipe = 0; for (const p of persos) equipe += p.prospection;
  equipe = ent(Math.max(0, equipe) * facteurDefi);
  let min = 0, max = 0; const butin = [];
  for (const g of grades) {
    const k = kamasMonstre(M, g); min += k[0]; max += k[1];
    for (const l of [M.butinsPartout || RIEN, M.butins(g.id) || RIEN]) for (const d of l) { // butins de tous les monstres, puis les siens
      if (d.action === 1) continue;                                      // viande : il faut le métier de chasseur
      const taux = d.taux[g.grade - 1];
      if (taux !== undefined && (reglages.sansSeuil || (d.seuil || 0) * reglages.seuil <= equipe)) butin.push({ d, taux });
    }
  }
  // chacun son tour, la meilleure prospection (sans la chance) d'abord ; chacun tente tous les butins
  const ordre = persos.map((p, i) => i).sort((x, y) => persos[y].total(176) - persos[x].total(176) || x - y);
  const carte = options.carte ?? persos[0]?.carte, etheres = grades.length > 1 && typeof M.armesEtherees === 'function';
  const uniques = new Set();
  for (const i of ordre) {
    const p = persos[i], g = gains[i], recus = new Map();
    g.kamas = kamasGagnes(min, max, hasard, reglages.kamas);
    const liste = butin.filter(x => !uniques.has(x));
    if (etheres && hasard.entre(0, 100) >= 98) { const o = M.armesEtherees(p.niveau); if (o) liste.push({ d: { objet: o, action: -1 }, taux: 5 }); }
    const prosp = Math.max(1, p.prospection / 100);
    for (const x of melanger(liste, hasard)) {
      const d = x.d, a = d.action ?? -1, chance = x.taux * prosp * facteurDefi * facteurEtoiles * reglages.drop;
      const jet = hasard.reel() * 100, quete = a === 4 && conditionOk(p, 'QE=' + d.condition);
      if (!(jet < chance || quete) || !M.objet(d.objet)) continue;
      let n = 1;
      if (a === 4 && !quete) continue;
      if ((a === 2 || a === 7) && !String(d.condition).split(',').includes(String(carte))) continue;                       // seulement sur certaines cartes
      if ((a === 5 && p.possede(d.objet)) || (a === 7 && p.possede(d.objet, 1, false))) continue;                          // un seul par personnage
      if (a === 6 && !p.possede(+d.condition, 1, false)) continue;                                                         // il faut porter un autre objet
      if (a === 3 && ['0', '1', '2', '3'].includes(String(d.condition))) continue;                                         // territoires alignés : aucun ici
      if (a === 8) { const [u, v] = String(d.condition).split(',').map(Number); n = hasard.entre(u, v); }
      recus.set(d.objet, (recus.get(d.objet) || 0) + n);
      if (a === -2) uniques.add(x);                                                                                        // un seul pour toute l'équipe
    }
    g.objets = [...recus];
  }
  return gains;
}
// Donne sa part à un personnage -> les évènements. Les objets arrivent dans le sac avec leurs valeurs tirées au sort.
function donner(p, gain) {
  const ev = [];
  if (gain.xp > 0) ev.push({ t: 'xp', n: gain.xp, niveaux: p.gagnerXp(gain.xp) });
  if (gain.kamas) { p.kamas += gain.kamas; ev.push({ t: 'kamas', n: gain.kamas }); }
  for (const [objet, n] of gain.objets) if (p.obtenir(objet, n)) ev.push({ t: 'objet', objet, n });
  return ev;
}
module.exports = { partager, donner, xpCombat, bilan, xpPalier, kamasGagnes, etoiles, lireReglages, REGLAGES };
