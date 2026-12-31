import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(webDir, '..');
const outWasm = path.join(webDir, 'public', 'at_sim.wasm');

fs.mkdirSync(path.dirname(outWasm), { recursive: true });

const candidateLds = [
  process.env.BLOOD_WASM_LD,
  '/opt/homebrew/opt/lld/bin/wasm-ld',
  '/usr/local/opt/lld/bin/wasm-ld',
  '/usr/bin/wasm-ld',
].filter(Boolean);

const wasmLd = candidateLds.find((p) => fs.existsSync(p));
const env = { ...process.env };
if (wasmLd) {
  env.BLOOD_WASM_LD = wasmLd;
}

console.log(`[build-wasm] compiling at_sim -> ${outWasm}`);
execFileSync(
  'blood',
  ['build', 'at_sim', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--release', '-o', outWasm],
  { cwd: rootDir, env, stdio: 'inherit' },
);
