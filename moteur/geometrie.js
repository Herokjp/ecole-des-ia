'use strict';
// Géométrie des cartes (toutes les cartes du jeu de base utilisées ici font 15 x 17 = 479 cases).
// Mêmes formules que le serveur : OrthogonalProj.java et PathFinding.java.
const W = 15, H = 17, N = W * H + (W - 1) * (H - 1), T = 2 * W - 1;
const f32 = Math.fround;

const X = new Int16Array(N), Y = new Int16Array(N), BORD = new Uint8Array(N);
function orthoY(c) { return (c % T) % W - Math.trunc(c / T); }
for (let c = 0; c < N; c++) {
  Y[c] = orthoY(c);
  X[c] = Math.trunc((c + Y[c] * (W - 1)) / W);
  const diff = X[c] - Y[c], sum = X[c] + Y[c];
  BORD[c] = diff === 0 || sum === (W - 1) * 2 || diff === (H - 1) * 2 || sum === 0 ? 1 : 0;
}
const PAS = [W, W - 1, -W, 1 - W]; // directions b, d, f, h

// Case voisine dans une direction, -1 au bord (GetCaseIDFromDirection).
const VOISIN = new Int16Array(N * 4).fill(-1);
for (let c = 0; c < N; c++) for (let d = 0; d < 4; d++) {
  const n = c + PAS[d];
  if (n >= 0 && n < N && !BORD[n]) VOISIN[c * 4 + d] = n;
}
const DIST = new Uint8Array(N * N);
for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) DIST[a * N + b] = Math.abs(X[a] - X[b]) + Math.abs(Y[a] - Y[b]);

// Direction de a vers b si b est exactement en ligne (getDirBetweenTwoCase), sinon -1 ; et nombre de pas.
const DIR = new Int8Array(N * N).fill(-1);
for (let a = 0; a < N; a++) for (let d = 3; d >= 0; d--) {
  for (let c = VOISIN[a * 4 + d], i = 0; c >= 0 && i <= 64; c = VOISIN[c * 4 + d], i++) DIR[a * N + c] = d;
}

// Ligne de vue : cases traversées entre a et b (Formulas.checkLos, en flottants 32 bits comme Java).
const LIGNE_DEBUT = new Int32Array(N * N + 1);
const LIGNE = (() => {
  const t = [];
  for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
    LIGNE_DEBUT[a * N + b] = t.length;
    if (a === b) continue;
    let x = f32(X[a] + 0.5), y = f32(Y[a] + 0.5);
    const pas = Math.max(1, DIST[a * N + b]), ix = f32((X[b] - X[a]) / pas), iy = f32((Y[b] - Y[a]) / pas);
    for (let i = 0; i < pas; i++, x = f32(x + ix), y = f32(y + iy)) {
      const fx = Math.floor(x), fy = Math.floor(y);
      if (x === fx && y === fy) continue;
      const diff = fx - fy, c = (diff >> 1) * T + (diff % 2) * W + ((fx + fy) >> 1);
      if (c === a || c === b || c < 0 || c >= N) continue;
      t.push(c);
    }
  }
  LIGNE_DEBUT[N * N] = t.length;
  return Int16Array.from(t);
})();

// Zones des sorts, dans l'ordre du serveur (getCellListFromAreaString).
const cacheZones = new Map();
function zone(forme, taille, centre, lanceur) {
  if (forme === 'C') {
    const cle = centre * 64 + taille;
    let r = cacheZones.get(cle);
    if (!r) {
      r = [centre];
      const vus = new Uint8Array(N); vus[centre] = 1;
      for (let a = 0, i = 0; a < taille; a++) {
        const fin = r.length;
        for (; i < fin; i++) for (let d = 0; d < 4; d++) { const n = VOISIN[r[i] * 4 + d]; if (n >= 0 && !vus[n]) { vus[n] = 1; r.push(n); } }
      }
      cacheZones.set(cle, r);
    }
    return r;
  }
  const r = [centre];
  if (forme === 'X') { for (let d = 0; d < 4; d++) for (let a = 0, c = centre; a < taille; a++) { c = VOISIN[c * 4 + d]; if (c < 0) break; r.push(c); } }
  else if (forme === 'L') { const d = DIR[lanceur * N + centre]; if (d >= 0) for (let a = 0, c = centre; a < taille; a++) { c = VOISIN[c * 4 + d]; if (c < 0) break; r.push(c); } }
  return r;
}

module.exports = { W, H, N, X, Y, PAS, BORD, VOISIN, DIST, DIR, LIGNE, LIGNE_DEBUT, zone,
  distance: (a, b) => DIST[a * N + b] };
