'use strict';
// Où ils peuvent aller : le seul endroit de l'école où les régions sont nommées. Tout le reste vient des données (donnees/monde.json).
// Les persos ne lisent jamais rien d'ici.
const REGIONS = { incarnam: 'Incarnam', astrub: 'Astrub', alentours: 'les alentours d’Astrub', amakna: 'Amakna', champs: 'le donjon des Champs', ensable: 'le donjon Ensablé', bouftous: 'le donjon des Bouftous', larves: 'le donjon des Larves' };
const OU = { incarnam: 'à Incarnam', astrub: 'à Astrub', alentours: 'dans les alentours d’Astrub', amakna: 'en Amakna' }; // les grandes régions, dans une phrase
const DEPART = 'incarnam', SANS = 'astrub', LOIN = 'amakna', TOUTES = Object.keys(REGIONS), ZONES = { incarnam: [DEPART], toute: TOUTES.filter(r => r !== LOIN), [SANS]: TOUTES.filter(r => r !== DEPART && r !== LOIN), [LOIN]: TOUTES.filter(r => r !== DEPART) }, ZONE = 'toute'; // SANS : Incarnam fermé, ils naissent à Astrub, au niveau 1 ; LOIN : pareil, avec Amakna jusqu'aux Gelées en plus
const ENTIER = 'entier', sansDepart = zone => zone === SANS || zone === LOIN; // ENTIER : toutes les cartes, pour l'examen et le dessin ; ce n'est pas un choix
const HEURES_ZONE = { incarnam: 6, toute: 12, [SANS]: 12, [LOIN]: 12 }; // durée d'une vie tant que le joueur n'en a pas choisi une : plus de chemin à faire, vies plus longues
const estDepart = cle => cle === DEPART;

// Les donjons, dans l'ordre des données : { cle, nom, boss (nom), clef: vrai s'il en faut une, entree: carte de la porte, salles: [cartes] }
function lireDonjons(monde, jeu) {
  const nomMonstre = id => ((jeu.monstres || {})[id] || {}).nom || ((monde.monstres || {})[id] || {}).nom || 'Boss';
  const l = (monde.donjons || jeu.donjons || []).filter(d => REGIONS[d.cle] && d.salles.length).map(d => ({ cle: d.cle, nom: d.nom, boss: String(nomMonstre(d.boss)).trim(), clef: !!d.clef, entree: d.entree, salles: d.salles.map(s => s.carte) }));
  if (!l.some(d => estDepart(d.cle))) l.unshift({ cle: DEPART, nom: 'Donjon d\'Incarnam', boss: 'Milimilou', clef: true, salles: (jeu.donjon || []).map(s => s.carte) }); // données d'avant la version 4
  return l.sort((a, b) => estDepart(b.cle) - estDepart(a.cle));
}
// Les donjons que le joueur peut ouvrir ou fermer un par un : tous, sauf celui d'Incarnam, qui suit la zone.
const A_FERMER = ['champs', 'ensable', 'bouftous', 'larves'];
// Les régions d'une zone, parmi celles que les données connaissent, sans les donjons fermés.
const ouvrir = (monde, zone, fermes = []) => { const la = new Set(Object.values(monde.cartes).map(c => c.region || DEPART)); return (zone === ENTIER ? TOUTES : ZONES[zone]).filter(r => la.has(r) && !fermes.includes(r)); };
module.exports = { A_FERMER, SANS, LOIN, ENTIER, sansDepart, ouvrir, REGIONS, OU, DEPART, ZONES, ZONE, HEURES_ZONE, estDepart, lireDonjons };
