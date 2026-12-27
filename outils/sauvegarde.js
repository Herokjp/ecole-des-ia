'use strict';
// Sauvegarde sûre : trois fichiers tournants. On écrit à côté, on renomme par-dessus le PLUS VIEUX, donc la dernière bonne
// sauvegarde n'est jamais touchée. À la lecture, on prend la plus récente dont l'empreinte est juste.
const fs = require('fs'), path = require('path'), v8 = require('v8'), { createHash } = require('crypto');

const MARQUE = 'ECOLE-DES-IA 1 ', COPIES = 3, ENTETE = 512;
const OCCUPE = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY', 'UNKNOWN']); // antivirus, OneDrive, indexation de Windows
const dormir = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const empreinte = b => createHash('sha256').update(b).digest('hex');

// Refait une opération que Windows refuse parce qu'un autre programme tient le fichier.
function insister(action, dureeMs = 2000) {
  for (let attente = 10, total = 0; ; attente = Math.min(250, attente * 2)) {
    try { return action(); } catch (e) { if (!OCCUPE.has(e.code) || total >= dureeMs) throw e; dormir(attente); total += attente; }
  }
}
function ecrireEtFermer(fichier, morceaux) {
  const f = insister(() => fs.openSync(fichier, 'w'));
  try { for (const m of morceaux) { const b = Buffer.isBuffer(m) ? m : Buffer.from(m); for (let i = 0; i < b.length;) i += fs.writeSync(f, b, i, b.length - i); } fs.fsyncSync(f); } finally { fs.closeSync(f); }
}
// Pour un fichier simple (JSON, texte) : jamais à moitié écrit.
function ecrireAtomique(fichier, contenu) {
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  ecrireEtFermer(fichier + '.tmp', [contenu]);
  insister(() => fs.renameSync(fichier + '.tmp', fichier));
}

// Remplace chaque objet qui a une méthode versJSON() par son résultat ; le reste est gardé tel quel (Map, Set, Float32Array compris).
function aplatir(v, vus = new Map()) {
  if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
  if (vus.has(v)) return vus.get(v);
  vus.set(v, v);
  let r = v;
  if (typeof v.versJSON === 'function') r = aplatir(v.versJSON(), vus);
  else if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const x = aplatir(v[i], vus); if (x !== v[i]) { if (r === v) r = v.slice(); r[i] = x; } } }
  else if (v instanceof Map) { for (const [k, y] of v) { const x = aplatir(y, vus); if (x !== y) { if (r === v) r = new Map(v); r.set(k, x); } } }
  else if (!(v instanceof Set) && !(v instanceof Date)) { for (const k of Object.keys(v)) { const x = aplatir(v[k], vus); if (x !== v[k]) { if (r === v) r = { ...v }; r[k] = x; } } }
  vus.set(v, r);
  return r;
}

const place = (dossier, nom, i) => path.join(dossier, `${nom}-${i}.sauve`);
function lireEntete(fichier) {
  let f;
  try {
    f = insister(() => fs.openSync(fichier, 'r'), 500);
    const b = Buffer.alloc(ENTETE), n = fs.readSync(f, b, 0, ENTETE, 0), t = b.toString('utf8', 0, n);
    return t.startsWith(MARQUE) ? JSON.parse(t.slice(MARQUE.length)) : null;
  } catch { return null; } finally { if (f !== undefined) fs.closeSync(f); }
}
function lireUn(fichier) {
  const e = lireEntete(fichier); if (!e) throw new Error('début illisible');
  const b = insister(() => fs.readFileSync(fichier)).subarray(ENTETE);
  if (b.length !== e.taille) throw new Error(`fichier coupé (${b.length} octets sur ${e.taille})`);
  if (empreinte(b) !== e.empreinte) throw new Error('contenu abîmé');
  return { ...e, objet: v8.deserialize(b) };
}
const candidats = (dossier, nom) => {
  const l = []; for (let i = 1; i <= COPIES; i++) l.push(place(dossier, nom, i));
  l.push(path.join(dossier, nom + '.tmp')); // écrite en entier mais jamais renommée : elle compte aussi
  return l.filter(f => fs.existsSync(f));
};

// `version` : numéro de forme choisi par l'école, rendu tel quel par lire().
function sauver(dossier, objet, { nom = 'ecole', version = 1 } = {}) {
  fs.mkdirSync(dossier, { recursive: true });
  const corps = v8.serialize(aplatir(objet));
  const places = []; for (let i = 1; i <= COPIES; i++) { const f = place(dossier, nom, i), e = lireEntete(f); places.push({ f, numero: e ? e.numero : 0 }); }
  const tmp = path.join(dossier, nom + '.tmp'), enAttente = lireEntete(tmp);
  const numero = Math.max(enAttente ? enAttente.numero : 0, ...places.map(p => p.numero)) + 1, date = new Date().toISOString();
  const entete = Buffer.alloc(ENTETE, ' '); entete.write(MARQUE + JSON.stringify({ numero, version, date, taille: corps.length, empreinte: empreinte(corps) })); entete[ENTETE - 1] = 10;
  ecrireEtFermer(tmp, [entete, corps]);
  places.sort((a, b) => a.numero - b.numero);
  let derniere;
  for (const p of places.slice(0, COPIES - 1)) { // jamais la plus récente
    try { insister(() => fs.renameSync(tmp, p.f)); return { fichier: p.f, numero, date, octets: corps.length + ENTETE }; } catch (e) { derniere = e; if (!OCCUPE.has(e.code)) throw e; }
  }
  const e = new Error(`Sauvegarde gardée dans ${path.basename(tmp)} : un autre programme (antivirus ?) bloque les fichiers de ${dossier}.`); e.code = 'BLOQUEE'; e.cause = derniere; throw e;
}

// null s'il n'y a rien ; sinon { objet, version, numero, date, abimees: [{fichier, raison}] }. objet = null si tout est abîmé
// (les fichiers sont alors mis de côté en « .abimee », jamais effacés).
function lire(dossier, { nom = 'ecole' } = {}) {
  const l = candidats(dossier, nom).map(f => ({ f, e: lireEntete(f) })).sort((a, b) => (b.e ? b.e.numero : 0) - (a.e ? a.e.numero : 0));
  if (!l.length) return null;
  const abimees = [];
  for (const { f } of l) {
    try { return { ...lireUn(f), fichier: f, abimees }; } catch (e) { abimees.push({ fichier: path.basename(f), raison: e.message }); }
  }
  for (const { f } of l) try { fs.renameSync(f, f + '.abimee'); } catch {}
  return { objet: null, version: 0, numero: 0, date: null, abimees };
}
// Garde les sauvegardes d'une autre version sous un autre nom, pour ne pas les recouvrir. Rend les nouveaux noms.
function mettreAPart(dossier, { nom = 'ecole', suffixe = '.ancienne' } = {}) {
  return candidats(dossier, nom).map(f => { let g = f + suffixe; for (let i = 2; fs.existsSync(g); i++) g = `${f}${suffixe}-${i}`; insister(() => fs.renameSync(f, g)); return path.basename(g); });
}
module.exports = { sauver, lire, mettreAPart, ecrireAtomique };
