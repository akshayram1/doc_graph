// Static cascade comparison: which aesthetic.css declarations lose to a more
// specific globals.css declaration for the same property on the same element?
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'frontend', 'app');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function parse(css) {
  const src = strip(css).replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith('@')) continue;
    const props = new Map();
    for (const decl of m[2].split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const p = decl.slice(0, i).trim();
      const v = decl.slice(i + 1).trim();
      if (p) props.set(p, v);
    }
    if (!props.size) continue;
    for (const part of sel.split(',').map((x) => x.trim()).filter(Boolean)) {
      rules.push({ sel: part, props });
    }
  }
  return rules;
}

const PSEUDO = /::?(before|after|placeholder|selection|marker|first-line|first-letter)/g;
const pseudoOf = (s) => (s.match(PSEUDO) || ['']).join('');
const bare = (s) => s.replace(PSEUDO, '');
const spec = (sel) => {
  const s = bare(sel);
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const cls = (s.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+(\([^)]*\))?/g) || []).length;
  const els = (s.match(/(^|[\s>+~])([a-zA-Z][\w-]*)/g) || []).length;
  return ids * 10000 + cls * 100 + els;
};
// what element the final compound selector targets
const target = (sel) => {
  const last = bare(sel).split(/[\s>+~]+/).filter(Boolean).pop() || '';
  const tokens = last.match(/\.[\w-]+|\[[^\]]+\]|^[a-zA-Z][\w-]*/g) || [];
  return tokens.sort().join('');
};
const ancestorHas = (sel) => /data-theme/.test(sel);

const globalsCss = fs.readFileSync(path.join(ROOT, 'globals.css'), 'utf8');
const aestheticCss = fs.readFileSync(path.join(ROOT, 'aesthetic.css'), 'utf8');
const G = parse(globalsCss);
const A = parse(aestheticCss);

const gByProp = new Map();
for (const r of G) for (const p of r.props.keys()) {
  if (!gByProp.has(p)) gByProp.set(p, []);
  gByProp.get(p).push(r);
}

const findings = [];
for (const a of A) {
  const aTarget = target(a.sel);
  const aSpec = spec(a.sel);
  const aPseudo = pseudoOf(a.sel);
  for (const [p] of a.props) {
    for (const g of gByProp.get(p) || []) {
      if (pseudoOf(g.sel) !== aPseudo) continue;
      if (target(g.sel) !== aTarget) continue;
      if (spec(g.sel) <= aSpec) continue;
      findings.push({ prop: p, mine: a.sel, globals: g.sel, mineSpec: aSpec, globalsSpec: spec(g.sel) });
    }
  }
}

const key = (f) => f.mine + ' || ' + f.globals;
const seen = new Map();
for (const f of findings) {
  const k = key(f);
  if (!seen.has(k)) seen.set(k, { ...f, props: new Set() });
  seen.get(k).props.add(f.prop);
}
const rows = [...seen.values()];
console.log(`globals rules: ${G.length}, aesthetic rules: ${A.length}`);
console.log(`aesthetic declarations outranked by globals: ${rows.length} selector pairs\n`);
for (const r of rows) {
  console.log(`  MINE    ${r.mine}  (${r.mineSpec})`);
  console.log(`  GLOBALS ${r.globals}  (${r.globalsSpec})`);
  console.log(`  props:  ${[...r.props].join(', ')}\n`);
}
