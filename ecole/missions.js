'use strict';
// Les missions : le joueur donne un donjon et une taille d'équipe. L'école répète avec des équipes différentes, garde ce qui finit le plus vite, vérifie sur des parties neuves, puis joue la vraie mission.
// Tout se passe avec ses propres ouvriers et une photo des cerveaux : la génération en cours n'est ni arrêtée ni changée, et rien n'est appris d'une mission.
const path = require('path');
const { creerOuvriers } = require('../outils/ouvriers.js'), { entreeDe } = require('../vie/mission.js'), { NOMS: CLASSES } = require('../moteur/repere/classes.js'), { DEPART, ZONES } = require('./zones.js');
const OUVRIERS = 3, RECHERCHE = 45, TENACE = 120, EPREUVE = 16, GARDEES = 20, INSISTER = 600, LASSITUDE = 4; // INSISTER : secondes au plus, tant que la meilleure mission n'est pas battue ; LASSITUDE : recherches de suite sans aucun progrès, et ils arrêtent avant
// ouvriers ; secondes de répétitions, et jusqu'où insister tant que personne n'a réussi ; parties neuves pour l'épreuve ; missions gardées
const NOMS = ['Alma', 'Brann', 'Cyra', 'Doran', 'Elin', 'Faro', 'Gaïa', 'Hélio'];

// Les manières de jouer qu'ils peuvent inventer : combien de combats ils comptent faire là où ils vont, à quel moment ils s'assoient, jusqu'où ils regardent, à quel point ils veulent être sûrs de gagner (donjon).
const STYLES = { horizon: [1, 2, 4, 8, 14], repos: [0.4, 0.55, 0.65, 0.8, 0.92], vues: [80, 250, 600], sur: [0.45, 0.6, 0.75, 0.88] };

// Deux missions se comparent si c'est le même donjon, ou un rush de la même durée. Mieux : un rush plus haut, un donjon fini plus vite, sinon une salle plus loin.
const pareille = (a, b) => a.donjon === b.donjon && (a.rush || 0) === (b.rush || 0);
const mieux = (a, b) => a.rush ? a.note > b.note : a.temps && b.temps ? a.temps < b.temps : a.temps || b.temps ? !!a.temps : a.salle > b.salle;
// La meilleure déjà faite avec ce nombre de joueurs : seul ou à plusieurs, ce n'est pas la même chose, chaque taille a son score.
const meilleure = (l, r, taille) => l.filter(x => pareille(x, r) && x.persos.length === taille).reduce((m, x) => (!m || mieux(x, m) ? x : m), null);
// Trop de missions gardées : on enlève les plus vieilles, mais jamais la meilleure de son genre (même mission, même nombre de joueurs).
function limiter(l, max) { l = l.slice(); for (let i = l.length - 1; i > 0 && l.length > max; i--) if (meilleure(l, l[i], l[i].persos.length) !== l[i]) l.splice(i, 1); return l.slice(0, Math.max(max, 160)); }

function creerMissions({ fichiers, photographier, vainqueurs, garder, faites, donjons, tirer, publier, dire }) {
  let M = null; const milieu = l => l.slice().sort((a, b) => a - b)[l.length >> 1], cache = { jour: null, l: [] };
  // Les donjons ouverts où quelqu'un de l'école sait entrer.
  function possibles(zone, savoir, jour) { const cle = zone + jour; if (cache.jour !== cle) { cache.jour = cle; cache.l = donjons.filter(d => (d.cle === DEPART || ZONES[zone].includes(d.cle)) && entreeDe(savoir, d)).map(d => ({ cle: d.cle, nom: d.nom, boss: d.nomBoss, salles: d.salles.length, places: d.places, record: (vainqueurs(d.cle)[0] || {}).temps || null })); } return cache.l; }
  async function lancer({ donjon, taille, heures, zone, classes }) { // `heures` : un rush, donjon = null
    if (M && M.enCours) throw new Error('une mission est déjà en cours'); const moi = M = { enCours: true, donjon: donjon ? donjon.cle : 'rush', nom: donjon ? donjon.nom : `Rush niveau, ${heures} h`, taille, etape: 'Elle se prépare', fait: 0, total: 1, mieux: null, equipe: null };
    const eq = moi.equipe = creerOuvriers(path.join(__dirname, 'mission-ouvrier.js'), OUVRIERS, { fichiers, zone, photo: photographier() }, { memoireMo: 700, delaiMax: 300 }); publier();
    const rival = n => meilleure(faites(), donjon ? { donjon: donjon.cle } : { donjon: 'rush', rush: heures }, n); // le score à battre, à n joueurs
    try { const r = await (donjon ? chercher(moi, eq, { donjon, taille, classes, rival }) : rusher(moi, eq, { taille, heures, classes, rival })); if (moi.arrete) return; const { film, ...reste } = r;
      const avant = rival(r.persos.length); if (avant && !mieux(r, avant)) { moi.pasMieux = { date: avant.date, dit: direPasMieux(r, avant, r.persos.length) }; dire(moi.pasMieux.dit); } else garder(reste, GARDEES, film); } // pas mieux : on ne la propose pas, la meilleure reste
    catch (e) { if (!moi.arrete) { moi.erreur = 'La mission a échoué : ' + e.message; dire(moi.erreur); } }
    finally { moi.enCours = false; moi.equipe = null; eq.fermer(0).catch(() => {}); publier(); }
  }
  const h = s => `${Math.floor(s / 3600)} h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`, resultat = r => r.rush ? `niveau ${(Math.floor(r.note * 10) / 10).toLocaleString('fr-FR')}` : r.temps ? h(r.temps) : `salle ${r.salle} sur ${r.salles}`;
  const direPasMieux = (r, m, taille) => `Pas mieux cette fois : ${resultat(r)}, contre ${resultat(m)} pour ta meilleure ${taille > 1 ? `à ${taille} joueurs` : 'en solo'}. Ils ont arrêté après ${r.tentatives} essais et ${r.recherches} ${r.recherches > 1 ? 'recherches' : 'recherche'} de plus. Elle n'est pas gardée, voici ta meilleure.`;
  // Les vrais essais : les deux meilleures équipes, sur des parties toutes neuves. Tant que `assez(essai)` dit non, ils cherchent plus loin avec des idées plus folles, puis réessaient.
  async function essayer(moi, { C, manche, ajouter, une, h, taille, max, sens, assez, fois, essais, prudences, montrer }) {
    const debut = Date.now(), G = []; let top = C(), tour = 0, record = null, vain = 0;
    for (;;) {
      moi.etape = tour ? `Nouveaux essais (recherche n° ${tour})` : 'La vraie mission : ils ont droit à plusieurs essais';
      const F = top.slice(0, 2).map(x => ({ c: x.c, n: x.n, s: x.s, l: [], g: [] })); await manche(F, essais); G.push(...F.flatMap(x => x.g)); // `g` : les essais, avec leur graine pour pouvoir refaire le meilleur à l'identique
      const bons = G.filter(assez), b = (bons.length ? bons : G).reduce((m, y) => (sens * (y.v - m.v) > 0 ? y : m)); /* bons : ceux qui battent le score de leur taille d'équipe */ moi.mieux = montrer(b); if (record === null || sens * (b.v - record) > 0) { record = b.v; vain = 0; } else vain++;
      if (bons.length || vain >= LASSITUDE || Date.now() - debut > INSISTER * 1000) return { b, G, tours: tour };
      tour++; moi.etape = `Pas encore mieux que ta meilleure : ils essaient des idées plus folles (recherche n° ${tour})`;
      const pris = l => l[h(l.length)], style = (s = {}) => { const k = Object.keys(STYLES), r = { ...s }; for (let i = 0; i < 1 + h(3); i++) { const q = pris(k); r[q] = pris(STYLES[q]); } return r; }, nb = () => taille || 1 + h(max), avant = new Set(C()), chef = b.x;
      for (let i = 0; i < 4; i++) ajouter(Array.from({ length: nb() }, une), pris(prudences(b.x.n)), style());                         // une équipe et une manière jamais vues
      { const c = une(); ajouter(Array(nb()).fill(c), pris(prudences(b.x.n)), style()); }                                              // tous de la même classe
      for (const x of [chef, ...top.slice(0, 3)]) { ajouter(x.c, x.n, style(x.s)); ajouter(x.c, pris(prudences(x.n)), style()); }        // une équipe connue, jouée autrement
      { const a = pris(top), z = pris(top); ajouter([...a.c.slice(0, Math.ceil(a.c.length / 2)), ...z.c.slice(z.c.length >> 1)], a.n, z.s); } // le mélange de deux bonnes équipes
      const neufs = C().filter(x => !avant.has(x)); if (!neufs.length) continue; /* compte comme une recherche sans progrès */ await manche(neufs, fois); moi.mieux = montrer(b); const l = neufs.slice(0, 5); await manche(l, fois); moi.mieux = montrer(b); // manche() les range, les meilleures devant
      const moy = x => x.l.reduce((s, v) => s + v, 0) / x.l.length; top = [...top, ...l].sort((x, y) => sens * (moy(y) - moy(x))).slice(0, 4);
      if (top[0].essaye) top = [...new Set([l[0], ...top])].slice(0, 4); top.slice(0, 2).forEach(x => { x.essaye = true; }); // toujours au moins une idée nouvelle aux essais
    }
  }
  async function chercher(moi, eq, { donjon, taille, classes, rival }) {
    const max = await eq.faire({ type: 'taille', donjon: donjon.cle }), nb = taille ? Math.min(taille, max) : null, h = n => tirer() % n, une = () => classes[h(classes.length)];
    const anciens = vainqueurs(donjon.cle), forts = anciens.length ? anciens.map(v => v.niveau) : [50], niveau = milieu(forts), heures = anciens.length ? Math.max(10, Math.min(36, Math.ceil(1.5 * milieu(anciens.map(v => v.temps)) / 3600))) : 36, rate = heures * 5400;
    const vues = new Set(); let C = [];
    const ajouter = (c, n, s) => { c = c.filter(x => classes.includes(x)); if (nb) { c = c.slice(0, nb); while (c.length < nb) c.push(une()); } else c = c.slice(0, max); if (!c.length) return; c.sort((a, b) => a - b); n = Math.max(3, Math.round(n)); const k = c.join() + '@' + n + (s ? JSON.stringify(s, Object.keys(s).sort()) : ''); if (vues.has(k)) return; vues.add(k); C.push({ c, n, s, l: [] }); };
    // points de départ : les équipes qui ont gagné le plus vite, puis des équipes au hasard
    for (const v of anciens.slice(0, 4)) for (const f of [0.5, 0.75, 1]) ajouter(v.classes, v.niveau * f);
    for (let i = 0; i < 6; i++) ajouter(Array.from({ length: nb || Math.min(max, 2 + h(5)) }, une), niveau * [0.5, 0.7, 0.9][i % 3]);
    const note = x => x.l.reduce((s, v) => s + v, 0) / x.l.length;
    async function manche(l, fois) {
      const T = []; for (let k = 0; k < fois; k++) { const graine = tirer(); for (const x of l) T.push({ x, graine }); } moi.fait = 0; moi.total = T.length;
      await Promise.all(T.map(({ x, graine }) => eq.faire({ type: 'mission', donjon: donjon.cle, classes: x.c, niveau: x.n, style: x.s, graine, heures }).then(r => { { const v = r.temps ?? rate * (2 - r.salle / donjon.salles.length); x.l.push(v); if (x.g) x.g.push({ x, graine, v }); } /* raté : plus on est allé loin, moins c'est mauvais */ moi.fait++; }))); l.sort((a, b) => note(a) - note(b));
      const m = l[0]; if (note(m) < rate) moi.mieux = { temps: Math.round(note(m)), classes: m.c.map(c => CLASSES[c]) };
    }
    moi.etape = 'Ils répètent avec des équipes différentes'; const debut = Date.now(); await manche(C, 2); C = C.slice(0, 6); await manche(C, 2); C = C.slice(0, 4);
    while (Date.now() - debut < (note(C[0]) < rate ? RECHERCHE : TENACE) * 1000) { // de petites variations autour des meilleures : une autre classe, un de plus, un de moins, plus tôt ou plus tard
      const avant = C.slice(); moi.etape = 'Ils cherchent à aller encore plus vite';
      for (const x of avant.slice(0, 3)) { const c = x.c.slice(); c[h(c.length)] = une(); ajouter(c, x.n, x.s); ajouter(x.c, x.n * [0.75, 0.88, 1.15][h(3)], x.s); if (!nb) { ajouter([...x.c, une()], x.n, x.s); if (x.c.length > 1) { const k = h(x.c.length); ajouter(x.c.filter((_, i) => i !== k), x.n, x.s); } } }
      const neufs = C.filter(x => !avant.includes(x)); if (neufs.length) await manche(neufs, 4); await manche(C = [...avant, ...neufs.slice(0, 3)], 2); C = C.slice(0, 4);
    }
    const but = n => { const m = rival(n); return m ? m.temps ?? rate * (2 - m.salle / donjon.salles.length) : rate; }; // sans score à battre : au moins finir le donjon
    const V = await essayer(moi, { C: () => C, manche, ajouter, une, h, taille: nb, max, sens: -1, assez: y => y.v < but(y.x.c.length), fois: 2, essais: EPREUVE, prudences: n => [0.4, 0.6, 0.8, 1, 1.2, 1.5].map(k => k * n), montrer: b => (b.v < rate ? { temps: Math.round(b.v), classes: b.x.c.map(c => CLASSES[c]) } : null) });
    moi.etape = 'Ils refont leur meilleur essai pour le film'; moi.fait = 0; moi.total = 1; const { G, b: { x, graine } } = V, r = await eq.faire({ type: 'mission', donjon: donjon.cle, classes: x.c, niveau: x.n, style: x.s, graine, heures, noms: NOMS, recit: true });
    const nommer = p => ({ ...p, classe: CLASSES[p.classe] }), gagnees = x.l.filter(v => v < rate);
    return { film: r.film, boss: donjon.nomBoss, donjon: donjon.cle, nom: donjon.nom, salles: donjon.salles.length, date: new Date().toISOString(), temps: r.temps, heures, salle: r.salle, essais: r.essais, niveau: x.n, persos: r.persos.map(nommer), etapes: r.etapes.length > 40 ? r.etapes.slice(-40) : r.etapes, habituel: gagnees.length ? milieu(gagnees) : null, reussies: gagnees.length, parties: x.l.length, tentatives: G.length, recherches: V.tours, style: x.s, equipes: vues.size, record: anciens.length ? anciens[0].temps : null };
  }
  // Le rush : monter le plus haut possible avant l'heure dite. Ce qu'on compare : le niveau moyen de l'équipe à la fin, avec sa virgule.
  async function rusher(moi, eq, { taille, heures, classes, rival }) {
    const h = n => tirer() % n, une = () => classes[h(classes.length)], vues = new Set(), note = x => x.l.reduce((s, v) => s + v, 0) / x.l.length; const long = heures >= 48; let C = []; // une longue partie se calcule en dix secondes : on en joue moins
    const ajouter = (c, n, s) => { c = c.filter(x => classes.includes(x)).slice(0, taille || 8); while (taille && c.length < taille) c.push(une()); if (!c.length) return; c.sort((a, b) => a - b); n = Math.max(40, Math.min(92, Math.round(n))); const k = c.join() + '@' + n + (s ? JSON.stringify(s, Object.keys(s).sort()) : ''); if (vues.has(k)) return; vues.add(k); C.push({ c, n, s, l: [] }); };
    const avant = faites().filter(r => r.rush === heures && (!taille || r.persos.length === taille)).sort((a, b) => b.note - a.note); // les rushs de la même durée déjà joués
    for (const r of avant.slice(0, 3)) ajouter(r.persos.map(p => +Object.keys(CLASSES).find(k => CLASSES[k] === p.classe)), r.niveau, r.style);
    for (const d of donjons) for (const v of vainqueurs(d.cle).slice(0, 2)) ajouter(v.classes, 78);
    for (let i = 0; i < 9; i++) ajouter(Array.from({ length: taille || 2 + h(7) }, une), [70, 78, 86][i % 3]);
    async function manche(l, fois) {
      const T = []; for (let k = 0; k < fois; k++) { const graine = tirer(); for (const x of l) T.push({ x, graine }); } moi.fait = 0; moi.total = T.length;
      await Promise.all(T.map(({ x, graine }) => eq.faire({ type: 'mission', rush: true, classes: x.c, niveau: x.n, style: x.s, graine, heures }).then(r => { x.l.push(r.note); if (x.g) x.g.push({ x, graine, v: r.note }); moi.fait++; }))); l.sort((a, b) => note(b) - note(a));
      moi.mieux = { niveau: Math.floor(note(l[0])), classes: l[0].c.map(c => CLASSES[c]) };
    }
    moi.etape = 'Ils répètent avec des équipes différentes'; const debut = Date.now(); await manche(C, long ? 1 : 2); C = C.slice(0, long ? 4 : 6); await manche(C, 2); C = C.slice(0, 4);
    while (Date.now() - debut < (long ? 3 : 1) * RECHERCHE * 1000) { // de petites variations autour des meilleures : une autre classe, un de plus, un de moins, plus ou moins prudents
      const vieux = C.slice(); moi.etape = 'Ils cherchent à monter encore plus haut';
      for (const x of vieux.slice(0, 3)) { const c = x.c.slice(); c[h(c.length)] = une(); ajouter(c, x.n, x.s); ajouter(x.c, x.n + [-10, -5, 5, 10][h(4)], x.s); if (!taille) { ajouter([...x.c, une()], x.n, x.s); if (x.c.length > 1) { const k = h(x.c.length); ajouter(x.c.filter((_, i) => i !== k), x.n, x.s); } } }
      const neufs = C.filter(x => !vieux.includes(x)); if (neufs.length) await manche(neufs, long ? 2 : 4); await manche(C = [...vieux, ...neufs.slice(0, 3)], long ? 1 : 2); C = C.slice(0, 4);
    }
    const V = await essayer(moi, { C: () => C, manche, ajouter, une, h, taille, max: 8, sens: 1, assez: y => { const m = rival(y.x.c.length); return !m || y.v > m.note; }, fois: long ? 1 : 2, essais: long ? EPREUVE / 2 : EPREUVE, prudences: () => [45, 55, 65, 72, 78, 84, 90], montrer: b => ({ niveau: Math.floor(b.v), classes: b.x.c.map(c => CLASSES[c]) }) });
    moi.etape = 'Ils refont leur meilleur essai pour le film'; moi.fait = 0; moi.total = 1; const { G, b: { x, graine } } = V, r = await eq.faire({ type: 'mission', rush: true, classes: x.c, niveau: x.n, style: x.s, graine, heures, noms: NOMS, recit: true });
    return { film: r.film, rush: heures, note: r.note, donjon: 'rush', nom: moi.nom, salles: null, date: new Date().toISOString(), temps: heures * 3600, heures, salle: 0, essais: 0, niveau: x.n, persos: r.persos.map(p => ({ ...p, classe: CLASSES[p.classe] })), etapes: r.etapes.slice(-40), habituel: note(x), parties: x.l.length, tentatives: G.length, recherches: V.tours, style: x.s, equipes: vues.size, record: avant.length ? avant[0].note : null };
  }
  const arreter = () => { if (M && M.enCours) { M.arrete = true; M.enCours = false; if (M.equipe) M.equipe.fermer(0).catch(() => {}); } };
  const etat = () => { if (!M) return null; const { equipe, arrete, ...e } = M; return arrete ? null : e; };
  return { lancer, arreter, etat, possibles, get enCours() { return !!(M && M.enCours); } };
}
module.exports = { creerMissions, meilleure, mieux, limiter };
