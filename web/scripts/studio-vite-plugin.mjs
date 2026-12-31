import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_DIR, '..');
const DATA_DIR = path.join(REPO_ROOT, 'data');
const PUBLIC_DATA_DIR = path.join(WEB_DIR, 'public', 'data');

const ALLOWED_DAT_FILES = new Set([
  'route3d.dat',
  'stops3d.dat',
  'route3d_ytu_ayazaga.dat',
  'stops3d_ytu_ayazaga.dat',
  'buildings_poly.dat',
  'buildings3d.dat',
  'roads3d.dat',
  'parks_poly.dat',
  'water_poly.dat',
  'osm_props.dat',
  'terrain_grid.dat',
  'weather.dat',
]);

const SHARED_FILES = [
  'buildings_poly.dat',
  'buildings3d.dat',
  'roads3d.dat',
  'parks_poly.dat',
  'water_poly.dat',
  'osm_props.dat',
  'terrain_grid.dat',
  'weather.dat',
];

const DIR_FILES = {
  'ayazaga-to-ytu': ['route3d.dat', 'stops3d.dat'],
  'ytu-to-ayazaga': ['route3d_ytu_ayazaga.dat', 'stops3d_ytu_ayazaga.dat'],
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function writeAtomic(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.studio-tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, targetPath);
}

function readBodyText(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf-8'));
    });
    req.on('error', reject);
  });
}

export function studioVitePlugin() {
  return {
    name: 'at-sim-dev-studio',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__studio/api/status', (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const existing = Array.from(ALLOWED_DAT_FILES).filter((name) =>
            fs.existsSync(path.join(DATA_DIR, name)),
          );
          const hasOverrides = fs.existsSync(path.join(DATA_DIR, 'studio_overrides.json'));
          sendJson(res, 200, {
            ok: true,
            dataDir: DATA_DIR,
            hasOverrides,
            files: existing,
          });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      });

      server.middlewares.use('/__studio/api/world', (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url || '/', 'http://localhost');
          const dir = url.searchParams.get('dir') === 'ytu-to-ayazaga' ? 'ytu-to-ayazaga' : 'ayazaga-to-ytu';
          const targetFiles = [...DIR_FILES[dir], ...SHARED_FILES];
          const files = {};
          for (const fname of targetFiles) {
            const p = path.join(DATA_DIR, fname);
            files[fname] = fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : '';
          }
          const ovPath = path.join(DATA_DIR, 'studio_overrides.json');
          let overrides = null;
          if (fs.existsSync(ovPath)) {
            overrides = JSON.parse(fs.readFileSync(ovPath, 'utf-8'));
          }
          sendJson(res, 200, { ok: true, direction: dir, files, overrides });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      });

      server.middlewares.use('/__studio/api/save', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        try {
          const raw = await readBodyText(req);
          const payload = JSON.parse(raw);
          const files = payload && typeof payload.files === 'object' ? payload.files : null;
          if (!files) {
            sendJson(res, 400, { ok: false, error: 'Missing files map' });
            return;
          }

          const written = [];
          for (const [fname, content] of Object.entries(files)) {
            if (!ALLOWED_DAT_FILES.has(fname)) {
              sendJson(res, 400, { ok: false, error: `Disallowed filename: ${fname}` });
              return;
            }
            if (typeof content !== 'string') {
              sendJson(res, 400, { ok: false, error: `Invalid content for ${fname}` });
              return;
            }
            writeAtomic(path.join(DATA_DIR, fname), content);
            writeAtomic(path.join(PUBLIC_DATA_DIR, fname), content);
            written.push(fname);
          }

          if (payload.overrides && typeof payload.overrides === 'object') {
            const ovPath = path.join(DATA_DIR, 'studio_overrides.json');
            writeAtomic(ovPath, JSON.stringify(payload.overrides, null, 2) + '\n');
            written.push('studio_overrides.json');
          }

          sendJson(res, 200, { ok: true, written });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      });
    },
  };
}
