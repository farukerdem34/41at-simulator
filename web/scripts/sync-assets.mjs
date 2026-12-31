import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(webDir, '..');
const publicDir = path.join(webDir, 'public');

const datFiles = [
  'route3d.dat',
  'stops3d.dat',
  'route3d_ytu_ayazaga.dat',
  'stops3d_ytu_ayazaga.dat',
  'buildings3d.dat',
  'weather.dat',
  'terrain_grid.dat',
  'buildings_poly.dat',
  'roads3d.dat',
  'water_poly.dat',
  'parks_poly.dat',
  'osm_props.dat',
];

const sfxFiles = [
  'motor.wav',
  'akbil_sesi.wav',
  'kapi_acilma_kapanma_sesi.wav',
  '41at_hat_anonsu.wav',
];

function copyChanged(src, dst) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source asset: ${src}`);
  }
  const srcStat = fs.statSync(src);
  if (fs.existsSync(dst)) {
    const dstStat = fs.statSync(dst);
    if (dstStat.size === srcStat.size && dstStat.mtimeMs >= srcStat.mtimeMs) {
      return false;
    }
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}

let copied = 0;
for (const f of datFiles) {
  if (copyChanged(path.join(rootDir, 'data', f), path.join(publicDir, 'data', f))) {
    copied++;
  }
}
for (const f of sfxFiles) {
  if (copyChanged(path.join(rootDir, 'assets', 'sfx', f), path.join(publicDir, 'sfx', f))) {
    copied++;
  }
}
console.log(`[sync-assets] ${copied} file(s) updated in web/public/{data,sfx}`);
