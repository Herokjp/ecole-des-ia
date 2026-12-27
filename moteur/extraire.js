'use strict';
// Lit les données du jeu (cartes, sorts, monstres) comme l'IA joueuse : game\scripts\data\maps.zip et sql\20-game.sql.
// Lecture seule. Résultat : donnees/jeu.json, un petit fichier que l'école relit à chaque lancement.
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
const val = c => ALPHABET.indexOf(c);

function lireZip(fichier, filtre) {
  const d = fs.readFileSync(fichier);
  const fin = d.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let pos = d.readUInt32LE(fin + 16);
  const sortie = [];
  for (let n = d.readUInt16LE(fin + 10); n > 0; n--) {
    const methode = d.readUInt16LE(pos + 10), taille = d.readUInt32LE(pos + 20), lNom = d.readUInt16LE(pos + 28);
    const local = d.readUInt32LE(pos + 42), nom = d.toString('utf8', pos + 46, pos + 46 + lNom);
    pos += 46 + lNom + d.readUInt16LE(pos + 30) + d.readUInt16LE(pos + 32);
    if (!filtre(nom)) continue;
    const debut = local + 30 + d.readUInt16LE(local + 26) + d.readUInt16LE(local + 28);
    const brut = d.subarray(debut, debut + taille);
    sortie.push([nom, (methode === 8 ? zlib.inflateRawSync(brut) : brut).toString('utf8')]);
  }
  return sortie;
}

// Décors cliquables : image -> 1 si on peut le traverser, 0 sinon.
function lireDecors(data) {
  const defs = new Map(lireZip(path.join(data, 'objects.zip'), n => n.endsWith('.lua'))
    .flatMap(([, t]) => [...t.matchAll(/RegisterIODef\((\d+)\s*,[^{]*\{[^}]*\}\s*(,\s*true)?/g)]).map(x => [+x[1], !!x[2]]));
  const table = /GfxToObjectId\s*=\s*\{([\s\S]*?)\n\}/.exec(fs.readFileSync(path.join(data, 'InteractiveObjects.lua'), 'utf8'));
  return new Map(table ? [...table[1].matchAll(/\[(\d+)\]\s*=\s*(\d+)/g)].filter(x => defs.has(+x[2])).map(x => [+x[1], defs.get(+x[2])]) : []);
}

// Certaines cartes sont chiffrées dans leur fichier (CryptManager.decryptMapData ; la clé est le 3e champ de MapDef).
function dechiffrer(data, cle) {
  if ((data.match(/\d/g) || []).length <= 1000) return data; // isMapCiphered
  let k = ''; for (let i = 0; i + 2 <= cle.length; i += 2) k += String.fromCharCode(parseInt(cle.substr(i, 2), 16));
  try { k = decodeURIComponent(k); } catch { k = unescape(k); }
  let somme = 0; for (const c of k) somme += c.charCodeAt(0) % 16;
  const c = (somme % 16) * 2; let r = '';
  for (let i = 0; i + 2 <= data.length; i += 2) r += String.fromCharCode(parseInt(data.substr(i, 2), 16) ^ k.charCodeAt((i / 2 + c) % k.length));
  return r;
}

// Une case = un chiffre hexadécimal : 1 marchable en combat (décors compris), 2 marchable sans compter les décors, 4 laisse passer la vue, 8 porte un décor (on la traverse, on ne s'y téléporte pas).
function carte(texte, decors) {
  const m = /MapDef\(\s*(\d+),\s*"[^"]*",\s*"([^"]*)",\s*"([^"]+)",\s*(\d+),\s*(\d+)/.exec(texte);
  if (!m) return null;
  m.splice(2, 2, dechiffrer(m[3], m[2]));
  if (m[2].length % 10) return null;
  let cases = '';
  for (let i = 0; i + 10 <= m[2].length; i += 10) {
    const v0 = val(m[2][i]), v2 = val(m[2][i + 2]), v7 = val(m[2][i + 7]);
    const objet = ((v0 & 2) << 12) | ((v7 & 1) << 12) | (val(m[2][i + 8]) << 6) | val(m[2][i + 9]);
    const nue = (v0 & 32) > 0 && ((v2 & 56) >> 3) >= 2, vue = (v0 & 1) === 1;
    const bloque = decors.has(objet) && !decors.get(objet);
    cases += ((nue && !bloque ? 1 : 0) + (nue ? 2 : 0) + (vue ? 4 : 0) + (decors.has(objet) ? 8 : 0)).toString(16);
  }
  const pos = /map\.positions\s*=\s*"([^"]*)"/.exec(texte);
  const places = (pos ? pos[1] : '').split('|').map(t => (t.match(/../g) || []).map(s => val(s[0]) * 64 + val(s[1])));
  const liste = /allowedMobGrades\s*=\s*\{([\s\S]*?\})\s*,?\s*\}/.exec(texte);
  const monstres = liste ? [...liste[1].matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*\}/g)].map(x => [+x[1], +x[2]]) : [];
  const max = /mobGroupsMaxSize\s*=\s*(\d+)/.exec(texte);
  return { id: +m[1], w: +m[3], h: +m[4], cases, places, monstres, groupeMax: max ? +max[1] : 0 };
}

// Où est rangée chaque carte : [zone, région, filtre sur le nom du fichier]. Astrub et les alentours sont reconnus à leur sous-zone.
const ZONES = [
  ['incarnam', 'incarnam', n => /^incarnam\/[^/]+\.lua$/.test(n) || /^zaaps\/(10297|10304|10317|10349)_/.test(n) || /^unsorted\/(10291|10332)_/.test(n)], // 10291 et 10332 (combat de la quête 193) sont mal rangées mais bien à Incarnam
  ['donjon', 'incarnam', n => /^dungeons\/Incarnam\/1036[0-3]_/.test(n)], // le donjon d'Incarnam : 3 salles puis le Milimilou
  ['donjon', 'champs', n => /^dungeons\/Fields\/97(6[89]|7[0-4])_/.test(n)], // le donjon des Champs : 7 salles
  ['donjon', 'ensable', n => /^dungeons\/Sandy\/101(5[5-9]|6[0-4])_/.test(n)], // le donjon Ensablé : son entrée (10155) et 9 salles
  ['donjon', 'bouftous', n => /^dungeons\/Gobball\/20(7[3-79]|8[0-3])_/.test(n)], // le donjon des Bouftous : 10 salles (2078 n'existe pas)
  ['donjon', 'larves', n => /^amakna\/(6691|6693|6710|6721|6903|6723|6811|8203)_/.test(n)], // le donjon des Larves : 8 salles
  ['', '', n => /^(astrub|zaaps|unsorted|houses|amakna|cania|dungeons\/(Fields|Crackler|Gobball|AmaknaCastleRat))\/[^/]+\.lua$/.test(n)], // rangées par sous-zone
];
// Sous-zones de l'aire 18, la seule hors Incarnam ouverte sans abonnement (Player.isMissingSubscription ; table world_base_sub_areas, sql/10-02-login.sql).
const SOUS_ZONES_ASTRUB = new Set([92, 95, 96, 97, 98, 99, 100, 101, 173, 174, 278, 318, 335, 336]);
// Les 7 sous-zones voisines : Berceau, Abraknydes, Blops, Porkass, Champ du Repos, Montagne des Craqueleurs, Souterrain du Château d'Amakna.
const SOUS_ZONES_ALENTOURS = new Set([30, 169, 177, 178, 102, 2, 181]), SANS_ACCES = new Set([1866, 2068, 910, 911, 915, 937]), COULOIR_DES_LARVES = new Set([1050, 1051, 1052, 6684]); // deux cartes de la Montagne et quatre d'Amakna où rien ne mène
// Amakna jusqu'à la Péninsule des Gelées, sans aucun donjon (mêmes sous-zones que monde/extraire-monde.js).
const SOUS_ZONES_AMAKNA = new Set([1, 3, 4, 5, 6, 7, 8, 9, 10, 12, 22, 27, 28, 31, 87, 103, 170, 179, 180, 276, 277, 479, 480, 481, 482, 483, 484, 485, 486, 488, 490]);
const sousZone = texte => { const m = /MapDef\(\s*\d+,\s*"[^"]*",\s*"[^"]*",\s*"[^"]+",\s*\d+,\s*\d+,\s*-?\d+,\s*-?\d+,\s*(-?\d+)/.exec(texte); return m ? +m[1] : -1; };
const regionDe = (texte, nom) => { const id = +(/MapDef\(\s*(\d+)/.exec(texte) || [])[1], s = sousZone(texte);
  return SOUS_ZONES_ASTRUB.has(s) ? 'astrub' : (SOUS_ZONES_ALENTOURS.has(s) && !SANS_ACCES.has(id)) || COULOIR_DES_LARVES.has(id) ? 'alentours' : SOUS_ZONES_AMAKNA.has(s) && !nom.startsWith('dungeons/') && !SANS_ACCES.has(id) ? 'amakna' : null; };
const chaines = l => [...l.matchAll(/'((?:[^'\\]|\\.|'')*)'/g)].map(x => x[1].replace(/\\'/g, "'").replace(/\\r|\\n/g, '').trim());

// Les donjons de la zone (scripts d'origine : dungeons/Incarnam.lua, Fields.lua, Sandy.lua, Gobball.lua ; les salles des Larves sont dans SallesRestaurees.lua) : chaque espèce d'un groupe une fois, d'un grade tiré au hasard.
// Entrée : la carte où attend le PNJ qui prend la clef (npcs/dungeons/886, 780, 798, 174) ; celui des Larves est ouvert à tous ; clef : Dungeons.lua ; boss : monsters.isBoss, sinon (Milimilou) le premier de la dernière salle.
const DONJONS = [
  { cle: 'incarnam', nom: "Donjon d'Incarnam", fichier: /Incarnam\.lua$/, entree: 10359, clef: 8545, boss: 1001 },
  { cle: 'champs', nom: 'Donjon des Champs', fichier: /Fields\.lua$/, entree: 7453, clef: 8143, boss: 799 },
  { cle: 'ensable', nom: 'Donjon Ensablé', fichier: /Sandy\.lua$/, entree: 10155, clef: 8437, boss: 928 },
  { cle: 'bouftous', nom: 'Donjon des Bouftous', fichier: /Gobball\.lua$/, entree: 1856, clef: 1568, boss: 147 },
  { cle: 'larves', nom: 'Donjon des Larves', fichier: /SallesRestaurees\.lua$/, entree: 6684, clef: null, boss: 457 },
];
function lireSalles(data, fichier) {
  const lus = lireZip(path.join(data, 'dungeons.zip'), n => fichier.test(n)); if (!lus.length) throw new Error(`Il manque le fichier ${fichier.source.replace(/\\|\$/g, '')} dans dungeons.zip : le jeu est trop ancien, mets-le à jour`);
  const texte = lus[0][1];
  const lire = t => [...t.matchAll(/\{\s*(\d+)\s*,\s*\{([^}]*)\}/g)].map(x => [+x[1], x[2].split(',').map(Number)]);
  if (/SallesRestaurees/.test(fichier.source)) return [...texte.split(/-- Donjon des Larves[^\n]*\n/)[1].split(/\n-- /)[0].matchAll(/mapInfos\[(\d+)\] = \{groupCell = \d+, group = \{([\s\S]*?)\n\}/g)].map(x => ({ carte: +x[1], groupe: lire(x[2]) }));
  const groupes = {};
  for (const g of texte.matchAll(/local (group\d+) = \{([\s\S]*?)\n\}/g))
    groupes[g[1]] = lire(g[2]);
  return [...texte.matchAll(/\[(\d+)\]\s*=\s*\{groupCell = \d+, group = (group\d+)/g)].map(x => ({ carte: +x[1], groupe: groupes[x[2]] }));
}

// Les fichiers sql 21 à 29 sont joués après 20-game.sql à l'installation (lancer.ps1) : on applique leurs UPDATE.
const COLONNES = { sorts: { nom: 'nom', effectTarget: 'cibles', type: 'type', invalid_state: 'interdits', needed_state: 'requis' },
  monsters: { name: 'nom', grades: 'grades', stats: 'stats', statsInfos: 'infos', spells: 'sorts', pdvs: 'pdv', points: 'points', inits: 'inits', exps: 'xp', AI_Type: 'ia' } };
function corriger(dossier, tables) {
  for (const f of fs.readdirSync(dossier).filter(f => /^2[1-9]-.*\.sql$/.test(f)).sort())
    for (const m of fs.readFileSync(path.join(dossier, f), 'utf8').matchAll(/^UPDATE `(sorts|monsters)` SET (.*) WHERE \(?`id` ?= ?'?(\d+)'?\)?;\r?$/gm))
      for (const table of tables[m[1]]) {
        const fiche = table[m[3]];
        if (!fiche) continue;
        for (const c of m[2].matchAll(/`(\w+)` ?= ?(?:'((?:[^'\\]|\\.|'')*)'|(-?\d+))/g)) {
          const v = c[2] === undefined ? c[3] : c[2].replace(/\\'/g, "'").replace(/\\r|\\n/g, '').trim(), niveau = /^lvl([1-6])$/.exec(c[1]), nom = COLONNES[m[1]][c[1]];
          if (niveau && fiche.niveaux) fiche.niveaux[niveau[1] - 1] = v;
          else if (nom) fiche[nom] = nom === 'type' || nom === 'ia' ? +v : v;
        }
      }
}

function extraire(racine, sortsDesClasses) {
  const data = path.join(racine, 'game', 'scripts', 'data');
  const decors = lireDecors(data);
  const cartes = [], deja = new Set(), fixes = [];
  // combats imposés par les PNJ (forceFight : quêtes 191 et 193 à Incarnam, 43 à Astrub)
  const imposes = [], pnjQuiSeBattent = new Set();
  for (const [nom, t] of lireZip(path.join(data, 'npcs.zip'), n => /^(incarnam|astrub)\/.*\.lua$/.test(n)))
    for (const x of t.matchAll(/forceFight\(\{\s*-?\d+\s*,\s*\{([\s\S]*?)\}\s*\}\s*\)/g)) {
      pnjQuiSeBattent.add(+/\/(\d+)_/.exec(nom)[1]);
      for (const y of x[1].matchAll(/\{\s*(\d+)\s*,\s*\{/g)) imposes.push(+y[1]);
    }
  const zones = new Map(); // nom du fichier -> sa zone (la première qui le veut)
  for (const [nom, texte] of lireZip(path.join(data, 'maps.zip'), n => { const z = ZONES.find(([, , f]) => f(n)); if (z) zones.set(n, z); return !!z; })) {
    let [zone, region] = zones.get(nom);
    if (!region) zone = region = regionDe(texte, nom);
    if (!region) continue;
    const c = carte(texte, decors);
    if (!c || (c.id >= 20000 && c.id <= 29999) || deja.has(c.id)) continue; // jeu de base seulement
    c.monstres = c.monstres.filter(([id]) => !(id >= 9900 && id <= 9999));
    const pnj = /map\.npcs\s*=\s*\{([\s\S]*?)\n\}/.exec(texte), fixe = (region === 'astrub' || region === 'amakna') && /map\.staticGroups\s*=/.test(texte); // les groupes fixes d'Incarnam (épouvantails) restent dehors, comme en v3
    const force = region === 'astrub' && !!pnj && [...pnj[1].matchAll(/\[(\d+)\]/g)].some(x => pnjQuiSeBattent.has(+x[1]));
    if ((!c.monstres.length && zone !== 'donjon' && !fixe && !force) || !c.places[0]?.length || !c.places[1]?.length) continue;
    if (fixe) for (const g of texte.matchAll(/mobGroup\w*\s*=\s*\{([\s\S]*?)\n\}/g)) for (const x of g[1].matchAll(/\{\s*(\d+)\s*,\s*\{/g)) fixes.push(+x[1]);
    if (region !== 'incarnam' && c.places.slice(0, 2).some(l => !l.some(x => parseInt(c.cases[x], 16) & 1))) continue; // 10155 : aucune place de combat n'est sur une case marchable
    deja.add(c.id); c.zone = zone; c.region = region;
    cartes.push(c);
  }
  cartes.sort((a, b) => a.id - b.id);
  const donjons = DONJONS.map(({ fichier, ...d }) => ({ ...d, salles: lireSalles(data, fichier) }));
  const especes = new Set([...imposes, ...fixes, ...cartes.flatMap(c => c.monstres.map(x => x[0])), ...donjons.flatMap(d => d.salles).flatMap(s => s.groupe.map(x => x[0]))]);
  const sql = fs.readFileSync(path.join(racine, 'sql', '20-game.sql'), 'utf8');
  // Monstres uniques posés au démarrage du serveur dans un groupe de ces sous-zones (table extra_monster : avis de recherche, archimonstres).
  for (const m of sql.matchAll(/^INSERT INTO `extra_monster` VALUES \((\d+), (.*)\);\r?$/gm)) if (/, '([\d,]*)', -?\d+$/.exec(m[2])?.[1].split(',').some(z => SOUS_ZONES_ASTRUB.has(+z) || SOUS_ZONES_ALENTOURS.has(+z) || SOUS_ZONES_AMAKNA.has(+z))) especes.add(+m[1]);
  const monstres = {}, invocations = {}, voulus = new Set(sortsDesClasses.map(Number)), invoques = new Set();
  const lignesSorts = [...sql.matchAll(/^INSERT INTO `sorts` VALUES \((\d+), (.*)\);\r?$/gm)];
  // ce que les sorts des classes invoquent (181, 185), et les sorts déclenchés par leurs pièges et glyphes (400, 401)
  for (const m of lignesSorts) if (voulus.has(+m[1])) for (const e of m[2].matchAll(/['|,](181|185|400|401);(\d+);/g)) (e[1] === '181' || e[1] === '185' ? invoques : voulus).add(+e[2]);
  // ce que les monstres invoquent (181), de proche en proche : Blop -> Biblop -> Blop, Tronknyde -> Arakne…
  const sortsDe = new Map([...sql.matchAll(/^INSERT INTO `monsters` VALUES \((\d+), (.*)\);\r?$/gm)].map(m => [+m[1], (chaines(m[2])[5] || '').split(/[|;]/).filter(Boolean).map(x => +x.split('@')[0])]));
  const appelsDe = new Map(lignesSorts.map(m => [+m[1], [...m[2].matchAll(/['|,]181;(\d+);/g)].map(e => +e[1])]));
  for (const liste of [especes, invoques]) for (const id of liste) for (const s of sortsDe.get(id) || []) for (const x of appelsDe.get(s) || []) if (!especes.has(x)) invoques.add(x); // un Set se parcourt aussi sur ce qu'on y ajoute
  for (const m of sql.matchAll(/^INSERT INTO `monsters` VALUES \((\d+), (.*)\);\r?$/gm)) {
    if (!especes.has(+m[1]) && !invoques.has(+m[1])) continue;
    const c = chaines(m[2]), fin = /, (\d+), '([^']*)', (\d+), (\d+), (\d+), (-?\d+), (\d+), (\d+)$/.exec(m[2]);
    if (c.length < 10 || !fin) continue;
    const fiche = { nom: c[0], grades: c[1], stats: c[3], infos: c[4], sorts: c[5], pdv: c[6], points: c[7], inits: c[8], xp: c[9], ia: +fin[3] };
    if (especes.has(+m[1])) monstres[m[1]] = fiche;
    if (invoques.has(+m[1])) invocations[m[1]] = fiche;
    for (const x of c[5].split(/[|;]/)) if (x) voulus.add(+x.split('@')[0]);
  }
  for (const m of lignesSorts) if (voulus.has(+m[1])) for (const e of m[2].matchAll(/['|,]40[012];(\d+);/g)) voulus.add(+e[1]); // les pièges et glyphes des monstres (Blyphe, 402)
  const sorts = {};
  for (const m of lignesSorts) {
    if (!voulus.has(+m[1])) continue;
    const c = chaines(m[2]), t = /', (-?\d+), (\d+), '[^']*', '[^']*'$/.exec(m[2]);
    sorts[m[1]] = { nom: c[0], niveaux: c.slice(2, 8), cibles: c[8], type: t ? +t[1] : 0, interdits: c[9] || '', requis: c[10] || '' };
  }
  corriger(path.join(racine, 'sql'), { sorts: [sorts], monsters: [monstres, invocations] });
  return { cartes, monstres, invocations, sorts, donjon: donjons[0].salles, donjons };
}

module.exports = { extraire, corriger, dechiffrer };
if (require.main === module) {
  const racine = process.argv[2], sortie = path.join(__dirname, '..', 'donnees', 'jeu.json');
  const C = require('./repere/classes.js');
  const d = extraire(racine, Object.values(C.SORTS).flatMap(s => Object.keys(s)).concat(0));
  fs.writeFileSync(sortie, JSON.stringify(d));
  console.log(`${d.cartes.length} cartes, ${Object.keys(d.monstres).length} monstres, ${Object.keys(d.sorts).length} sorts -> ${sortie}`);
}
