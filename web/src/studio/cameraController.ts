import * as THREE from 'three';
import type { CameraMode } from './types.ts';

export class StudioCameraController {
  readonly camera: THREE.PerspectiveCamera;
  private readonly dom: HTMLElement;

  mode: CameraMode = 'freefly';
  blocked = false;
  moveSpeed = 75;

  private yaw = 0;
  private pitch = -0.35;
  private target = new THREE.Vector3(0, 110, 0);
  private orbitDist = 110;
  private topHeight = 260;

  private keys = new Set<string>();
  private activeButton: number | null = null;
  private lastX = 0;
  private lastY = 0;

  private flyAnim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    t: number;
    dur: number;
  } | null = null;

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    this.camera = camera;
    this.dom = dom;
    this.camera.position.set(0, 155, -85);
    this.syncAnglesFromTarget();
    this.attachEvents();
  }

  private syncAnglesFromTarget(): void {
    const dir = this.target.clone().sub(this.camera.position);
    const len = dir.length();
    if (len > 0.01) {
      this.orbitDist = len;
      this.yaw = Math.atan2(dir.x, dir.z);
      this.pitch = Math.asin(Math.max(-0.99, Math.min(0.99, dir.y / len)));
    }
  }

  setMode(mode: CameraMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.flyAnim = null;
    if (mode === 'topdown') {
      const fwd = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
      this.target.copy(this.camera.position).addScaledVector(fwd, Math.min(120, this.orbitDist));
      this.topHeight = Math.max(40, Math.min(1800, this.orbitDist * 1.4));
      this.camera.position.set(this.target.x, this.target.y + this.topHeight, this.target.z - 4);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.target);
    } else if (mode === 'orbit') {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.orbitDist = Math.max(15, Math.min(600, this.orbitDist));
      this.target.copy(this.camera.position).addScaledVector(fwd, this.orbitDist);
      this.pitch = Math.max(-1.42, Math.min(1.2, this.pitch));
      this.applyOrbitPose();
    } else {
      const fwd = this.target.clone().sub(this.camera.position).normalize();
      this.yaw = Math.atan2(fwd.x, fwd.z);
      this.pitch = Math.asin(Math.max(-1.48, Math.min(1.48, fwd.y)));
      this.applyFreeflyPose();
    }
  }

  flyTo(x: number, y: number, z: number, distance = 85): void {
    const endTarget = new THREE.Vector3(x, y, z);
    let endPos: THREE.Vector3;
    if (this.mode === 'topdown') {
      this.topHeight = Math.max(50, distance * 1.8);
      endPos = new THREE.Vector3(x, y + this.topHeight, z - 4);
    } else {
      const back = new THREE.Vector3(
        Math.sin(this.yaw) * Math.cos(Math.min(-0.35, this.pitch)),
        Math.sin(Math.min(-0.35, this.pitch)),
        Math.cos(this.yaw) * Math.cos(Math.min(-0.35, this.pitch)),
      ).normalize();
      endPos = endTarget.clone().addScaledVector(back, -distance);
      endPos.y = Math.max(y + 18, endPos.y);
      this.orbitDist = distance;
    }
    this.flyAnim = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget: this.target.clone(),
      endTarget,
      t: 0,
      dur: 0.35,
    };
  }

  update(dt: number): void {
    if (this.flyAnim) {
      this.flyAnim.t += dt / this.flyAnim.dur;
      const s = Math.min(1, this.flyAnim.t);
      const ease = 1 - Math.pow(1 - s, 3);
      this.camera.position.lerpVectors(this.flyAnim.startPos, this.flyAnim.endPos, ease);
      this.target.lerpVectors(this.flyAnim.startTarget, this.flyAnim.endTarget, ease);
      if (this.mode === 'topdown') {
        this.camera.lookAt(this.target);
      } else {
        const dir = this.target.clone().sub(this.camera.position);
        if (dir.lengthSq() > 0.001) {
          dir.normalize();
          this.yaw = Math.atan2(dir.x, dir.z);
          this.pitch = Math.asin(Math.max(-1.45, Math.min(1.45, dir.y)));
          this.applyFreeflyPose();
        }
      }
      if (s >= 1) this.flyAnim = null;
      return;
    }

    if (this.blocked) return;

    const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 4.0 : 1.0;
    const slow = this.keys.has('ControlLeft') || this.keys.has('ControlRight') ? 0.25 : 1.0;
    const spd = this.moveSpeed * fast * slow * dt;

    if (this.mode === 'freefly') {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.camera.position.addScaledVector(fwd, spd);
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this.camera.position.addScaledVector(fwd, -spd);
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.camera.position.addScaledVector(right, spd);
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.camera.position.addScaledVector(right, -spd);
      if (this.keys.has('KeyE')) this.camera.position.y += spd;
      if (this.keys.has('KeyQ')) this.camera.position.y -= spd;
      this.applyFreeflyPose();
    } else if (this.mode === 'orbit') {
      const fwdXZ = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).normalize();
      const rightXZ = new THREE.Vector3(-fwdXZ.z, 0, fwdXZ.x);
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.target.addScaledVector(fwdXZ, spd);
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this.target.addScaledVector(fwdXZ, -spd);
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.target.addScaledVector(rightXZ, spd);
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.target.addScaledVector(rightXZ, -spd);
      this.applyOrbitPose();
    } else {
      const panSpd = Math.max(30, this.topHeight * 0.75) * (fast > 1 ? 2.5 : 1.0) * dt;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.target.z += panSpd;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this.target.z -= panSpd;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.target.x -= panSpd;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.target.x += panSpd;
      this.camera.position.set(this.target.x, this.target.y + this.topHeight, this.target.z - 4);
      this.camera.lookAt(this.target);
    }
  }

  private applyFreeflyPose(): void {
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.pitch, this.yaw + Math.PI, 0, 'YXZ'),
    );
    this.camera.quaternion.copy(q);
  }

  private applyOrbitPose(): void {
    const cosP = Math.cos(this.pitch);
    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * cosP,
      Math.sin(this.pitch),
      Math.cos(this.yaw) * cosP,
    );
    this.camera.position.copy(this.target).addScaledVector(dir, -this.orbitDist);
    this.camera.lookAt(this.target);
  }

  private attachEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.dom.addEventListener('wheel', this.onWheel, { passive: false });
    this.dom.addEventListener('contextmenu', this.onContextMenu);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.dom.removeEventListener('wheel', this.onWheel);
    this.dom.removeEventListener('contextmenu', this.onContextMenu);
  }

  private isInputFocused(): boolean {
    const el = document.activeElement;
    return (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    );
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.isInputFocused()) return;
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.blocked) return;
    if (e.button === 2 || e.button === 1) {
      this.activeButton = e.button;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.activeButton === null || this.blocked) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;

    if (this.mode === 'freefly' && this.activeButton === 2) {
      this.yaw -= dx * 0.004;
      this.pitch = Math.max(-1.48, Math.min(1.48, this.pitch - dy * 0.004));
      this.applyFreeflyPose();
    } else if (this.mode === 'freefly' && this.activeButton === 1) {
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      this.camera.position.addScaledVector(right, -dx * 0.35);
      this.camera.position.addScaledVector(up, dy * 0.35);
    } else if (this.mode === 'orbit') {
      if (this.activeButton === 1 && !e.shiftKey) {
        this.yaw -= dx * 0.006;
        this.pitch = Math.max(-1.45, Math.min(-0.04, this.pitch - dy * 0.006));
        this.applyOrbitPose();
      } else {
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
        const fwdXZ = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).normalize();
        const scale = Math.max(0.08, this.orbitDist * 0.0022);
        this.target.addScaledVector(right, -dx * scale);
        this.target.addScaledVector(fwdXZ, dy * scale);
        this.applyOrbitPose();
      }
    } else if (this.mode === 'topdown') {
      const scale = Math.max(0.1, this.topHeight * 0.0018);
      this.target.x += dx * scale;
      this.target.z += dy * scale;
      this.camera.position.set(this.target.x, this.target.y + this.topHeight, this.target.z - 4);
      this.camera.lookAt(this.target);
    }
  };

  private onPointerUp = (): void => {
    this.activeButton = null;
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.blocked) return;
    e.preventDefault();
    if (this.mode === 'freefly') {
      if (e.shiftKey) {
        const factor = e.deltaY < 0 ? 1.18 : 0.85;
        this.moveSpeed = Math.max(8, Math.min(600, this.moveSpeed * factor));
      } else {
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        const step = (this.moveSpeed * 0.35) * (e.deltaY < 0 ? 1 : -1);
        this.camera.position.addScaledVector(fwd, step);
      }
    } else if (this.mode === 'orbit') {
      const factor = e.deltaY > 0 ? 1.12 : 0.89;
      this.orbitDist = Math.max(8, Math.min(1600, this.orbitDist * factor));
      this.applyOrbitPose();
    } else {
      const factor = e.deltaY > 0 ? 1.14 : 0.88;
      this.topHeight = Math.max(25, Math.min(2800, this.topHeight * factor));
      this.camera.position.set(this.target.x, this.target.y + this.topHeight, this.target.z - 4);
      this.camera.lookAt(this.target);
    }
  };
}
