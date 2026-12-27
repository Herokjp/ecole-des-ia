'use strict';
// Petit réseau qui note chaque chose qu'un perso peut faire, à partir de FAITS seulement (jamais vu ? combien ça a rapporté aux autres ?
// ma vie, mon niveau, la force d'en face, la distance...). Aucun conseil n'est écrit ici : c'est l'apprentissage qui règle les poids.
const TYPES = ['sortie', 'combat', 'parler', 'repondre', 'fermer', 'mecanisme', 'repos', 'attendre', 'equiper', 'utiliser', 'boutique', 'acheter', 'vendre',
  'voyager', 'inviter', 'accepter', 'refuser', 'quitter', 'suivre', 'retour', 'carac', 'sort', 'garder'];
const FAITS = [
  'neufMoi',          // jamais fait par moi dans cette vie
  'neufTous',         // jamais fait par personne
  'raconte',          // ce que ça a rapporté ensuite aux autres, en moyenne
  'incertain',        // peu de récits
  'foisMoi',          // combien de fois je l'ai déjà fait
  'carteNeuveMoi', 'carteNeuveTous', // mène à une carte que je n'ai pas vue / que personne n'a vue
  'resteMoi', 'resteTous',           // là-bas : choses que je n'ai pas essayées / que personne n'a essayées
  'maVie', 'vieGroupe', 'monNiveau', 'tailleGroupe', 'absents', 'meneur',
  'enFace', 'nombreEnFace', 'chance', 'chanceSure', 'monstreNeuf', // le groupe de monstres d'en face
  'distance',         // temps pour y arriver
  'objetVoulu',       // j'ai un objet que ce choix a déjà pris à quelqu'un
  'butinVoulu',       // ces monstres ont laissé un objet qui a servi ailleurs, et je ne l'ai pas
  'groupeLaBas',      // le meneur de mon groupe y est
  'mieux',            // objet de plus haut niveau que celui que je porte / part déjà mise dans cette caractéristique ou ce sort
  'cher',             // part de mes kamas
  'tempsReste',       // part de la vie qui reste à jouer
  // depuis la version 4.2 :
  'retourLoin',       // temps de trajet entre l'endroit où je me réveille après une défaite et ici
  'changeRetour',     // on raconte que ce choix (ou un geste possible là-bas) change l'endroit où l'on se réveille : à quelle distance du mien
];
const T = Object.fromEntries(TYPES.map((n, i) => [n, i])), F = Object.fromEntries(FAITS.map((n, i) => [n, TYPES.length + i]));
const NB_ENTREES = TYPES.length + FAITS.length, NOUVEAUX = 2, ANCIENS = NB_ENTREES - NOUVEAUX, CACHES = 12, CLASSES = 12;
// poids : lien direct entrée -> note, puis couche cachée (entrées + biais), puis sortie, puis température
const P_CACHE = ANCIENS, P_SORTIE = P_CACHE + CACHES * (ANCIENS + 1), P_TEMP = P_SORTIE + CACHES;
// Ajoutés à la fin en version 4.2, à zéro au départ : un cerveau appris avant s'agrandit et fait exactement les mêmes choix.
// D'abord les entrées nouvelles (lien direct, puis couche cachée), puis la classe du perso : chaque classe a son propre réglage de la couche cachée.
const P_PLUS = P_TEMP + 1, P_CLASSE = P_PLUS + NOUVEAUX * (1 + CACHES), NB_POIDS = P_CLASSE + CLASSES * CACHES;
const agrandir = w => { if (w.length !== P_PLUS) return w; const r = new Float32Array(NB_POIDS); r.set(w); return r; };

const normale = h => Math.sqrt(-2 * Math.log(1 - h.reel())) * Math.cos(2 * Math.PI * h.reel());

// Cerveau tout neuf : poids au hasard, presque aucune préférence.
function creer(hasard) {
  const p = new Float32Array(NB_POIDS);
  for (let i = 0; i < P_CACHE; i++) p[i] = 0.1 * normale(hasard);
  for (let i = P_CACHE; i < P_SORTIE; i++) p[i] = 0.3 * normale(hasard);
  for (let i = P_SORTIE; i < P_TEMP; i++) p[i] = 0.1 * normale(hasard);
  return p;
}
// `entrees` : Float32Array ou tableau de NB_ENTREES nombres, à partir de `debut`.
// `classe` : 1 à 12, celle du perso qui choisit (0 : aucune).
const cache = new Float64Array(CACHES), actives = new Int32Array(ANCIENS);
function noter(poids, entrees, debut = 0, classe = 0) {
  let note = 0, nb = 0; const k0 = classe ? P_CLASSE + (classe - 1) * CACHES : -1;
  for (let i = 0; i < ANCIENS; i++) { const x = entrees[debut + i]; if (x !== 0) { actives[nb++] = i; note += poids[i] * x; } }
  for (let c = 0, b = P_CACHE; c < CACHES; c++, b += ANCIENS + 1) {
    let s = poids[b + ANCIENS]; if (k0 >= 0) s += poids[k0 + c];
    for (let k = 0; k < nb; k++) s += poids[b + actives[k]] * entrees[debut + actives[k]];
    cache[c] = s;
  }
  for (let i = 0; i < NOUVEAUX; i++) { const x = entrees[debut + ANCIENS + i], b = P_PLUS + i * (1 + CACHES); if (x !== 0) { note += poids[b] * x; for (let c = 0; c < CACHES; c++) cache[c] += poids[b + 1 + c] * x; } }
  for (let c = 0; c < CACHES; c++) note += poids[P_SORTIE + c] * Math.tanh(cache[c]);
  return note;
}
const temperature = poids => Math.exp(Math.max(-3, Math.min(2, poids[P_TEMP])));

// `faits` : Float32Array de nb * NB_ENTREES. Rend le rang choisi : les mieux notés sortent plus souvent, les autres sont essayés parfois.
// `freins` (facultatif) : pour chaque choix, de 0 à 1, la part de ses chances qui lui reste (voir Savoir.frein).
let notes = new Float64Array(64);
function choisir(poids, faits, nb, hasard, classe = 0, freins = null) {
  if (nb <= 1) return 0;
  if (notes.length < nb) notes = new Float64Array(nb * 2);
  let max = -Infinity; const t = temperature(poids);
  for (let i = 0; i < nb; i++) { const n = noter(poids, faits, i * NB_ENTREES, classe) / t; notes[i] = n; if (n > max) max = n; }
  let total = 0; for (let i = 0; i < nb; i++) { const e = Math.exp(notes[i] - max) * (freins ? freins[i] : 1); notes[i] = e; total += e; }
  let x = hasard.reel() * total;
  for (let i = 0; i < nb; i++) { x -= notes[i]; if (x < 0) return i; }
  return nb - 1;
}
module.exports = { creer, noter, choisir, temperature, agrandir, NB_POIDS, P_PLUS, P_CLASSE, CACHES, NB_ENTREES, TYPES, FAITS, T, F, P_TEMP };
