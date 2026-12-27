'use strict';
// Les vainqueurs des donjons : une ligne par boss battu, avec la photo de toute l'équipe (vie/photo.js). Gardés d'une génération à l'autre et dans la sauvegarde.
// La photo est rangée serrée (sept fois plus petite) : cinq donjons pleins feraient 20 Mo à réécrire chaque minute. Seul ce que montre la liste reste en clair.
const zlib = require('zlib');
const { DONJONS } = require('../vie/photo.js'), { NOMS: CLASSES } = require('../moteur/repere/classes.js');
const DE_LA_GENERATION = 50; // en plus, les plus rapides de la génération en cours, le temps qu'elle dure
const RAPIDES = 100, PAR_CLASSE = 5; // gardés, par donjon : les 100 plus rapides, les 5 plus rapides de chaque classe dans chaque voie, et le tout premier

const neuf = () => ({ numero: 0, donjons: {}, liste: [], recentes: [], avant: null }); // recentes : les dernières clés vues, pour ne jamais compter deux fois la même
const plusVite = (a, b) => a.temps - b.temps || a.id - b.id;

const serrer = v => { const { cle, id, donjon, voie, temps, tours, jour, date, exces, equipe, ...reste } = v; // -> la ligne de la liste, et tout le reste dans `fiche`
  return { cle, id, donjon, voie, temps, tours, jour, date, exces, equipe: equipe.map(q => ({ id: q.id, nom: q.nom, classe: q.classe, niveau: q.niveau, morts: q.morts, pdv: q.pdv, pdvMax: q.pdvMax })), fiche: zlib.deflateRawSync(JSON.stringify({ ...reste, equipe })) }; };
const ouvrir = ({ fiche, ...v }) => ({ ...v, ...JSON.parse(zlib.inflateRawSync(fiche)) });

// Une sauvegarde d'avant la version 3.1 ne gardait pas les photos : on note seulement qu'il y a eu des victoires.
function reprendre(E) {
  if (E.vainqueurs) { const V = E.vainqueurs; V.liste = V.liste.map(v => (v.fiche ? { ...v, fiche: Buffer.from(v.fiche) } /* une copie : sinon le fichier lu reste entier en mémoire */ : serrer(v))); return V; }
  const V = neuf(), boss = (E.etapes || []).find(e => e.cle === 'boss'), R = E.record || {};
  if (boss && boss.vies > 0) V.avant = { donjon: 'incarnam', vies: boss.vies, premier: boss.premier, jour: boss.jour, temps: R.temps ?? null, tempsPar: R.tempsPar || null };
  return V;
}
// Une génération commence (ou recommence) : ses victoires sont celles qui viennent après `depuis`.
function commencer(V, jour) { V.generation = { jour, depuis: V.numero, n: {} }; }
const dedans = (V, v) => !!V.generation && v.id > V.generation.depuis;
function ajouter(V, v, jour, date = new Date().toISOString()) { // -> faux si déjà notée (un petit monde refait après une panne d'ouvrier redonne la même)
  if (V.recentes.includes(v.cle)) return false; V.recentes.push(v.cle); if (V.recentes.length > 500) V.recentes.shift();
  const d = V.donjons[v.donjon.cle] = V.donjons[v.donjon.cle] || { ...v.donjon, victoires: 0, premier: null }, id = ++V.numero;
  if (V.generation) V.generation.n[v.donjon.cle] = (V.generation.n[v.donjon.cle] || 0) + 1;
  d.victoires++; d.premier = d.premier || id; V.liste.push(serrer({ ...v, donjon: v.donjon.cle, id, jour, date })); ranger(V, v.donjon.cle); return true;
}
function ranger(V, cle) {
  const l = V.liste.filter(v => v.donjon === cle).sort(plusVite); if (l.length <= RAPIDES) return;
  const garder = new Set(l.slice(0, RAPIDES).map(v => v.id)), places = {}; garder.add(V.donjons[cle].premier); for (const v of l.filter(v => dedans(V, v)).slice(0, DE_LA_GENERATION)) garder.add(v.id);
  for (const v of l) for (const c of new Set(v.equipe.map(q => q.classe))) { const k = v.voie + c, n = places[k] || 0; if (n < PAR_CLASSE) { places[k] = n + 1; garder.add(v.id); } }
  V.liste = V.liste.filter(v => v.donjon !== cle || garder.has(v.id));
}

// ---------------------------------------------------------------- pour le tableau de bord
const estPremier = (V, v) => V.donjons[v.donjon].premier === v.id && !(V.avant && V.avant.donjon === v.donjon); // battu avant la 3.1 : le vrai premier n'a pas de fiche
const nommer = q => ({ ...q, classe: CLASSES[q.classe] });
const resume = (V, version) => ({ version, limites: { rapides: RAPIDES, parClasse: PAR_CLASSE }, avant: V.avant, generation: V.generation ? V.generation.jour : null,
  donjons: [...DONJONS.map(({ cle, nom, boss }) => ({ cle, nom, boss })), ...Object.values(V.donjons).filter(d => !DONJONS.some(x => x.cle === d.cle))].map(({ cle, nom, boss }) => ({ cle, nom, boss, victoires: V.donjons[cle] ? V.donjons[cle].victoires : 0, gen: V.generation && V.generation.n[cle] || 0, gardees: V.liste.filter(v => v.donjon === cle).length })) });
const lister = V => V.liste.slice().sort(plusVite).map(v => ({ id: v.id, donjon: v.donjon, voie: v.voie, temps: v.temps, tours: v.tours, jour: v.jour, date: v.date, premier: estPremier(V, v), gen: dedans(V, v), exces: v.exces,
  equipe: v.equipe.map(q => ({ id: q.id, nom: q.nom, classe: CLASSES[q.classe], niveau: q.niveau, morts: q.morts, vie: q.pdv / q.pdvMax })) }));
function detail(V, id) {
  const v = V.liste.find(x => x.id === id); if (!v) return null; const { cle, donjon, ...reste } = ouvrir(v), { nom, boss } = V.donjons[donjon];
  return { ...reste, donjon: { cle: donjon, nom, boss }, premier: estPremier(V, v), rang: 1 + V.liste.filter(x => x.donjon === donjon && plusVite(x, v) < 0).length, equipe: reste.equipe.map(nommer) };
}
module.exports = { neuf, reprendre, commencer, ajouter, resume, lister, detail, RAPIDES, PAR_CLASSE };
