'use strict';
// Petit interprète Lua : il exécute les VRAIS scripts du jeu (PNJ, quêtes, cases, donjon) au lieu de les recopier à la main.
// Chaque fichier Lua est traduit une seule fois en JavaScript. Seul ce que les scripts utilisent est géré ; le reste est refusé par une erreur.
// Conventions : nil = undefined ; une fonction Lua renvoie un tableau de résultats (ou rien).

class Table {
  constructor() { this.h = new Map(); this.n = 0; this.mt = undefined; }
  get(k) { return this.h.get(k); }
  set(k, v) {
    if (v === undefined || v === null) {
      this.h.delete(k);
      if (k === this.n) while (this.n > 0 && !this.h.has(this.n)) this.n--;
    } else {
      this.h.set(k, v);
      if (k === this.n + 1) while (this.h.has(this.n + 1)) this.n++;
    }
  }
}
const liste = t => { const r = []; for (let i = 1; i <= t.n; i++) r.push(t.h.get(i)); return r; };
const table = v => { // tableau ou objet JS -> table Lua
  const t = new Table();
  if (Array.isArray(v)) v.forEach((x, i) => t.set(i + 1, x)); else for (const k of Object.keys(v)) t.set(/^-?\d+$/.test(k) ? +k : k, v[k]);
  return t;
};

// ---------- Lecture du texte ----------
const MOTS = new Set('and break do else elseif end false for function if in local nil not or repeat return then true until while goto'.split(' '));
function jetons(s, nom) {
  const r = []; let i = 0, ligne = 1;
  const long = () => { const m = /^\[(=*)\[/.exec(s.slice(i, i + 20)); if (!m) return null; const f = s.indexOf(']' + m[1] + ']', i); const t = s.slice(i + m[0].length, f).replace(/^\r?\n/, ''); ligne += t.split('\n').length - 1; i = f + m[0].length; return t; };
  while (i < s.length) {
    const c = s[i];
    if (c === '\n') { ligne++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && s[i + 1] === '-') { i += 2; if (s[i] === '[' && long() !== null) continue; while (i < s.length && s[i] !== '\n') i++; continue; }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (/[A-Za-z0-9_]/.test(s[j] || '')) j++; const m = s.slice(i, j); r.push({ t: MOTS.has(m) ? m : 'nom', v: m, l: ligne }); i = j; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1]))) { const m = /^(0[xX][0-9a-fA-F]+|\d*\.?\d*([eE][+-]?\d+)?)/.exec(s.slice(i, i + 40))[0]; r.push({ t: 'nombre', v: Number(m), l: ligne }); i += m.length; continue; }
    if (c === '"' || c === "'") {
      let t = ''; i++;
      while (s[i] !== c) {
        if (i >= s.length) throw new Error(`${nom}:${ligne} : texte non fermé`);
        if (s[i] === '\\') { i++; const e = s[i]; if (/\d/.test(e)) { const d = /^\d{1,3}/.exec(s.slice(i))[0]; t += String.fromCharCode(+d); i += d.length; continue; } t += { n: '\n', t: '\t', r: '\r' }[e] ?? e; i++; } else t += s[i++];
      }
      i++; r.push({ t: 'texte', v: t, l: ligne }); continue;
    }
    if (c === '[' && /^\[=*\[/.test(s.slice(i, i + 20))) { r.push({ t: 'texte', v: long(), l: ligne }); continue; }
    const op = ['...', '..', '==', '~=', '<=', '>=', '//', '::'].find(o => s.startsWith(o, i)) || c;
    if (!'+-*/%^#<>=(){}[];:,.'.includes(op[0]) && op !== '~=') throw new Error(`${nom}:${ligne} : signe inconnu ${c}`);
    r.push({ t: op, v: op, l: ligne }); i += op.length;
  }
  r.push({ t: 'fin', l: ligne });
  return r;
}

// ---------- Traduction en JavaScript ----------
const PRIO = { or: [1, 1], and: [2, 2], '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3], '..': [5, 4], '+': [6, 6], '-': [6, 6], '*': [7, 7], '/': [7, 7], '//': [7, 7], '%': [7, 7], '^': [10, 9] };
function traduire(texte, nom) {
  const J = jetons(texte, nom); let p = 0, num = 0, portee = null, fonction = null;
  const erreur = m => { throw new Error(`${nom}:${J[p].l} : ${m}, lu « ${J[p].v ?? J[p].t} »`); };
  const est = t => J[p].t === t, si = t => (J[p].t === t ? (p++, true) : false), veut = t => { if (!si(t)) erreur('attendu ' + t); };
  const nomme = () => { if (!est('nom')) erreur('nom attendu'); return J[p++].v; };
  const ouvrir = () => { portee = { v: new Map(), haut: portee }; }, fermer = () => { portee = portee.haut; };
  const declarer = n => { const j = `${n}$${++num}`; portee.v.set(n, j); return j; };
  const chercher = n => { for (let q = portee; q; q = q.haut) if (q.v.has(n)) return q.v.get(n); return null; };
  const temp = () => { const t = `t$${++num}`; fonction.temps.push(t); return t; };
  // Une expression : { js, multi } ; multi = appel ou « ... » (js donne alors un tableau, ou rien).
  const un = e => (e.multi ? `L.un(${e.js})` : e.js);
  const liste_ = es => es.map((e, i) => (e.multi && i === es.length - 1 ? `...(${e.js}||[])` : un(e))).join(',');

  function corps(params, varargs, methode) {
    const avant = fonction; fonction = { temps: [], varargs };
    ouvrir();
    const ps = params.map(declarer);
    const js = bloc();
    fermer(); veut('end');
    const f = `function(${[...ps, ...(varargs ? ['...va$'] : [])].join(',')}){${fonction.temps.length ? `let ${fonction.temps.join(',')};` : ''}${js}}`;
    fonction = avant;
    return f;
  }
  function parametres(methode) {
    veut('('); const ps = methode ? ['self'] : []; let v = false;
    if (!est(')')) do { if (si('...')) { v = true; break; } ps.push(nomme()); } while (si(','));
    veut(')');
    return corps(ps, v);
  }
  function constructeur() {
    veut('{'); const lignes = []; let i = 1, reste = null;
    while (!est('}')) {
      if (est('nom') && J[p + 1].t === '=') { const k = nomme(); p++; lignes.push(`[${JSON.stringify(k)},${un(expr())}]`); }
      else if (si('[')) { const k = un(expr()); veut(']'); veut('='); lignes.push(`[${k},${un(expr())}]`); }
      else { const e = expr(); if (e.multi && (est('}') || (J[p].t === ',' && J[p + 1].t === '}'))) reste = `[${i},${e.js}]`; else lignes.push(`[${i++},${un(e)}]`); }
      if (!si(',') && !si(';')) break;
    }
    veut('}');
    return { js: `L.construire([${lignes.join(',')}]${reste ? ',' + reste : ''})` };
  }
  function args() {
    if (est('texte')) return [{ js: JSON.stringify(J[p++].v) }];
    if (est('{')) return [constructeur()];
    veut('('); const es = [];
    if (!est(')')) do es.push(expr()); while (si(','));
    veut(')'); return es;
  }
  function suffixes() {
    let e;
    if (si('(')) { e = { js: `(${un(expr())})` }; veut(')'); } else { const n = nomme(), l = chercher(n); e = l ? { js: l, cible: v => `${l}=${v}` } : { js: `G.get(${JSON.stringify(n)})`, cible: v => `G.set(${JSON.stringify(n)},${v})` }; }
    for (;;) {
      const o = un(e), ligne = J[p].l;
      if (est('.') || est('[')) { let k; if (si('.')) k = JSON.stringify(nomme()); else { p++; k = un(expr()); veut(']'); } e = { js: `L.lire(${o},${k})`, cible: v => `L.ecrire(${o},${k},${v})` }; }
      else if (si(':')) { const k = nomme(), a = args(); e = { multi: true, js: `L.methode(${o},${JSON.stringify(k)},${ligne}${a.length ? ',' : ''}${liste_(a)})` }; }
      else if (est('(') || est('texte') || est('{')) { const a = args(); e = { multi: true, js: `L.appel(${o},${ligne}${a.length ? ',' : ''}${liste_(a)})` }; }
      else return e;
    }
  }
  function simple() {
    const j = J[p];
    switch (j.t) {
      case 'nombre': p++; return { js: `(${j.v})` };
      case 'texte': p++; return { js: JSON.stringify(j.v) };
      case 'nil': p++; return { js: 'undefined' };
      case 'true': case 'false': p++; return { js: j.t };
      case '...': p++; return { js: 'va$', multi: true };
      case '{': return constructeur();
      case 'function': p++; return { js: `(${parametres(false)})` };
      case 'not': p++; return { js: `(!L.vrai(${un(expr(8))}))` };
      case '-': p++; return { js: `(-L.nb(${un(expr(8))}))` };
      case '#': p++; return { js: `L.taille(${un(expr(8))})` };
      default: return suffixes();
    }
  }
  function expr(min = 0) {
    let g = simple();
    for (;;) {
      const o = J[p].t, pr = PRIO[o];
      if (!pr || pr[0] <= min) return g;
      p++;
      const a = un(g), b = un(expr(pr[1]));
      if (o === 'and' || o === 'or') { const t = temp(); g = { js: o === 'and' ? `(L.vrai(${t}=${a})?${b}:${t})` : `(L.vrai(${t}=${a})?${t}:${b})` }; }
      else if (o === '==') g = { js: `(${a}===${b})` };
      else if (o === '~=') g = { js: `(${a}!==${b})` };
      else if (o === '..') g = { js: `(L.txt(${a})+L.txt(${b}))` };
      else if (o === '//') g = { js: `Math.floor(L.nb(${a})/L.nb(${b}))` };
      else if (o === '^') g = { js: `Math.pow(L.nb(${a}),L.nb(${b}))` };
      else if (o === '%') g = { js: `L.modulo(${a},${b})` };
      else if (/[<>]/.test(o)) g = { js: `(L.cmp(${a})${o}L.cmp(${b}))` };
      else g = { js: `(L.nb(${a})${o}L.nb(${b}))` };
    }
  }
  function instruction() {
    if (si(';')) return '';
    if (si('if')) {
      let r = `if(L.vrai(${un(expr())})){`; veut('then');
      const dans = () => { ouvrir(); const b = bloc(); fermer(); return b; };
      r += dans();
      while (est('elseif')) { p++; r += `}else if(L.vrai(${un(expr())})){`; veut('then'); r += dans(); }
      if (si('else')) r += '}else{' + dans();
      veut('end'); return r + '}';
    }
    if (si('while')) { const c = un(expr()); veut('do'); ouvrir(); const b = bloc(); fermer(); veut('end'); return `while(L.vrai(${c})){${b}}`; }
    if (si('repeat')) { ouvrir(); const b = bloc(); veut('until'); const c = un(expr()); fermer(); return `while(true){${b};if(L.vrai(${c}))break;}`; }
    if (si('do')) { ouvrir(); const b = bloc(); fermer(); veut('end'); return `{${b}}`; }
    if (si('for')) {
      const n = nomme();
      if (si('=')) {
        const a = un(expr()); veut(','); const b = un(expr()), c = si(',') ? un(expr()) : '1'; veut('do');
        ouvrir(); const v = declarer(n), f = `f$${++num}`, s = `s$${num}`, i = `i$${num}`; const k = bloc(); fermer(); veut('end');
        return `for(let ${i}=${a},${f}=${b},${s}=${c};${s}>0?${i}<=${f}:${i}>=${f};${i}+=${s}){let ${v}=${i};${k}}`;
      }
      const ns = [n]; while (si(',')) ns.push(nomme());
      veut('in'); const es = [expr()]; while (si(',')) es.push(expr()); veut('do');
      ouvrir(); const vs = ns.map(declarer), it = `f$${++num}`, r = `r$${num}`; const k = bloc(); fermer(); veut('end');
      return `{const ${it}=[${liste_(es)}];for(;;){const ${r}=${it}[0](${it}[1],${it}[2])||[];if(${r}[0]===undefined)break;${it}[2]=${r}[0];let ${vs.map((v, i) => `${v}=${r}[${i}]`).join(',')};${k}}}`;
    }
    if (si('function')) {
      const n = nomme(), l = chercher(n); let o = l || `G.get(${JSON.stringify(n)})`, cible = v => (l ? `${l}=${v}` : `G.set(${JSON.stringify(n)},${v})`), m = false;
      while (est('.') || est(':')) { m = J[p++].t === ':'; const k = JSON.stringify(nomme()), parent = o; cible = v => `L.ecrire(${parent},${k},${v})`; o = `L.lire(${parent},${k})`; if (m) break; }
      return cible(parametres(m)) + ';';
    }
    if (si('local')) {
      if (si('function')) { const v = declarer(nomme()); return `let ${v}=${parametres(false)};`; }
      const ns = [nomme()]; while (si(',')) ns.push(nomme());
      const es = []; if (si('=')) do es.push(expr()); while (si(','));
      if (ns.length === es.length) { const js = es.map(un); return `let ${ns.map((n, i) => `${declarer(n)}=${js[i]}`).join(',')};`; }
      const js = liste_(es), r = `r$${++num}`; return `const ${r}=[${js}];let ${ns.map((n, i) => `${declarer(n)}=${r}[${i}]`).join(',')};`;
    }
    if (si('return')) { const es = []; if (!['end', 'else', 'elseif', 'until', 'fin', ';'].includes(J[p].t)) do es.push(expr()); while (si(',')); si(';'); return es.length === 1 && es[0].multi ? `return ${es[0].js};` : `return [${liste_(es)}];`; }
    if (si('break')) return 'break;';
    const e = suffixes();
    if (est('=') || est(',')) {
      const cs = [e]; while (si(',')) cs.push(suffixes()); veut('=');
      const es = []; do es.push(expr()); while (si(','));
      if (cs.some(c => !c.cible)) erreur('affectation impossible');
      if (cs.length === 1 && es.length === 1) return cs[0].cible(un(es[0])) + ';';
      const r = `r$${++num}`; return `{const ${r}=[${liste_(es)}];${cs.map((c, i) => c.cible(`${r}[${i}]`)).join(';')};}`;
    }
    if (!e.multi) erreur('instruction inconnue');
    return e.js + ';';
  }
  function bloc() {
    let r = '';
    while (!['end', 'else', 'elseif', 'until', 'fin'].includes(J[p].t)) { const fin = est('return') || est('break'); r += instruction(); if (fin) break; }
    return r;
  }
  fonction = { temps: [] }; ouvrir();
  const js = bloc(); if (!est('fin')) erreur('fin attendue');
  return `${fonction.temps.length ? `let ${fonction.temps.join(',')};` : ''}${js}`;
}

// ---------- Exécution ----------
const SUR = Symbol('méthodes'); // un objet du serveur (joueur, carte…) porte ses méthodes ici
const txt = v => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : v === undefined ? 'nil' : v === true || v === false ? String(v) : v instanceof Table ? 'table' : 'objet');
const vrai = v => v !== undefined && v !== false && v !== null;
const nb = v => { if (typeof v === 'number') return v; throw new Error('calcul sur ' + txt(v)); };
const L = {
  vrai, nb, txt,
  un: r => (r ? r[0] : undefined),
  cmp: v => { if (typeof v === 'number' || typeof v === 'string') return v; throw new Error('comparaison avec ' + txt(v)); },
  modulo: (a, b) => nb(a) - Math.floor(a / nb(b)) * b,
  taille: v => { if (v instanceof Table) return v.n; if (typeof v === 'string') return v.length; throw new Error('taille de ' + txt(v)); },
  construire(ps, reste) { const t = new Table(); for (const [k, v] of ps) if (v !== undefined) t.set(k, v); if (reste && reste[1]) reste[1].forEach((v, i) => t.set(reste[0] + i, v)); return t; },
  lire(o, k) {
    if (o instanceof Table) { const v = o.h.get(k); if (v !== undefined || !o.mt) return v; const m = o.mt.get('__index'); return m === undefined ? undefined : typeof m === 'function' ? L.un(m(o, k)) : L.lire(m, k); }
    if (o && o[SUR]) return o[SUR][k];
    if (typeof o === 'string') return L.lire(L.textes, k);
    throw new Error(`lecture de « ${txt(k)} » sur ${txt(o)}`);
  },
  ecrire(o, k, v) { if (!(o instanceof Table)) throw new Error(`écriture de « ${txt(k)} » sur ${txt(o)}`); o.set(k, v); },
  appel(f, ligne, ...a) {
    if (typeof f === 'function') return f(...a);
    const m = f instanceof Table && f.mt && f.mt.get('__call');
    if (m) return m(f, ...a);
    throw new Error(`ligne ${ligne} : appel de ${txt(f)}`);
  },
  methode(o, k, ligne, ...a) { const f = L.lire(o, k); if (typeof f === 'function') return f(o, ...a); if (f instanceof Table) return L.appel(f, ligne, o, ...a); throw new Error(`ligne ${ligne} : méthode « ${k} » absente`); },
};
const format = (f, ...a) => { let i = 0; return String(f).replace(/%(0?\d*)([xXdsi%])/g, (_, l, c) => { if (c === '%') return '%'; const v = a[i++]; let s = c === 'x' ? nb(v).toString(16) : c === 'X' ? nb(v).toString(16).toUpperCase() : txt(v); if (l) s = s.padStart(+l, l[0] === '0' ? '0' : ' '); return s; }); };
L.textes = table({ format: (f, ...a) => [format(f, ...a)], len: s => [s.length], lower: s => [s.toLowerCase()], upper: s => [s.toUpperCase()], rep: (s, n) => [s.repeat(n)],
  sub: (s, i, j) => { if (i < 0) i = Math.max(1, s.length + i + 1); j = j === undefined ? s.length : j < 0 ? s.length + j + 1 : j; return [s.slice(Math.max(1, i) - 1, j)]; } });

// Une machine Lua : G = variables globales. `hasard()` donne le tirage en cours (jamais Math.random).
function creerLua(hasard) {
  const G = new Table(), pose = (n, v) => G.set(n, v);
  const suivant = t => { const it = t.h.entries(); return [() => { const r = it.next(); return r.done ? undefined : r.value; }, t, undefined]; };
  pose('_G', G);
  pose('type', v => [v === undefined ? 'nil' : v instanceof Table ? 'table' : typeof v === 'object' ? 'userdata' : typeof v]);
  pose('tostring', v => [txt(v)]);
  pose('tonumber', v => [typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(v) ? Number(v) : undefined]);
  pose('pairs', t => { if (!(t instanceof Table)) throw new Error('pairs de ' + txt(t)); return suivant(t); });
  pose('ipairs', t => { if (!(t instanceof Table)) throw new Error('ipairs de ' + txt(t)); return [(u, i) => { const v = L.lire(u, i + 1); return v === undefined ? undefined : [i + 1, v]; }, t, 0]; });
  pose('setmetatable', (t, m) => { t.mt = m; return [t]; });
  pose('getmetatable', t => [t.mt]);
  pose('rawget', (t, k) => [t.get(k)]);
  pose('error', m => { throw new Error(txt(m)); });
  pose('pcall', (f, ...a) => { try { return [true, ...(L.appel(f, 0, ...a) || [])]; } catch (e) { return [false, e.message]; } });
  pose('print', () => {}); pose('JLogF', () => {}); pose('JLog', () => {});
  pose('string', L.textes);
  pose('math', table({ floor: v => [Math.floor(v)], ceil: v => [Math.ceil(v)], abs: v => [Math.abs(v)], min: (...a) => [Math.min(...a)], max: (...a) => [Math.max(...a)], tointeger: v => [Number.isInteger(v) ? v : undefined], huge: Infinity,
    random: (a, b) => { const h = hasard(); return [a === undefined ? h.reel() : b === undefined ? h.entre(1, a) : h.entre(a, b)]; } }));
  pose('table', table({
    insert: (t, a, b) => { if (b === undefined) t.set(t.n + 1, a); else { for (let i = t.n; i >= a; i--) t.set(i + 1, t.get(i)); t.set(a, b); } },
    remove: (t, i) => { if (i === undefined) i = t.n; const v = t.get(i), n = t.n; if (n === 0) return [undefined]; for (; i < n; i++) t.set(i, t.get(i + 1)); t.set(n, undefined); return [v]; },
    sort: (t, f) => { const l = liste(t); l.sort((a, b) => (f ? (vrai(L.un(f(a, b))) ? -1 : vrai(L.un(f(b, a))) ? 1 : 0) : a < b ? -1 : a > b ? 1 : 0)); l.forEach((v, i) => t.set(i + 1, v)); },
    concat: (t, s = '') => [liste(t).map(txt).join(s)],
    unpack: t => liste(t),
  }));
  return { G, pose, lire: L.lire, charger(texte, nom) { new Function('L', 'G', `'use strict';${traduire(texte, nom)}\n//# sourceURL=${nom.replace(/\s/g, '_')}`)(L, G); } };
}

module.exports = { creerLua, Table, table, liste, vrai, SUR, appel: L.appel, lire: L.lire };
