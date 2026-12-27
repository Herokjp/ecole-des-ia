'use strict';
// Données des 12 classes, recopiées du code du serveur (dépôt StarLoco modifié, lu sans le modifier),
// et choix de la composition d'une équipe de héros. Mêmes formats que progression.js (SORTS_CRA, PALIERS).

// Constant.java:213-224 (CLASS_FECA = 1 … CLASS_PANDAWA = 12)
const NOMS = { 1: 'Féca', 2: 'Osamodas', 3: 'Enutrof', 4: 'Sram', 5: 'Xélor', 6: 'Écaflip',
  7: 'Eniripsa', 8: 'Iop', 9: 'Crâ', 10: 'Sadida', 11: 'Sacrieur', 12: 'Pandawa' };

// Sort -> niveau auquel la classe le reçoit.
// Niveau 1 : jeu/src/org/starloco/locos/kernel/Constant.java:656-721 (getStartSorts).
// Niveaux 3 à 200 : Constant.java:1228-1698 (onLevelUpSpells, appelé à chaque montée : client/Player.java:2781,
// et pour tous les niveaux jusqu'au niveau de départ à la création : client/Player.java:542-543).
const SORTS = {
  1: { 3: 1, 6: 1, 17: 1, 4: 3, 2: 6, 1: 9, 9: 13, 18: 17, 20: 21, 14: 26, 19: 31, 5: 36, 16: 42, 8: 48, 12: 54, 11: 60, 10: 70, 7: 80, 15: 90, 13: 100, 1901: 200 },
  2: { 21: 1, 23: 1, 34: 1, 26: 3, 22: 6, 35: 9, 28: 13, 37: 17, 30: 21, 27: 26, 24: 31, 33: 36, 25: 42, 38: 48, 36: 54, 32: 60, 29: 70, 39: 80, 40: 90, 31: 100, 1902: 200 },
  3: { 41: 1, 43: 1, 51: 1, 49: 3, 42: 6, 47: 9, 48: 13, 45: 17, 53: 21, 46: 26, 52: 31, 44: 36, 50: 42, 54: 48, 55: 54, 56: 60, 58: 70, 59: 80, 57: 90, 60: 100, 1903: 200 },
  4: { 61: 1, 65: 1, 72: 1, 66: 3, 68: 6, 63: 9, 74: 13, 64: 17, 79: 21, 78: 26, 71: 31, 62: 36, 69: 42, 77: 48, 73: 54, 67: 60, 70: 70, 75: 80, 76: 90, 80: 100, 1904: 200 },
  5: { 81: 1, 82: 1, 83: 1, 84: 3, 100: 6, 92: 9, 88: 13, 93: 17, 85: 21, 96: 26, 98: 31, 86: 36, 89: 42, 90: 48, 87: 54, 94: 60, 99: 70, 95: 80, 91: 90, 97: 100, 1905: 200 },
  6: { 102: 1, 103: 1, 105: 1, 109: 3, 113: 6, 111: 9, 104: 13, 119: 17, 101: 21, 107: 26, 116: 31, 106: 36, 117: 42, 108: 48, 115: 54, 118: 60, 110: 70, 112: 80, 114: 90, 120: 100, 1906: 200 },
  7: { 121: 1, 125: 1, 128: 1, 124: 3, 122: 6, 126: 9, 127: 13, 123: 17, 130: 21, 131: 26, 132: 31, 133: 36, 134: 42, 135: 48, 129: 54, 136: 60, 137: 70, 138: 80, 139: 90, 140: 100, 1907: 200 },
  8: { 141: 1, 142: 1, 143: 1, 144: 3, 145: 6, 146: 9, 147: 13, 148: 17, 154: 21, 150: 26, 151: 31, 155: 36, 152: 42, 153: 48, 149: 54, 156: 60, 157: 70, 158: 80, 160: 90, 159: 100, 1908: 200 },
  9: { 161: 1, 164: 1, 169: 1, 163: 3, 165: 6, 172: 9, 167: 13, 168: 17, 162: 21, 170: 26, 171: 31, 166: 36, 173: 42, 174: 48, 176: 54, 175: 60, 178: 70, 177: 80, 179: 90, 180: 100, 1909: 200 },
  10: { 183: 1, 193: 1, 200: 1, 198: 3, 195: 6, 182: 9, 192: 13, 197: 17, 189: 21, 181: 26, 199: 31, 191: 36, 186: 42, 196: 48, 190: 54, 194: 60, 185: 70, 184: 80, 188: 90, 187: 100, 1910: 200 },
  11: { 431: 1, 432: 1, 434: 1, 444: 3, 449: 6, 436: 9, 437: 13, 439: 17, 433: 21, 443: 26, 440: 31, 442: 36, 441: 42, 445: 48, 438: 54, 446: 60, 447: 70, 448: 80, 435: 90, 450: 100, 1911: 200 },
  12: { 686: 1, 687: 1, 692: 1, 689: 3, 690: 6, 691: 9, 688: 13, 693: 17, 694: 21, 695: 26, 696: 31, 697: 36, 698: 42, 699: 48, 700: 54, 701: 60, 702: 70, 703: 80, 704: 90, 705: 100, 1912: 200 },
};

// Coût d'un point de caractéristique : Constant.java:723-1226 (getReqPtsToBoostStatsByClass), appelé avec la valeur
// de base actuelle (sans équipement) : client/Player.java:2437-2453.
// PALIERS : seuils où le coût par point augmente de 1 (10 force, 13 chance, 14 agilité, 15 intelligence).
// Force : Constant.java:730-847 ; Chance : 848-973 ; Agilité : 974-1099 ; Intelligence : 1100-1222.
const PALIERS = {
  1: { 10: [50, 150, 250], 13: [20, 40, 60, 80], 14: [20, 40, 60, 80], 15: [100, 200, 300, 400] },
  2: { 10: [50, 150, 250], 13: [100, 200, 300, 400], 14: [20, 40, 60, 80], 15: [100, 200, 300, 400] },
  3: { 10: [50, 150, 250, 350], 13: [100, 150, 230, 330], 14: [20, 40, 60, 80], 15: [20, 60, 100, 140] },
  4: { 10: [100, 200, 300, 400], 13: [20, 40, 60, 80], 14: [100, 200, 300, 400], 15: [50, 150, 250] },
  5: { 10: [50, 150, 250], 13: [20, 40, 60, 80], 14: [20, 40, 60, 80], 15: [100, 200, 300, 400] },
  6: { 10: [100, 200, 300, 400], 13: [20, 40, 60, 80], 14: [50, 100, 150, 200], 15: [20, 40, 60, 80] },
  7: { 10: [50, 150, 250], 13: [20, 40, 60, 80], 14: [20, 40, 60, 80], 15: [100, 200, 300, 400] },
  8: { 10: [100, 200, 300, 400], 13: [20, 40, 60, 80], 14: [20, 40, 60, 80], 15: [20, 40, 60, 80] },
  9: { 10: [50, 150, 250, 350], 13: [20, 40, 60, 80], 14: [50, 100, 150, 200], 15: [50, 150, 250, 350] },
  10: { 10: [50, 250, 300, 400], 13: [100, 200, 300, 400], 14: [20, 40, 60, 80], 15: [100, 200, 300, 400] },
  11: { 10: [100, 200, 300], 13: [100, 200, 300], 14: [100, 200, 300], 15: [100, 200, 300] }, // plafond à 4 par point
  12: { 10: [50, 200], 13: [50, 200], 14: [50, 200], 15: [50, 200] }, // plafond à 3 par point
};
// Premier palier à 2 points au lieu de 1 (force des Féca, Osamodas, Xélor, Eniripsa ; intelligence du Sram).
// Constant.java:738 (Féca), 747 (Xélor), 767 (Osamodas), 776 (Eniripsa), 1130 (Sram).
const BASE = { 1: { 10: 2 }, 2: { 10: 2 }, 4: { 15: 2 }, 5: { 10: 2 }, 7: { 10: 2 } };

// Points de capital pour +1 dans la caractéristique `stat`, la valeur de base actuelle étant `valeur`.
// Vitalité (11) : 1, Sagesse (12) : 3, autre identifiant : 5 (Constant.java:726-729 et 1225).
function cout(classe, stat, valeur) {
  if (stat === 11) return 1;
  if (stat === 12) return 3;
  const seuils = PALIERS[classe] && PALIERS[classe][stat];
  if (!seuils) return 5;
  return ((BASE[classe] && BASE[classe][stat]) || 1) + seuils.filter(p => valeur >= p).length;
}
// Un point en Vitalité donne 2 PV au Sacrieur, 1 aux autres : client/Player.java:2459-2462.
const vitaParPoint = classe => classe === 11 ? 2 : 1;

// Ce que l'IA sait faire d'une classe : elle comprend dégâts, retraits PA/PM, recul, bonus et soins (effet 108),
// pas les invocations (effet 181), les pièges (400) ni les glyphes (401). Lu sur les sorts de départ dans
// installation/sql/20-game.sql.
const ROLES = {
  1: 'dégâts à distance (armures et glyphes mal gérés)', // Attaque Naturelle ; Armure Terrestre (265), Glyphe Agressif (401)
  2: 'invocations (mal géré)', // Invocation de Tofu ; seule Griffe Spectrale frappe
  3: 'dégâts à distance (Sac Animé mal géré)', // Lancer de Pièces, Lancer de Pelle
  4: 'pièges et invisibilité (mal géré)', // Piège Sournois (400), Invisibilité ; Sournoiserie au contact
  5: 'retrait PA et dégâts à distance', // Ralentissement (101), Aiguille
  6: 'dégâts au contact (hasard)', // Pile ou Face
  7: 'soin', // Mot Curatif (108), puis Mot Soignant au niveau 3 ; Mot Interdit frappe à distance
  8: 'dégâts au contact', // Pression, Intimidation (recul), Bond
  9: 'dégâts à distance', // Flèche Magique, Flèche de Recul, Flèche Empoisonnée
  10: 'invocations (mal géré)', // La Bloqueuse (181), Poison Paralysant ; seule Ronce frappe
  11: 'dégâts au contact (châtiments mal gérés)', // Pied du Sacrieur ; Châtiment Forcé (788), Attirance
  12: 'dégâts au contact', // Gueule de Bois, Poing Enflammé
};

// Un compte a au plus 8 personnages (client/Account.java:292, MAX_PLAYERS) : les héros sont créés sur le compte
// du personnage principal (module/CommandesHeros.java:89), donc l'équipe compte au plus 8 membres.
const MAX_EQUIPE = 8;

// Règle par défaut de choisirEquipe :
// 1. d'abord un soigneur (Eniripsa) ;
// 2. puis les classes que l'IA joue bien, dans cet ordre : Iop et Crâ (dégâts directs, contact puis distance),
//    Xélor (retrait PA), Enutrof, Pandawa, Écaflip, Sacrieur, Féca ;
// 3. en dernier recours seulement les classes qu'elle joue mal : Sram (pièges), Osamodas et Sadida (invocations).
// La classe principale est sautée (pas de doublon) ; une classe n'est reprise que si la liste est épuisée.
const PREFERENCE = [7, 8, 9, 5, 3, 12, 6, 11, 1, 4, 2, 10];

const classeValide = c => Number.isInteger(c) && c >= 1 && c <= 12;

// Classes des AUTRES personnages (taille - 1). `imposees` : classes voulues par l'utilisateur, gardées dans l'ordre ;
// les valeurs qui ne sont pas une classe (1 à 12) sont ignorées, la liste est tronquée à taille - 1 et, si elle est
// trop courte, complétée par la règle par défaut.
function choisirEquipe(classePrincipale, taille, imposees = null) {
  const n = Math.max(0, Math.min(MAX_EQUIPE, Math.floor(+taille) || 0) - 1);
  const liste = Array.isArray(imposees) ? imposees.map(Number).filter(classeValide).slice(0, n) : [];
  const ordre = PREFERENCE.filter(c => c !== classePrincipale);
  for (let tour = 0; liste.length < n; tour++) {
    const candidats = tour === 0 ? ordre.filter(c => !liste.includes(c)) : ordre; // doublons seulement au 2e tour
    for (const c of candidats) { if (liste.length >= n) break; liste.push(c); }
    if (tour > 0 && !candidats.length) break;
  }
  return liste;
}

module.exports = { NOMS, SORTS, PALIERS, BASE, ROLES, MAX_EQUIPE, PREFERENCE, cout, vitaParPoint, choisirEquipe, classeValide };
