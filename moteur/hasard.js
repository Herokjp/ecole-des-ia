'use strict';
// Deux générateurs : un rapide pour l'apprentissage, et la copie exacte de java.util.Random pour comparer au vrai moteur.
class Hasard {
  constructor(graine) { this.a = graine >>> 0; }
  brut() { this.a = (this.a + 0x6D2B79F5) >>> 0; let t = this.a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; }
  reel() { return this.brut() / 4294967296; }
  sous(n) { return Math.floor(this.brut() / 4294967296 * n); } // 0 .. n-1
  entre(a, b) { return b < a ? 0 : a + this.sous(b - a + 1); } // Formulas.getRandomValue
}
class HasardJava {
  constructor(graine) { this.poser(graine); }
  poser(g) { this.h = (Math.floor(g / 16777216) ^ 0x5DE) & 0xFFFFFF; this.h = Number((BigInt.asUintN(48, BigInt(g) ^ 0x5DEECE66Dn)) >> 24n); this.l = Number(BigInt.asUintN(48, BigInt(g) ^ 0x5DEECE66Dn) & 0xFFFFFFn); }
  suivant(bits) { // graine = graine * 0x5DEECE66D + 0xB sur 48 bits, en deux moitiés de 24
    const ML = 0xECE66D, MH = 0x5DE;
    const bas = this.l * ML + 0xB, l = bas % 16777216, retenue = Math.floor(bas / 16777216);
    this.h = (this.h * ML + this.l * MH + retenue) % 16777216; this.l = l;
    return Math.floor((this.h * 16777216 + this.l) / 2 ** (48 - bits));
  }
  sous(n) {
    let r = this.suivant(31);
    const m = n - 1;
    if ((n & m) === 0) return Math.floor(n * r / 2147483648);
    for (let u = r; u - (r = u % n) + m > 2147483647; u = this.suivant(31));
    return r;
  }
  entre(a, b) { return b < a ? 0 : a + this.sous(b - a + 1); }
  reel() { return this.sous(1 << 30) / (1 << 30); }
}
module.exports = { Hasard, HasardJava };
