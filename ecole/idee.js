'use strict';
const { Hasard } = require('../moteur/hasard.js');
// Une idée = une petite variation des poids, fabriquée à partir d'un numéro : inutile de l'envoyer, tout le monde sait la refaire.
function idee(numero, n) {
  const h = new Hasard(numero), e = new Float32Array(n);
  for (let i = 0; i < n; i += 2) { const r = Math.sqrt(-2 * Math.log(1 - h.reel())), a = 6.283185307179586 * h.reel(); e[i] = r * Math.cos(a); if (i + 1 < n) e[i + 1] = r * Math.sin(a); }
  return e;
}
module.exports = { idee };
