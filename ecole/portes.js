'use strict';
// Un donjon fermé par le joueur : sa porte ne s'ouvre plus. Dans la copie de mémoire d'un petit monde, ce qui y faisait entrer ne vaut plus rien, comme pour les chemins vers une zone fermée.
// La mémoire commune garde tout : à la réouverture, le souvenir est là.
function masquer(savoir, salles) { // salles : Set des cartes des donjons fermés
  const vides = new Set(), oublier = c => { c.poids = 100; c.somme = c.carre = 0; c.classes = null; }; let n = 0;
  for (const c of savoir.choix.values()) {
    if (c.vers == null || !salles.has(c.vers)) continue; n++; oublier(c); c.vers = null;
    if (c.prend) { for (const o of c.prend) { const f = savoir.objets.get(o); if (f) { f.sert.delete(c.cle); if (!f.sert.size) savoir.utiles.delete(o); } } c.prend = null; }
    const k = c.carte != null && savoir.cartes.get(c.carte); if (k) { const i = k.prises.indexOf(c); if (i >= 0) k.prises.splice(i, 1); }
    const [type, carte, pnj] = c.cle.split('|'); if (type === 'r') vides.add(`p|${carte}|${pnj}`);
  }
  for (const cle of vides) { const c = savoir.choix.get(cle); if (c) oublier(c); }
  if (n) { savoir.usages++; savoir.version++; } return n;
}
module.exports = { masquer };
