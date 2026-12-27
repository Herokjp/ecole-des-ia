'use strict';
// La caméra : elle note tout ce qui se passe dans les combats d'une mission, pour les remontrer au ralenti dans le tableau.
// Elle ne fait que regarder : le journal du moteur (moteur/combat.js, noter) et les cases des combattants. Le hasard et les règles n'en savent rien.
const PORTE = [1, 6, 7, 8, 15]; // arme, coiffe, cape, familier, bouclier : ce qui se voit sur le personnage
const TENUE = [6, 7, 0, 1, 2, 4, 3, 5, 15, 8]; // coiffe, cape, amulette, arme, anneaux, ceinture, bottes, bouclier, familier : l'ordre des icônes sous l'écran
function filmer(D, cartesDuMonde, combattre, persos = [], M = null) {
  const objets = {}, noter = id => { if (id && M && !objets[id]) objets[id] = [M.nomObjet(id), M.objet(id)?.niveau || 1]; return id || 0; };
  // chacun juste avant le combat : [rang, niveau, part du niveau déjà faite, objets portés]
  const tenue = rang => { const p = persos[rang], a = M.xp[p.niveau - 1], b = M.xp[p.niveau]; return [rang, p.niveau, +Math.max(0, Math.min(1, (p.xp - a) / (b - a || 1))).toFixed(3), TENUE.map(k => noter((p.equipe[k] || {}).objet))]; };
  const cartes = {}, sorts = {}, combats = [];
  const nomDe = f => (f.mob && (D.monstres.get(f.mob.id) || {}).nom) || (f.mob && D.invocations && D.invocations.get && (D.invocations.get(f.mob.id) || {}).nom) || (f.mob && f.mob.nom) || 'Invocation';
  function garderCarte(c) {
    if (cartes[c.id]) return; const m = cartesDuMonde[c.id] || {}; let sol = ''; for (let i = 0; i < c.marche.length; i++) sol += c.marche[i] ? 1 : c.vue[i] ? 0 : 2; // 1 on y marche ; 0 vide ; 2 un obstacle qui cache la vue
    cartes[c.id] = { sol, lieu: m.lieu || '', x: m.x, y: m.y };
  }
  function tourner(carte, equipe, grades, hasard, options = {}) {
    garderCarte(carte); const film = { t: Math.round(options.temps || 0), carte: carte.id, salle: options.salle || 0, gagne: false, tours: 0, qui: [], e: [] }, ou = new Map(), E = film.e; let cb = null; if (M && options.rangs) film.eq = options.rangs.map(tenue);
    const presenter = f => { ou.set(f, f.case); const perso = f.id > 0 && f.id <= equipe.length; const rang = perso ? (options.rangs || [])[f.id - 1] ?? f.id - 1 : -1, l = [f.id, f.equipe, perso ? rang : f.clone ? 'Double' : nomDe(f), f.niveau || 0, f.vie(), f.vieMax(), f.case]; if (perso && persos[rang]) l.push(PORTE.map(k => (persos[rang].equipe[k] || {}).objet || 0)); return l; };
    const regarder = sauf => { for (const f of cb.tous) { if (f.mort) continue; if (!ou.has(f)) { if (f.case >= 0) E.push(['n', presenter(f)]); } else if (f !== sauf && f.case >= 0 && ou.get(f) !== f.case) { ou.set(f, f.case); E.push(['g', f.id, f.case]); } } };
    const sort = s => { const id = s && typeof s === 'object' ? s.id : s, x = D.sorts.get(id); if (x) sorts[id] = x.nom; return id || 0; };
    const journal = { push(x) {
      const f = x.qui; if (!cb) { cb = f.combat; for (const q of cb.tous) film.qui.push(presenter(q)); } else regarder(x.t === 'pas' ? f : null);
      switch (x.t) {
        case 'tour': E.push(['t', f.id, x.pa, x.pm, x.vie, x.n]); break;
        case 'pas': ou.set(f, x.vers); E.push(['m', f.id, x.vers]); break;
        case 'sort': E.push(['s', f.id, sort(x.sort), x.case, x.echec ? 1 : 0]); break;
        case 'arme': E.push(['a', f.id, x.case, x.echec ? 1 : 0]); break;
        case 'pv': E.push(['d', f.id, x.d]); break;
        case 'soin': E.push(['h', f.id, x.d]); break;
        case 'mort': E.push(['x', f.id]); break;
        case 'piege': case 'glyphe': E.push(['p', f.id, sort(x.sort), x.t]); break;
        case 'pa': case 'pm': E.push(['r', f.id, x.t.toUpperCase(), x.d]); break;
        case 'tacle': E.push(['k', f.id]); break;
      }
    } };
    const r = combattre(carte, equipe, grades, hasard, { ...options, journal }); if (cb) regarder(null); film.gagne = r.gagne; film.tours = r.tours; combats.push(film); return r;
  }
  // Après le combat : [rang, XP, kamas, niveau d'après, part du niveau d'après, [[objet, combien]…]]
  function apres(l) {
    const film = combats[combats.length - 1]; if (!film || !M) return;
    film.gain = l.map(x => { const n = new Map(); for (const [id, k] of x.objets) n.set(id, (n.get(id) || 0) + k); const t = tenue(x.rang); return [x.rang, x.xp, x.kamas, t[1], t[2], [...n].map(([id, k]) => [noter(id), k])]; });
  }
  return { combattre: tourner, apres, jeter: () => { combats.pop(); }, film: () => ({ cartes, sorts, objets, combats }) };
}
module.exports = { filmer };
