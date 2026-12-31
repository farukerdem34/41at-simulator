import * as THREE from 'three';

export const RETRO_WIDTH = 480;
export const RETRO_HEIGHT = 270;
export const RETRO16_HEIGHT = 360;

export class RetroPostPipeline {
  private retroMode = false;
  private width = 640;
  private height = 360;

  private readonly quadGeo: THREE.PlaneGeometry;
  private readonly postCam: THREE.OrthographicCamera;

  private readonly retroTarget: THREE.WebGLRenderTarget;
  private readonly retroScene: THREE.Scene;
  private readonly retroMaterial: THREE.ShaderMaterial;

  private mainTarget: THREE.WebGLRenderTarget;
  private bloomBrightTarget: THREE.WebGLRenderTarget;
  private bloomBlurA: THREE.WebGLRenderTarget;
  private bloomBlurB: THREE.WebGLRenderTarget;

  private readonly brightScene: THREE.Scene;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly blurScene: THREE.Scene;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeScene: THREE.Scene;
  private readonly compositeMat: THREE.ShaderMaterial;

  constructor(initialWidth = 640, initialHeight = 360) {
    this.width = Math.max(1, Math.floor(initialWidth));
    this.height = Math.max(1, Math.floor(initialHeight));

    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Classic 8-bit 480x270 Bayer dithered target
    this.retroTarget = new THREE.WebGLRenderTarget(RETRO_WIDTH, RETRO_HEIGHT, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.retroTarget.texture.generateMipmaps = false;

    this.retroScene = new THREE.Scene();
    this.retroMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.retroTarget.texture },
        uResolution: { value: new THREE.Vector2(RETRO_WIDTH, RETRO_HEIGHT) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        varying vec2 vUv;

        vec3 linearToSrgb(vec3 c) {
          vec3 lo = c * 12.92;
          vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
          return mix(lo, hi, step(vec3(0.0031308), c));
        }

        // 4x4 Bayer ordered dithering threshold in [-0.5, 0.5)
        float bayer4x4(vec2 p) {
          int x = int(mod(p.x, 4.0));
          int y = int(mod(p.y, 4.0));
          int idx = y * 4 + x;
          float m = 0.0;
          if (idx == 0) m = 0.0;
          else if (idx == 1) m = 8.0;
          else if (idx == 2) m = 2.0;
          else if (idx == 3) m = 10.0;
          else if (idx == 4) m = 12.0;
          else if (idx == 5) m = 4.0;
          else if (idx == 6) m = 14.0;
          else if (idx == 7) m = 6.0;
          else if (idx == 8) m = 3.0;
          else if (idx == 9) m = 11.0;
          else if (idx == 10) m = 1.0;
          else if (idx == 11) m = 9.0;
          else if (idx == 12) m = 15.0;
          else if (idx == 13) m = 7.0;
          else if (idx == 14) m = 13.0;
          else m = 5.0;
          return (m + 0.5) / 16.0 - 0.5;
        }

        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          vec3 srgb = linearToSrgb(clamp(col.rgb, 0.0, 1.0));
          vec2 pix = floor(vUv * uResolution);
          float dither = bayer4x4(pix);
          // 5/6/5-bit retro quantization (32 / 64 / 32 levels) with gentle Bayer dither
          vec3 levels = vec3(31.0, 63.0, 31.0);
          vec3 q = clamp(floor(srgb * levels + 0.5 + dither * 0.72) / levels, 0.0, 1.0);
          gl_FragColor = vec4(q, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.retroScene.add(new THREE.Mesh(this.quadGeo, this.retroMaterial));

    // 16-Bit Neo-Retro HDR pixel target + HD-2D Arcade Bloom + Subtle CRT + 16-bit Quantization
    this.mainTarget = this.createMainTarget(this.width, this.height);
    const bw = Math.max(1, this.width >> 2);
    const bh = Math.max(1, this.height >> 2);
    this.bloomBrightTarget = this.createBloomTarget(bw, bh);
    this.bloomBlurA = this.createBloomTarget(bw, bh);
    this.bloomBlurB = this.createBloomTarget(bw, bh);

    this.brightScene = new THREE.Scene();
    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.mainTarget.texture },
        uThreshold: { value: 0.85 },
        uKnee: { value: 0.35 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uThreshold;
        uniform float uKnee;
        varying vec2 vUv;

        void main() {
          vec3 c = max(texture2D(tDiffuse, vUv).rgb, vec3(0.0));
          float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float soft = clamp(luma - uThreshold + uKnee, 0.0, 2.0 * uKnee);
          soft = (soft * soft) / (4.0 * uKnee + 1e-5);
          float contrib = max(soft, luma - uThreshold) / max(luma, 1e-4);
          gl_FragColor = vec4(c * max(0.0, contrib), 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.brightScene.add(new THREE.Mesh(this.quadGeo, this.brightMat));

    this.blurScene = new THREE.Scene();
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.bloomBrightTarget.texture },
        uTexelSize: { value: new THREE.Vector2(1 / bw, 1 / bh) },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexelSize;
        uniform vec2 uDirection;
        varying vec2 vUv;

        void main() {
          vec2 stepUv = uTexelSize * uDirection * 1.4;
          vec3 acc = texture2D(tDiffuse, vUv).rgb * 0.227027;
          acc += texture2D(tDiffuse, vUv + stepUv * 1.0).rgb * 0.1945946;
          acc += texture2D(tDiffuse, vUv - stepUv * 1.0).rgb * 0.1945946;
          acc += texture2D(tDiffuse, vUv + stepUv * 2.0).rgb * 0.1216216;
          acc += texture2D(tDiffuse, vUv - stepUv * 2.0).rgb * 0.1216216;
          acc += texture2D(tDiffuse, vUv + stepUv * 3.0).rgb * 0.054054;
          acc += texture2D(tDiffuse, vUv - stepUv * 3.0).rgb * 0.054054;
          acc += texture2D(tDiffuse, vUv + stepUv * 4.0).rgb * 0.016216;
          acc += texture2D(tDiffuse, vUv - stepUv * 4.0).rgb * 0.016216;
          gl_FragColor = vec4(acc, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.blurScene.add(new THREE.Mesh(this.quadGeo, this.blurMat));

    this.compositeScene = new THREE.Scene();
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.mainTarget.texture },
        tBloom: { value: this.bloomBlurB.texture },
        uResolution: { value: new THREE.Vector2(this.width, this.height) },
        uBloomStrength: { value: 0.36 },
        uExposure: { value: 1.06 },
        uWarmth: { value: 0.0 },
        uNight: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBloom;
        uniform vec2 uResolution;
        uniform float uBloomStrength;
        uniform float uExposure;
        uniform float uWarmth;
        uniform float uNight;
        varying vec2 vUv;

        vec3 acesFilm(vec3 x) {
          float a = 2.51;
          float b = 0.03;
          float c = 2.43;
          float d = 0.59;
          float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        vec3 linearToSrgb(vec3 c) {
          vec3 lo = c * 12.92;
          vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
          return mix(lo, hi, step(vec3(0.0031308), c));
        }

        float bayer4x4(vec2 p) {
          int x = int(mod(p.x, 4.0));
          int y = int(mod(p.y, 4.0));
          int idx = y * 4 + x;
          float m = 0.0;
          if (idx == 0) m = 0.0;
          else if (idx == 1) m = 8.0;
          else if (idx == 2) m = 2.0;
          else if (idx == 3) m = 10.0;
          else if (idx == 4) m = 12.0;
          else if (idx == 5) m = 4.0;
          else if (idx == 6) m = 14.0;
          else if (idx == 7) m = 6.0;
          else if (idx == 8) m = 3.0;
          else if (idx == 9) m = 11.0;
          else if (idx == 10) m = 1.0;
          else if (idx == 11) m = 9.0;
          else if (idx == 12) m = 15.0;
          else if (idx == 13) m = 7.0;
          else if (idx == 14) m = 13.0;
          else m = 5.0;
          return (m + 0.5) / 16.0 - 0.5;
        }

        void main() {
          vec3 hdr = max(texture2D(tDiffuse, vUv).rgb, vec3(0.0));
          vec3 bloom = max(texture2D(tBloom, vUv).rgb, vec3(0.0));
          hdr += bloom * uBloomStrength;
          hdr *= uExposure;

          // Arcade filmic tone curve
          vec3 mapped = acesFilm(hdr);

          // Nostalgic 16-bit split tone (warm golden sunlit highs, cool indigo shadows)
          float luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
          vec3 shadowTint = mix(vec3(0.92, 0.96, 1.06), vec3(0.89, 0.94, 1.08), uNight);
          vec3 highTint = mix(vec3(1.04, 1.00, 0.93), vec3(1.09, 0.98, 0.87), uWarmth);
          mapped *= mix(shadowTint, highTint, smoothstep(0.08, 0.85, luma));

          // Vibrant 16-bit arcade color pop (+18% saturation)
          float finalLuma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
          mapped = clamp(mix(vec3(finalLuma), mapped, 1.18), 0.0, 1.0);

          // Convert to sRGB, then apply gentle 16-bit color quantization + light Bayer dither
          vec3 srgb = linearToSrgb(mapped);
          vec2 pix = floor(vUv * uResolution);
          float dither = bayer4x4(pix);
          vec3 levels = vec3(36.0, 42.0, 36.0);
          vec3 q = clamp(floor(srgb * levels + 0.5 + dither * 0.28) / levels, 0.0, 1.0);

          // Ultra-subtle CRT scanline warmth on alternating 16-bit pixel rows
          float scan = mix(0.96, 1.0, mod(pix.y, 2.0));
          vec2 d = (vUv - 0.5) * vec2(1.18, 1.0);
          float vig = mix(0.89, 1.0, smoothstep(1.15, 0.35, length(d)));

          gl_FragColor = vec4(q * scan * vig, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeScene.add(new THREE.Mesh(this.quadGeo, this.compositeMat));
  }

  private createMainTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      samples: 0,
      depthBuffer: true,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  private createBloomTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  setRetroMode(enabled: boolean): void {
    this.retroMode = enabled;
  }

  isRetroMode(): boolean {
    return this.retroMode;
  }

  setAtmosphereParams(nightFactor: number, isWet: number, warmth: number): void {
    const night = Math.max(0, Math.min(1, nightFactor));
    const wet = Math.max(0, Math.min(1, isWet));
    const warm = Math.max(0, Math.min(1, warmth));
    this.compositeMat.uniforms.uBloomStrength.value = 0.36 + night * 0.16 + wet * 0.06;
    this.compositeMat.uniforms.uNight.value = night;
    this.compositeMat.uniforms.uWarmth.value = warm;
    this.brightMat.uniforms.uThreshold.value = 0.85 - night * 0.12;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;

    this.mainTarget.dispose();
    this.bloomBrightTarget.dispose();
    this.bloomBlurA.dispose();
    this.bloomBlurB.dispose();

    this.mainTarget = this.createMainTarget(w, h);
    const bw = Math.max(1, w >> 2);
    const bh = Math.max(1, h >> 2);
    this.bloomBrightTarget = this.createBloomTarget(bw, bh);
    this.bloomBlurA = this.createBloomTarget(bw, bh);
    this.bloomBlurB = this.createBloomTarget(bw, bh);

    this.brightMat.uniforms.tDiffuse.value = this.mainTarget.texture;
    this.blurMat.uniforms.uTexelSize.value.set(1 / bw, 1 / bh);
    this.compositeMat.uniforms.tDiffuse.value = this.mainTarget.texture;
    this.compositeMat.uniforms.tBloom.value = this.bloomBlurB.texture;
    this.compositeMat.uniforms.uResolution.value.set(w, h);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.retroMode) {
      renderer.setRenderTarget(this.retroTarget);
      renderer.clear();
      renderer.render(scene, camera);

      renderer.setRenderTarget(null);
      renderer.render(this.retroScene, this.postCam);
      return;
    }

    // 1. Render 3D scene into crisp 16-bit HDR pixel target
    renderer.setRenderTarget(this.mainTarget);
    renderer.clear();
    renderer.render(scene, camera);

    // 2. Bright-pass extraction for dreamy HD-2D bloom
    renderer.setRenderTarget(this.bloomBrightTarget);
    renderer.render(this.brightScene, this.postCam);

    // 3. Horizontal Gaussian blur
    this.blurMat.uniforms.tDiffuse.value = this.bloomBrightTarget.texture;
    this.blurMat.uniforms.uDirection.value.set(1, 0);
    renderer.setRenderTarget(this.bloomBlurA);
    renderer.render(this.blurScene, this.postCam);

    // 4. Vertical Gaussian blur
    this.blurMat.uniforms.tDiffuse.value = this.bloomBlurA.texture;
    this.blurMat.uniforms.uDirection.value.set(0, 1);
    renderer.setRenderTarget(this.bloomBlurB);
    renderer.render(this.blurScene, this.postCam);

    // 5. Final 16-bit composite (bloom + arcade grade + gentle quantize/CRT)
    renderer.setRenderTarget(null);
    renderer.render(this.compositeScene, this.postCam);
  }

  dispose(): void {
    this.quadGeo.dispose();
    this.retroTarget.dispose();
    this.retroMaterial.dispose();
    this.mainTarget.dispose();
    this.bloomBrightTarget.dispose();
    this.bloomBlurA.dispose();
    this.bloomBlurB.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
  }
}
