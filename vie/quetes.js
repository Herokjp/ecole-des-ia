'use strict';
// Le nom des quêtes, tel que le jeu l'écrit. Pour l'affichage seulement : les persos ne lisent rien d'ici.
const NOMS = {
  "29": "Retrouver Padgref Demoël",
  "30": "Retrouver Frakacia Leukocytine",
  "32": "Retrouver Qil Bil",
  "33": "Retrouver Brumen Tinctorias",
  "34": "Retrouver Fouduglen L'écureuil",
  "35": "Retrouver Ogivol Scalarcin",
  "43": "Chasse à l'écureuil",
  "45": "A la recherche des Enus disparus",
  "115": "Retrouver Rok Gnorok",
  "116": "Retrouver Musha l'Oni",
  "117": "Retrouver Marzwel le Gobelin",
  "118": "Retrouver Zatoïshwan",
  "119": "Retrouver Aermyne 'Braco' Scalptaras",
  "172": "Premières armes",
  "173": "Soyez Aouaire !",
  "174": "Instincts primaires",
  "179": "Par Monts et par vaux",
  "180": "Milice populaire",
  "181": "Papotage",
  "182": "Zaap de là !",
  "183": "Bienvenue !",
  "184": "Piou ?",
  "185": "Eau du bain",
  "186": "Ca va couper, chérie",
  "188": "Battre le blé",
  "189": "Salut les copains",
  "191": "Oser défier un Osa",
  "193": "La clef du donjon",
  "198": "Spéléologie",
  "199": "Les beaux arts",
  "200": "La complainte de Lykhen"
};
const nomQuete = id => NOMS[id] || 'Quête ' + id;
module.exports = { nomQuete };
