'use strict';
// L'IA actuelle (celle qui joue dans le jeu), rejouée telle quelle dans le simulateur : même choix de case de départ,
// même calcul « enchaîner les sorts », mêmes soins, même recul. Seules les attentes et la lecture du réseau disparaissent.
const { N, X, Y, VOISIN, DIST } = require('../geometrie.js');
const { degats, valeur, enchainer, attaque, utile, surSoi, sortsDe } = require('./progression.js');

module.exports = function creerRepere(D, dIA, recul = 5) {
  const profils = new Map(); // monstre + grade -> { p, a }
  const profil = e => {
    const cle = e.mob.id * 16 + e.mob.grade; let r = profils.get(cle);
    if (!r) { const p = dIA.monstres.filter(x => x.id === e.mob.id)[e.mob.grade - 1]; r = { p, a: p ? attaque(p, dIA.sorts) : { parTour: 6, portee: 1 } }; profils.set(cle, r); }
    return r;
  };
  const vue = (cb, a, b, f) => { const t = cb.occupe[f.case]; cb.occupe[f.case] = null; const r = cb.vueLibre(a, b); cb.occupe[f.case] = t; return r; };
  function atteignables(cb, depart, max) {
    const vus = new Map([[depart, []]]), file = [depart], { marche, arret } = cb.carte;
    for (let i = 0; i < file.length; i++) {
      const c = file[i], p = vus.get(c); if (p.length >= max) continue;
      for (let d = 0; d < 4; d++) { const n = VOISIN[c * 4 + d]; if (n < 0 || vus.has(n) || !marche[n] || cb.occupe[n]) continue; vus.set(n, [...p, n]); file.push(n); }
    }
    for (const n of [...vus.keys()]) if (n !== depart && !arret[n]) vus.delete(n);
    return vus;
  }
  const arsenalDe = f => f.arsenalIA || (f.arsenalIA = f.sorts.map(s => [s.id, s.niveau]).map(([id, n]) => ({ id, n, ...dIA.sorts.get(id)?.niveaux[n - 1] })).filter(s => s.degats && utile(s) && sortsDe(f.classe)[s.id] !== undefined));

  return {
    nom: 'IA actuelle',
    placer(cb, f, cases) {
      const cibles = cb.tous.filter(e => e.equipe === 1);
      const portee = Math.max(1, ...arsenalDe(f).filter(x => x.degats.length).map(x => x.max));
      const note = k => { const d = Math.min(...cibles.map(e => DIST[k * N + e.case])), v = cibles.some(e => vue(cb, k, e.case, f)); return (v && d <= Math.max(portee, 2) ? 100 : 0) + (portee <= 2 ? -d : d); };
      return [...cases].sort((a, b) => note(b) - note(a))[0];
    },
    jouer(cb, f) {
      const ennemis = () => cb.tous.filter(e => e.equipe === 1 && !e.mort && !e.cache());
      const etat = f.repere || (f.repere = { bonus: {}, relances: new Map(), tour: 0 }); // ses bonus et relances en cours
      etat.tour++; const c = { bonus: etat.bonus, tour: etat.tour, relances: etat.relances };
      for (const k of Object.keys(c.bonus)) if (c.bonus[k].jusqua < c.tour) delete c.bonus[k];
      const arsenal = arsenalDe(f), tirs = new Map(), impossibles = new Set(), genes = new Map(), lancers = new Map();
      const st = { force: f.stat(118), intel: f.stat(126), chance: f.stat(123), agi: f.stat(119) }, dom0 = f.stat(121), perdom0 = f.stat(138), pa0 = f.stat(111), stats = () => ({ ...st, dom: dom0, perdom: perdom0 + (c.bonus.dom?.valeur || 0), cc: c.bonus.cc?.valeur || 0 });
      const po0 = f.base[117], porteeDe = s => s.max + (s.poModif ? po0 + (c.bonus.po?.valeur || 0) : 0), frappe = s => s.degats.length > 0;
      const portee = Math.max(...arsenal.filter(frappe).map(porteeDe), 1);
      const disponibles = () => arsenal.filter(s => s.pa <= cb.pa && (!s.parTour || (lancers.get(s.id) || 0) < s.parTour) && (c.relances.get(s.id) || 0) <= c.tour);
      const atteint = (s, depuis, e) => {
        const d = DIST[depuis * N + e.case];
        if (d < s.min || d > porteeDe(s) || impossibles.has(s.id + ':' + depuis + ':' + e.case)) return false;
        if (s.parCible && (tirs.get(s.id + ':' + e.id) || 0) >= s.parCible) return false;
        if (s.ligne && X[depuis] !== X[e.case] && Y[depuis] !== Y[e.case]) return false;
        return !s.ldv || vue(cb, depuis, e.case, f);
      };
      const visables = depuis => ennemis().filter(e => disponibles().some(s => frappe(s) && atteint(s, depuis, e)));
      const seTouche = (s, moi, vise) => {
        const forme = (s.zoneTexte || 'Pa')[0], r = 'abcdefghijklmnopqrstuvwxyz'.indexOf((s.zoneTexte || 'Pa')[1]), d = DIST[moi * N + vise];
        if (forme === 'C') return d <= r;
        if (forme === 'X') return (X[moi] === X[vise] || Y[moi] === Y[vise]) && d <= r;
        return forme === 'T' && d <= 1;
      };
      const tousDeja = { pa: true, pm: true, po: true };
      const evaluer = depuis => {
        const S = stats(), E = ennemis(), restant = E.reduce((n, e) => n + e.vie(), 0), options = [];
        const parTour = Math.max(1, ...arsenal.filter(frappe).map(s => degats(s, S) * Math.floor(pa0 / s.pa)));
        for (const s of disponibles()) {
          const soi = surSoi(s);
          for (const e of soi ? E.slice(0, 1) : E) {
            if (soi ? impossibles.has(s.id + ':' + depuis + ':' + depuis) : !atteint(s, depuis, e)) continue;
            if (!soi && s.zone && seTouche(s, depuis, e.case)) continue;
            const { p, a } = profil(e);
            const contexte = { stats: S, res: p?.res, pvCible: e.vie() || 30, menace: a.parTour, paCible: p?.pa || 4, pmCible: p?.pm ?? 3, deja: genes.get(e.id), porteeCible: a.portee,
              distance: DIST[depuis * N + e.case], parTour, restant, actifs: c.bonus, facteur: 1 };
            const v = valeur(s, contexte), effet = soi ? 0 : v - valeur(s, { ...contexte, deja: tousDeja });
            options.push({ cle: s.id, cible: soi ? 'moi' : e.id, pa: s.pa, v, effet, inflige: soi ? 0 : degats(s, S, p?.res), pv: e.vie() || 30,
              max: s.relance ? 1 : s.parTour ? s.parTour - (lancers.get(s.id) || 0) : 99, maxCible: soi ? 1 : s.parCible ? s.parCible - (tirs.get(s.id + ':' + e.id) || 0) : 99,
              tir: { sort: s, cible: e, vers: soi ? depuis : e.case, soi } });
          }
        }
        for (const s of disponibles().filter(x => x.soin && !x.degats.length)) for (const a of cb.tous.filter(e => e.equipe === 0 && !e.mort && !e.invocateur)) {
          const max = a.vieMax(), manque = max - a.vie(), vers = a === f ? depuis : a.case;
          if (manque < 0.2 * max) continue;
          if (a === f ? s.min > 0 || impossibles.has(s.id + ':' + depuis + ':' + vers) : !atteint(s, depuis, a)) continue;
          options.push({ cle: s.id, cible: 'soin' + a.id, pa: s.pa, v: Math.min(manque, s.soin * (100 + (S.intel || 0)) / 100) * 1.2, effet: 0, inflige: 0, pv: 1, max: s.relance ? 1 : s.parTour ? s.parTour - (lancers.get(s.id) || 0) : 99, maxCible: 1,
            tir: { sort: s, cible: a, vers, soi: true, soin: true } });
        }
        const plan = enchainer(options, cb.pa), premier = plan.suite.find(o => o.tir.soi && !o.tir.soin) || plan.suite[0];
        return { total: plan.total, tir: premier ? premier.tir : null };
      };
      const eloignement = k => Math.min(...ennemis().map(e => DIST[k * N + e.case]), 20);
      const deplacer = chemin => { const ici = f.case; cb.marcher(f, chemin); return f.case !== ici; };
      const refusees = new Set(); let tire = false;
      for (let essai = 0; essai < 12 && !cb.fini && !f.mort && disponibles().length && ennemis().length; essai++) {
        const ici = evaluer(f.case);
        if (cb.pm > 0 && eloignement(f.case) > 1) {
          const menace = Math.max(0, ...ennemis().map(e => profil(e).a.parTour)), loin = eloignement(f.case);
          const places = [...atteignables(cb, f.case, cb.pm)].filter(([k]) => k !== f.case && !refusees.has(k))
            .map(([k, chemin]) => ({ k, chemin, note: evaluer(k).total - 0.1 * menace * Math.max(0, loin - eloignement(k)) + 0.01 * eloignement(k) }))
            .sort((a, b) => b.note - a.note || a.chemin.length - b.chemin.length);
          if (places.length && places[0].note > 1 && places[0].note > ici.total * 1.2 + 1) { refusees.add(places[0].k); if (deplacer(places[0].chemin)) continue; }
        }
        if (ici.tir) {
          const { sort, cible, vers, soi } = ici.tir, vrai = D.sorts.get(sort.id).niveaux[sort.n - 1], r = cb.lancer(f, vrai, vers);
          if (r === 5) return;
          if (r === 10) { impossibles.add(sort.id + ':' + f.case + ':' + vers); continue; }
          if (!soi) { tire = true; tirs.set(sort.id + ':' + cible.id, (tirs.get(sort.id + ':' + cible.id) || 0) + 1); }
          for (const [k, b] of [['dom', sort.buffDom], ['cc', sort.buffCC], ['po', sort.buffPO]]) if (b) c.bonus[k] = { valeur: b.valeur, jusqua: c.tour + b.tours };
          lancers.set(sort.id, (lancers.get(sort.id) || 0) + 1);
          if (!soi && (sort.retraitPA || sort.retraitPM || sort.recul || sort.retraitPO)) genes.set(cible.id, { ...genes.get(cible.id), ...(sort.retraitPA && { pa: true }), ...((sort.retraitPM || sort.recul) && { pm: true }), ...(sort.retraitPO && { po: true }) });
          if (sort.relance) c.relances.set(sort.id, c.tour + sort.relance);
          continue;
        }
        if (cb.pm <= 0) break;
        const bonnes = [...atteignables(cb, f.case, cb.pm)].filter(([k]) => k !== f.case && visables(k).length).sort((a, b) => eloignement(b[0]) - eloignement(a[0]) || a[1].length - b[1].length);
        let pas = bonnes[0] && bonnes[0][1];
        if (!pas) {
          const tout = [...atteignables(cb, f.case, Infinity)];
          const but = tout.filter(([k]) => visables(k).length).sort((a, b) => a[1].length - b[1].length)[0] || tout.sort((a, b) => eloignement(a[0]) - eloignement(b[0]))[0];
          pas = but ? but[1].slice(0, cb.pm) : [];
          while (pas.length && !cb.carte.arret[pas[pas.length - 1]]) pas.pop();
        }
        if (!pas.length || !deplacer(pas)) break;
      }
      if (!cb.fini && !f.mort && tire && recul > 0 && cb.pm > 0 && ennemis().length) {
        const R = Math.min(recul, portee), note = k => Math.min(eloignement(k), R) * 2 + (ennemis().some(e => vue(cb, k, e.case, f)) ? 1 : 0);
        const mieux = [...atteignables(cb, f.case, cb.pm)].sort((a, b) => note(b[0]) - note(a[0]) || a[1].length - b[1].length)[0];
        if (mieux && mieux[0] !== f.case && Math.min(eloignement(mieux[0]), R) > Math.min(eloignement(f.case), R)) deplacer(mieux[1]);
      }
    },
  };
};
