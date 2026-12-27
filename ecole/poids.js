'use strict';
// Écart voulu par le joueur, pour l'instant : dans l'école, rien ne pèse. Avec le butin x3, les sacs débordaient et ils restaient bloqués sur place.
// Pour revenir au vrai poids : mettre false. Le vrai jeu n'est pas concerné.
const SANS_POIDS = true;
const { Personnage } = require('../monde/personnage.js');
if (SANS_POIDS) Object.defineProperty(Personnage.prototype, 'pods', { configurable: true, get() { return 0; } });
module.exports = { SANS_POIDS };
