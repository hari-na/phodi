/**
 * The background theme, synthesized in the browser.
 *
 * There is no music file. Square waves and a triangle bass ARE what 8-bit
 * music is, and generating them with Web Audio costs about two kilobytes
 * of code instead of a megabyte of audio that `public/audio/` is
 * gitignored for anyway. It also means the theme can duck, stop and
 * restart instantly, which a decoded <audio> loop is bad at.
 *
 * The brief was "a quiet little backtrack". So: eighty beats a minute, a
 * triangle bass on the strong beats, a soft square arpeggio, and a lead
 * that only shows up in half the bars. The master gain sits at 0.055 -
 * about a sixth of the ambient bed - because the thing the player is
 * actually meant to be listening to is a person speaking Kannada.
 *
 * The scale is D Dorian rather than natural minor: the raised sixth is
 * what keeps it from sounding like a funeral, and it sits close enough to
 * Kafi that it does not feel imported.
 */

const BPM = 80;
/** One eighth note, in seconds. The whole piece is quantized to these. */
const EIGHTH = 60 / BPM / 2;
/** Eighths per bar, and bars in the loop. 8 x 8 x 0.375s = 24 seconds. */
const PER_BAR = 8;
const BARS = 8;
const STEPS = PER_BAR * BARS;

/** Normal listening level. Deliberately low; speech has to win. */
const MASTER = 0.055;
/** Where the theme drops to while a dialogue clip is playing. */
const DUCKED = 0.012;

function freq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * One chord per bar: Dm - Dm - B flat - B flat - F - F - C - C.
 *
 * Each entry is [bass root, ...chord tones]. The arpeggio walks the
 * chord tones; the bass plays the root.
 */
const PROGRESSION: { root: number; tones: number[] }[] = [
  { root: 38, tones: [62, 65, 69, 72] }, // Dm
  { root: 38, tones: [62, 65, 69, 72] },
  { root: 34, tones: [58, 62, 65, 70] }, // Bb
  { root: 34, tones: [58, 62, 65, 70] },
  { root: 29, tones: [57, 60, 65, 69] }, // F
  { root: 29, tones: [57, 60, 65, 69] },
  { root: 36, tones: [60, 64, 67, 72] }, // C
  { root: 36, tones: [60, 64, 67, 72] },
];

/**
 * The lead, as MIDI numbers on the eighth-note grid; null is a rest.
 *
 * It sits out the first two bars entirely so the loop has somewhere to
 * go, and it never plays on every eighth - a chiptune lead that never
 * rests reads as a menu screen, not a city at dusk.
 */
const LEAD: (number | null)[] = [
  // bar 1-2: rest
  ...Array<number | null>(16).fill(null),
  // bar 3
  null, null, 77, null, 74, null, null, null,
  // bar 4
  72, null, 74, null, null, null, null, null,
  // bar 5
  null, null, 69, null, 72, null, 74, null,
  // bar 6
  72, null, null, null, 69, null, null, null,
  // bar 7
  null, null, 76, null, 74, null, 72, null,
  // bar 8
  71, null, null, null, null, null, null, null,
];

type Voice = "bass" | "arp" | "lead";

export class Chiptune {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timer: number | null = null;
  private step = 0;
  /** Audio-clock time the next step should be scheduled at. */
  private nextTime = 0;
  private ducked = false;
  private running = false;

  /** True once start() has successfully opened an AudioContext. */
  get active(): boolean {
    return this.running;
  }

  /**
   * Begin playing. Must be called from a user gesture the first time, or
   * the browser's autoplay policy leaves the context suspended; calling
   * it again later from a real gesture resumes it.
   */
  async start(): Promise<void> {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }
    if (this.running) return;
    this.running = true;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.rampTo(this.ducked ? DUCKED : MASTER, 1.6);
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  /** Fade out and stop the scheduler. The context is kept for restart. */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.rampTo(0, 0.5);
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Drop to a whisper while speech plays, and come back after. */
  setDucked(on: boolean): void {
    this.ducked = on;
    if (this.running) this.rampTo(on ? DUCKED : MASTER, on ? 0.25 : 0.8);
  }

  /** Release everything. */
  dispose(): void {
    this.stop();
    try {
      void this.ctx?.close();
    } catch {
      /* already closed */
    }
    this.ctx = null;
    this.master = null;
  }

  private rampTo(value: number, seconds: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(value, now + seconds);
  }

  /**
   * Schedule every step that falls inside the lookahead window.
   *
   * setInterval is far too jittery to fire notes directly, so it is only
   * used to top up a queue that the audio clock actually plays. 100ms of
   * lookahead is the usual compromise: long enough to survive a busy
   * main thread, short enough that stop() is not audibly late.
   */
  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.running) return;
    while (this.nextTime < ctx.currentTime + 0.1) {
      this.emit(this.step, this.nextTime);
      this.nextTime += EIGHTH;
      this.step = (this.step + 1) % STEPS;
    }
  }

  private emit(step: number, at: number): void {
    const bar = Math.floor(step / PER_BAR);
    const beat = step % PER_BAR;
    const chord = PROGRESSION[bar];

    // Bass: root on the first and fifth eighth, an octave down, long.
    if (beat === 0 || beat === 4) {
      this.note("bass", chord.root - 12, at, EIGHTH * 3.2, 0.5);
    }

    // Arpeggio: every other eighth, walking up the chord and back.
    if (beat % 2 === 0) {
      const walk = [0, 1, 2, 1];
      const tone = chord.tones[walk[(beat / 2) % walk.length]];
      this.note("arp", tone, at, EIGHTH * 0.8, 0.16);
    }

    const lead = LEAD[step];
    if (lead !== null && lead !== undefined) {
      this.note("lead", lead, at, EIGHTH * 1.6, 0.24);
    }
  }

  /**
   * One note.
   *
   * Square for the arpeggio and lead, triangle for the bass - the same
   * split a 2A03 gave you, and the reason chiptunes sound the way they
   * do. The envelope is a fast attack and an exponential tail, because a
   * square wave switched off at full amplitude clicks.
   */
  private note(
    voice: Voice,
    midi: number,
    at: number,
    dur: number,
    peak: number
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const osc = ctx.createOscillator();
    osc.type = voice === "bass" ? "triangle" : "square";
    osc.frequency.value = freq(midi);
    // A couple of cents off dead-centre keeps two square voices from
    // phase-cancelling into a thin buzz when they share a note.
    if (voice === "lead") osc.detune.value = 4;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);

    osc.connect(env);
    env.connect(master);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }
}

/**
 * One theme for the whole app.
 *
 * The city and the reader are separate React trees that unmount each
 * other, and a per-component synth would restart the loop from bar one
 * every time the player opened a chapter. A module-level instance keeps
 * the music running underneath the navigation.
 */
let shared: Chiptune | null = null;

export function theme(): Chiptune {
  if (!shared) shared = new Chiptune();
  return shared;
}
