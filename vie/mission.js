'use strict';
// Une mission : une équipe reçoit l'ordre de finir un donjon le plus vite possible. Elle ne sert pas à apprendre : l'école n'en garde rien.
// Autre ordre possible : « rush » = monter le plus haut possible avant l'heure dite. Même meneur, mais seul compte l'XP par seconde.
// Le meneur ne se sert que de ce que l'école a raconté (chemins, monstres vus, chances de gagner, entrée du donjon, où tombe la clef). Les règles du jeu sont les mêmes que pour tout le monde.
const { xpCombat, bilan } = require('../monde/recompenses.js');
const DEFAITE = 600, PAUSE = 240, PRUDENT = 0.65; // secondes perdues par défaite ; une carte vidée est laissée quatre minutes ; vie moyenne en dessous de laquelle on s'assoit

// Par où entre-t-on ? Une réponse à un PNJ qui, racontée par l'école, mène dans la première salle.
function entreeDe(savoir, donjon) {
  const but = donjon.salles[0].carte; let r = null;
  for (const c of savoir.choix.values()) if (c.vers === but && c.cle.startsWith('r|') && (!r || c.n > r.n)) r = c;
  if (!r) return null; const [, carte, pnj, question, reponse] = r.cle.split('|').map(Number); return { carte, pnj, question, reponse };
}

// Combien peuvent entrer ? La salle qui a le moins de places de départ décide : sinon l'un d'eux reste derrière.
const tailleMax = (D, donjon) => Math.min(8, ...donjon.salles.map(s => { const c = D.cartes.get(s.carte); return c && c.places ? c.places[0].filter(x => c.marche[x]).length : 0; }));

function creer({ D, M, savoir, ames, donjons, lieu, salleDe, outils, ordre }) {
  const rush = !!ordre.rush, limite = ordre.limite, style = ordre.style || {}, sur0 = rush ? ordre.niveau / 100 : style.sur || 0.6; // rush : `niveau` = chance de gagner demandée avant d'attaquer, en %
  const d = rush ? null : donjons.find(x => x.cle === ordre.donjon); if (!d && !rush) throw new Error('donjon inconnu : ' + ordre.donjon);
  const entree = rush ? {} : entreeDe(savoir, d), clef = rush ? null : d.clef, essais = []; if (!entree) throw new Error('personne à l’école ne sait entrer dans ce donjon');
  let cible = rush ? M.xp.length : ordre.niveau, dedans = false, attente = 0, duree = 90, taille = 3; const vides = new Map(), chef = ames[0];
  const finie = () => !rush && ames.every(a => a.donjons[d.cle].boss), chezLui = a => !rush && salleDe.get(a.p.carte)?.d === d;
  const score = ames.map(a => ({ niveau: a.p.niveau, xp: a.p.xp })); // rush : ce que chacun avait à l'heure dite ; un combat fini après ne compte pas
  const noter = a => { if (a.p.temps <= limite) score[ames.indexOf(a)] = { niveau: a.p.niveau, xp: a.p.xp }; };
  chef.groupe = { chef, membres: ames.slice() }; for (const a of ames) a.groupe = chef.groupe; // ils naissent au même endroit et se groupent tout de suite

  const ESPECES = new Map(), espece = id => { let e = ESPECES.get(id); if (!e) { const g = (D.monstres.get(id)?.grades || []).filter(Boolean); ESPECES.set(id, e = g.length ? { niveau: g.reduce((s, x) => s + x.niveau, 0) / g.length, xp: g.reduce((s, x) => s + (x.xp || 0), 0) / g.length } : { niveau: 0, xp: 0 }); } return e; };
  const tauxClef = id => { const m = savoir.monstres.get(id); return m && m.tues ? Math.min(1, (m.butin.get(clef) || 0) / m.tues) : 0; };
  const manqueXp = () => rush ? 1 : ames.reduce((s, a) => s + Math.max(0, M.xp[Math.max(0, cible - 1)] - a.p.xp), 0);
  const sansClef = () => (clef == null ? 0 : ames.filter(a => !a.p.sac.has(clef)).length);
  const pret = () => manqueXp() <= 0 && !sansClef();
  // Rush : ce que l'équipe a vécu elle-même depuis le départ corrige ce que l'école raconte. Par espèce : combats, victoires, secondes d'une victoire (repos compris). Et ce qu'une défaite a vraiment coûté.
  const vecu = new Map(), HORIZON = style.horizon || (rush ? 4 : 2), VUES = style.vues || 250, REPOS = style.repos || PRUDENT, CROIRE = 4; // combats qu'on pense faire là où l'on va ; poids du récit de l'école, en combats
  let cycle = 120, perte = 1200, dernier = null, niveauVu = 1;
  function apprendre(a) {
    if (!dernier) return; const t = a.p.temps - dernier.t, gagne = a.p.xp > dernier.xp; if (gagne) cycle += (t - cycle) * 0.1; else perte += (t - perte) * 0.3;
    for (const id of dernier.ids) { const v = vecu.get(id) || { n: 0, g: 0, t: 0, k: 0 }; v.n++; if (gagne) { v.g++; v.k++; v.t += (t - v.t) / Math.min(v.k, 8); } vecu.set(id, v); } dernier = null;
    if (a.p.niveau > niveauVu) { const f = 0.85 ** (a.p.niveau - niveauVu); niveauVu = a.p.niveau; for (const v of vecu.values()) { v.n *= f; v.g *= f; } } // plus fort qu'avant : les vieilles défaites comptent moins
  }
  function estimer(ids, P) { let n = 0, g = 0, t = 0; for (const id of ids) { const v = vecu.get(id); t += v && v.k ? v.t : cycle; if (v) { n += v.n; g += v.g; } } const q = (CROIRE * P + g / ids.length) / (CROIRE + n / ids.length); return [q, q * t / ids.length + (1 - q) * perte]; }
  // Ce qu'un combat rapproche du but, par combat : la part de l'expérience qui manque, plus la part des clefs qui manquent. -> [avance, secondes]
  function valoir(ids, grades, but) {
    const niveaux = ames.map(a => a.p.niveau), force = niveaux.reduce((s, n) => s + n, 0), enFace = grades.reduce((s, g) => s + g.niveau, 0), P = savoir.chance(ids, force, enFace)[0];
    const b = bilan(niveaux, grades); let xp = 0; if (but.xp > 0) for (const a of ames) if (rush || a.p.xp < M.xp[cible - 1]) xp += xpCombat(b, a.p.niveau, a.p.total(124), {});
    let rate = 1; for (const g of grades) rate *= 1 - tauxClef(g.id); const avance = (but.xp > 0 ? xp / but.xp : 0) + (but.clefs ? 1 - rate : 0) * (but.clefs ? 1 / ames.length : 0) * (but.xp > 0 ? 0.5 : 1);
    if (rush) { const [q, t] = estimer(ids, P); return [q * avance, t, q]; }
    return [P * avance, duree + (1 - P) * DEFAITE, P];
  }
  // S'entraîner : le meilleur combat d'ici, ou la carte connue où l'on avancerait le plus vite, trajet compris.
  function preparer(a) {
    const p = a.p, but = { xp: manqueXp(), clefs: sansClef() }; let mieux = 0, quoi = null, sur = 0, repli = null; // repli : rien d'assez sûr, on prend le combat le plus sûr qu'on connaisse, trajet compris
    if (outils.peutSeBattre(p.carte) && !salleDe.has(p.carte)) for (const g of lieu(p.carte, p.temps).groupes) {
      if (g.revenu > p.temps || !g.grades.length || g.grades.some(x => x.absent) || a.loin && a.loin.has(g)) continue; taille += (g.grades.length - taille) * 0.05;
      const [v, t, P] = valoir([...new Set(g.grades.map(x => x.id))], g.grades, but); if (v > 0 && P > sur) { sur = P; repli = { groupe: g }; } if (P >= sur0 && v / t > mieux) { mieux = v / t; quoi = { groupe: g }; }
    }
    const it = outils.itineraires(a); let vues = 0;
    for (const c of it.ordre) {
      if (c.id === p.carte || !c.monstres.size || salleDe.has(c.id) || !outils.peutSeBattre(c.id) || (vides.get(c.id) || -1e9) > p.temps - PAUSE) continue;
      if (but.xp <= 0 && ![...c.monstres.keys()].some(m => tauxClef(m) > 0)) continue; // il ne manque que la clef : les cartes où elle ne tombe pas ne comptent pas parmi les 250 regardées
      const s = it.secondes(c.id); if (++vues > VUES || rush && s > limite - p.temps) break;
      const total = [...c.monstres.values()].reduce((x, y) => x + y, 0), ids = [...c.monstres.keys()].filter(m => c.monstres.get(m) > total * 0.03 && espece(m).niveau); if (!ids.length) continue;
      const poids = ids.reduce((x, m) => x + c.monstres.get(m), 0), moyen = { niveau: 0, xp: 0 }; let rate = 0; for (const m of ids) { const e = espece(m), k = c.monstres.get(m) / poids; moyen.niveau += k * e.niveau; moyen.xp += k * e.xp; rate += k * tauxClef(m); }
      const n = Math.max(1, Math.round(taille)), grades = Array.from({ length: n }, (_, i) => ({ id: ids[i % ids.length], niveau: moyen.niveau, xp: moyen.xp })), [v, t, P] = valoir(ids, grades, but); if (v > 0 && P / (1 + s / DEFAITE) > sur) { sur = P / (1 + s / DEFAITE); repli = { vers: c.id, it }; } if (P < sur0) continue;
      const h = HORIZON, u = h * v / (s + h * t); if (u > mieux * 1.1) { mieux = u; quoi = { vers: c.id, it }; }
    }
    return quoi || repli;
  }
  const avecMoi = a => ames.filter(b => b !== a && !b.fini && b.p.carte === a.p.carte), tousLa = a => ames.every(b => b.fini || b.p.carte === a.p.carte && !b.p.fantome);
  const attendre = (a, s) => { a.p.temps += s; return true; };
  function aller(a, vers, pourquoi) { const it = outils.itineraires(a); if (!it.a(vers)) return false; a.plan = it.chemin(vers); outils.dire(a, pourquoi); a.p.temps += 1.5; outils.voyager(a); return true; }

  // Séparés (chaque classe naît dans sa maison, où l'on ne peut pas revenir) : rendez-vous là où le dernier arrivera le plus tôt.
  let rdv = null;
  function rassembler() {
    const I = ames.filter(b => !b.fini).map(b => ({ b, it: outils.itineraires(b) })); let mieux = Infinity; rdv = null;
    for (const id of new Set(I.flatMap(x => [x.b.p.carte, ...x.it.ordre.map(c => c.id)]))) { let t = 0; for (const { b, it } of I) { const s = b.p.carte === id ? 0 : it.a(id) ? it.secondes(id) : Infinity; t = Math.max(t, b.p.temps + s); if (t >= mieux) break; } if (t < mieux) { mieux = t; rdv = id; } }
  }
  // -> vrai si la mission a décidé ; faux : le perso choisit lui-même, comme d'habitude
  function agir(a) {
    const p = a.p; if (rush) noter(a); if (p.fantome) return false;
    if (!a.groupe || a.groupe !== chef.groupe) { if (!chef.groupe) chef.groupe = { chef, membres: [chef] }; if (a !== chef && !chef.groupe.membres.includes(a)) { a.groupe = chef.groupe; chef.groupe.membres.push(a); p.temps += 1.5; } } // revenu du phénix : le meneur le réinvite
    if (chef.groupe) chef.groupe.chef = chef; if (dedans && ames.every(b => b.fini || !chezLui(b)) && !ames.some(b => b.p.carte === entree.carte)) dedans = false;
    if (dedans && p.carte === entree.carte) { outils.parler(a, entree.pnj); if (p.carte === entree.carte) dedans = false; return true; } // chacun donne sa clef
    if (rdv !== null || !dedans && !chezLui(chef) && ames.some(b => !b.fini && b.p.carte !== chef.p.carte) && !ames.some(b => b.p.fantome || chezLui(b))) {
      if (rdv === null) { rassembler(); for (const b of ames) b.plan = null; }
      if (ames.some(b => b.p.fantome) || ames.every(b => b.fini || b.p.carte === rdv)) rdv = null;
      else if (rdv !== null) { if (p.carte === rdv) { a.plan = null; return attendre(a, 5); } if (a.plan) { outils.voyager(a); return true; } if (aller(a, rdv, 'Va au rendez-vous de l’équipe')) return true; rdv = null; return attendre(a, 30); }
    }
    if (a !== chef) {
      if (p.carte === chef.p.carte) { a.plan = null; p.temps = Math.max(p.temps, chef.p.temps) + 0.5; return true; }
      if (chezLui(chef) || chef.p.fantome) { p.temps = Math.max(p.temps, chef.p.temps) + 0.5; return !chezLui(a) || true; }
      if (a.plan) { outils.voyager(a); return true; } return aller(a, chef.p.carte, `Rejoint ${chef.nom}`) || attendre(a, 30);
    }
    if (!tousLa(a)) { const l = ames.filter(b => !b.fini && (b.p.fantome || b.p.carte !== p.carte)); a.plan = null; const s = l.some(b => b.p.fantome) ? 30 : 10; attente += s; if (!chezLui(a) || attente <= 300) return attendre(a, s); } else attente = 0; // dans le donjon, on n'attend pas plus de cinq minutes
    const E = [a, ...avecMoi(a)], tard = Math.max(...E.map(b => b.p.temps)); if (tard > p.temps + 30) { p.temps = tard; return true; }
    const vie = E.reduce((s, b) => s + b.p.pdv / b.p.pdvMax, 0) / E.length, faible = Math.min(...E.map(b => b.p.pdv / b.p.pdvMax));
    if (chezLui(a)) {
      if (faible < 0.95) { outils.reposer(a); return true; }
      const g = lieu(p.carte, p.temps).groupes.filter(x => !(x.revenu > p.temps)); if (!g.length) return false;
      outils.engager(a, g[0]); return true;
    }
    if (!rush && pret()) {
      if (p.carte !== entree.carte) { if (a.plan) { outils.voyager(a); return true; } return aller(a, entree.carte, 'Tout le monde est prêt : en route pour le donjon'); }
      a.plan = null; if (faible < 0.98) { outils.reposer(a); return true; } dedans = true; essais.push({ temps: Math.round(p.temps), niveaux: ames.map(b => b.p.niveau) }); outils.parler(a, entree.pnj); return true;
    }
    if (a.plan) { outils.voyager(a); return true; }
    if (vie < REPOS || faible < 0.3) { outils.reposer(a); return true; }
    if (rush) apprendre(a); const q = preparer(a); if (!q) { vides.set(p.carte, p.temps); return attendre(a, 30); }
    if (q.groupe) { const t = p.temps, x = q.groupe; if (x.case != null && M.marcherVers && M.marcherVers(p, x.case) == null) { (a.loin || (a.loin = new Set())).add(x); return true; } if (rush) dernier = { t, xp: p.xp, ids: [...new Set(x.grades.map(g => g.id))] }; outils.engager(a, x); duree += (Math.max(20, p.temps - t) - duree) * 0.1; return true; }
    vides.set(p.carte, p.temps); a.plan = q.it.chemin(q.vers); outils.dire(a, `Emmène l'équipe s'entraîner`); p.temps += 1.5; return true;
  }
  // une défaite dans le donjon : l'équipe revient un peu plus forte
  function perdu() { if (dedans) { dedans = false; cible = Math.max(cible, Math.floor(ames.reduce((s, a) => s + a.p.niveau, 0) / ames.length)) + 1; } }
  const reponse = (liste, id, pnj, q) => { let i = liste.findIndex(x => x.rep !== undefined && id === entree.carte && pnj === entree.pnj && q === entree.question && +x.rep === entree.reponse); if (i < 0) { let n = -1; liste.forEach((x, k) => { if (x.rep === undefined) return; const c = savoir.choix.get(`r|${id}|${pnj}|${q}|${x.rep}`), v = c ? c.n : 0; if (v > n) { n = v; i = k; } }); } return i < 0 ? liste.length - 1 : i; };
  return { agir, finie, perdu, reponse, essais, score, get cible() { return cible; } };
}
module.exports = { creer, entreeDe, tailleMax };
