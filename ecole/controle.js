'use strict';
// Les combats de contrôle : toujours les mêmes, jamais utilisés pour apprendre. Ils servent à mesurer honnêtement les progrès,
// contre l'IA actuelle du joueur jouant exactement les mêmes combats avec les mêmes personnages et le même hasard.
const { Hasard } = require('../moteur/hasard.js'), { combattre } = require('../moteur/partie.js');
const { Personnage } = require('../monde/personnage.js'), P = require('../moteur/repere/progression.js'), { estDepart } = require('./zones.js');

// Les fiches du jeu au format que lit l'outil de l'IA actuelle (du SQL).
function donneesIA(brut) {
  const q = t => "'" + String(t).replace(/'/g, "\\'") + "'";
  return { sorts: P.lireSorts(Object.entries(brut.sorts).map(([id, s]) => `INSERT INTO \`sorts\` VALUES (${id}, ${[s.nom, '', ...s.niveaux].map(q).join(', ')});`).join('\n')),
    monstres: P.lireMonstres(Object.entries(brut.monstres).map(([id, m]) => `INSERT INTO \`monsters\` VALUES (${id}, ${[m.nom, m.grades, '', m.stats, m.infos, m.sorts, m.pdv, m.points].map(q).join(', ')});`).join('\n'), new Set(Object.keys(brut.monstres).map(Number))) };
}
const VOIE = { 1: 'intel', 2: 'intel', 3: 'chance', 4: 'agi', 5: 'intel', 6: 'agi', 7: 'intel', 8: 'force', 9: 'agi', 10: 'force', 11: 'force', 12: 'force' };

// Un perso de ce niveau, points dépensés simplement : tout dans une caractéristique, sorts de dégâts montés à tour de rôle.
function persoDeNiveau(D, M, classe, niveau, h) {
  const p = Personnage.creer(D, M, { id: 1, nom: 'contrôle', classe }, h);
  while (p.niveau < niveau) p.gagnerXp(Math.max(1, M.xp[p.niveau] - p.xp));
  while (p.coutCarac(VOIE[classe]) <= p.capital && p.monterCarac(VOIE[classe]));
  for (let k = 0; k < 40 && p.pointsSort > 0; k++) { const l = [...p.sorts.keys()].filter(s => p.peutMonterSort(s)); if (!l.length) break; p.monterSort(l[h.sous(l.length)]); }
  p.reposer(3600);
  return p;
}
// Trois sortes de combats, toujours tirés dans le même ordre : Incarnam (niveaux 1 à 12), les zones autour (jusqu'à 40), les salles des donjons.
// L'examen ne dépend pas de la zone choisie : sa note se compare d'une génération à l'autre, zone ouverte ou fermée.
const NIVEAU_MAX = 40, SORTES = ['depart', 'depart', 'dehors', 'dehors', 'depart', 'dehors', 'dehors', 'donjon'];
function creerControle(D, M, nb = 300, graine = 77) {
  const h = new Hasard(graine), r = [], jouable = ([id, g]) => { const m = D.monstres.get(id)?.grades[g]; return m && m.jouable ? m : null; }, bonne = c => c.places[0].length && c.places[1].length;
  const cartes = [...D.cartes.values()].filter(c => c.zone !== 'donjon' && c.monstres.some(jouable) && bonne(c)), depart = c => estDepart(c.region || c.zone), chez = { depart: cartes.filter(depart), dehors: cartes.filter(c => !depart(c)) };
  const salles = (D.donjons || []).flatMap(d => d.salles).filter(s => D.cartes.get(s.carte) && bonne(D.cartes.get(s.carte)) && s.groupe.every(([id, gs]) => gs.some(g => jouable([id, g]))));
  for (let essai = 0; r.length < nb; essai++) {
    let sorte = SORTES[r.length % SORTES.length]; if (sorte === 'donjon' && !salles.length || sorte === 'dehors' && !chez.dehors.length) sorte = 'depart';
    let c, taille, niveau; const grades = [];
    if (sorte === 'donjon') { // la salle telle qu'elle est ; l'équipe est à sa mesure
      const s = salles[h.sous(salles.length)]; c = D.cartes.get(s.carte); for (const [id, gs] of s.groupe) { const l = gs.map(g => jouable([id, g])).filter(Boolean); grades.push(l[h.sous(l.length)]); }
      const enFace = grades.reduce((t, g) => t + g.niveau, 0); taille = Math.min(3 + h.sous(4), c.places[0].filter(x => c.marche[x]).length); niveau = Math.round(enFace / taille / (0.4 + 0.8 * h.reel())); if (niveau > NIVEAU_MAX || niveau < 2) continue;
    } else { const l = chez[sorte]; c = l[h.sous(l.length)]; taille = [1, 1, 1, 2, 3, 4][h.sous(6)]; niveau = sorte === 'depart' ? 1 + h.sous(12) : 3 + h.sous(NIVEAU_MAX - 3); }
    const persos = Array.from({ length: taille }, () => persoDeNiveau(D, M, 1 + h.sous(12), Math.max(1, niveau + h.entre(-1, 1)), h));
    if (sorte !== 'donjon') { // des combats ni gagnés ni perdus d'avance
      const total = persos.reduce((s, p) => s + p.niveau, 0), possibles = c.monstres.map(jouable).filter(Boolean), vise = total * (sorte === 'depart' ? 0.8 + h.reel() * 1.4 : 0.4 + h.reel() * 0.9); let s = 0; // hors d'Incarnam, sans équipement, un perso vaut moins que son niveau
      for (let k = 0; k < 30 && s < vise && grades.length < 8; k++) { const g = possibles[h.sous(possibles.length)]; if (s + g.niveau > vise * 1.25) continue; grades.push(g); s += g.niveau; }
      if (s < vise * 0.7 && essai < nb * 200) continue;
    }
    r.push({ carte: c.id, persos, grades, graine: h.sous(1e9), sorte });
  }
  return r;
}
// Rejoue un combat gardé avec ce pilote pour chaque perso.
const rejouer = (D, c, pilote, options) => combattre(D.cartes.get(c.carte), c.persos.map((p, i) => ({ combattant: p.copier().combattant(i + 1), pilote: typeof pilote === 'function' ? pilote(i) : pilote })), c.grades, new Hasard(c.graine), options);
// Ce que vaut un combat pour l'apprentissage : gagner d'abord, puis garder sa vie et finir vite (selon les objectifs).
function valeur(r, c, o = {}) {
  if (!r.gagne) return 0.35 * r.entame + 0.1 * Math.min(1, r.tours / 20);
  let vie = 0; c.persos.forEach((p, i) => { vie += Math.min(1, r.pdv[i] / p.pdvMax); });
  return 1 + 0.06 * (o.vie ?? 3) * vie / c.persos.length + 0.04 * (o.vitesse ?? 5) * Math.max(0, 1 - r.tours / 15);
}
module.exports = { creerControle, rejouer, valeur, donneesIA, persoDeNiveau };
