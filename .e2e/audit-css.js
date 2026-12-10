// Audit of frontend/app/aesthetic.css.
//  1. classes it styles that never appear in markup (dead rules)
//  2. classes whose only other reference is globals.css (still dead in markup)
const fs = require('fs');
const path = require('path');

const FRONTEND = path.join(__dirname, '..', 'frontend');
const CSS_FILE = path.join(FRONTEND, 'app', 'aesthetic.css');
const css = fs.readFileSync(CSS_FILE, 'utf8');

const classRe = /\.(-?[_a-zA-Z][\w-]*)/g;
const classes = new Map();
const lines = css.split('\n');
let inKeyframes = false;
let depth = 0;
lines.forEach((line, i) => {
  if (/@keyframes/.test(line)) inKeyframes = true;
  const isSelectorLine = !inKeyframes && line.includes('{') && !/^\s*@/.test(line);
  if (isSelectorLine) {
    let m;
    while ((m = classRe.exec(line))) {
      if (!classes.has(m[1])) classes.set(m[1], []);
      classes.get(m[1]).push(i + 1);
    }
  }
  depth += (line.match(/{/g) || []).length - (line.match(/}/g) || []).length;
  if (inKeyframes && depth <= 0) inKeyframes = false;
});

function collect(exts, skipCss) {
  const out = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.next'].includes(entry.name) || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (exts.has(path.extname(entry.name))) {
        if (path.resolve(full) === path.resolve(CSS_FILE)) continue;
        if (skipCss && entry.name === 'globals.css') continue;
        out.push({ file: full, text: fs.readFileSync(full, 'utf8') });
      }
    }
  })(FRONTEND);
  return out;
}

const codeSources = collect(new Set(['.tsx', '.ts', '.jsx', '.js']), false);
const globalCss = collect(new Set(['.css']), false).filter((s) => /globals\.css$/.test(s.file));

const token = (name) => new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`);
const inCode = (name) => codeSources.some((s) => token(name).test(s.text));
const inGlobals = (name) => globalCss.some((s) => token(name).test(s.text));

const dead = [];
const onlyGlobals = [];
for (const [name, at] of classes) {
  if (inCode(name)) continue;
  (inGlobals(name) ? onlyGlobals : dead).push({ class: name, lines: at.join(', ') });
}

console.log(`classes styled by aesthetic.css: ${classes.size}`);
console.log(`\n[A] no reference anywhere (dead): ${dead.length}`);
dead.sort((a, b) => a.class.localeCompare(b.class)).forEach((d) => console.log(`  .${d.class}   line ${d.lines}`));
console.log(`\n[B] defined only in globals.css, never used in markup: ${onlyGlobals.length}`);
onlyGlobals.sort((a, b) => a.class.localeCompare(b.class)).forEach((d) => console.log(`  .${d.class}   line ${d.lines}`));
