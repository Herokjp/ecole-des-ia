'use strict';
// Lance l'École des IA : trouve le jeu, lit ses données (la première fois), mesure le PC, démarre l'école, ouvre le tableau de bord.
// Ne fait que LIRE le dossier du jeu ; n'écrit que dans son propre dossier.
// Codes de sortie : 0 normal, 1 problème expliqué à l'écran, 3 panne en cours de route (le .bat relance alors tout seul).
const fs = require('fs'), path = require('path'), net = require('net'), os = require('os');
const { createHash } = require('crypto'), { spawn } = require('child_process');
const { mesurer, choisir, priorite } = require('./outils/puissance.js'), { ecrireAtomique } = require('./outils/sauvegarde.js');

const DOSSIER = __dirname, JOURNAL_MAX = 5e6, ARRET_MAX = 30000, ARRET_PRESSE = 4000, PANNE_TARDIVE = 120000;
class Souci extends Error {} // problème normal : on montre la phrase, pas les détails techniques

// --- Écran et journal -------------------------------------------------------------------------------------------
// Une fois l'école en route, plus rien n'est écrit à l'écran : sous Windows, un simple clic dans la fenêtre noire bloque
// l'affichage, et tout le programme avec. Le détail va dans journal.txt.
for (const s of [process.stdout, process.stderr]) s.on('error', () => {}); // fenêtre déjà fermée : ne doit pas empêcher d'enregistrer
const journal = path.join(DOSSIER, 'journal.txt'); let ecran = true, ecrits = 0;
function noter(texte) {
  if ((ecrits += texte.length) > JOURNAL_MAX) return;
  try { fs.appendFileSync(journal, `${new Date().toLocaleString('fr-FR')}  ${texte}\r\n`); } catch {}
}
function dire(texte) { if (ecran) console.log(texte); noter(texte); }
function nouveauJournal() { try { if (fs.existsSync(journal)) fs.renameSync(journal, path.join(DOSSIER, 'journal-precedent.txt')); } catch {} }

// --- Options ----------------------------------------------------------------------------------------------------
function lireOptions(args) {
  const o = {}; for (const a of args) { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); if (m) o[m[1]] = m[2] === undefined ? true : m[2]; } return o;
}

// --- Le jeu -----------------------------------------------------------------------------------------------------
const CARTES = path.join('game', 'scripts', 'data', 'maps.zip'), SQL = path.join('sql', '20-game.sql');
function trouverInstallation(depuis, indique) {
  const lieux = [];
  if (indique) lieux.push(path.resolve(indique));
  else for (let d = path.dirname(depuis), i = 0; i < 3; i++) { lieux.push(d, path.join(d, 'installation')); if (d === path.dirname(d)) break; d = path.dirname(d); }
  let presque = null;
  for (const l of lieux) {
    const a = fs.existsSync(path.join(l, CARTES)), b = fs.existsSync(path.join(l, SQL));
    if (a && b) return l;
    if ((a || b) && !presque) presque = `J'ai trouvé le jeu dans ${l}, mais il manque ${a ? SQL : CARTES}.`;
  }
  throw new Souci(`${presque || 'Je ne trouve pas les données du jeu.'}\n\nQuoi faire : mets le dossier ecole-des-ia dans le dossier d'installation du jeu,\n` +
    `juste à côté du dossier ia-joueur (là où il y a aussi JOUER.bat et les dossiers game et sql), puis relance.\n\nEndroits regardés :\n${[...new Set(lieux)].map(l => '  - ' + l).join('\n')}`);
}

// Taille et date des fichiers du jeu, plus le code qui les lit : si l'un change, on relit tout.
function empreinteSources(racine, dossier) {
  const lignes = [], scripts = path.join(racine, 'game', 'scripts'), sql = path.join(racine, 'sql');
  const jar = path.join(racine, 'game', 'game-modules.jar'); if (fs.existsSync(jar)) { const s = fs.statSync(jar); lignes.push(`jar ${s.size} ${Math.round(s.mtimeMs)}`); } // les noms des PNJ
  for (const [d, filtre] of [[path.join(scripts, 'data'), /\.(zip|lua)$/i], [sql, /\.sql$/i], [scripts, /\.lua$/i], [path.join(scripts, 'models'), /\.lua$/i], [path.join(scripts, 'eventhandlers'), /\.lua$/i]])
    if (fs.existsSync(d)) for (const n of fs.readdirSync(d).filter(x => filtre.test(x)).sort()) { const s = fs.statSync(path.join(d, n)); lignes.push(`${n} ${s.size} ${Math.round(s.mtimeMs)}`); }
  for (const d of ['moteur', path.join('moteur', 'repere'), 'monde']) {
    const p = path.join(dossier, d); if (!fs.existsSync(p)) continue;
    for (const n of fs.readdirSync(p).filter(x => x.endsWith('.js')).sort()) lignes.push(n + ' ' + createHash('sha256').update(fs.readFileSync(path.join(p, n))).digest('hex'));
  }
  return createHash('sha256').update(lignes.join('\n')).digest('hex');
}
function morceau(...chemin) {
  const f = path.join(DOSSIER, ...chemin);
  if (!fs.existsSync(f)) throw new Souci(`Il manque un morceau du paquet : ${path.join(...chemin)}\n\nQuoi faire : dézippe de nouveau tout le dossier ecole-des-ia, puis relance.`);
  return require(f);
}
async function preparerDonnees(racine) {
  const dossier = path.join(DOSSIER, 'donnees'), jeu = path.join(dossier, 'jeu.json'), monde = path.join(dossier, 'monde.json'), temoin = path.join(dossier, 'empreinte.txt');
  const e = empreinteSources(racine, DOSSIER);
  const avant = fs.existsSync(temoin) ? fs.readFileSync(temoin, 'utf8').trim() : null;
  if (avant === e && fs.existsSync(jeu) && fs.existsSync(monde)) { dire('Données du jeu : déjà lues.'); return { jeu, monde, nouvelles: false }; }
  dire(avant ? 'Le jeu ou l\'école a changé : je relis les données du jeu (moins de deux minutes)...' : 'Première fois : je lis les données du jeu (moins de deux minutes)...');
  const t0 = Date.now();
  const { SORTS } = morceau('moteur', 'repere', 'classes.js');
  const manque = e => { throw e && e.code === 'ENOENT' && String(e.path).startsWith(racine) ? new Souci(`Il manque un fichier du jeu : ${e.path}\n\nQuoi faire : remets l'installation du jeu au complet, puis relance.`) : e; };
  let j; try { j = morceau('moteur', 'extraire.js').extraire(racine, Object.values(SORTS).flatMap(s => Object.keys(s)).concat(0)); } catch (e) { manque(e); }
  ecrireAtomique(jeu, JSON.stringify(j));
  const X = morceau('monde', 'extraire-monde.js'), extraire = X.extraireMonde || X.extraire;
  let m; try { m = await extraire(racine, j); } catch (e) { manque(e); }
  if (m) ecrireAtomique(monde, JSON.stringify(m));
  if (!fs.existsSync(monde)) throw new Error("monde/extraire-monde.js n'a rien rendu");
  ecrireAtomique(temoin, e); // en dernier : une lecture interrompue sera refaite
  dire(`Données lues en ${Math.max(1, Math.round((Date.now() - t0) / 1000))} s.`);
  return { jeu, monde, nouvelles: true };
}

// --- Une seule école à la fois ------------------------------------------------------------------------------------
// Verrou = un point de rendez-vous tenu par le programme. Le système le libère tout seul si l'école plante.
const rendezVous = nom => process.platform === 'win32' ? `\\\\.\\pipe\\${nom}` : path.join(os.tmpdir(), nom + '.sock');
function demanderAutre(adresse) { // -> { adresse, dossier } | 'muette' | null (personne)
  return new Promise(rendre => {
    let recu = ''; const c = net.connect(adresse), minuteur = setTimeout(() => { c.destroy(); rendre('muette'); }, 20000);
    c.on('data', d => { recu += d; });
    c.on('error', () => { clearTimeout(minuteur); rendre(null); });
    c.on('end', () => { clearTimeout(minuteur); try { rendre(JSON.parse(recu)); } catch { rendre('muette'); } });
  });
}
async function verrouiller(nom, infos) {
  const adresse = rendezVous(nom);
  for (let essai = 0; essai < 3; essai++) {
    const s = net.createServer(c => { c.on('error', () => {}); c.end(JSON.stringify(infos)); });
    const pris = await new Promise(rendre => { s.once('error', e => rendre(e)); s.listen(adresse, () => rendre(null)); });
    if (!pris) { s.on('error', () => {}); s.unref(); return { libre: true }; }
    const autre = await demanderAutre(adresse);
    if (autre) return { libre: false, autre };
    if (process.platform !== 'win32') try { fs.unlinkSync(adresse); } catch {} // reste d'une école plantée (Linux seulement)
    await new Promise(f => setTimeout(f, 300));
  }
  noter('Verrou impossible à poser : je continue sans.'); return { libre: true };
}

function ouvrirNavigateur(adresse) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(adresse)) return;
  const [prog, args] = process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', adresse]] : process.platform === 'darwin' ? ['open', [adresse]] : ['xdg-open', [adresse]];
  try { const p = spawn(prog, args, { stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true }); p.on('error', e => noter('Navigateur : ' + e.message)); p.unref(); } catch (e) { noter('Navigateur : ' + e.message); }
}

// --- Départ -----------------------------------------------------------------------------------------------------
async function principal(options) {
  const debut = Date.now(); let ecole = null, arret = null;
  // `presse` : la fenêtre se ferme, Windows ne laisse que quelques secondes.
  function arreter(raison, { presse = false, code = 0 } = {}) {
    if (arret) return arret;
    ecran = true;
    return arret = (async () => {
      dire(`\n${raison} J'enregistre...`);
      let etat = 'ok', minuteur;
      if (ecole && ecole.arreter) {
        const limite = new Promise(f => { minuteur = setTimeout(() => f('long'), presse ? ARRET_PRESSE : ARRET_MAX); });
        etat = await Promise.race([Promise.resolve().then(() => ecole.arreter({ presse })).then(() => 'ok', e => { noter(e && e.stack || String(e)); return 'erreur'; }), limite]);
        clearTimeout(minuteur);
      }
      dire(etat === 'ok' ? "C'est enregistré. À la prochaine !" : "Le dernier enregistrement n'a pas pu finir : l'école repartira du précédent.");
      process.exit(code || (etat === 'ok' ? 0 : 1));
    })();
  }
  const signal = (nom, texte, presse) => { try { process.on(nom, () => { if (arret && !presse) { dire('Arrêt immédiat.'); process.exit(1); } arreter(texte, { presse }); }); } catch {} };
  signal('SIGINT', "Tu as demandé l'arrêt.", false); signal('SIGBREAK', "Tu as demandé l'arrêt.", false);
  signal('SIGTERM', "Le système demande l'arrêt.", true); signal('SIGHUP', 'La fenêtre se ferme.', true);
  const panne = e => {
    ecran = true; noter(e && e.stack || String(e));
    dire(`\nPanne imprévue : ${e && e.message || e}\nLe détail est dans ${journal}\nRien n'est perdu : l'école repart de son dernier enregistrement.`);
    process.exit(ecole && Date.now() - debut > PANNE_TARDIVE ? 3 : 1); // on n'enregistre pas ici : l'état peut être abîmé
  };
  process.on('uncaughtException', panne); process.on('unhandledRejection', panne);

  console.log("ÉCOLE DES IA\n");
  const infos = { adresse: null, dossier: DOSSIER };
  const v = await verrouiller(typeof options.verrou === 'string' ? options.verrou : 'ecole-des-ia', infos);
  if (!v.libre) {
    ecran = false; // on ne touche pas au journal de l'autre
    if (v.autre === 'muette') { console.log("Une école est déjà ouverte mais ne répond pas.\nFerme son autre fenêtre noire, puis relance."); process.exit(1); }
    console.log(`L'école tourne déjà (dossier ${v.autre.dossier}).`);
    if (v.autre.adresse) { console.log(`Son tableau de bord : ${v.autre.adresse}`); if (!options['sans-navigateur']) ouvrirNavigateur(v.autre.adresse); } else console.log('Elle est en train de démarrer : patiente un peu.');
    setTimeout(() => process.exit(0), 500); return;
  }
  nouveauJournal();
  noter(`Node ${process.version}, ${os.type()} ${os.release()}, dossier ${DOSSIER}`);

  const racine = trouverInstallation(DOSSIER, typeof options.installation === 'string' ? options.installation : null);
  dire(`Jeu trouvé : ${racine}`);
  priorite();
  const donnees = await preparerDonnees(racine);
  const E = morceau('ecole', 'ecole.js');
  if (typeof E.demarrer !== 'function') throw new Error("ecole/ecole.js n'a pas de fonction demarrer");

  dire('Je mesure la puissance du PC...');
  const essai = typeof E.essai === 'function' ? await E.essai({ racine, dossier: DOSSIER, fichiers: donnees }) : undefined; // facultatif : rend une fonction qui joue un combat type
  const mesure = mesurer({ essai: typeof essai === 'function' ? essai : undefined });
  const reglage = ['leger', 'normal', 'fond'].includes(options.reglage) ? options.reglage : null; // null : celui de la sauvegarde, sinon normal
  const puissance = { ...mesure, ...choisir(mesure, reglage || 'normal') };
  dire(puissance.raison); dire(puissance.carteGraphique);
  noter(`${mesure.processeur}, note ${mesure.note}${typeof essai === 'function' ? `, ${mesure.vitesse} combats par seconde et par cœur` : ''}`);

  ecole = await E.demarrer({
    racine, dossier: DOSSIER, fichiers: { jeu: donnees.jeu, monde: donnees.monde }, donneesNouvelles: donnees.nouvelles, sauvegardes: path.join(DOSSIER, 'sauvegardes'),
    puissance, mesure, choisir, reglage, dire: noter, quitter: () => arreter('Arrêt demandé depuis le tableau de bord.'),
  }) || {};
  if (ecole.fini) ecole.fini.then(e => { if (e instanceof Error && !arret && Date.now() - debut > PANNE_TARDIVE) panne(e); }); // trois journées ratées de suite : on repart du dernier enregistrement
  if (arret) return;
  const adresse = infos.adresse = ecole.adresse || ecole.url || null;
  if (adresse) {
    dire(`\nLe tableau de bord est ici : ${adresse}`);
    if (!options['sans-navigateur']) ouvrirNavigateur(adresse);
  }
  dire("\nL'école est ouverte. Laisse cette fenêtre ouverte (tu peux la réduire).\nPour arrêter : bouton Arrêter du tableau de bord, ou Ctrl+C ici. Tout est enregistré, ça reprendra au même endroit.");
  ecran = false;
  if (+options.duree > 0) setTimeout(() => arreter(`Durée d'essai terminée (${options.duree} s).`), options.duree * 1000);
}

module.exports = { trouverInstallation, empreinteSources, lireOptions };
if (require.main === module) principal(lireOptions(process.argv.slice(2))).catch(e => {
  ecran = true;
  if (e instanceof Souci) dire('\n' + e.message);
  else {
    noter(e && e.stack || String(e));
    const droit = ['EACCES', 'EPERM', 'EROFS'].includes(e && e.code) ? "\nWindows refuse d'écrire ou de lire un fichier : ferme les fenêtres ouvertes sur ce dossier et réessaie." : e && e.code === 'ENOSPC' ? '\nLe disque est plein.' : '';
    dire(`\nÇa n'a pas démarré : ${e && e.message || e}${droit}\nLe détail est dans ${journal}`);
  }
  process.exit(1);
});
