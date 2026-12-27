'use strict';
// Rejoue un combat et le raconte ligne par ligne, pour pouvoir juger à l'œil si c'est normal.
const { rejouer } = require('./controle.js');
module.exports = function raconter(D, M, c, pilote) {
  const journal = [], r = rejouer(D, c, pilote, { journal }), noms = c.persos.map(p => p.nom), nom = f => (f.mob ? f.mob.nom + (f.id < 0 && f.equipe ? ' ' + -f.id : '') : f.clone ? 'le Double' : noms[f.id - 1] || 'perso');
  const l = [`${noms.map((n, i) => `${n} (niveau ${c.persos[i].niveau})`).join(', ')} contre ${c.grades.map(g => `${g.nom} niv. ${g.niveau}`).join(', ')}`];
  for (const e of journal) {
    if (e.t === 'tour') l.push(`Tour ${e.n} : ${nom(e.qui)} (${e.vie} points de vie, ${e.pa} PA, ${e.pm} PM)`);
    else if (e.t === 'sort') l.push(`  lance ${e.sort.nom || 'un coup de poing'} (${e.sort.pa} PA)${e.sur ? ' sur ' + nom(e.sur) : ''}${e.echec ? ' : échec critique' : ''}`);
    else if (e.t === 'arme') l.push(`  frappe avec son arme${e.sur ? ' ' + nom(e.sur) : ''}${e.echec ? ' : échec critique' : ''}`);
    else if (e.t === 'pv') l.push(`  ${nom(e.qui)} perd ${e.d} points de vie`); else if (e.t === 'soin') l.push(`  ${nom(e.qui)} regagne ${e.d} points de vie`);
    else if (e.t === 'pas') l.push(`  ${nom(e.qui)} avance de ${e.pas} case${e.pas > 1 ? 's' : ''}`); else if (e.t === 'mort') l.push(`  ${nom(e.qui)} est mort`);
    else if (e.t === 'tacle') l.push(`  ${nom(e.qui)} est retenu par un ennemi`); else if (e.t === 'pa' || e.t === 'pm') l.push(`  ${nom(e.qui)} perd ${e.d} ${e.t.toUpperCase()}`);
    if (l.length > 250) { l.push('…'); break; }
  }
  l.push(r.gagne ? `Combat gagné en ${r.tours} tours` : `Combat perdu en ${r.tours} tours`);
  return l;
};
