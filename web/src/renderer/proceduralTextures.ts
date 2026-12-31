import * as THREE from 'three';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltBumpMap: THREE.CanvasTexture;
  facadeMap: THREE.CanvasTexture;
  facadeBumpMap: THREE.CanvasTexture;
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

function configureTileTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function buildAsphaltTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;
  const bumpImg = bumpCtx.createImageData(size, size);

  const rng = createRng(0x41a701);
  for (let y = 0; y < size; y++) {
    const streak = Math.sin((y / size) * Math.PI * 4) * 3;
    for (let x = 0; x < size; x++) {
      const n1 = rng();
      const n2 = rng();
      const coarse = (n1 - 0.5) * 18;
      const speckle = n2 > 0.94 ? 14 : n2 < 0.06 ? -14 : 0;
      const lum = Math.max(204, Math.min(252, Math.round(234 + coarse + speckle + streak)));
      const bVal = Math.max(0, Math.min(255, Math.round(128 + coarse * 3.0 + speckle * 2.2)));

      const i = (y * size + x) * 4;
      colImg.data[i] = lum;
      colImg.data[i + 1] = lum;
      colImg.data[i + 2] = Math.min(255, lum + 2);
      colImg.data[i + 3] = 255;

      bumpImg.data[i] = bVal;
      bumpImg.data[i + 1] = bVal;
      bumpImg.data[i + 2] = bVal;
      bumpImg.data[i + 3] = 255;
    }
  }
  colCtx.putImageData(colImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  return {
    map: configureTileTexture(colCanvas, THREE.SRGBColorSpace),
    bump: configureTileTexture(bumpCanvas, THREE.NoColorSpace),
  };
}

function buildFacadeTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;
  const bumpImg = bumpCtx.createImageData(size, size);

  const rng = createRng(0x41a702);
  for (let y = 0; y < size; y++) {
    // Subtle plaster horizontal band every 64px
    const seam = y % 64 === 0 || y % 64 === 1 ? -14 : 0;
    const bandWave = Math.sin((y / size) * Math.PI * 8) * 3;
    for (let x = 0; x < size; x++) {
      const grain = (rng() - 0.5) * 14;
      const lum = Math.max(210, Math.min(255, Math.round(243 + grain + seam + bandWave)));
      const bVal = Math.max(0, Math.min(255, Math.round(132 + grain * 2.8 + seam * 2.5)));

      const i = (y * size + x) * 4;
      colImg.data[i] = lum;
      colImg.data[i + 1] = Math.max(0, lum - 1);
      colImg.data[i + 2] = Math.max(0, lum - 3);
      colImg.data[i + 3] = 255;

      bumpImg.data[i] = bVal;
      bumpImg.data[i + 1] = bVal;
      bumpImg.data[i + 2] = bVal;
      bumpImg.data[i + 3] = 255;
    }
  }
  colCtx.putImageData(colImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  return {
    map: configureTileTexture(colCanvas, THREE.SRGBColorSpace),
    bump: configureTileTexture(bumpCanvas, THREE.NoColorSpace),
  };
}

function buildGroundTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const rng = createRng(0x41a703);
  for (let y = 0; y < size; y++) {
    const wy = Math.sin((y / size) * Math.PI * 6) * 4;
    for (let x = 0; x < size; x++) {
      const wx = Math.cos((x / size) * Math.PI * 6) * 4;
      const n = (rng() - 0.5) * 20;
      const lum = Math.max(206, Math.min(255, Math.round(239 + n + wx + wy)));
      const i = (y * size + x) * 4;
      img.data[i] = lum;
      img.data[i + 1] = Math.min(255, lum + 1);
      img.data[i + 2] = Math.max(0, lum - 2);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTileTexture(canvas, THREE.SRGBColorSpace);
}

export function getProceduralTextures(): ProceduralTextureSet {
  if (cachedSet) return cachedSet;
  const asphalt = buildAsphaltTextures();
  const facade = buildFacadeTextures();
  const groundMap = buildGroundTexture();
  cachedSet = {
    asphaltMap: asphalt.map,
    asphaltBumpMap: asphalt.bump,
    facadeMap: facade.map,
    facadeBumpMap: facade.bump,
    groundMap,
  };
  return cachedSet;
}

export function disposeProceduralTextures(): void {
  if (!cachedSet) return;
  cachedSet.asphaltMap.dispose();
  cachedSet.asphaltBumpMap.dispose();
  cachedSet.facadeMap.dispose();
  cachedSet.facadeBumpMap.dispose();
  cachedSet.groundMap.dispose();
  cachedSet = null;
}
