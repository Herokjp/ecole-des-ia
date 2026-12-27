'use strict';
// Un ouvrier des missions : il joue une mission entière dans son propre petit monde, avec une photo de ce que l'école savait au départ. Rien ne revient dans l'école.
const fs = require('fs');
const { ouvrier } = require('../outils/ouvriers.js'), { Hasard } = require('../moteur/hasard.js'), { preparer } = require('../moteur/regles.js'), { creerMonde } = require('../monde/monde.js');
const { vivre, naitre } = require('../vie/vie.js'), { Savoir } = require('../vie/savoir.js'), { tailleMax } = require('../vie/mission.js'), C = require('../cerveau/combat.js'), { combattre } = require('../moteur/partie.js'), { filmer } = require('./camera.js'), { photographier } = require('../vie/photo.js'), { nomQuete } = require('../vie/quetes.js'), PL = require('./plans.js'), TN = require('./tenues.js'), { ouvrir, DEPART } = require('./zones.js');

require('./poids.js'); // rien ne pèse, pour l'instant
const { fichiers, zone, photo } = ouvrier.donnees, D = preparer(JSON.parse(fs.readFileSync(fichiers.jeu, 'utf8'))), json = JSON.parse(fs.readFileSync(fichiers.monde, 'utf8'));
// Une mission part toujours d'Incarnam, au niveau 1, là où naît chaque classe, même quand l'école, elle, a fermé Incarnam.
const regions = [DEPART, ...ouvrir(json, zone).filter(r => r !== DEPART)], M = creerMonde(json, D, { groupesFixes: 'origine', regions });
const savoir = Savoir.depuisJSON(JSON.parse(photo.savoir)), pilote = C.creerPilote(photo.combat), croyances = TN.croire(photo.tenues), lecon = PL.lecon(photo.plans.lecon);
// le plan dont l'école est la plus sûre, pour chaque classe
const plans = photo.plans.classes.map(V => { let r = null, mieux = -Infinity; for (const x of V.plans) { const [n, d] = PL.noter(x, lecon); if (n - d > mieux) { mieux = n - d; r = x; } } const p = r.plan || r; return { stats: p.stats, sorts: p.sorts }; });

const fin = x => { const a = M.xp[x.niveau - 1], b = M.xp[x.niveau]; return x.niveau + (b > a ? Math.min(0.999, (x.xp - a) / (b - a)) : 0); }; // niveau avec sa virgule : 42,5 = à la moitié du niveau 42
ouvrier.recevoir(async t => {
  if (t.type === 'taille') return t.donjon === 'rush' ? 8 : tailleMax(D, D.donjons.find(d => d.cle === t.donjon));
  const hasard = new Hasard(t.graine), local = savoir.copier().ouvrirCarnet(); local.ferme = id => !M.carte(id);
  const ctx = { D, M, regions, savoir: local, hasard, pilotes: () => pilote, objectifs: photo.objectifs }, persos = naitre(ctx, t.classes.length, i => ({ nom: (t.noms || [])[i] || 'E' + i, classe: t.classes[i] }));
  const camera = t.recit ? filmer(D, json.cartes, combattre, persos, M) : null; if (camera) ctx.combattre = camera.combattre;
  let victoire = null; const etapes = [], garder = { salle: 1, boss: 1, defaite: 1 };
  const r = vivre(ctx, persos, { poids: photo.voyage, duree: t.heures * 3600, decisions: 200000, combatsMax: 0, raconter: !!t.recit, plans: t.classes.map(c => plans[c - 1]), gouts: t.classes.map(c => TN.gout(photo.tenues, croyances, { classe: c, voie: 'libre' }, hasard, { doute: 0, niveau: photo.objectifs.niveau })),
    apres: camera ? l => { camera.apres(l); if (t.rush && persos[l[0].rang].temps > t.heures * 3600) return camera.jeter(); if (t.rush) { const m = l.find(x => x.rang === 0), p = m && persos[0]; if (m && Math.floor(m.niveau / 5) > Math.floor(m.avant / 5)) etapes.push({ temps: Math.round(p.temps), niveau: m.niveau, texte: `Niveau ${m.niveau - m.niveau % 5} atteint, à ${(json.cartes[p.carte] || {}).lieu || "un endroit sans nom"}` }); } } : undefined, // rush : un combat fini après l'heure ne compte pas, il n'est pas dans le film
     mission: { donjon: t.donjon, niveau: t.niveau, rush: t.rush, style: t.style, limite: t.heures * 3600 }, suivre: t.recit ? (a, texte, type) => { if (a.rang === 0 && (garder[type] || texte.startsWith('Tout le monde est prêt'))) etapes.push({ temps: Math.round(a.p.temps), niveau: a.p.niveau, texte }); } : undefined, vainqueur: v => { victoire = victoire || v; } });
  // la tenue et les quêtes de chacun, à la fin : rangées avec le film, pas dans l'état que le tableau relit sans cesse
  const film = camera && camera.film(); if (film) film.fin = persos.map((p, i) => { const f = photographier(D, M, p, {}, {}); return { stuff: f.stuff, panoplies: f.panoplies, quetes: [...p.quetes].map(([id, x]) => ({ nom: nomQuete(id), finie: !!x.finie })), xp: Math.round(t.rush ? r.mission.score[i].xp : p.xp), xpAutre: Math.round(r.persos[i].releve.xpAutre) }; });
  if (t.rush) return { note: r.mission.score.reduce((s, x) => s + fin(x), 0) / persos.length, etapes, film, persos: r.persos.map((p, i) => ({ nom: p.nom, classe: p.classe, niveau: r.mission.score[i].niveau, xp: Math.round(r.mission.score[i].xp), morts: p.morts })), combats: r.persos[0].combats };
  return { temps: victoire && !victoire.exces ? victoire.temps : null, salle: Math.max(...r.persos.map(p => p.donjons[t.donjon].salles)), essais: r.mission.essais.length, etapes, film, persos: r.persos.map(p => ({ nom: p.nom, classe: p.classe, niveau: p.niveauFinal, morts: p.morts })) };
});
