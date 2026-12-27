'use strict';
// La mémoire commune : ce que les persos se racontent. Rien n'y est écrit d'avance : tout vient de ce qu'un des leurs a vécu.
//  - cartes : qui l'a vue en premier, les chemins empruntés, les monstres aperçus, tout ce qu'on peut y essayer ;
//  - choix : pour chaque chose qu'on peut faire quelque part, combien de fois essayée, ce que ça a rapporté ensuite, ce que ça a pris ou donné ;
//  - monstres : où ils vivent, ce qu'ils laissent tomber, combats gagnés selon la force de l'équipe ;
//  - objets : qui l'a trouvé, à quels choix il a servi ;
//  - épreuves : ce que chaque classe a réussi dans chaque donjon, selon la force de l'équipe.
const MEMOIRE = 100;                                    // au-delà, les anciens récits comptent de moins en moins
const TAILLE = { choix: 12000, cartes: 1500, trouvailles: 400, monstres: 800, objets: 1500 };
const MEMOIRE_CLASSE = 40, CROIRE = 8;                  // récits gardés par classe ; combien il en faut de sa propre classe pour peser autant que ceux de tout le monde
// Passer à autre chose : `BON` = part d'un donjon réussie en moyenne à partir de laquelle rien ne freine ; `DOUTE` = passages supposés réussis avant d'avoir des preuves ;
// `PLANCHER` = part des persos qui réessaient toujours ; `PASSAGES` = passages gardés en mémoire par classe et par donjon ; `VIEILLIR` = ce qu'il en reste après une génération.
const BON = 0.25, DOUTE = 5, PLANCHER = 0.2, PASSAGES = 60, VIEILLIR = 0.92;
const PALIERS = 10;                                     // paliers de force d'équipe, et paliers de rapport de force
const PALIERS_LARGE = 14;                               // plus de paliers de force quand le monde ne s'arrête pas à Incarnam (8 persos de niveau 80)

const palierForce = (niveaux, paliers = PALIERS) => Math.min(paliers - 1, Math.floor(1.5 * Math.log2(Math.max(1, niveaux))));
const palierRapport = r => Math.max(0, Math.min(PALIERS - 1, Math.round(4 + 2 * Math.log2(Math.max(0.01, r)))));
const paires = m => { const l = []; for (const [k, v] of m) l.push(k, v); return l; };
const court = e => { let n = e.length; while (n > PALIERS * 2 && !e[n - 2]) n -= 2; return Array.from(e.subarray(0, n)); }; // les paliers en plus ne s'écrivent que s'ils servent
const plus = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);

class Savoir {
  constructor() {
    this.cartes = new Map(); this.choix = new Map(); this.monstres = new Map(); this.objets = new Map(); this.epreuves = new Map() /* « classe|donjon » -> par palier de force : [passages, réussite] */;
    this.rapports = new Float64Array(PALIERS * 2);      // [essais, victoires] selon niveaux d'en face / niveaux de l'équipe
    this.utiles = new Set(); // objets qui ont déjà servi à un choix
    this.usages = 0; /* change quand on apprend à quoi sert un objet ou quel monstre le laisse */ this.trouvailles = []; this.vies = 0; this.version = 0 /* change quand un chemin nouveau est connu */; this.carnet = null; this.rangs = 0; this.large = false; this.graphe = null; // large : le monde va plus loin qu'Incarnam
  }

  // ---- le carnet : seulement ce qui est nouveau depuis la dernière mise en commun (pour réunir plusieurs processus sans compter deux fois)
  ouvrirCarnet() { this.carnet = new Savoir(); return this; }
  prendreCarnet() { const c = this.carnet; this.carnet = new Savoir(); return c; }
  _ecrire(f) { const r = f(this); if (this.carnet) f(this.carnet); return r; }

  // ---- fiches (créées au premier regard)
  _carte(id) { let c = this.cartes.get(id); if (!c) { c = { id, rang: this.rangs++, carte: null, mur: null, pieces: null, n: 0, par: null, liens: new Map(), monstres: new Map(), choses: [], jamais: 0, prises: [], reveil: null /* un geste d'ici qui change l'endroit où l'on se réveille */, reponses: null /* PNJ -> réponses déjà vues */ }; this.cartes.set(id, c); } return c; }
  _choix(cle, carte) {
    let c = this.choix.get(cle);
    if (!c) { c = { cle, n: 0, poids: 0, somme: 0, carre: 0, par: null, carte: carte ?? null, vers: null, prend: null, donne: null, ouvre: null, sauve: 0, classes: null };
      this.choix.set(cle, c); if (carte != null) { const k = this._carte(carte); k.choses.push(c); k.jamais++; classerReponse(k, c); } }
    return c;
  }
  _monstre(id) { let m = this.monstres.get(id); if (!m) { m = { id, n: 0, par: null, tues: 0, essais: new Float64Array(PALIERS_LARGE * 2), butin: new Map(), cartes: new Set() }; this.monstres.set(id, m); } return m; }
  _objet(id) { let o = this.objets.get(id); if (!o) { o = { id, n: 0, par: null, sert: new Set(), de: new Set() /* monstres qui l'ont laissé */ }; this.objets.set(id, o); } return o; }

  // ---- ce qu'on raconte (chaque méthode rend vrai si c'est la toute première fois pour tout le monde)
  voirCarte(id, qui) { return this._ecrire(s => { const c = s._carte(id), neuf = !c.n; c.n++; if (neuf) s.version++; if (!c.par) c.par = qui; return neuf; }); }
  voirChoix(cle, carte) { let c = this.choix.get(cle); if (!c) c = this._ecrire(s => s._choix(cle, carte)); return c; } // vu, pas encore essayé
  voirMonstre(id, carte, qui) {
    return this._ecrire(s => { const m = s._monstre(id), neuf = !m.n; m.n++; if (!m.par) m.par = qui; m.cartes.add(carte); const c = s._carte(carte); plus(c.monstres, id); return neuf; });
  }
  // un choix a été fait ; `effets` = { vers, prend:[objets], donne:[objets], ouvre: sortie apparue } tel que vécu
  essayer(cle, carte, qui, effets) {
    return this._ecrire(s => {
      const c = s._choix(cle, carte), neuf = !c.n; c.n++; const k = c.carte != null && s.cartes.get(c.carte); if (neuf && k) k.jamais--; if (!c.par) c.par = qui;
      if (effets) {
        if (effets.vers != null) c.vers = effets.vers; if (effets.ouvre != null) c.ouvre = effets.ouvre; if (effets.sauve && !c.sauve) { c.sauve = 1; if (k) k.reveil = c; }
        for (const [champ, l] of [['prend', effets.prend], ['donne', effets.donne]]) if (l && l.length) { if (champ === 'prend' && !c.prend && k) k.prises.push(c); const e = c[champ] || (c[champ] = new Set()); for (const o of l) if (e.size < 12) e.add(o); s.usages++; }
        if (effets.prend) for (const o of effets.prend) { const f = s._objet(o); if (!f.sert.has(cle)) { f.sert.add(cle); s.utiles.add(o); s.usages++; } }
      }
      return neuf;
    });
  }
  prendreChemin(de, cle, vers, versCase, secondes) {
    return this._ecrire(s => { const c = s._carte(de); let l = c.liens.get(cle); const neuf = !l || l.vers !== vers;
      if (neuf) { l = { cle, vers, versCase, secondes, n: 0, but: null, mur: null }; c.liens.set(cle, l); s.version++; } l.n++; l.secondes += (secondes - l.secondes) / l.n; return neuf; });
  }
  // En arrivant par ce chemin, quelles sorties déjà connues de l'autre carte ne sont pas accessibles (rivière, mur) ? Ça se voit en arrivant ; `acces` : clés des sorties qu'on voit.
  voirMurs(de, cle, acces) {
    const l = this.cartes.get(de)?.liens.get(cle), c = l && this.cartes.get(l.vers); if (!c || l.vuLiens === c.liens.size) return; l.vuLiens = c.liens.size;
    const mur = murs(c, acces), avant = l.mur ? l.mur.join() : ''; if ((mur ? mur.join() : '') === avant) return;
    this._ecrire(s => { const k = s.cartes.get(de)?.liens.get(cle); if (k) { k.mur = mur; k.but = null; s.version++; } });
  }
  // Une carte coupée en morceaux compte comme plusieurs lieux : un par ensemble de sorties inaccessibles. Un seul morceau : la carte elle-même.
  _lieu(c, mur) { if (!mur) return c; if (!c.pieces) c.pieces = new Map(); const k = mur.join(); let x = c.pieces.get(k); if (!x) c.pieces.set(k, x = { id: c.id, rang: this.rangs++, carte: c, mur, liens: c.liens }); return x; }
  lieu(id, acces) { const c = this.cartes.get(id); return c && acces ? this._lieu(c, murs(c, acces)) : c; } // là où l'on est, d'après les sorties qu'on voit
  avoirObjet(id, qui) { return this._ecrire(s => { const o = s._objet(id), neuf = !o.n; o.n++; if (!o.par) o.par = qui; return neuf; }); }
  butin(monstre, objet, qui) { return this._ecrire(s => { const m = s._monstre(monstre), neuf = !m.butin.has(objet); if (!m.par) m.par = qui; plus(m.butin, objet); if (neuf) { s._objet(objet).de.add(monstre); s.usages++; } return neuf; }); }
  combat(especes, niveauxEquipe, niveauxEnFace, gagne) {
    this._ecrire(s => {
      const f = palierForce(niveauxEquipe, this.large ? PALIERS_LARGE : PALIERS) * 2, r = palierRapport(niveauxEnFace / niveauxEquipe) * 2;
      s.rapports[r]++; if (gagne) s.rapports[r + 1]++;
      for (const id of new Set(especes)) { const m = s._monstre(id); m.essais[f]++; if (gagne) m.essais[f + 1]++; }
      if (gagne) for (const id of especes) s._monstre(id).tues++;
    });
  }
  // ce que le choix a rapporté ensuite (points à venir, les plus proches comptant davantage)
  retour(cle, points, classe = 0) {
    this._ecrire(s => { const c = s.choix.get(cle); if (!c) return; c.poids++; c.somme += points; c.carre += points * points; oublier(c);
      if (classe) { const l = c.classes || (c.classes = new Float64Array(24)), i = 2 * classe - 2; l[i]++; l[i + 1] += points; oublierClasse(l, i); } });
  }
  // Un passage dans un donjon est fini : `part` = ce qui en a été réussi, de 0 à 1 (1 : le boss est battu). `niveaux` : la force de l'équipe en entrant.
  epreuve(classe, donjon, niveaux, part) {
    this._ecrire(s => { const k = classe + '|' + donjon; let e = s.epreuves.get(k); if (!e) s.epreuves.set(k, e = new Float64Array(PALIERS_LARGE * 2)); const f = palierForce(niveaux, PALIERS_LARGE) * 2; e[f]++; e[f + 1] += part; oublierEpreuves(e); });
  }
  // Cette classe rate-t-elle souvent ce donjon ? -> la part de ses persos qui y vont quand même : de PLANCHER (elle y rate presque toujours) à 1 (rien ne la freine, ou personne n'a encore essayé).
  // Ceux qui ont raté en étant plus forts comptent, pas ceux qui étaient plus faibles : un perso devenu plus fort retente sa chance. Ce qu'une équipe plus faible a réussi compte aussi.
  frein(classe, donjon, niveaux) {
    const e = this.epreuves.get(classe + '|' + donjon); if (!e) return 1; const f = palierForce(niveaux, PALIERS_LARGE); let n = 0, bien = 0;
    for (let i = 0; i < PALIERS_LARGE; i++) { const k = e[2 * i], r = e[2 * i + 1]; if (k && (i >= f || r >= BON * k)) { n += k; bien += r; } }
    return Math.max(PLANCHER, Math.min(1, (bien + DOUTE * BON) / (n + DOUTE) / BON));
  }
  vieillir(jouent = null) { for (const [k, e] of this.epreuves) if (!jouent || jouent.includes(+k.split('|')[0])) for (let i = 0; i < e.length; i++) e[i] *= VIEILLIR; } // une génération est passée : ils savent mieux se battre, les vieux échecs comptent de moins en moins
  trouver(t) { this._ecrire(s => { s.trouvailles.push(t); if (s.trouvailles.length > TAILLE.trouvailles) s.trouvailles.shift(); }); }

  // ---- ce qu'on peut en tirer
  valeur(c) { return c && c.poids ? c.somme / c.poids : 0; }
  // ce que ça a rapporté à ceux de cette classe ; tant qu'ils sont peu à l'avoir essayé, on s'appuie surtout sur ce que tout le monde raconte
  valeurPour(c, classe) { if (!c || !c.poids) return 0; const v = c.somme / c.poids, l = c.classes; if (!l || !classe) return v; const i = 2 * classe - 2; return (l[i + 1] + CROIRE * v) / (l[i] + CROIRE); }
  ecart(c) { if (!c || c.poids < 2) return 0; const m = c.somme / c.poids; return Math.sqrt(Math.max(0, c.carre / c.poids - m * m)); }
  // chance de gagner racontée : [taux, nombre de récits], du rapport de force en général vers les monstres précis
  chance(especes, niveauxEquipe, niveauxEnFace) {
    const r = palierRapport(niveauxEnFace / niveauxEquipe) * 2, f = palierForce(niveauxEquipe, this.large ? PALIERS_LARGE : PALIERS) * 2;
    const base = (this.rapports[r + 1] + 1) / (this.rapports[r] + 2);
    let taux = base, n = this.rapports[r];
    for (const id of especes) { const m = this.monstres.get(id); if (!m) continue; const e = m.essais[f], t = (m.essais[f + 1] + 4 * base) / (e + 4); if (t < taux) taux = t; if (e < n) n = e; }
    return [taux, n];
  }
  // Toutes les cartes qu'on sait rejoindre à pied depuis un lieu, de la plus proche à la plus lointaine : { ordre: [fiches de carte], a(id), secondes(id), chemin(id) }
  // `evite` : chemins qui ont échoué pour ce perso (« carte>sortie »)
  itineraires(depart, evite) {
    if (typeof depart !== 'object') depart = this.cartes.get(depart); const ordre = [], noeuds = [], durees = []; if (!depart) return new Itineraires(null, ordre, noeuds, durees, null);
    let G = this.graphe; if (!G || G.version !== this.version) G = this.graphe = new Graphe(this);
    const moi = ++passe; let nb = 1; place(this.rangs); let avant = new Int32Array(temps.length); tasT[0] = 0; tasR[0] = depart.rang; G.lieux[depart.rang] = depart; temps[depart.rang] = 0; vues[depart.rang] = moi;
    while (nb) {
      const d = tasT[0], c = tasR[0]; if (--nb) { const t = tasT[nb], x = tasR[nb]; let i = 0; for (;;) { let k = 2 * i + 1; if (k >= nb) break; if (k + 1 < nb && tasT[k + 1] < tasT[k]) k++; if (t <= tasT[k]) break; tasT[i] = tasT[k]; tasR[i] = tasR[k]; i = k; } tasT[i] = t; tasR[i] = x; }
      if (finies[c] === moi) continue; finies[c] = moi; const lieu = G.lieux[c], fiche = lieu.carte || lieu; if (dites[fiche.rang] !== moi) { dites[fiche.rang] = moi; ordre.push(fiche); noeuds.push(c); durees.push(d); }
      if (!G.fin[c]) { G.ouvrir(this, lieu); if (this.rangs > temps.length) place(this.rangs); if (avant.length < temps.length) avant = plusGrand(avant, temps.length); } const fin = G.fin[c], but = G.but, secondes = G.secondes; // (relus ici : `ouvrir` peut agrandir les tableaux)
      for (let q = G.debut[c]; q < fin; q++) {
        const r = but[q], t = d + secondes[q]; if ((vues[r] === moi && t >= temps[r]) || (evite && evite.has(lieu.id + '>' + G.liens[q].cle))) continue;
        vues[r] = moi; temps[r] = t; avant[r] = q;
        if (nb >= tasT.length) { const x = new Float64Array(nb * 2), y = new Int32Array(nb * 2); x.set(tasT); y.set(tasR); tasT = x; tasR = y; }
        let i = nb++; while (i) { const p = (i - 1) >> 1; if (tasT[p] <= t) break; tasT[i] = tasT[p]; tasR[i] = tasR[p]; i = p; } tasT[i] = t; tasR[i] = r;
      }
    }
    return new Itineraires(G, ordre, noeuds, durees, avant);
  }

  // ---- réunir, ranger, garder
  fusionner(a) {
    for (const c of a.cartes.values()) {
      const m = this._carte(c.id); m.n += c.n; m.par = m.par || c.par;
      for (const l of c.liens.values()) { const k = m.liens.get(l.cle); if (k && k.vers === l.vers) { k.secondes = (k.secondes * k.n + l.secondes * l.n) / (k.n + l.n || 1); k.n += l.n; if (l.mur) { k.mur = l.mur; k.but = null; } } else m.liens.set(l.cle, { cle: l.cle, vers: l.vers, versCase: l.versCase, secondes: l.secondes, n: l.n, but: null, mur: l.mur }); }
      for (const [k, n] of c.monstres) plus(m.monstres, k, n);
    }
    for (const c of a.choix.values()) {
      const m = this._choix(c.cle, c.carte); m.n += c.n; m.par = m.par || c.par; m.poids += c.poids; m.somme += c.somme; m.carre += c.carre; oublier(m); if (c.sauve) m.sauve = 1;
      if (c.classes) { const l = m.classes || (m.classes = new Float64Array(24)); for (let i = 0; i < 24; i += 2) if (c.classes[i]) { l[i] += c.classes[i]; l[i + 1] += c.classes[i + 1]; oublierClasse(l, i); } }
      if (c.vers != null) m.vers = c.vers; if (c.ouvre != null) m.ouvre = c.ouvre;
      for (const k of ['prend', 'donne']) if (c[k]) { m[k] = m[k] || new Set(); for (const o of c[k]) if (m[k].size < 12) m[k].add(o); }
    }
    for (const c of a.monstres.values()) { const m = this._monstre(c.id); m.n += c.n; m.par = m.par || c.par; m.tues += c.tues; c.essais.forEach((v, i) => { m.essais[i] += v; }); for (const [k, n] of c.butin) plus(m.butin, k, n); for (const k of c.cartes) m.cartes.add(k); }
    for (const c of a.objets.values()) { const m = this._objet(c.id); m.n += c.n; m.par = m.par || c.par; for (const k of c.sert) m.sert.add(k); }
    a.rapports.forEach((v, i) => { this.rapports[i] += v; });
    for (const [k, l] of a.epreuves) { let e = this.epreuves.get(k); if (!e) this.epreuves.set(k, e = new Float64Array(PALIERS_LARGE * 2)); l.forEach((v, i) => { e[i] += v; }); oublierEpreuves(e); }
    const deja = new Set(this.trouvailles.map(t => t.cle)); for (const t of a.trouvailles) if (!deja.has(t.cle)) { deja.add(t.cle); this.trouvailles.push(t); }
    this.trouvailles.splice(0, Math.max(0, this.trouvailles.length - TAILLE.trouvailles));
    this.vies += a.vies; this.ranger(); this._recompter();
    return this;
  }
  _recompter() { // compteurs tenus à jour au fil de l'eau, refaits après une fusion ou une lecture
    for (const c of this.cartes.values()) { c.jamais = 0; for (const x of c.choses) if (!x.n) c.jamais++; c.prises = c.choses.filter(x => x.prend); c.reveil = c.choses.find(x => x.sauve) || null; c.reponses = null; for (const x of c.choses) classerReponse(c, x); }
    this.utiles = new Set(); for (const o of this.objets.values()) if (o.sert.size) this.utiles.add(o.id);
    for (const m of this.monstres.values()) for (const o of m.butin.keys()) { const f = this.objets.get(o); if (f) f.de.add(m.id); }
    this.version++; this.usages++;
  }
  // Taille bornée : on oublie d'abord les cartes les moins vues, puis les choix les moins essayés.
  ranger() {
    if (this.cartes.size > TAILLE.cartes) {
      const l = [...this.cartes.values()].sort((a, b) => a.n - b.n);
      for (const c of l.slice(0, this.cartes.size - TAILLE.cartes)) { this.cartes.delete(c.id); for (const x of c.choses) this.choix.delete(x.cle); }
      this.trouble = true;
    }
    if (this.choix.size > TAILLE.choix) {
      const l = [...this.choix.values()].sort((a, b) => a.n - b.n).slice(0, this.choix.size - Math.floor(TAILLE.choix * 0.9)), touchees = new Set();
      for (const c of l) { this.choix.delete(c.cle); if (c.carte != null) touchees.add(c.carte); }
      const partis = new Set(l); for (const id of touchees) { const c = this.cartes.get(id); if (c) c.choses = c.choses.filter(x => !partis.has(x)); }
      this.trouble = true;
    }
    for (const [nom, max] of [['monstres', TAILLE.monstres], ['objets', TAILLE.objets]]) if (this[nom].size > max) for (const x of [...this[nom].values()].sort((a, b) => a.n - b.n).slice(0, this[nom].size - max)) this[nom].delete(x.id);
    if (this.trouble) { this.trouble = false; for (const c of this.cartes.values()) { c.pieces = null; for (const l of c.liens.values()) l.but = null; } this._recompter(); }
    return this;
  }
  // Copie complète, prête à servir à un petit monde (même résultat que depuisJSON(versJSON()), sans passer par le texte).
  copier() {
    const s = new Savoir(); s.vies = this.vies; s.large = this.large; s.rapports.set(this.rapports); s.trouvailles = this.trouvailles.slice(); for (const [k, e] of this.epreuves) s.epreuves.set(k, e.slice());
    for (const c of this.cartes.values()) { const k = s._carte(c.id); k.n = c.n; k.par = c.par; k.monstres = new Map(c.monstres); for (const l of c.liens.values()) k.liens.set(l.cle, { cle: l.cle, vers: l.vers, versCase: l.versCase, secondes: l.secondes, n: l.n, but: null, mur: l.mur }); }
    for (const c of this.choix.values()) {
      const k = c.carte != null ? s._carte(c.carte) : null, x = { cle: c.cle, n: c.n, poids: c.poids, somme: c.somme, carre: c.carre, par: c.par, carte: c.carte, vers: c.vers, prend: c.prend && new Set(c.prend), donne: c.donne && new Set(c.donne), ouvre: c.ouvre, sauve: c.sauve, classes: c.classes && c.classes.slice() };
      s.choix.set(c.cle, x); if (k) { k.choses.push(x); if (!x.n) k.jamais++; if (x.prend) k.prises.push(x); if (x.sauve && !k.reveil) k.reveil = x; classerReponse(k, x); }
    }
    for (const m of this.monstres.values()) s.monstres.set(m.id, { id: m.id, n: m.n, par: m.par, tues: m.tues, essais: m.essais.slice(), butin: new Map(m.butin), cartes: new Set(m.cartes) });
    for (const o of this.objets.values()) { s.objets.set(o.id, { id: o.id, n: o.n, par: o.par, sert: new Set(o.sert), de: new Set(o.de) }); if (o.sert.size) s.utiles.add(o.id); }
    return s;
  }
  versJSON() {
    const a = x => Math.round(x * 100) / 100, l = s => (s ? [...s] : 0);
    return { v: 1, vies: this.vies, rapports: [...this.rapports],
      cartes: [...this.cartes.values()].map(c => [c.id, c.n, c.par, [...c.liens.values()].map(x => (x.mur ? [x.cle, x.vers, x.versCase ?? null, a(x.secondes), x.n, x.mur] : [x.cle, x.vers, x.versCase ?? null, a(x.secondes), x.n])), paires(c.monstres)]),
      choix: [...this.choix.values()].map(c => [c.cle, c.carte, c.n, c.par, a(c.poids), a(c.somme), a(c.carre), c.vers, l(c.prend), l(c.donne), c.ouvre, ...(c.sauve || c.classes ? [c.sauve, c.classes ? serrer(c.classes) : 0] : [])]),
      monstres: [...this.monstres.values()].map(m => [m.id, m.n, m.par, m.tues, court(m.essais), paires(m.butin), [...m.cartes]]),
      objets: [...this.objets.values()].map(o => [o.id, o.n, o.par, [...o.sert]]), trouvailles: this.trouvailles, ...(this.epreuves.size ? { epreuves: [...this.epreuves].map(([k, e]) => [k, ...Array.from(e, a)]) } : {}) };
  }
  static depuisJSON(j) {
    const s = new Savoir(); if (!j || j.v !== 1) return s;
    const deuxADeux = l => { const m = new Map(); for (let i = 0; i < l.length; i += 2) m.set(l[i], l[i + 1]); return m; };
    s.vies = j.vies; s.rapports.set(j.rapports);
    for (const [id, n, par, liens, m] of j.cartes) { const c = s._carte(id); c.n = n; c.par = par; c.monstres = deuxADeux(m); for (const [cle, vers, versCase, secondes, k, mur] of liens) c.liens.set(cle, { cle, vers, versCase, secondes, n: k, but: null, mur: mur || null }); }
    for (const [cle, carte, n, par, poids, somme, carre, vers, prend, donne, ouvre, sauve, classes] of j.choix) { const c = s._choix(cle, carte); Object.assign(c, { n, par, poids, somme, carre, vers, prend: prend ? new Set(prend) : null, donne: donne ? new Set(donne) : null, ouvre: ouvre ?? null, sauve: sauve || 0, classes: classes ? desserrer(classes) : null }); }
    for (const [k, ...e] of j.epreuves || []) s.epreuves.set(k, Float64Array.from(e));
    for (const [id, n, par, tues, essais, butin, cartes] of j.monstres) { const m = s._monstre(id); m.n = n; m.par = par; m.tues = tues; m.essais.set(essais); m.butin = deuxADeux(butin); m.cartes = new Set(cartes); }
    for (const [id, n, par, sert] of j.objets) { const o = s._objet(id); o.n = n; o.par = par; o.sert = new Set(sert); }
    s.trouvailles = j.trouvailles || []; s._recompter();
    return s;
  }
}
// une réponse de PNJ (« r|carte|pnj|question|réponse ») est rangée avec les autres du même PNJ
function classerReponse(k, c) { if (c.cle.charCodeAt(0) !== 114 || c.cle[1] !== '|') return; const pnj = +c.cle.split('|', 3)[2], m = k.reponses || (k.reponses = new Map()), l = m.get(pnj); if (l) l.push(c); else m.set(pnj, [c]); }
function oublier(c) { if (c.poids > MEMOIRE) { const k = MEMOIRE / c.poids; c.poids = MEMOIRE; c.somme *= k; c.carre *= k; } }
function oublierClasse(l, i) { if (l[i] > MEMOIRE_CLASSE) { l[i + 1] *= MEMOIRE_CLASSE / l[i]; l[i] = MEMOIRE_CLASSE; } }
function oublierEpreuves(e) { let n = 0; for (let i = 0; i < e.length; i += 2) n += e[i]; if (n > PASSAGES) for (let i = 0; i < e.length; i++) e[i] *= PASSAGES / n; }
// Dans le fichier : seulement les classes qui ont quelque chose à dire, [classe, récits, total…].
const serrer = l => { const r = []; for (let i = 0; i < 24; i += 2) if (l[i]) r.push(i / 2 + 1, Math.round(l[i] * 100) / 100, Math.round(l[i + 1] * 10) / 10); return r; };
const desserrer = r => { const l = new Float64Array(24); for (let i = 0; i < r.length; i += 3) { l[2 * r[i] - 2] = r[i + 1]; l[2 * r[i] - 1] = r[i + 2]; } return l; };
// Sorties connues de la carte qu'on ne voit pas d'ici ; null s'il n'y en a pas. Une carte où quelqu'un a ouvert un passage n'est pas coupée : une porte se rouvre.
function murs(c, acces) { let l = null; for (const k of c.liens.keys()) if (k[0] === 's' && !acces.has(k)) (l || (l = [])).push(k); return l && !c.choses.some(x => x.ouvre) ? l.sort() : null; }
// Les chemins connus, rangés pour un calcul rapide ; refait quand un chemin nouveau est connu. Un lieu n'y entre qu'au moment où un trajet passe par lui. L'arête 0 veut dire « aucune ».
class Graphe {
  constructor(savoir) { const n = savoir.rangs + 64; this.version = savoir.version; this.lieux = []; this.debut = new Int32Array(n); this.fin = new Int32Array(n); this.nb = 1; this.but = new Int32Array(1024); this.secondes = new Float64Array(1024); this.liens = [null]; this.de = [null]; }
  ouvrir(savoir, c) { // les chemins qui partent d'un lieu, sans ceux qu'un mur y cache
    if (c.rang >= this.fin.length) { this.debut = plusGrand(this.debut, c.rang * 2); this.fin = plusGrand(this.fin, c.rang * 2); }
    this.debut[c.rang] = this.nb;
    for (const l of c.liens.values()) {
      if (l.vers === c.id || (savoir.ferme && savoir.ferme(l.vers)) /* carte d'une zone fermée : le souvenir reste, mais on n'y passe plus */ || (c.mur !== null && c.mur.includes(l.cle))) continue;
      let v = l.but; if (!v) { v = savoir.cartes.get(l.vers); if (!v) continue; v = l.but = savoir._lieu(v, l.mur); }
      if (this.nb >= this.but.length) { this.but = plusGrand(this.but, this.nb * 2); this.secondes = plusGrand(this.secondes, this.nb * 2); }
      this.lieux[v.rang] = v; this.but[this.nb] = v.rang; this.secondes[this.nb++] = l.secondes + 1; this.liens.push(l); this.de.push(c);
    }
    this.fin[c.rang] = this.nb;
  }
}
// Résultat d'un calcul d'itinéraires. Le tas et les tableaux de travail servent à tous les calculs.
let temps = new Float64Array(256), vues = new Uint32Array(256), finies = new Uint32Array(256), dites = new Uint32Array(256), passe = 0, tasT = new Float64Array(4096), tasR = new Int32Array(4096);
const plusGrand = (x, n) => { const y = new x.constructor(n); y.set(x); return y; };
function place(n) { if (n + 64 <= temps.length) return; n = (n + 64) * 2; temps = plusGrand(temps, n); vues = plusGrand(vues, n); finies = plusGrand(finies, n); dites = plusGrand(dites, n); }
class Itineraires {
  constructor(graphe, ordre, noeuds, durees, avant) { this.graphe = graphe; this.ordre = ordre; this.noeuds = noeuds; this.durees = durees; this.avant = avant; this.places = null; }
  place(id) { if (!this.places) { this.places = new Map(); for (let i = 0; i < this.ordre.length; i++) this.places.set(this.ordre[i].id, i); } return this.places.get(id); }
  a(id) { return this.place(id) !== undefined; }
  secondes(id) { return this.durees[this.place(id)]; }
  passe(savoir, k) { const i = k.indexOf('>'), l = savoir.cartes.get(+k.slice(0, i))?.liens.get(k.slice(i + 1)); return !!(l && l.but && this.graphe && this.graphe.liens[this.avant[l.but.rang]] === l); } // un de ces trajets prend-il ce chemin (« carte>sortie ») ?
  chemin(but) { const l = [], G = this.graphe, i = this.place(but); for (let r = i === undefined ? -1 : this.noeuds[i], q; r >= 0 && (q = this.avant[r]); r = G.de[q].rang) l.push({ de: G.de[q].id, cle: G.liens[q].cle, vers: G.liens[q].vers }); return l.reverse(); }
}
module.exports = { Savoir, TAILLE, BON, PLANCHER, palierForce, palierRapport };
