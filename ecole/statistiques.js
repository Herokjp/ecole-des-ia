'use strict';
// La page Statistiques : à la fin de chaque journée, additionne les carnets de route (vie/releve.js) de tous les persos.
// Garde les dernières journées et les meilleures routes. pour toi seulement : les persos ne voient rien de tout ça.
const JOURS = 10, MEILLEURS = 12, SEUILS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 150, 200], ELITE = 0.1;
const neuf = () => ({ jours: [], record: null, parClasse: {} });
const reprendre = s => (s && Array.isArray(s.jours) ? s : neuf());

const plus = (o, k, l) => { const x = o[k]; if (!x) o[k] = l.slice(); else for (let i = 0; i < l.length; i++) x[i] += l[i]; };
const arrondir = o => { for (const l of Object.values(o)) for (let i = 0; i < l.length; i++) if (typeof l[i] === 'number') l[i] = Math.round(l[i] * 10) / 10; return o; };
const mieux = (a, b) => !b || a.niveau > b.niveau || (a.niveau === b.niveau && a.xp > b.xp);

// P : les persos d'une journée finie ; nomObjet : id -> nom
function noter(S, P, jour, heures, nomObjet) {
  const l = P.filter(p => p.releve); if (!l.length) return; const classe = l.slice().sort((a, b) => b.xp - a.xp), elite = new Set(classe.slice(0, Math.max(1, Math.round(l.length * ELITE))));
  const J = { jour, heures, persos: l.length, elite: elite.size, niveaux: 0, max: 0, xp: 0, xpAutre: 0, temps: 0, morts: 0, combats: 0, gagnes: 0, zones: {}, regions: {}, zonesElite: {}, paliers: {}, monstres: {}, classes: {}, seuils: {}, trajets: {}, quetes: {}, avecQuete: 0, seul: [0, 0, 0], groupe: [0, 0, 0] };
  for (const p of l) {
    const r = p.releve, C = J.classes[p.classe] || (J.classes[p.classe] = { n: 0, niveaux: 0, max: 0, xp: 0, temps: 0, combats: 0, gagnes: 0, zones: {} });
    for (const o of [J, C]) { o.niveaux += p.niveauFinal; o.max = Math.max(o.max, p.niveauFinal); o.xp += p.xp; o.temps += p.temps; o.combats += p.combats; o.gagnes += p.gagnes; } C.n++; J.morts += p.morts; J.xpAutre += r.xpAutre;
    for (const [z, [t, xp, c, g, region]] of Object.entries(r.zones)) { J.regions[z] = region; plus(J.zones, z, [1, t, xp, c, g]); /* persos passés, secondes, XP, combats, gagnés */ if (elite.has(p)) plus(J.zonesElite, z, [t, xp]); plus(C.zones, z, [t, xp]); }
    for (const [k, o] of Object.entries(r.paliers)) for (const [z, x] of Object.entries(o)) plus(J.paliers[k] || (J.paliers[k] = {}), z, x);
    for (const [m, x] of Object.entries(r.monstres)) { const y = J.monstres[m]; if (!y) J.monstres[m] = x.slice(); else { for (let i = 0; i < 4; i++) y[i] += x[i]; y[4] = Math.min(y[4], x[4]); y[5] = Math.max(y[5], x[5]); } }
    for (const s of SEUILS) if (r.niveaux[s] != null) { const x = J.seuils[s]; if (!x) J.seuils[s] = [1, r.niveaux[s], r.niveaux[s]]; else { x[0]++; x[1] += r.niveaux[s]; x[2] = Math.min(x[2], r.niveaux[s]); } } // combien, somme des temps, le plus rapide
    const vus = new Set(); for (let i = 1; i < r.route.length; i++) { const k = r.route[i - 1][0] + '>' + r.route[i][0]; if (!vus.has(k)) { vus.add(k); J.trajets[k] = (J.trajets[k] || 0) + 1; } } // un perso compte une fois par trajet
    const Qs = Object.entries(r.quetes || {}); if (Qs.length) J.avecQuete++; for (const [k, x] of Qs) plus(J.quetes, k, [1, x[1] ? 1 : 0]); // persos qui l'ont commencée, persos qui l'ont finie
    for (const v of ['seul', 'groupe']) for (let i = 0; i < 3; i++) J[v][i] += r[v][i];
  }
  for (const o of [J.zones, J.zonesElite, J.monstres, J.seuils, ...Object.values(J.paliers), ...Object.values(J.classes).map(c => c.zones)]) arrondir(o);
  J.trajets = Object.fromEntries(Object.entries(J.trajets).sort((a, b) => b[1] - a[1]).slice(0, 60));
  const fiche = p => ({ id: p.id, nom: p.nom, classe: p.classe, voie: p.voie, jour, heures, niveau: p.niveauFinal, xp: Math.round(p.xp), temps: Math.round(p.temps), combats: p.combats, gagnes: p.gagnes, morts: p.morts, enGroupe: p.enGroupe, xpAutre: Math.round(p.releve.xpAutre), carac: p.releve.carac, tenue: p.tenue.map(nomObjet), niveaux: p.releve.niveaux, route: p.releve.route });
  J.meilleurs = classe.slice(0, MEILLEURS).map(fiche);
  if (mieux(J.meilleurs[0], S.record)) S.record = J.meilleurs[0];
  const vues = new Set(); for (const p of classe) if (!vues.has(p.classe)) { vues.add(p.classe); const f = fiche(p); if (mieux(f, S.parClasse[p.classe])) S.parClasse[p.classe] = f; }
  S.jours.push(J); if (S.jours.length > JOURS) S.jours.splice(0, S.jours.length - JOURS);
}

// Ce que la page demande : les `n` dernières journées additionnées, et les routes.
function lire(S, n, CLASSES) {
  const l = S.jours.slice(-n); if (!l.length) return { jours: 0 };
  const T = { jours: l.length, gardees: S.jours.length, de: l[0].jour, a: l[l.length - 1].jour, durees: [...new Set(l.map(j => j.heures))], persos: 0, elite: 0, niveaux: 0, max: 0, xp: 0, xpAutre: 0, temps: 0, morts: 0, combats: 0, gagnes: 0, zones: {}, regions: {}, zonesElite: {}, paliers: {}, monstres: {}, classes: {}, seuils: {}, trajets: {}, quetes: {}, avecQuete: 0, persosQuetes: 0, seul: [0, 0, 0], groupe: [0, 0, 0] };
  for (const J of l) {
    for (const k of ['persos', 'elite', 'niveaux', 'xp', 'xpAutre', 'temps', 'morts', 'combats', 'gagnes']) T[k] += J[k]; T.max = Math.max(T.max, J.max); Object.assign(T.regions, J.regions);
    for (const k of ['zones', 'zonesElite']) for (const [z, x] of Object.entries(J[k])) plus(T[k], z, x);
    for (const [k, o] of Object.entries(J.paliers)) for (const [z, x] of Object.entries(o)) plus(T.paliers[k] || (T.paliers[k] = {}), z, x);
    for (const [m, x] of Object.entries(J.monstres)) { const y = T.monstres[m]; if (!y) T.monstres[m] = x.slice(); else { for (let i = 0; i < 4; i++) y[i] += x[i]; y[4] = Math.min(y[4], x[4]); y[5] = Math.max(y[5], x[5]); } }
    for (const [s, x] of Object.entries(J.seuils)) { const y = T.seuils[s]; T.seuils[s] = y ? [y[0] + x[0], y[1] + x[1], Math.min(y[2], x[2])] : x.slice(); }
    if (J.quetes) { T.persosQuetes += J.persos; T.avecQuete += J.avecQuete; for (const [k, x] of Object.entries(J.quetes)) plus(T.quetes, k, x); } // les journées d'avant la version 5 ne les notaient pas
    for (const [k, v] of Object.entries(J.trajets)) T.trajets[k] = (T.trajets[k] || 0) + v;
    for (const v of ['seul', 'groupe']) for (let i = 0; i < 3; i++) T[v][i] += J[v][i];
    for (const [c, x] of Object.entries(J.classes)) { const y = T.classes[c] || (T.classes[c] = { n: 0, niveaux: 0, max: 0, xp: 0, temps: 0, combats: 0, gagnes: 0, zones: {} }); for (const k of ['n', 'niveaux', 'xp', 'temps', 'combats', 'gagnes']) y[k] += x[k]; y.max = Math.max(y.max, x.max); for (const [z, v] of Object.entries(x.zones)) plus(y.zones, z, v); }
  }
  const nommer = f => ({ ...f, classe: CLASSES[f.classe] });
  T.classes = Object.entries(T.classes).map(([c, x]) => ({ nom: CLASSES[c], ...x }));
  T.routes = { meilleurs: l.flatMap(j => j.meilleurs).sort((a, b) => b.xp - a.xp).slice(0, MEILLEURS).map(nommer), record: S.record && nommer(S.record), parClasse: Object.values(S.parClasse).map(nommer).sort((a, b) => a.classe.localeCompare(b.classe, 'fr')) };
  return T;
}
module.exports = { neuf, reprendre, noter, lire, JOURS };
