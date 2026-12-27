// scripts/check-offline.mjs
//
// Checks whether the client runs fully offline:
//   1. All import-map targets and font files exist (npm install run?)
//   2. No source text (HTML/JS/CSS) references external http(s) addresses
//      (localhost/127.0.0.1 and pure namespace URLs are allowed)
//
// Usage:  npm run check-offline      Exit code 0 = ok, 1 = problem

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'tests', 'scripts', 'public']);
const SCAN_EXT = new Set(['.html', '.js', '.mjs', '.css']);
const ALLOWED_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\]|www\.w3\.org|json\.schemastore\.org)(:\d+)?$/i;
const URL_RE = /\b(?:https?|wss?):\/\/[^\s'"`)<>]+/gi;

const problems = [];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) yield* walk(full);
    else if (SCAN_EXT.has(extname(name))) yield full;
  }
}

// 1) External addresses in the source text
for (const file of walk(ROOT)) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(URL_RE)) {
    let host;
    try {
      host = new URL(match[0]).host;
    } catch {
      continue;
    }
    if (!ALLOWED_HOSTS.test(host)) {
      problems.push(`External address in ${relative(ROOT, file)}: ${match[0]}`);
    }
  }
}

// 2) Import-map targets
for (const html of ['index.html', 'overlay/overlay.html', 'shader_test.html']) {
  const path = join(ROOT, html);
  if (!existsSync(path)) continue;
  const text = readFileSync(path, 'utf8');
  const map = text.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  if (!map) continue;
  const imports = JSON.parse(map[1]).imports ?? {};
  for (const [name, target] of Object.entries(imports)) {
    const resolved = resolve(dirname(path), target);
    if (!existsSync(resolved)) {
      problems.push(`${html}: Import "${name}" -> ${target} missing (run npm install in the client/ folder)`);
    }
  }
}

// 3) Font files from fonts.css
const fontsCss = join(ROOT, 'src/styles/fonts.css');
if (existsSync(fontsCss)) {
  for (const m of readFileSync(fontsCss, 'utf8').matchAll(/url\('([^']+)'\)/g)) {
    if (!existsSync(resolve(dirname(fontsCss), m[1]))) problems.push(`Font missing: ${m[1]}`);
  }
}

// 4) Basis transcoder
const transcoder = join(ROOT, 'node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm');
if (!existsSync(transcoder))
  problems.push('KTX2 transcoder missing (node_modules/three/examples/jsm/libs/basis/)');

if (problems.length) {
  console.error('Offline check FAILED:');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('Offline check passed: no external dependencies, all local files present.');
