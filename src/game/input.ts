/**
 * Keyboard and touch input.
 *
 * Deliberately tiny: the engine asks for an axis pair and a one-shot
 * "confirm" each frame, and does not care where they came from. The
 * on-screen pad in CityCanvas writes into the same vectors.
 */

export interface InputState {
  x: number;
  y: number;
  confirm: boolean;
}

const MOVE_KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  KeyW: [0, -1],
  KeyS: [0, 1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
};

const CONFIRM_KEYS = new Set(["Space", "Enter", "KeyE", "KeyZ"]);

export class Input {
  private held = new Set<string>();
  /** Set by a key press or a tap, cleared once the engine consumes it. */
  private confirmLatch = false;
  /** Virtual axis from the touch pad, independent of the keyboard. */
  private touch: [number, number] = [0, 0];

  private onDown = (e: KeyboardEvent) => {
    if (MOVE_KEYS[e.code]) {
      this.held.add(e.code);
      e.preventDefault();
    }
    if (CONFIRM_KEYS.has(e.code)) {
      if (!e.repeat) this.confirmLatch = true;
      e.preventDefault();
    }
  };

  private onUp = (e: KeyboardEvent) => {
    this.held.delete(e.code);
  };

  private onBlur = () => {
    this.held.clear();
    this.touch = [0, 0];
  };

  attach(target: Window) {
    target.addEventListener("keydown", this.onDown);
    target.addEventListener("keyup", this.onUp);
    target.addEventListener("blur", this.onBlur);
  }

  detach(target: Window) {
    target.removeEventListener("keydown", this.onDown);
    target.removeEventListener("keyup", this.onUp);
    target.removeEventListener("blur", this.onBlur);
  }

  /** Called by the on-screen pad. */
  setTouchAxis(x: number, y: number) {
    this.touch = [x, y];
  }

  pressConfirm() {
    this.confirmLatch = true;
  }

  /** Read and clear the frame's input. */
  read(): InputState {
    let x = this.touch[0];
    let y = this.touch[1];
    for (const code of this.held) {
      const v = MOVE_KEYS[code];
      if (v) {
        x += v[0];
        y += v[1];
      }
    }
    const confirm = this.confirmLatch;
    this.confirmLatch = false;
    return {
      x: Math.max(-1, Math.min(1, x)),
      y: Math.max(-1, Math.min(1, y)),
      confirm,
    };
  }

  clearHeld() {
    this.held.clear();
    this.touch = [0, 0];
  }
}
