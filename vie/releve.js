'use strict';
// Le carnet de route d'un perso, pour la page Statistiques seulement : où il passe, combien de temps, l'XP qu'il y gagne, ce qu'il y bat.
// Il regarde et il note, rien de plus : aucun tirage au sort, et les persos ne lisent jamais rien d'ici.
const DONJONS = { champs: 'Donjon des Champs', ensable: 'Donjon Ensablé', bouftous: 'Donjon des Bouftous', larves: 'Donjon des Larves' };
const COURT = 180, ETAPES_MAX = 24; // un passage de moins de 3 minutes sans combat est un simple détour ; étapes gardées par route, au plus

// Le nom d'un endroit, tel qu'il est montré : une sous-zone du jeu, ou un donjon entier.
const noms = new Map();
function nomLieu(c) {
  if (!c) return 'Ailleurs'; const cle = (c.region || 'incarnam') + '|' + c.lieu; let n = noms.get(cle); if (n) return n;
  if (DONJONS[c.region]) n = DONJONS[c.region];
  else if (!c.region || c.region === 'incarnam') n = c.lieu === 'Le donjon' ? "Donjon d'Incarnam" : `${String(c.lieu || 'Incarnam').replace('térritoire', 'territoire')} (Incarnam)`;
  else n = String(c.lieu || c.region);
  noms.set(cle, n); return n;
}
const palierDe = niveau => Math.floor(niveau / 10); // 0 : niveaux 1 à 9, 1 : 10 à 19…

class Releve {
  constructor(niveau) { this.etapes = []; this.la = null; this.t = 0; this.x = 0; this.n = niveau; this.zones = {}; this.paliers = {}; this.monstres = {}; this.niveaux = {}; this.xpCombat = 0; this.quetes = {}; /* nom : [commencée, finie] */ this.seul = [0, 0, 0]; this.groupe = [0, 0, 0]; /* combats, gagnés, XP */ }
  _palier(n) { const p = this.paliers[palierDe(n)] || (this.paliers[palierDe(n)] = {}); return p[this.la.nom] || (p[this.la.nom] = [0, 0]); }
  // Le temps passé et l'XP gagnée (combats, quêtes…) depuis la dernière note comptent pour l'endroit et le niveau d'alors.
  avancer(temps, niveau, xp) {
    const d = temps - this.t, dx = xp - this.x; if (dx > 0 && this.la) { this.la.xp += dx; this.zones[this.la.nom][1] += dx; this._palier(this.n)[1] += dx; } this.x = xp; if (d > 0 && this.la) { this.la.t1 = temps; this.la.duree += d; this.zones[this.la.nom][0] += d; this._palier(this.n)[0] += d; }
    if (d > 0) this.t = temps; this.n = niveau; if (this.la) this.la.n1 = niveau;
  }
  arriver(carte, temps, niveau, xp) {
    this.avancer(temps, niveau, xp); const nom = nomLieu(carte); if (this.la && this.la.nom === nom) return;
    this.etapes.push(this.la = { nom, t0: this.t, t1: this.t, duree: 0, n0: niveau, n1: niveau, xp: 0, c: 0, g: 0, m: {} });
    if (!this.zones[nom]) this.zones[nom] = [0, 0, 0, 0, carte && carte.region || 'incarnam']; // secondes, XP, combats, gagnés, région
  }
  niveau(n, temps, niveau, xp) { this.avancer(temps, niveau, xp); if (!this.niveaux[n]) this.niveaux[n] = Math.round(temps); }
  // `part` : 1 / nombre d'équipiers, pour ne compter chaque monstre qu'une fois dans toute l'école.
  combat(grades, nomDe, gagne, xp, part) {
    if (!this.la) return; const l = this.la, z = this.zones[l.nom], total = grades.reduce((s, g) => s + (g.xp || 0), 0), vus = new Set(), s = part < 1 ? this.groupe : this.seul;
    l.c++; z[2]++; s[0]++; if (gagne) { l.g++; z[3]++; s[1]++; } s[2] += xp; this.xpCombat += xp;
    for (const g of grades) {
      const nom = nomDe(g.id), x = this.monstres[nom] || (this.monstres[nom] = [0, 0, 0, 0, g.niveau, g.niveau]); // battus, XP, combats, défaites, niveaux
      if (gagne) { x[0] += part; if (total) x[1] += xp * (g.xp || 0) / total; l.m[nom] = (l.m[nom] || 0) + 1; }
      if (!vus.has(nom)) { vus.add(nom); x[2] += part; if (!gagne) x[3] += part; } if (g.niveau < x[4]) x[4] = g.niveau; if (g.niveau > x[5]) x[5] = g.niveau;
    }
  }
  quete(nom, etat) { const q = this.quetes[nom] || (this.quetes[nom] = [0, 0]); if (etat === 'commencee') q[0]++; else if (etat === 'finie') q[1]++; }
  // La route, sans les petits détours : [nom, début, fin, temps sur place, niveau d'arrivée, niveau de départ, XP, combats, gagnés, [[monstre, battus]…]]
  route() {
    const coller = l => { const r = []; for (const e of l) { const d = r[r.length - 1]; if (d && d.nom === e.nom) { d.t1 = e.t1; d.duree += e.duree; d.n1 = e.n1; d.xp += e.xp; d.c += e.c; d.g += e.g; for (const k in e.m) d.m[k] = (d.m[k] || 0) + e.m[k]; } else r.push({ ...e, m: { ...e.m } }); } return r; };
    const poids = e => e.duree / this.t + (e.n1 - e.n0) / this.n; // ce qui compte dans une vie : le temps passé et les niveaux pris (l'XP seule effacerait tous les débuts)
    let l = coller(this.etapes.filter((e, i) => !i || e.c || e.duree >= COURT));
    while (l.length > ETAPES_MAX) { let k = 1; for (let i = 2; i < l.length; i++) if (poids(l[i]) < poids(l[k])) k = i; /* la première étape reste toujours */ l.splice(k, 1); l = coller(l); }
    return l.map(e => [e.nom, Math.round(e.t0), Math.round(e.t1), Math.round(e.duree), e.n0, e.n1, Math.round(e.xp), e.c, e.g, Object.entries(e.m).sort((a, b) => b[1] - a[1]).slice(0, 4)]);
  }
  rendre(p) { this.avancer(p.temps, p.niveau, p.xp); return { route: this.route(), zones: this.zones, paliers: this.paliers, monstres: this.monstres, quetes: this.quetes, niveaux: this.niveaux, xpAutre: Math.max(0, p.xp - this.xpCombat), seul: this.seul, groupe: this.groupe, carac: { ...p.carac } }; }
}
module.exports = { Releve, nomLieu, palierDe };
