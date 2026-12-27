'use strict';
// Joue un combat entier avec une équipe. `equipe` : [{ combattant, pilote }], le combattant de rang k porte l'identifiant k + 1.
// pilote.placer(combat, perso, cases) -> case de départ ; pilote.jouer(combat, perso) -> joue tout son tour.
const { Combat, Combattant } = require('./combat.js');
const { jouerMonstre } = require('./monstres.js');

// Durée estimée à l'écran, d'après les attentes du serveur et du client (en secondes).
const TEMPS = { tour: 0.9, sort: 1.4, pas: 0.25, monstre: 0.5, sortMonstre: 0.75 };
const TOURS_MAX = 150; // au-delà, le combat est compté comme perdu (le serveur n'a pas de limite). 80 coupait des victoires contre le Bouftou Royal et la Shin Larve

// Initiative d'un monstre : 0. Le serveur ne lit en combat que l'effet 174 de sa fiche (Fighter.getInitiative), qui n'existe pas.
function creerMonstre(g, id) { const f = new Combattant(id, 1, g.base, g.pdv, 0); f.mob = g; f.niveau = g.niveau; return f; }

function combattre(carte, equipe, grades, hasard, options = {}) {
  const cb = new Combat(carte, hasard);
  cb.mesures = [{ degats: 0 }, { degats: 0 }]; cb.journal = options.journal || null;
  const libres = i => carte.places[i].filter(c => carte.marche[c] && !cb.occupe[c]);
  // les monstres et les persos reçoivent une case au hasard, puis chaque perso peut en choisir une autre en voyant les monstres
  grades.forEach((g, i) => { const l = libres(1); if (l.length) cb.ajouter(creerMonstre(g, -1 - i), l[hasard.sous(l.length)]); });
  const mobs = cb.tous.slice();
  for (const m of equipe) { const l = libres(0); if (l.length) cb.ajouter(m.combattant, l[hasard.sous(l.length)]); }
  for (const m of equipe) {
    const f = m.combattant; if (f.case < 0) continue;
    const c = m.pilote.placer(cb, f, [f.case, ...libres(0)]);
    if (c !== undefined && c !== f.case && carte.places[0].includes(c) && carte.marche[c] && !cb.occupe[c]) cb.placer(f, c);
  }
  const total = mobs.reduce((s, f) => s + f.pdv, 0);
  cb.ordonner();
  let temps = 0;
  for (;;) {
    const f = cb.debuterTour();
    if (!f || cb.tour > TOURS_MAX) break;
    cb.actions = 0; cb.pas = 0;
    if (options.journal) options.journal.push({ t: 'tour', qui: f, pa: cb.pa, pm: cb.pm, vie: f.vie(), n: cb.tour });
    if (!f.joueur()) { jouerMonstre(cb, f); temps += TEMPS.monstre + cb.actions * TEMPS.sortMonstre + cb.pas * TEMPS.pas; }
    else {
      const pa = cb.pa;
      equipe[f.id - 1].pilote.jouer(cb, f); temps += TEMPS.tour + cb.actions * TEMPS.sort + cb.pas * TEMPS.pas;
      const trop = cb.paUtilises - pa - cb.paGagnes; if (trop > (cb.exces || 0)) cb.exces = trop; // garde-fou : plus de PA dépensés que reçus, bonus normaux compris (Xélor : +1 PA par sort, jusqu'à 6 dans un tour)
    }
    if (cb.fini) break;
    cb.finirTour(f);
    if (cb.fini) break;
  }
  const gagne = cb.fini && cb.gagnant === 0, reste = gagne ? 0 : mobs.reduce((s, f) => s + (f.mort ? 0 : Math.max(0, f.vie())), 0);
  return { gagne, tours: cb.tour, temps, entame: total ? 1 - reste / total : 1, tues: mobs.filter(f => f.mort).length, exces: cb.exces || 0,
    pdv: equipe.map(m => m.combattant.mort || m.combattant.case < 0 ? 0 : Math.max(1, m.combattant.pdv)), combat: cb }; // sans les bonus de vitalité : le serveur les efface avant de noter la vie (Fight.java : getFightBuff().clear(), puis onPlayerWin)
}
module.exports = { combattre, creerMonstre, TEMPS, TOURS_MAX };
