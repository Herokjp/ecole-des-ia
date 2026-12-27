'use strict';
// Lit le monde des persos (Incarnam, Astrub, les zones qui l'entourent et leurs donjons) dans l'installation du joueur (lecture seule) et écrit donnees/monde.json :
// cartes, sorties, PNJ, quêtes, objets, butins, plus les vrais scripts Lua utiles (exécutés tels quels par monde.js).
// Rien n'est recopié à la main : zips de game/scripts/data, fichiers Lua et SQL joués dans le même ordre que l'installation.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { creerLua, Table, table, liste, SUR } = require('./lua.js');

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
const val = c => ALPHABET.indexOf(c);
const majuscule = t => t.charAt(0).toUpperCase() + t.slice(1);

function ouvrirZip(fichier) { // -> { noms, lire(nom) }
  const d = fs.readFileSync(fichier), table = new Map();
  const fin = d.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let pos = d.readUInt32LE(fin + 16);
  for (let n = d.readUInt16LE(fin + 10); n > 0; n--) {
    const lNom = d.readUInt16LE(pos + 28);
    table.set(d.toString('utf8', pos + 46, pos + 46 + lNom), [d.readUInt16LE(pos + 10), d.readUInt32LE(pos + 20), d.readUInt32LE(pos + 42)]);
    pos += 46 + lNom + d.readUInt16LE(pos + 30) + d.readUInt16LE(pos + 32);
  }
  return { noms: [...table.keys()].filter(n => n.endsWith('.lua')), lire(nom) {
    const [methode, taille, local] = table.get(nom), debut = local + 30 + d.readUInt16LE(local + 26) + d.readUInt16LE(local + 28), brut = d.subarray(debut, debut + taille);
    return (methode === 8 ? zlib.inflateRawSync(brut) : brut).toString('utf8');
  } };
}

// ---------- SQL ----------
// Les valeurs d'une ligne « (1, 'texte', 0.5) » ; les '' et \' sont compris.
function valeurs(t) {
  const r = []; let i = 0;
  while (i < t.length) {
    while (t[i] === ' ' || t[i] === ',') i++;
    if (i >= t.length) break;
    if (t[i] === "'") {
      let s = ''; i++;
      for (;;) { const c = t[i]; if (c === undefined) break; if (c === '\\') { const e = t[i + 1]; s += e === 'r' || e === 'n' ? ' ' : e; i += 2; } else if (c === "'") { if (t[i + 1] === "'") { s += "'"; i += 2; } else { i++; break; } } else { s += c; i++; } }
      r.push(s);
    } else { let j = i; while (j < t.length && t[j] !== ',') j++; const m = t.slice(i, j).trim(); r.push(m === 'NULL' ? null : Number(m)); i = j; }
  }
  return r;
}
// Joue les INSERT / UPDATE simples / DROP des tables voulues, dans l'ordre des fichiers (lancer.ps1 : tous les « ^[12]\d-*.sql » par nom).
function lireSql(dossier, tables) {
  const T = Object.fromEntries(tables.map(t => [t, { colonnes: [], lignes: [] }]));
  for (const f of fs.readdirSync(dossier).filter(n => /^[12]\d-.*\.sql$/.test(n)).sort()) {
    const texte = fs.readFileSync(path.join(dossier, f), 'utf8');
    let creation = null;
    for (const l of texte.split('\n')) {
      let m;
      if (creation) { if ((m = /^\s*`(\w+)`/.exec(l))) { creation.colonnes.push(m[1]); continue; } if (/^\s*\)/.test(l)) creation = null; continue; }
      if (!/^(INSERT|UPDATE|DROP|CREATE)/.test(l)) continue;
      if ((m = /^DROP TABLE IF EXISTS `(\w+)`/.exec(l)) && T[m[1]]) { if (T[m[1]].lignes.length) T[m[1]].avant = T[m[1]].lignes; T[m[1]].lignes = []; T[m[1]].colonnes = []; continue; } // `avant` : la table remplacée par une mise à jour
      if ((m = /^CREATE TABLE `(\w+)`/.exec(l)) && T[m[1]]) { creation = T[m[1]]; continue; }
      if ((m = /^INSERT INTO `(\w+)` VALUES \((.*)\);\s*$/.exec(l)) && T[m[1]]) { T[m[1]].lignes.push(m[2]); continue; }
      if ((m = /^UPDATE `(\w+)` SET (.*) WHERE `?(\w+)`? = '?(\d+)'?;\s*$/.exec(l)) && T[m[1]]) (T[m[1]].maj ||= []).push([m[2], m[3], m[4]]);
    }
  }
  return (nom, garder, ancienne) => { // lignes sous forme d'objets { colonne: valeur }
    const t = T[nom], r = [];
    for (const l of ancienne ? t.avant || [] : t.lignes) { const v = valeurs(l); if (garder && !garder(v)) continue; r.push(Object.fromEntries(t.colonnes.map((c, i) => [c, v[i]]))); }
    if (!ancienne) for (const [set, cle, id] of t.maj || []) { const o = r.find(x => String(x[cle]) === id); if (o) for (const m of set.matchAll(/`(\w+)`\s*=\s*('(?:[^'\\]|\\.|'')*'|[-\d.]+)/g)) o[m[1]] = valeurs(m[2])[0]; }
    return r;
  };
}

// ---------- cartes ----------
// CryptManager.decryptMapData : certaines cartes (Écaflip, donjon…) sont chiffrées dans leur fichier.
function dechiffrer(data, cle) {
  if ((data.match(/\d/g) || []).length <= 1000) return data; // isMapCiphered
  // prepareKey : deux chiffres hexadécimaux par signe, puis %xx
  let k = ''; for (let i = 0; i + 2 <= cle.length; i += 2) k += String.fromCharCode(parseInt(cle.substr(i, 2), 16));
  try { k = decodeURIComponent(k); } catch { k = unescape(k); }
  let somme = 0; for (const c of k) somme += c.charCodeAt(0) % 16;
  const c = (somme % 16) * 2; let r = '';
  for (let i = 0; i + 2 <= data.length; i += 2) r += String.fromCharCode(parseInt(data.substr(i, 2), 16) ^ k.charCodeAt((i / 2 + c) % k.length));
  return r;
}
// Une case = un signe : 0 fermée ; 1 libre ; 2 libre mais porte un décor qu'on traverse sans s'y arrêter ; 3 décor infranchissable (GameCase.isWalkable).
// `case ouverte hors combat` = active et mouvement >= 1.
function lireCases(data, objetDuDecor, defs, animations) {
  const cases = [], decors = [];
  for (let i = 0; i * 10 + 10 <= data.length; i++) {
    const v = [...data.substr(i * 10, 10)].map(val);
    const active = (v[0] & 32) > 0, mouvement = (v[2] & 56) >> 3;
    const image = ((v[0] & 2) << 12) | ((v[7] & 1) << 12) | (v[8] << 6) | v[9], touche = (v[7] & 2) > 0; // object2, object2Interactive
    const def = defs.get(objetDuDecor.get(image));
    let c = active && mouvement >= 1 ? 1 : 0;
    if (def && c) c = def.walkable ? 2 : 3;
    if (touche && def) decors.push({ case: i, image, objet: def.id, actions: liste(def.skills), etat: animations.get(image)?.defaut });
    cases.push(c);
  }
  return { cases: cases.join(''), decors };
}
const lirePlaces = t => (t || '').split('|').filter(Boolean).map(p => (p.match(/../g) || []).map(s => val(s[0]) * 64 + val(s[1])));

// ---------- machine Lua commune à l'extraction et à la simulation ----------
const CONSTANTES = ['Breed', 'ExchangeActions', 'Experience', 'FightTypes', 'GearSlots', 'Animations', 'InteractiveObjects', 'Jobs', 'ObjectiveTypes', 'Skills', 'Dungeons'];
const MODELES = ['NPC', 'MapDef', 'Quest', 'QuestObjectives', 'InteractiveObjectDef'];
// Installe les fonctions que le serveur Java offre aux scripts (DataScriptVM.customizeEnv) et charge les fichiers. `hote` reçoit ce qu'ils déclarent.
function demarrerLua(sources, hasard, hote) {
  const vm = creerLua(hasard), rien = () => {};
  vm.pose('package', table({ path: '', loaded: new Table() })); vm.pose('require', rien);
  vm.pose('RegisterNPCDef', rien); vm.pose('RegisterMapDef', rien); vm.pose('RegisterAdminCommand', rien); vm.pose('RegisterAdminGroup', rien);
  vm.pose('RegisterExpTables', (joueurs, guildes, metiers) => { hote.xp = liste(joueurs); hote.xpMetiers = liste(metiers); });
  vm.pose('RegisterObjectForSprites', t => { hote.objetDuDecor = new Map(t.h); });
  vm.pose('RegisterObjectDef', rien);
  hote.animations = new Map();
  vm.pose('RegisterAnimation', (image, defaut, etats) => { // KeyFrame
    const a = { image, defaut, etats: {} };
    for (const [nom, e] of etats.h) a.etats[nom] = { duree: (e.get('duration') || 0) / 1000, suite: e.get('next'), ouvre: e.get('overrides')?.get('movement') };
    hote.animations.set(image, a); return [a];
  });
  vm.pose('Handlers', table({ players: new Table() }));
  if (hote.Monde) vm.pose('World', hote.Monde);
  if (hote.avant) hote.avant(vm);
  for (const [nom, texte] of sources) vm.charger(texte, nom);
  return vm;
}

// Départs : Constant.getStartMap / getStartCell ne sont pas dans l'installation (code Java), mais Breed.lua porte les mêmes valeurs : INCARNAM_STATUES.
// Vérifié à la main le 26/12/2026 : identiques pour les 12 classes. Config : start.map et start.cell valent -1 (pas de départ imposé).

// Ce qui est ouvert, dans l'ordre. Une carte hors de cette liste n'existe pas pour les persos.
const REGIONS = ['incarnam', 'astrub', 'alentours', 'amakna', 'champs', 'ensable', 'bouftous', 'larves'];
// 'alentours' : les sous-zones à monstres qui touchent Astrub à pied (demande du joueur : « toute la zone qui entoure Astrub ») : Berceau, Orée des Abraknydes, Prairie des Blops,
// Plaine des Porkass, Champ du Repos, Montagne des Craqueleurs, Souterrain du Château ; plus le couloir (1050 à 1052) et la porte (6684) des Larves, et la porte de l'Ensablé (10155).
const SOUS_ZONES_ALENTOURS = new Set([30, 169, 177, 178, 102, 2, 181]), CARTES_ALENTOURS = new Set([1050, 1051, 1052, 6684, 10155]);

// 'amakna' (demande du joueur : Amakna jusqu'aux Gelées, sans aucun donjon) : du Village et du Port jusqu'à la Péninsule des Gelées. Restent fermés : les donjons (dossier dungeons/ et leurs
// sous-zones, dont la Gelaxième Dimension), les temples, le Souterrain, et ce qui est plus loin que les Gelées (Porcos, Dragoeufs).
const SOUS_ZONES_AMAKNA = new Set([1, 3, 4, 5, 6, 7, 8, 9, 10, 12, 22, 27, 28, 31, 87, 103, 170, 179, 180, 276, 277, 479, 480, 481, 482, 483, 484, 485, 486, 488, 490]);

// Donjons : salles, clef, entrée et boss sont déduits des scripts. Les Larves n'ont ni clef ni gardien : on entre en marchant dans la porte (6684, cases 126 et 141).
const DONJONS = [
  { cle: 'incarnam', nom: "Donjon d'Incarnam", fichier: 'Incarnam.lua', script: 'IncarnamDungeon' },
  { cle: 'champs', nom: 'Donjon des Champs', fichier: 'Fields.lua', script: 'FieldDungeon' },
  { cle: 'ensable', nom: 'Donjon Ensablé', fichier: 'Sandy.lua', script: 'SandyDungeon' },
  { cle: 'bouftous', nom: 'Donjon des Bouftous', fichier: 'Gobball.lua', script: 'GobballDungeon' },
  { cle: 'larves', nom: 'Donjon des Larves', fichier: 'SallesRestaurees.lua', porte: 6684, premiere: 6691 },
];

function extraireMonde(racine) {
  const scripts = path.join(racine, 'game', 'scripts'), data = path.join(scripts, 'data');
  const lireLua = f => fs.readFileSync(path.join(scripts, f), 'utf8');
  const zips = Object.fromEntries(['animations', 'objects', 'skills', 'npcs', 'maps', 'quests', 'dungeons'].map(z => [z, ouvrirZip(path.join(data, z + '.zip'))]));
  const tout = z => zips[z].noms.sort().map(n => [`${z}/${n}`, zips[z].lire(n)]);
  const base = [['Common.lua', lireLua('Common.lua')], ...CONSTANTES.map(n => [`data/${n}.lua`, lireLua(`data/${n}.lua`)]), ...MODELES.map(n => [`models/${n}.lua`, lireLua(`models/${n}.lua`)]),
    ...tout('animations'), ...tout('objects'), ...tout('skills')];
  const parNumero = z => { const m = new Map(); for (const n of zips[z].noms) { const k = /(?:^|\/)(\d+)_[^/]*$/.exec(n); if (k) m.set(+k[1], n); } return m; };
  const fichiersCartes = parNumero('maps'), fichiersPnj = parNumero('npcs'), fichiersQuetes = parNumero('quests');
  // Quelques fichiers décrivent plusieurs PNJ (banquiers…) : le numéro est alors dans le texte.
  for (const n of zips.npcs.noms) if (!/(?:^|\/)\d+_[^/]*$/.test(n)) for (const x of zips.npcs.lire(n).matchAll(/^(?:local \w+ = )?(?:Npc|create\w+)\((\d+)/gm)) if (!fichiersPnj.has(+x[1])) fichiersPnj.set(+x[1], n);

  // Zones : world_base_areas et world_base_sub_areas.
  const sql = lireSql(path.join(racine, 'sql'), ['monsters', 'drops', 'item_template', 'itemsets', 'objectsactions', 'mobgroups_fix', 'extra_monster', 'world_base_areas', 'world_base_sub_areas']);
  const superAires = new Map(sql('world_base_areas').map(l => Object.values(l)).map(v => [v[0], v[1]]));
  const sousZones = new Map(sql('world_base_sub_areas').map(l => Object.values(l)).map(v => [v[0], { aire: v[1], superAire: superAires.get(v[1]) ?? 0, nom: v[2] }]));

  // 1) Parcours à pied et par les scripts, région après région. Incarnam d'abord (sous-zones 440 à 450, plus l'île du tutoriel, sous-zone 83, où mène Ganymède),
  // puis Astrub (aire 18, hors cartes de modération), ses alentours, puis les donjons, dont les salles sont lues dans leur script.
  const hote = {}; let vm = demarrerLua(base, () => ({ entre: a => a, reel: () => 0 }), hote);
  const G = n => vm.G.get(n), departs = {};
  for (const [classe, d] of G('INCARNAM_STATUES').h) departs[classe] = { carte: d.get(1), case: d.get(2) };
  const scriptsDonjons = {}, duBord = new Map(); // carte -> donjon
  for (const { cle, fichier, porte, premiere } of DONJONS) {
    const n = zips.dungeons.noms.find(x => path.basename(x) === fichier); if (!n) throw new Error(`Il manque le fichier ${fichier} dans dungeons.zip : le jeu est trop ancien, mets-le à jour`);
    const t = zips.dungeons.lire(n); scriptsDonjons[cle] = ['dungeons/' + n, t];
    if (cle === 'incarnam') continue;
    const suite = new Map([...t.matchAll(/\[(\d+)\]\s*=\s*\{\s*groupCell[\s\S]*?winDest\s*=\s*\{(\d+)/g)].map(x => [+x[1], +x[2]]));
    if (premiere) for (let c = premiere; suite.has(c) && c !== porte; c = suite.get(c)) duBord.set(c, cle); // ce fichier répare aussi d'autres donjons
    else for (const [de, vers] of suite) { duBord.set(de, cle); duBord.set(vers, cle); }
  }
  const regionDe = (id, m, nom) => { const s = m.get('subAreaId'); return (s >= 440 && s <= 450) || s === 83 ? 'incarnam' : duBord.get(id) || (nom.startsWith('moderation/') ? null : CARTES_ALENTOURS.has(id) || SOUS_ZONES_ALENTOURS.has(s) ? 'alentours' : sousZones.get(s)?.aire === 18 ? 'astrub' : SOUS_ZONES_AMAKNA.has(s) && !nom.startsWith('dungeons/') ? 'amakna' : null); };
  const vues = new Set(), textes = new Map(), pnjTextes = new Map(), regionCarte = new Map(), regionPnj = new Map(), frontieres = [];
  // Témoin : note les téléportations d'une case. Il arrête le script dès que celui-ci regarde ou change autre chose chez le joueur.
  const joueurTemoin = () => { const j = { vers: [], autre: false }; j[SUR] = new Proxy({}, { get: (_, k) => (k === 'teleport' ? (_p, c, cellule) => { j.vers.push([c, cellule]); } : (() => { j.autre = true; throw new Error('regarde le joueur'); })) }); return j; };
  function parcourir(region, file) {
    const dehors = [];
    while (file.length) {
      const [id, depuis] = file.shift();
      if (vues.has(id) || (id >= 20000 && id <= 29999)) continue;
      const nom = fichiersCartes.get(id); if (!nom) { vues.add(id); frontieres.push([depuis, id]); continue; }
      if (G('MAPS').get(id) === undefined) vm.charger(zips.maps.lire(nom), 'maps/' + nom);
      const m = G('MAPS').get(id);
      if (!m) throw new Error(`carte ${id} : fichier ${nom} inattendu`);
      const r = regionDe(id, m, nom);
      if (r !== region) { dehors.push([id, depuis]); continue; }
      vues.add(id); regionCarte.set(id, region); textes.set(id, ['maps/' + nom, zips.maps.lire(nom)]);
      for (const f of m.get('onMovementEnd').h.values()) { const j = joueurTemoin(); try { f(m, j, j); } catch { /* case à script : traitée en jeu */ } for (const [v] of j.vers) file.push([v, id]); }
      for (const x of textes.get(id)[1].matchAll(/:teleport\((\d+),\s*(\d+)\)/g)) file.push([+x[1], id]); // case réservée à une classe (repaire des Srams)
      for (const p of m.get('npcs').h.keys()) { const n = fichiersPnj.get(p); if (n && !pnjTextes.has(p)) { const t = zips.npcs.lire(n); pnjTextes.set(p, ['npcs/' + n, t]); regionPnj.set(p, region); for (const x of t.matchAll(/teleport\((\d+),\s*(\d+)\)/g)) file.push([+x[1], id]); } }
    }
    return dehors;
  }
  const depart0 = Object.values(departs).map(d => [d.carte, null]);
  for (const c of [10360, 10361, 10362, 10363, 10364, 6825]) depart0.push([c, null]); // atteintes par les scripts des PNJ 886 et 875, et du donjon ; revérifié par essais/monde.js
  let dehors = parcourir('incarnam', depart0);
  for (const d of G('ASTRUB_STATUES').h.values()) dehors.push([d.get(1), null]); // PNJ 888 : arrivée à la statue de sa classe
  dehors = parcourir('astrub', dehors); dehors = parcourir('alentours', dehors); dehors = parcourir('amakna', dehors);
  for (const { cle } of DONJONS) if (cle !== 'incarnam') dehors = parcourir(cle, [...dehors, ...[...duBord].filter(x => x[1] === cle).map(x => [x[0], null])]);
  for (const [id, depuis] of dehors) if (!textes.has(id)) frontieres.push([depuis, id]);
  // 2) Machine complète, dans l'ordre de Data.lua : c'est elle que monde.js relancera (cartes allégées : ni dessin ni clé).
  const alleger = t => t.replace(/"[^"\n]{120,}"/g, '""');
  // Quêtes : dossiers incarnam et astrub, plus celles qu'un PNJ gardé annonce (npc.quests).
  const quetesPnj = new Set([...pnjTextes.values()].flatMap(([, t]) => [...t.matchAll(/\.quests\s*=\s*\{([^}]*)\}/g)].flatMap(x => x[1].match(/\d+/g) || []).map(Number)));
  const quetes = [...fichiersQuetes].filter(([id, n]) => /^(incarnam|astrub)\//.test(n) || quetesPnj.has(id)).map(([, n]) => ['quests/' + n, zips.quests.lire(n)]);
  // Le troisième élément d'une source est sa région : monde.js ne charge que les régions ouvertes (Incarnam seul = exactement la version 3).
  const pnjGroupes = new Map(); for (const [id, x] of pnjTextes) if (!pnjGroupes.has(x[0])) pnjGroupes.set(x[0], [id, x, regionPnj.get(id)]);
  const suite = [...[...pnjGroupes.values()].sort((a, b) => a[0] - b[0]).map(([, x, reg]) => [...x, reg]), ...[...textes].sort((a, b) => a[0] - b[0]).map(([id, x]) => [...x, regionCarte.get(id)]),
    ...quetes.map(x => [...x, x[0].startsWith('quests/incarnam/') ? 'incarnam' : 'astrub']), ...DONJONS.map(d => [...scriptsDonjons[d.cle], d.cle]),
    ['data/Wanted.lua', lireLua('data/Wanted.lua'), 'astrub'],
    ['eventhandlers/players.lua', lireLua('eventhandlers/players.lua'), 'incarnam'], ['eventhandlers/players_jobs.lua', lireLua('eventhandlers/players_jobs.lua'), 'incarnam']];
  vm = demarrerLua([...base, ...suite], () => ({ entre: a => a, reel: () => 0 }), hote);
  const defs = new Map(G('IO_DEFS').h); for (const [id, d] of defs) defs.set(id, { id, skills: d.get('skills'), walkable: d.get('walkable') });

  // 3) SQL
  const cartes = {}, especes = new Set();
  const zoneDe = (id, s) => { const reg = regionCarte.get(id); return reg === 'astrub' || reg === 'alentours' || reg === 'amakna' ? reg : reg !== 'incarnam' || (id >= 10359 && id <= 10364) || id === 10352 ? 'donjon' : s === 83 ? 'tutoriel' : 'incarnam'; };
  const retours = {}; for (const f of sql('mobgroups_fix', v => textes.has(v[0]))) (retours[f.mapid] ||= {})[f.cellid] = { delai: f.Timer / 1000, monstres: f.groupData.split(';').filter(Boolean).map(t => t.split(',').map(Number)) };
  for (const id of [...textes.keys()].sort((a, b) => a - b)) {
    const m = G('MAPS').get(id), g = k => m.get(k);
    const { cases, decors } = lireCases(dechiffrer(g('cellsData'), g('key')), hote.objetDuDecor, defs, hote.animations);
    const w = g('width'), h = g('height');
    if (cases.length !== w * h + (w - 1) * (h - 1)) throw new Error(`carte ${id} : ${cases.length} cases`);
    const especesCarte = liste(g('allowedMobGrades')).map(x => [x.get(1), x.get(2)]).filter(([e]) => !(e >= 9900 && e <= 9999));
    const groupesFixes = liste(g('staticGroups')).map(x => ({ case: x.get(1), monstres: liste(x.get(2)).map(y => [y.get(1), liste(y.get(2))]), retour: retours[id]?.[x.get(1)] || null }));
    for (const [e] of especesCarte) especes.add(e);
    for (const f of groupesFixes) { for (const [e] of f.monstres) especes.add(e); for (const [e] of f.retour?.monstres || []) especes.add(e); }
    const sorties = [], scripts = [];
    for (const [c, f] of g('onMovementEnd').h) {
      const j = joueurTemoin(id); let pur = true;
      try { f(m, j, j); } catch { pur = false; }
      if (j.vers.length === 1) sorties.push({ case: c, vers: j.vers[0][0], versCase: j.vers[0][1], conditions: [], ...(pur ? {} : { script: true }), ...(textes.has(j.vers[0][0]) ? {} : { frontiere: true }) });
      else scripts.push(c); // la case fait autre chose qu'une téléportation : exécutée par monde.js
    }
    const o = { id, nom: path.basename(textes.get(id)[0], '.lua'), x: g('x'), y: g('y'), zone: zoneDe(id, g('subAreaId')), region: regionCarte.get(id), lieu: majuscule(sousZones.get(g('subAreaId'))?.nom || '').replace('donjondes', 'donjon des'), aire: sousZones.get(g('subAreaId'))?.aire, superAire: sousZones.get(g('subAreaId'))?.superAire, sousZone: g('subAreaId'), w, h, cases, places: lirePlaces(g('positions')),
      capacites: g('capabilities'), especes: especesCarte, groupesMax: g('mobGroupsCount'), tailleMin: g('mobGroupsMinSize'), tailleMax: g('mobGroupsMaxSize'), groupesFixes, sorties,
      pnj: [...g('npcs').h].map(([p, c]) => ({ id: p, case: c.get(1) })).filter(p => pnjTextes.has(p.id)), mecanismes: scripts.map(c => ({ type: 'case', case: c })), decors };
    if (g('onObjectUse').h.size) o.usages = [...g('onObjectUse').h.keys()]; // panneaux et phénix : cases qu'on utilise sans métier
    { const j = joueurTemoin(), phenix = []; j[SUR] = { resurrect: () => { phenix.push(1); return [true]; }, openDocument: () => {} }; for (const [cellule, f] of g('onObjectUse').h) { phenix.length = 0; f(j, 0); if (phenix.length) o.phenix = cellule; } }
    if (g('zaapCell') !== undefined) o.zaap = g('zaapCell');
    if (g('animations').h.size) o.animations = [...g('animations').h].map(([c, a]) => [c, a.image]);
    // Porte de l'Ensablé (10155) : toutes ses cases de départ sont dans des murs, aucun combat n'y est possible. On n'y met pas de monstres.
    if (o.region !== 'incarnam' && o.places.length === 2 && !o.places.every(l => l.some(x => cases[x] !== '0'))) { o.sansCombat = true; o.especes = []; o.groupesMax = 0; }
    cartes[id] = o;
  }

  // Monstres à part (World.loadExtraMonster, table extra_monster) : au démarrage du serveur, chacun est posé dans UN groupe d'une seule carte, tirée parmi toutes celles de ses sous-zones.
  // `rares` = [monstre, nombre de cartes possibles dans tout le jeu] ; `chances` = [monstre, %] : il peut aussi se glisser dans un groupe ordinaire (GameMap.spawnGroup).
  const lieuxRares = sql('extra_monster').map(f => ({ id: f.idMob, chances: f.chances, sous: new Set(String(f.subArea).split(',').filter(Boolean).map(Number)) })).filter(f => Object.values(cartes).some(c => c.region !== 'incarnam' && f.sous.has(c.sousZone)));
  const parSousZone = new Map(), utiles = new Set(lieuxRares.flatMap(f => [...f.sous])); // cartes à monstres de chaque sous-zone utile (GameMap.isPossibleToPutMonster, sans groupe fixe)
  for (const [id, nom] of fichiersCartes) {
    if (id >= 20000 && id <= 29999) continue;
    const t = zips.maps.lire(nom), z = +/MapDef\(\s*\d+(?:,\s*"[^"]*"){3}(?:,\s*-?\d+){4},\s*(-?\d+)/.exec(t)?.[1];
    if (!utiles.has(z) || !/allowedMobGrades\s*=\s*\{\s*\{/.test(t) || /mobGroupsCount\s*=\s*0\b/.test(t) || /staticGroups/.test(t)) continue;
    parSousZone.set(z, (parSousZone.get(z) || 0) + 1);
  }
  for (const f of lieuxRares) {
    let n = 0; for (const z of f.sous) n += parSousZone.get(z) || 0;
    if (!n) continue;
    for (const c of Object.values(cartes)) if (c.region !== 'incarnam' && f.sous.has(c.sousZone) && c.especes.length && c.groupesMax && !c.groupesFixes.length) { (c.rares ||= []).push([f.id, n]); if (f.chances !== -1) (c.chances ||= []).push([f.id, f.chances]); especes.add(f.id); }
  }

  // 4) Monstres (ce que le combat n'a pas : kamas, agressivité), butins, objets
  const monstres = {}, forces = new Set([...especes]);
  for (const t of [...pnjTextes.values(), ...quetes]) for (const x of t[1].matchAll(/forceFight\(\{[^\n]*?\{\{(\d+)|\{(\d{3,4}), \{\d\}\}/g)) forces.add(+(x[1] || x[2]));
  for (const m of sql('monsters', v => forces.has(v[0]))) monstres[m.id] = { nom: m.name.trim(), alignement: m.align, niveaux: m.grades.split('|').filter(Boolean).map(x => parseInt(x, 10)), kamas: [m.minKamas, m.maxKamas], agression: m.aggroDistance | 0, boss: !!m.isBoss };
  const objetsVoulus = new Set(), butins = {};
  const ajoutButin = (m, d) => { (butins[m] ||= []).push({ objet: d.objectId, taux: [d.percentGrade1, d.percentGrade2, d.percentGrade3, d.percentGrade4, d.percentGrade5], seuil: d.ceil, ...ligne(d) }); objetsVoulus.add(d.objectId); };
  const ligne = d => { let [action, condition = ''] = String(d.action).includes(':') ? d.action.split(':') : [d.action]; if (action === '1' && d.level <= 0) action = '-1'; return { action: +action, niveau: d.level, condition }; }; // DropData.normalizeAction
  for (const d of sql('drops', v => v[1] === 0 || forces.has(v[1]))) ajoutButin(d.monsterId, d); // butins[0] : tous les monstres
  // Les clefs des Champs, de l'Ensablé et des Bouftous ont disparu des butins avec la mise à jour 24-08, sans autre origine : on remet leurs lignes de l'ancienne table (20-game.sql), et seulement celles-là.
  const clefs = new Set(DONJONS.filter(d => d.script).map(d => G(d.script).get('keyID')).filter(k => !Object.values(butins).some(l => l.some(b => b.objet === k))));
  for (const d of sql('drops', v => forces.has(v[1]) && clefs.has(v[3]), true)) ajoutButin(d.monsterId, d);
  const luaTout = suite.map(x => x[1]).join('\n');
  for (const x of luaTout.matchAll(/(?:addItem|consumeItem|getItem)\((?:p,\s*)?(\d+)|BringItemObjective\(\d+,\s*\w+,\s*(\d+)|item\s*=\s*(\d+)|itemID\s*=\s*(\d+)|(?:recipeID|dungeonKeyId|TemplateID)\s*=\s*(\d+)|learnJob\(p, \w+, (\d+)\)/g)) objetsVoulus.add(+x.slice(1).find(Boolean));
  for (const x of luaTout.matchAll(/ItemStack\((\d+)|tryBuyItem\((\d+)|\{item=(\d+)/g)) objetsVoulus.add(+x.slice(1).find(Boolean));
  for (const { script } of DONJONS) if (script) objetsVoulus.add(G(script).get('keyID'));
  for (const [n, t] of base) if (/^skills\/job_(farmer|lumberjack|alchemist|fisher|miner|none)/.test(n)) for (const x of t.matchAll(/itemID\s*=\s*(\d+)|AddItem\(p, (\d+)|ItemStack\((\d+)/g)) objetsVoulus.add(+x.slice(1).find(Boolean));
  const usages = {}; for (const a of sql('objectsactions', v => objetsVoulus.has(v[0]))) (usages[a.template] ||= []).push([a.type, a.args || '']);
  const pris = new Set(), objets = {}, panos = new Set();
  const fiches = sql('item_template');
  for (const o of fiches) if (objetsVoulus.has(o.id)) panos.add(o.panoplie);
  for (const o of fiches) {
    if (!objetsVoulus.has(o.id) || pris.has(o.id)) continue; pris.add(o.id);
    const a = o.armesInfos ? o.armesInfos.split(';').map(Number) : null;
    objets[o.id] = { nom: o.name.trim(), type: o.type, niveau: o.level, pods: o.pod, pano: o.panoplie, prix: o.prix, conditions: o.conditions || '',
      effets: o.statsTemplate.split(',').filter(Boolean).map(e => { const p = e.split('#'); return [parseInt(p[0], 16), parseInt(p[1], 16) || 0, parseInt(p[2], 16) || 0, p[4] || '']; }),
      arme: a && a.length >= 7 ? { pa: a[0], min: a[1], max: a[2], cc: a[3], ec: a[4], bonusCC: a[5], deuxMains: a[6] === 1 } : null, usages: usages[o.id] || [] };
  }
  const panoplies = {};
  for (const p of sql('itemsets')) { const v = Object.values(p); if (panos.has(v[0])) panoplies[v[0]] = { nom: v[1], objets: String(v[2]).split(',').map(Number), bonus: String(v[3]).split(';').map(b => b.split(',').filter(Boolean).map(x => x.split(':').map(Number))) }; }

  // 5) PNJ et quêtes (résumés lisibles ; la vérité est dans le Lua)
  // Les noms français des PNJ sont ceux du client, déjà rangés dans le serveur (menu/pnj.txt du jar).
  const pnj = {}, noms = new Map();
  try { for (const l of ouvrirZip(path.join(racine, 'game', 'game-modules.jar')).lire('menu/pnj.txt').split('\n')) { const m = /^(\d+);(.*?)\s*$/.exec(l); if (m) noms.set(+m[1], m[2].replace(/ v\d+$/, '')); } } catch { /* sans le jar : nom du fichier Lua */ }
  for (const [id, [f]] of pnjTextes) {
    const n = G('NPCS').get(id);
    pnj[id] = { nom: noms.get(id) || path.basename(f, '.lua').replace(/^\d+_/, '').replace(/_+q?\d*/g, ' ').trim(), vend: liste(n.get('sales')).map(s => ({ objet: s.get('item'), prix: s.get('price'), monnaie: s.get('currency') })),
      troc: liste(n.get('barters')).filter(b => b.get('to').get('itemID') !== undefined && liste(b.get('from')).every(x => x instanceof Table)).map(b => ({ donne: [b.get('to').get('itemID'), b.get('to').get('quantity')], contre: liste(b.get('from')).map(x => [x.get('itemID'), x.get('quantity')]) })), quetes: liste(n.get('quests')) };
  }
  // 6) Donjons, lus dans les scripts : salle de tpDest (Dungeons.lua) -> onFightEnd -> salle suivante, jusqu'à la carte sans groupe fixe. Entrée : la carte du gardien qui propose d'entrer à qui a la clef.
  const donjons = DONJONS.map(({ cle, nom, script, porte, premiere }) => {
    const d = script ? G(script) : null, but = d ? d.get('tpDest').get(1) : premiere, salles = []; let c = but, sortie = null, entree = porte || null, gardien = null;
    while (c && G('MAPS').get(c)?.get('staticGroups').n) {
      const g = G('MAPS').get(c).get('staticGroups').get(1); salles.push({ carte: c, groupe: liste(g.get(2)).map(x => [x.get(1), liste(x.get(2))]) });
      const j = joueurTemoin(); G('MAPS').get(c).get('onFightEnd').get(4)(j, true); c = j.vers[0]?.[0]; sortie = c;
    }
    if (d) for (const [id, t] of pnjTextes) if (t[1].includes(script + ':onTalkToGateKeeper') || t[1].includes(String(d.get('keyID')))) for (const k of Object.values(cartes)) if (k.pnj.some(p => p.id === id)) {
      let reponses = [], entre = false; // faux joueur qui a la clef
      const j = {}; j[SUR] = { mapID: () => [k.id], getItem: (_, o) => [o === d.get('keyID') ? { [SUR]: { hasTxtStat: () => [false] } } : undefined], consumeItem: () => [true], ask: (_, q, l) => { reponses = l ? liste(l) : []; }, endDialog: () => {}, teleport: (_, v) => { if (v === but) entre = true; }, level: () => [200], hasEmote: () => [false], learnEmote: () => [true] };
      const n = G('NPCS').get(id), parle = r => { try { n.get('onTalk')(n, j, r); } catch { /* autre rôle de ce PNJ */ } };
      parle(0); for (const r of reponses) parle(r);
      if (entre) { entree = k.id; gardien = id; }
    }
    const derniers = salles.at(-1).groupe.map(x => x[0]), chefs = derniers.filter(x => monstres[x]?.boss);
    if (chefs.length !== 1 || !entree || !cartes[sortie]) throw new Error(`donjon ${cle} : script inattendu ${JSON.stringify([chefs, entree, sortie, salles.length])}`);
    return { cle, nom, entree, gardien, clef: d ? d.get('keyID') : null, salles, sortie, boss: chefs[0] };
  });
  const q = {};
  for (const [id, x] of G('QUESTS').h) q[id] = { etapes: liste(x.get('steps')).map(s => s.get('id')), repetable: x.get('isRepeatable') };
  const depart = {}; for (const c of Object.keys(departs)) depart[c] = departs[c];
  const monde = { version: 3, depart, cartes, donjons, pnj, objets, panoplies, butins, monstres, quetes: q, xp: hote.xp, xpMetiers: hote.xpMetiers, frontieres: frontieres.map(([de, vers]) => ({ de, vers })),
    lua: [...base, ...suite].map(([n, t, reg]) => [n, n.startsWith('maps/') ? alleger(t) : t, ...(reg ? [reg] : [])]) };
  // Quelques sorties des alentours sont sur des cases où l'on ne peut pas marcher (736, 1867, 2065) : une carte qu'aucun trajet n'atteint depuis le zaap d'Astrub est retirée.
  const M = require('./monde.js').creerMonde(monde, null, { regions: REGIONS }), file = [[7411, cartes[7411].zaap]], dejaVu = new Set(), atteintes = new Set();
  while (file.length) { const [c, cellule] = file.pop(), k = c * 1000 + cellule; if (dejaVu.has(k)) continue; dejaVu.add(k); atteintes.add(c); for (const x of M.sorties({ carte: c, case: cellule, temps: 0 })) file.push([x.vers, x.versCase]); }
  for (const id in cartes) if ((cartes[id].region === 'alentours' || cartes[id].region === 'amakna') && !atteintes.has(+id)) { delete cartes[id]; const n = textes.get(+id)[0]; monde.lua = monde.lua.filter(l => l[0] !== n); }
  for (const c of Object.values(cartes)) for (const x of c.sorties) if (!cartes[x.vers]) x.frontiere = true;
  return monde;
}

module.exports = { REGIONS, extraireMonde, demarrerLua, ouvrirZip, lireSql, dechiffrer };
if (require.main === module) {
  const sortie = path.join(__dirname, '..', 'donnees', 'monde.json'), t = Date.now();
  const m = extraireMonde(process.argv[2]);
  fs.mkdirSync(path.dirname(sortie), { recursive: true });
  fs.writeFileSync(sortie, JSON.stringify(m));
  const n = o => Object.keys(o).length;
  console.log(`${n(m.cartes)} cartes, ${n(m.pnj)} PNJ, ${n(m.objets)} objets, ${n(m.quetes)} quêtes, ${n(m.monstres)} monstres, ${fs.statSync(sortie).size >> 10} Ko en ${Date.now() - t} ms`);
  console.log('frontières', JSON.stringify(m.frontieres));
}
