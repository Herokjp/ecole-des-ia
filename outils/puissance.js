'use strict';
// Mesure le PC et choisit combien d'ouvriers (calculs en parallèle) et de persos lancer, pour que l'ordinateur reste utilisable.
const os = require('os');

const GO = 1024 ** 3;
const PART = { leger: 1 / 4, normal: 1 / 2, fond: 1 };
const NOMS = { leger: 'léger', normal: 'normal', fond: 'à fond' };
const CARTE_GRAPHIQUE = "La carte graphique n'est pas utilisée : elle n'irait pas plus vite pour ça.";
const MEMOIRE = { reserve: 1, ecole: 0.4, ouvrier: 0.45 }; // en Go : laissé au PC, pris par l'école, pris par chaque ouvrier (estimations larges)
const NOTE_1 = 111000; // calculs types par seconde sur la machine d'essai : `note` = 1 veut dire « aussi rapide qu'elle »
const PERSOS_PAR_OUVRIER = 96, PERSOS_MIN = 192, AUTO_MAX = 960, PERSOS_MAX = 1920, GROUPE = 48; // au moins 192 : en dessous, trop peu de vies par classe pour juger les plans ; par 48 : les petits mondes tombent toujours juste
const MO_PAR_PERSO = 0.5, SECONDES_VIE = 0.045, GENERATION_MAX = 600; // mémoire d'un perso ; calcul d'une heure de vie, par un ouvrier de `note` 1, en secondes ; durée d'une génération, au plus

// Calcul type : une couche de 64 x 64, comme dans un petit réseau.
const poids = new Float32Array(4096).map((_, i) => ((i * 37) % 101) / 101 - 0.5), entree = new Float32Array(64).fill(0.3), sortie = new Float32Array(64);
function calculType() {
  for (let i = 0; i < 64; i++) { let s = 0; for (let j = 0; j < 64; j++) s += poids[i * 64 + j] * entree[j]; sortie[i] = Math.tanh(s); }
  entree[0] = sortie[63];
}

// Combien de fois par seconde `essai` passe (il peut rendre le nombre d'unités faites, sinon 1).
function chronometrer(essai, ms) {
  let mieux = 0;
  for (let k = 0; k < 5; k++) { // le meilleur de cinq essais courts : un autre programme qui travaille au même moment fausse moins
    const debut = process.hrtime.bigint(); let n = 0, t = 0;
    do { const r = essai(); n += typeof r === 'number' && r > 0 ? r : 1; t = Number(process.hrtime.bigint() - debut) / 1e6; } while (t < ms / 5);
    mieux = Math.max(mieux, n / t * 1000);
  }
  return mieux;
}

function mesurer({ essai, ms = 300 } = {}) {
  chronometrer(calculType, ms / 3); // chauffe
  const type = chronometrer(calculType, ms);
  let vitesse = type;
  if (essai) { chronometrer(essai, ms / 3); vitesse = chronometrer(essai, ms); }
  const cpus = os.cpus() || [];
  return {
    coeurs: Math.max(1, os.availableParallelism ? os.availableParallelism() : cpus.length),
    memoireGo: Math.round(os.totalmem() / GO * 10) / 10, memoireLibreGo: Math.round(os.freemem() / GO * 10) / 10,
    vitesse: Math.round(vitesse), note: Math.round(type / NOTE_1 * 100) / 100, processeur: cpus[0] ? cpus[0].model.trim() : 'inconnu', systeme: process.platform,
  };
}

function choisir(mesure, reglage = 'normal') {
  if (!PART[reglage]) reglage = 'normal';
  const { coeurs, memoireGo } = mesure, libre = mesure.memoireLibreGo ?? memoireGo / 2;
  let voulu = Math.round(coeurs * PART[reglage]);
  if (reglage === 'fond') voulu = coeurs - 1;
  if (reglage === 'normal') voulu = Math.min(voulu, coeurs - 2); // deux cœurs libres si possible
  voulu = Math.max(1, voulu);
  const parMemoire = Math.max(1, Math.floor((libre - MEMOIRE.reserve - MEMOIRE.ecole) / MEMOIRE.ouvrier + 1e-9));
  const ouvriers = Math.min(voulu, parMemoire);
  const note = Math.min(1.5, Math.max(0.5, mesure.note || 1));
  const persos = Math.min(AUTO_MAX, Math.max(PERSOS_MIN, Math.round(ouvriers * PERSOS_PAR_OUVRIER * note / GROUPE) * GROUPE));
  const reste = libre - MEMOIRE.reserve - MEMOIRE.ecole - ouvriers * MEMOIRE.ouvrier, persosMax = Math.max(persos, Math.min(PERSOS_MAX, Math.floor(reste * 1024 / MO_PAR_PERSO / GROUPE) * GROUPE));
  const s = n => n > 1 ? 's' : '', go = x => String(Math.round(x * 10) / 10).replace('.', ',');
  let raison = `Ton PC a ${coeurs} cœur${s(coeurs)} et ${go(memoireGo)} Go de mémoire (${go(libre)} libre${s(libre)}). Réglage ${NOMS[reglage]} : l'école utilise ${ouvriers} cœur${s(ouvriers)}`;
  raison += ouvriers < voulu ? `, pas plus, pour ne pas remplir la mémoire.` : coeurs - ouvriers > 0 ? `, le reste est pour toi.` : '.';
  return { ouvriers, persos, persosMax, raison, reglage, carteGraphique: CARTE_GRAPHIQUE };
}

// Passe après les autres programmes (à appeler avant de créer les ouvriers). Rend false si le système refuse.
function priorite() {
  try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL); return true; } catch { return false; }
}
module.exports = { SECONDES_VIE, GENERATION_MAX, PERSOS_MAX, mesurer, choisir, priorite, CARTE_GRAPHIQUE, REGLAGES: Object.keys(PART) };
if (require.main === module) { const m = mesurer(); console.log(m); for (const r of Object.keys(PART)) console.log(choisir(m, r)); console.log(CARTE_GRAPHIQUE); }
