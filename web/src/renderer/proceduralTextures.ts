import * as THREE from 'three';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  facadeMap: THREE.CanvasTexture;
  groundMap: THREE.CanvasTexture;
}

let cachedSet: ProceduralTextureSet | null = null;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) / 16777216;
  };
}

function configurePixelTile(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}

function buildAsphaltPixelTile(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const rng = createRng(0x16b17a);
  for (let y = 0; y < size; y++) {
    const track = Math.abs((y % 32) - 16) < 5 ? -6 : 0;
    for (let x = 0; x < size; x++) {
      // 3-tone quantized 16-bit pixel asphalt
      const r = rng();
      let step = 240;
      if (r < 0.14) step = 220;
      else if (r > 0.88) step = 250;
      const lum = Math.max(205, Math.min(254, step + track));
      const i = (y * size + x) * 4;
      img.data[i] = lum;
      img.data[i + 1] = lum;
      img.data[i + 2] = Math.min(255, lum + 3);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configurePixelTile(canvas);
}

function buildFacadePixelTile(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const rng = createRng(0x16b17f);
  for (let y = 0; y < size; y++) {
    const cornice = y % 16 === 0 ? -18 : y % 16 === 1 ? 8 : 0;
    const band = Math.floor(y / 16) % 2 === 0 ? 0 : -5;
    for (let x = 0; x < size; x++) {
      // Clean 16-bit plaster/brick block variation
      const seam = x % 32 === 0 && Math.floor(y / 16) % 2 === 1 ? -8 : 0;
      const r = rng();
      const grain = r < 0.15 ? -7 : r > 0.88 ? 5 : 0;
      const lum = Math.max(210, Math.min(255, 244 + cornice + band + seam + grain));
      const i = (y * size + x) * 4;
      img.data[i] = lum;
      img.data[i + 1] = Math.max(0, lum - 1);
      img.data[i + 2] = Math.max(0, lum - 3);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configurePixelTile(canvas);
}

function buildGroundPixelTile(): THREE.CanvasTexture {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const rng = createRng(0x16b17c);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Classic 16-bit subtle checkerboard dither + organic turf flecks
      const checker = ((x + y) & 1) === 0 ? 4 : -4;
      const r = rng();
      const fleck = r < 0.16 ? -12 : r > 0.86 ? 8 : 0;
      const lum = Math.max(208, Math.min(254, 240 + checker + fleck));
      const i = (y * size + x) * 4;
      img.data[i] = lum;
      img.data[i + 1] = Math.min(255, lum + 2);
      img.data[i + 2] = Math.max(0, lum - 2);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configurePixelTile(canvas);
}

export function getProceduralTextures(): ProceduralTextureSet {
  if (cachedSet) return cachedSet;
  cachedSet = {
    asphaltMap: buildAsphaltPixelTile(),
    facadeMap: buildFacadePixelTile(),
    groundMap: buildGroundPixelTile(),
  };
  return cachedSet;
}

export function disposeProceduralTextures(): void {
  if (!cachedSet) return;
  cachedSet.asphaltMap.dispose();
  cachedSet.facadeMap.dispose();
  cachedSet.groundMap.dispose();
  cachedSet = null;
}
