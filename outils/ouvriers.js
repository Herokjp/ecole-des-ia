'use strict';
// Une équipe d'ouvriers (worker_threads) avec une file de tâches.
// Côté école   : const equipe = creerOuvriers(fichier, 4, donnees); const r = await equipe.faire(tache);
// Côté ouvrier : const { ouvrier } = require('../outils/ouvriers.js'); ouvrier.recevoir(async tache => resultat);
const { Worker, parentPort, workerData, isMainThread } = require('worker_threads');

const ESSAIS = 2, DEMARRAGES = 3; // une tâche est tentée deux fois ; trois démarrages ratés de suite = panne

function creerOuvriers(fichier, n, donneesInit, options = {}) {
  const { delaiMax = 0, memoireMo = 0, surMessage = null, surPlantage = null } = options; // delaiMax en secondes, 0 = sans limite
  const equipe = new Set(), file = [], attentes = [];
  let voulus = Math.max(1, n | 0), numero = 0, id = 0, enPause = false, ferme = false, plantages = 0, enPanne = false, relance = null;

  const erreur = (texte, code, cause) => { const e = new Error(texte); e.code = code; if (cause) { e.cause = cause; e.pile = cause.stack || cause.pile; } return e; };
  const actifs = () => [...equipe].filter(o => !o.retire);
  const occupes = () => { let k = 0; for (const o of equipe) if (o.tache) k++; return k; };
  const calme = () => { if (!occupes()) while (attentes.length) attentes.pop()(); };

  function lancer() {
    const o = { numero: ++numero, w: null, pret: false, tache: null, retire: false, secondes: 0, derniere: null };
    o.w = new Worker(fichier, { workerData: { ecoleInit: donneesInit, ecoleNumero: o.numero }, ...(memoireMo ? { resourceLimits: { maxOldGenerationSizeMb: memoireMo } } : {}) });
    o.w.on('message', m => {
      if (!m || !m.ecole) return;
      if (m.ecole === 'pret') { o.pret = true; distribuer(); return; }
      if (m.ecole === 'dire') { if (surMessage && !o.arret) surMessage(m.quoi, o.numero); return; }
      const t = o.tache; if (!t || t.id !== m.id) return;
      o.tache = null;
      if (m.ecole === 'fini') { plantages = 0; t.oui(m.resultat); } else rater(t, m.erreur);
      if (o.retire) arreter(o);
      distribuer(); calme();
    });
    o.w.on('error', e => { o.derniere = e; });
    o.w.on('exit', code => {
      equipe.delete(o);
      const t = o.tache; o.tache = null;
      if (!ferme && !o.arret) {
        const cause = o.derniere || new Error(`l'ouvrier s'est arrêté tout seul (code ${code})`);
        plantages++;
        if (surPlantage) surPlantage(cause, o.numero);
        if (t) rater(t, cause);
        if (!o.pret && plantages >= DEMARRAGES) {
          enPanne = true;
          for (const x of file.splice(0)) x.non(erreur(`Les ouvriers n'arrivent pas à démarrer : ${cause.message}`, 'PANNE', cause));
        } else { completer(Math.min(5000, 50 * 2 ** (plantages - 1))); distribuer(); }
      } else if (t) t.non(erreur("L'école se ferme : tâche abandonnée.", 'FERME'));
      calme();
    });
    equipe.add(o);
  }
  // Une tâche ratée est refaite une fois. Si ses tampons ont été donnés à l'ouvrier, ils sont perdus : pas de deuxième essai.
  function rater(t, cause) {
    if (ferme) return t.non(erreur("L'école se ferme : tâche abandonnée.", 'FERME'));
    if (++t.essais < ESSAIS && !t.transferts) return void file.unshift(t);
    t.non(erreur(`Une tâche a échoué ${t.essais > 1 ? t.essais + ' fois' : 'et ne peut pas être refaite'} : ${cause.message}`, 'TACHE', cause));
  }
  const arreter = o => { o.arret = true; o.retire = true; return o.w.terminate(); };
  function completer(delai = 0) {
    if (ferme || enPanne || relance) return;
    if (delai) { relance = setTimeout(() => { relance = null; completer(); }, delai); return; }
    while (actifs().length < voulus) lancer();
    distribuer();
  }
  function distribuer() {
    if (enPause || ferme) return;
    for (const o of equipe) {
      if (!file.length) return;
      if (!o.pret || o.tache || o.retire) continue;
      const t = file.shift(); o.tache = t; o.secondes = 0;
      try { o.w.postMessage({ id: t.id, tache: t.tache }, t.transferts || []); } catch (e) { o.tache = null; t.non(erreur(`Tâche impossible à envoyer : ${e.message}`, 'TACHE', e)); }
    }
  }
  // Compté en battements et non à l'horloge : une mise en veille du PC ne fait pas croire que tout est bloqué.
  const montre = delaiMax ? setInterval(() => { for (const o of equipe) if (o.tache && ++o.secondes > delaiMax) { o.derniere = new Error(`bloqué depuis plus de ${delaiMax} s`); o.secondes = -Infinity; o.w.terminate(); } }, 1000) : null;
  if (montre) montre.unref();
  completer();

  return {
    // `transferts` : tampons (ArrayBuffer) donnés à l'ouvrier sans copie ; ils deviennent inutilisables ici.
    faire(tache, transferts) {
      if (ferme) return Promise.reject(erreur("L'équipe est fermée.", 'FERME'));
      return new Promise((oui, non) => {
        file.push({ id: ++id, tache, transferts: transferts && transferts.length ? transferts : null, essais: 0, oui, non });
        if (enPanne) { enPanne = false; plantages = 0; completer(); } else distribuer();
      });
    },
    // Abandonne tout ce qui est en cours ou en attente ; les ouvriers occupés sont remplacés. L'équipe reste ouverte.
    vider() {
      for (const t of file.splice(0)) t.non(erreur('Tâche abandonnée.', 'ABANDON'));
      for (const o of [...equipe]) if (o.tache) { const t = o.tache; o.tache = null; arreter(o); t.non(erreur('Tâche abandonnée.', 'ABANDON')); }
      completer(); calme();
    },
    changerNombre(k) {
      voulus = Math.max(1, k | 0);
      const a = actifs().sort((x, y) => (x.tache ? 1 : 0) - (y.tache ? 1 : 0)); // les inoccupés partent d'abord, les autres après leur tâche
      for (const o of a.slice(0, Math.max(0, a.length - voulus))) { o.retire = true; if (!o.tache) arreter(o); }
      clearTimeout(relance); relance = null; completer();
    },
    pause() { enPause = true; return occupes() ? new Promise(f => attentes.push(f)) : Promise.resolve(); }, // tenue quand les tâches en cours sont finies
    reprendre() { enPause = false; distribuer(); },
    async fermer(attendreMs = 0) { // laisse au plus attendreMs aux tâches en cours
      if (ferme) return;
      enPause = true;
      for (const t of file.splice(0)) t.non(erreur("L'école se ferme : tâche abandonnée.", 'FERME'));
      if (attendreMs && occupes()) await new Promise(f => { const m = setTimeout(f, attendreMs); attentes.push(() => { clearTimeout(m); f(); }); });
      ferme = true; clearTimeout(relance); clearInterval(montre);
      await Promise.all([...equipe].map(arreter));
    },
    get occupes() { return occupes(); }, get nombre() { return actifs().length; }, get attente() { return file.length; }, get enPause() { return enPause; },
  };
}

// Un gros tableau lu par tous les ouvriers sans copie (poids d'un réseau, par exemple) : à mettre dans donneesInit ou dans une tâche.
function partager(tableau) {
  const p = new tableau.constructor(new SharedArrayBuffer(tableau.byteLength)); p.set(tableau); return p;
}

const TRANSFERT = Symbol('transfert');
const ouvrier = {
  donnees: !isMainThread && workerData ? workerData.ecoleInit : undefined, numero: !isMainThread && workerData ? workerData.ecoleNumero : 0,
  recevoir(fonction) {
    parentPort.on('message', async ({ id, tache }) => {
      try {
        const r = await fonction(tache), t = r && r[TRANSFERT];
        parentPort.postMessage({ ecole: 'fini', id, resultat: t ? r.resultat : r }, t || []);
      } catch (e) { parentPort.postMessage({ ecole: 'erreur', id, erreur: { message: String(e && e.message || e), pile: e && e.stack } }); }
    });
    parentPort.postMessage({ ecole: 'pret' });
  },
  // return ouvrier.donner({ gradients }, [gradients.buffer]) : rend le résultat sans copier ces tampons (ne plus s'en servir ensuite).
  donner: (resultat, tampons) => ({ resultat, [TRANSFERT]: tampons }),
  dire(quoi) { parentPort.postMessage({ ecole: 'dire', quoi }); }, // message en cours de tâche, reçu par options.surMessage
};
module.exports = { creerOuvriers, partager, ouvrier };
