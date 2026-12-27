// scripts/build-avatar-vfx.mjs
//
// Mechanically ports the avatar VFX runtime (animama-main, TypeScript) to
// vanilla-JS ES modules in client/src/vfx/avatar.
//
// Approach: types are stripped with the built-in Node API
// `stripTypeScriptTypes` (Node >= 22.13); the module specifiers are rewritten
// to the local shim/port modules. This keeps the code 1:1 with the reference,
// while the runtime runs as a plain ES module without a build step.
//
// Usage: node scripts/build-avatar-vfx.mjs   (in the client/ folder)

import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');
const ANIMA_WEB_SRC = `${ROOT}/animama-main/src/frontend/web/src`;
const VFX_SRC = `${ANIMA_WEB_SRC}/lib/avatar/vfx`;
const OUT = `${ROOT}/client/src/vfx/avatar`;

// Reference specifier -> local port/shim (relative to the output folder).
const REWRITES = {
  '@/lib/logger': './log.js',
  '@/lib/records': './records.js',
  '@/lib/errors/apiError': './apiError.js',
  '@/lib/runtime-content/AnimaRuntimeMediaCatalog': './mediaProvider.js',
  '@/lib/runtime-content': './mediaProvider.js',
  '../diagnostics/issues': './issues.js',
  '../humanoidAnchors': './humanoidAnchors.js',
  '../avatarProportions': '../particle/avatarProportions.js',
  '../vrmEditorInspection': './vrmEditorInspection.js',
  '../liltoon/lilToonSurface': './lilToonSurface.js',
  '@animama/runtime-contracts/validators': './contracts/validators.js',
  'react-i18next': './i18nShim.js',
};

// Specifiers that may stay unchanged (real packages / import map).
const ALLOWED_BARE = [/^three$/, /^three\//, /^@pixiv\//, /^zod$/, /^three\.quarks$/];

const unresolved = new Set();
const written = [];

function rewriteSpecifier(spec) {
  if (Object.hasOwn(REWRITES, spec)) return REWRITES[spec];
  if (spec.startsWith('.')) {
    return /\.[a-zA-Z0-9]+$/.test(spec) ? spec : `${spec}.js`;
  }
  if (!ALLOWED_BARE.some((re) => re.test(spec))) unresolved.add(spec);
  return spec;
}

function rewriteImports(code) {
  let out = code.replace(
    /(\bfrom\s*)(["'])([^"']+)\2/g,
    (_m, pre, q, spec) => `${pre}${q}${rewriteSpecifier(spec)}${q}`,
  );
  out = out.replace(
    /(\bimport\s*\(\s*)(["'])([^"']+)\2(\s*\))/g,
    (_m, pre, q, spec, post) => `${pre}${q}${rewriteSpecifier(spec)}${q}${post}`,
  );
  return out;
}

function transpile(srcPath, outPath) {
  const src = readFileSync(srcPath, 'utf8');
  let code = stripTypeScriptTypes(src, {
    mode: 'transform',
    sourceUrl: basename(srcPath),
  });
  code = rewriteImports(code);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, code, 'utf8');
  written.push({ file: outPath.replace(`${ROOT}/client/`, ''), bytes: code.length });
}

// 1. The entire vfx folder (without tests, fixtures and editor/).
const skip = (name) => name.endsWith('.test.ts') || name === 'avatarVFXTestFixtures.ts';
for (const name of readdirSync(VFX_SRC)) {
  if (!name.endsWith('.ts')) continue;
  if (skip(name)) continue;
  if (statSync(join(VFX_SRC, name)).isDirectory()) continue;
  transpile(join(VFX_SRC, name), join(OUT, name.replace(/\.ts$/, '.js')));
}

// 2. External dependencies of the runtime.
transpile(`${ANIMA_WEB_SRC}/lib/avatar/vrmEditorInspection.ts`, `${OUT}/vrmEditorInspection.js`);
transpile(`${ANIMA_WEB_SRC}/lib/avatar/liltoon/lilToonSurface.ts`, `${OUT}/lilToonSurface.js`);
// All zod schemas (self-contained, only `zod` as a dependency) -> full 1:1 validation.
transpile(
  `${ANIMA_WEB_SRC}/../../packages/runtime-contracts/src/generated/zod.gen.ts`,
  `${OUT}/contracts/validators.js`,
);

for (const { file, bytes } of written) {
  console.log(`  ${file}  (${bytes} B)`);
}
console.log(`\n${written.length} files written.`);
if (unresolved.size > 0) {
  console.warn('\nUNRESOLVED specifiers (please add rewrites):');
  for (const s of unresolved) console.warn(`  ${s}`);
  process.exitCode = 1;
}
