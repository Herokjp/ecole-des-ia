'use strict';
// Le chemin dessiné en haut du tableau de bord, pour chaque donjon : naissance, clef (s'il en faut une), entrée, chaque salle, le boss.
// `x` : ce qu'un perso a fait dans ce donjon { clef, entre: salle la plus loin où il s'est battu, salles: passées, boss, temps }.
const { DEPART } = require('./zones.js');
function etapesDe({ boss, clef, salles }) { // `salles` : combien il y en a
  const l = [['depart', 'Incarnam', () => true]]; if (clef) l.push(['clef', 'Une clef du donjon', x => x.clef || x.entre > 0]); l.push(['entree', 'Entrée du donjon', x => x.entre > 0]);
  for (let n = 1; n < salles; n++) l.push(['salle' + n, `Salle ${n} réussie`, x => x.salles >= n]);
  return [...l, ['boss', `${boss} battu`, x => x.boss]];
}
const rangDe = (etapes, x) => { for (let i = etapes.length - 1; i > 0; i--) if (etapes[i][2](x)) return i; return 0; };
// Le donjon d'Incarnam garde ses noms de toujours sur un perso : { cle, donjon, salles, boss, tempsBoss, dons }.
const PREMIER = { cle: DEPART, nom: 'Donjon d\'Incarnam', boss: 'Milimilou', clef: true, salles: 4 }, ETAPES = etapesDe(PREMIER);
const chezPremier = p => ({ clef: p.cle, entre: p.donjon, salles: p.salles, boss: p.boss, temps: p.tempsBoss, dons: p.dons });
const rang = p => rangDe(ETAPES, chezPremier(p));
module.exports = { ETAPES, PREMIER, etapesDe, rangDe, chezPremier, rang };
