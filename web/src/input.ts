export class InputController {
  private readonly held = new Set<string>();
  private edgeMask = 0;
  private rmbDown = false;
  private mouseDx = 0;
  private mouseDy = 0;
  private enabled = false;
  private aiDebugEnabled = false;
  private retroMode = false;

  constructor(targetEl: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;

      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'F1' ||
        e.code === 'F2' ||
        e.code === 'F3' ||
        e.code === 'F4'
      ) {
        e.preventDefault();
      }

      if (!e.repeat) {
        if (e.code === 'KeyR') this.edgeMask |= 1 << 0;
        else if (e.code === 'KeyT') this.edgeMask |= 1 << 1;
        else if (e.code === 'KeyC') this.edgeMask |= 1 << 2;
        else if (e.code === 'KeyQ') this.edgeMask |= 1 << 3;
        else if (e.code === 'KeyE') this.edgeMask |= 1 << 4;
        else if (e.code === 'KeyV') this.edgeMask |= 1 << 5;
        else if (e.code === 'KeyL') this.edgeMask |= 1 << 6;
        else if (e.code === 'KeyH') this.edgeMask |= 1 << 7;
        else if (e.code === 'KeyN') this.edgeMask |= 1 << 8;
        else if (e.code === 'KeyF') this.edgeMask |= 1 << 9;
        else if (e.code === 'F1' || e.code === 'KeyU') this.edgeMask |= 1 << 10;
        else if (e.code === 'F2' || e.key === '?') this.edgeMask |= 1 << 11;
        else if (e.code === 'F3') this.aiDebugEnabled = !this.aiDebugEnabled;
        else if (e.code === 'KeyG' || e.code === 'F4') this.retroMode = !this.retroMode;
      }

      this.held.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.held.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.held.clear();
      this.rmbDown = false;
    });

    targetEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (e.button === 2) {
        this.rmbDown = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) {
        this.rmbDown = false;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.enabled || !this.rmbDown) return;
      this.mouseDx += e.movementX;
      this.mouseDy += e.movementY;
    });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.held.clear();
      this.edgeMask = 0;
      this.rmbDown = false;
      this.mouseDx = 0;
      this.mouseDy = 0;
    }
  }

  consumeFrameInput(): { inputBits: number; edgeBits: number; mouseDx: number; mouseDy: number } {
    let inputBits = 0;
    if (this.held.has('KeyW') || this.held.has('ArrowUp')) inputBits |= 1 << 0;
    if (this.held.has('KeyS') || this.held.has('ArrowDown')) inputBits |= 1 << 1;
    if (this.held.has('KeyA') || this.held.has('ArrowLeft')) inputBits |= 1 << 2;
    if (this.held.has('KeyD') || this.held.has('ArrowRight')) inputBits |= 1 << 3;
    if (this.held.has('Space')) inputBits |= 1 << 4;
    if (this.rmbDown) inputBits |= 1 << 5;
    if (this.held.has('KeyZ')) inputBits |= 1 << 6;
    if (this.held.has('KeyX')) inputBits |= 1 << 7;

    const edgeBits = this.edgeMask;
    const mouseDx = this.mouseDx;
    const mouseDy = this.mouseDy;
    this.edgeMask = 0;
    this.mouseDx = 0;
    this.mouseDy = 0;
    return { inputBits, edgeBits, mouseDx, mouseDy };
  }

  isAiDebugEnabled(): boolean {
    return this.aiDebugEnabled;
  }

  isRetroMode(): boolean {
    return this.retroMode;
  }

  toggleRetroMode(): void {
    this.retroMode = !this.retroMode;
  }
}
