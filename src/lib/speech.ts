"use client";

/**
 * Speaking Kannada.
 *
 * The whole premise of phodi is that you are learning to *speak*, not to
 * read the script - which is why the transliteration never disappears.
 * This module is the other half of that promise: instead of tapping the
 * reply you want, you say it, and the game works out which one you said.
 *
 * Matching is relative, not absolute. We are never asking "was this
 * pronounced correctly" in the abstract; we are asking "which of these
 * three lines did they just say", which is a far easier question and a
 * far fairer one for a learner with an accent. A line only wins if it
 * clears a floor and beats the runner-up by a clear margin, so a mumble
 * resolves to "did not catch that" rather than to a wrong answer the
 * player then gets scored on.
 */

export interface SpeechSupport {
  /** The browser can record audio at all. */
  recording: boolean;
  /** The server has a key and will transcribe. */
  transcription: boolean;
  /**
   * The server has a key, but the service refused it on billing.
   *
   * Separate from `transcription` because the player needs to be told a
   * different thing: not "speaking is off here" and certainly not "say
   * it again", but "this is not you".
   */
  outOfQuota: boolean;
}

/**
 * Latched once the service answers "no credits".
 *
 * A real health check on every page load would spend a credit to find
 * out whether there are credits, so the probe cannot ask. Instead the
 * first refusal is remembered for the rest of the session and the mic
 * row retires itself, rather than inviting the player into a path that
 * will fail identically every time.
 */
let quotaExhausted = false;

export async function probeSpeechSupport(): Promise<SpeechSupport> {
  const recording =
    typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  let transcription = false;
  try {
    const res = await fetch("/api/stt");
    if (res.ok) {
      const data = (await res.json()) as { available?: boolean };
      transcription = Boolean(data.available);
    }
  } catch {
    transcription = false;
  }

  if (quotaExhausted) return { recording, transcription: false, outOfQuota: true };
  return { recording, transcription, outOfQuota: false };
}

/** Pick a container the browser will actually produce. */
function pickMimeType(): string | undefined {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const t of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) {
      return t;
    }
  }
  return undefined;
}

/**
 * One press-and-hold recording.
 *
 * Holds the microphone only while recording and stops every track on the
 * way out, so the browser's recording indicator goes away the moment the
 * player lets go.
 */
export class Utterance {
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private stream: MediaStream | null = null;
  private audio: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Uint8Array<ArrayBuffer> | null = null;
  /** Resolves once start() has finished, so stop() can wait for it. */
  private opening: Promise<void> | null = null;

  async start(): Promise<void> {
    this.opening = this.open();
    return this.opening;
  }

  private async open(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickMimeType();
    this.recorder = new MediaRecorder(
      this.stream,
      mimeType ? { mimeType } : undefined
    );
    this.chunks = [];
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start();

    // A live level tap, so the UI can prove it is hearing something.
    // Silence that looks identical to a broken microphone is the single
    // most common way voice input loses a user's trust.
    try {
      const Ctx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (Ctx) {
        this.audio = new Ctx();
        const source = this.audio.createMediaStreamSource(this.stream);
        this.analyser = this.audio.createAnalyser();
        this.analyser.fftSize = 256;
        this.samples = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
        source.connect(this.analyser);
      }
    } catch {
      // Metering is a nicety. Losing it must never lose the recording.
      this.audio = null;
      this.analyser = null;
    }
  }

  /**
   * Current input loudness, 0 to 1, for the level meter.
   *
   * Root mean square over the time-domain samples, scaled so ordinary
   * speech at arm's length lands around the middle of the bar rather
   * than pinned to one end.
   */
  level(): number {
    if (!this.analyser || !this.samples) return 0;
    this.analyser.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (let i = 0; i < this.samples.length; i++) {
      const v = (this.samples[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / this.samples.length);
    return Math.max(0, Math.min(1, rms * 4));
  }

  /**
   * Stop and hand back what was recorded.
   *
   * The first press of the key is also the press that triggers the
   * browser's permission prompt, and a player holds the key for about a
   * second while that prompt sits there waiting. Releasing before
   * getUserMedia resolves used to drop the recording on the floor and
   * leave the microphone open for the rest of the session, with the
   * browser's recording dot still lit. Waiting for the opening handshake
   * here is what makes a short press behave like a short press.
   */
  async stop(): Promise<Blob> {
    if (this.opening) {
      try {
        await this.opening;
      } catch {
        this.release();
        return new Blob();
      }
    }
    const rec = this.recorder;
    if (!rec) return new Blob();
    const done = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(this.chunks, { type: rec.mimeType }));
    });
    if (rec.state !== "inactive") rec.stop();
    const blob = await done;
    this.release();
    return blob;
  }

  /** Abort without waiting for a blob. Safe to call twice. */
  release() {
    this.opening = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.analyser = null;
    this.samples = null;
    void this.audio?.close().catch(() => undefined);
    this.audio = null;
  }
}

export interface TranscribeResult {
  transcript: string;
}

/** What Sarvam wants: 16 kHz, mono, 16-bit PCM. */
const TARGET_RATE = 16000;

/** How long to wait for /api/stt before calling it a network failure. */
const TRANSCRIBE_TIMEOUT_MS = 12000;

/**
 * Re-encode a recording as a WAV file.
 *
 * MediaRecorder gives us webm/opus in Chrome and mp4/aac in Safari, and
 * Sarvam rejects both with a flat 400. The browser can already decode
 * its own container, so we decode, fold to mono, resample to 16 kHz and
 * write the eleven-field RIFF header by hand. No dependency, and the
 * upload gets smaller on the way.
 *
 * Mono at 16 kHz is not a compromise here: it is what the recognizer
 * resamples to anyway, so sending anything richer only costs upload
 * time on a phone.
 */
export async function toWav(blob: Blob): Promise<Blob> {
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) throw new Error("no_audio_context");

  const ctx = new Ctx();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    void ctx.close().catch(() => undefined);
  }

  // Resample through an offline graph rather than by hand: it gives us
  // a proper filter instead of the aliasing that naive decimation adds,
  // and aliasing is exactly the kind of noise an ASR model trips on.
  const frames = Math.max(
    1,
    Math.ceil((decoded.duration * TARGET_RATE) || 1)
  );
  const offline = new OfflineAudioContext(1, frames, TARGET_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const flat = await offline.startRendering();

  return encodeWav(flat.getChannelData(0), TARGET_RATE);
}

/** Write 16-bit PCM samples into a RIFF/WAVE container. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
  };

  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM header length
  view.setUint16(20, 1, true); // format: uncompressed PCM
  view.setUint16(22, 1, true); // channels
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);

  for (let i = 0; i < samples.length; i++) {
    // Clamp before scaling: a sample above 1 would wrap to full-scale
    // negative and put a click in the middle of the word.
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }

  return new Blob([bytes], { type: "audio/wav" });
}

/** Why a transcription attempt failed, in terms the UI can speak. */
export type TranscribeFailure =
  | "unconfigured"
  | "no_quota"
  | "rejected"
  | "busy"
  | "network";

export class TranscribeError extends Error {
  // Declared and assigned longhand rather than as a constructor
  // parameter property: this module is imported directly by the
  // matcher's test runner under Node's type stripping, which cannot
  // rewrite that shorthand.
  readonly reason: TranscribeFailure;

  constructor(reason: TranscribeFailure) {
    super(reason);
    this.name = "TranscribeError";
    this.reason = reason;
  }
}

export async function transcribe(blob: Blob): Promise<TranscribeResult> {
  let upload = blob;
  let name = "utterance.wav";
  try {
    upload = await toWav(blob);
  } catch {
    // If the browser cannot decode its own recording there is still a
    // chance the service copes, so send the original rather than
    // failing outright.
    name = blob.type.includes("mp4") ? "utterance.mp4" : "utterance.webm";
  }

  const form = new FormData();
  form.append("audio", upload, name);

  /*
   * Deadline on the upload. Without one a hung request parked the mic on
   * "Working out what you said..." forever, and in the city that is worse
   * than it sounds: while the mic is busy the dialogue swallows every key
   * except Escape, and Escape abandons the chapter without recording it. A
   * stalled request cost the player the whole day. Fail as a network error
   * instead, which is what it is, and let them try again.
   */
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), TRANSCRIBE_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch("/api/stt", {
      method: "POST",
      body: form,
      signal: deadline.signal,
    });
  } catch {
    throw new TranscribeError("network");
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as {
      error?: string;
      status?: number;
    };
    if (res.status === 503 || detail.error === "unconfigured") {
      throw new TranscribeError("unconfigured");
    }
    if (res.status === 429) throw new TranscribeError("busy");
    /*
     * The route collapses every upstream failure to 502 and forwards the
     * real status in the body. Read it: a 402 is the account out of
     * credits and a 403 is the key refused, and telling the player
     * either of those was a bad clip teaches them their Kannada is the
     * problem. It is not, and retrying will fail the same way forever.
     */
    if (detail.status === 402 || detail.status === 403) {
      quotaExhausted = true;
      throw new TranscribeError("no_quota");
    }
    if (res.status === 502 || res.status === 400) {
      throw new TranscribeError("rejected");
    }
    throw new TranscribeError("network");
  }

  return (await res.json()) as TranscribeResult;
}

/* -------------------------------------------------------------------------- */
/* Matching                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Kannada tens and unit words joined into one word, which is how some of
 * the numbers in these chapters are actually spoken. These fold before
 * the plainer tables below, because Kannada joins the two halves with
 * sandhi: three-hundred-fifty is munnoor-AIvattu, so neither "munnooru"
 * nor "aivattu" is a literal substring of it. Only the forms the content
 * uses are listed - a generated table would have to guess at the sandhi,
 * and a wrong guess is worse here than no guess.
 */
const COMPOUNDS: [string, number][] = [
  ["ಮುನ್ನೂರೈವತ್ತು", 350],
  ["ಇಪ್ಪತ್ತೇಳು", 27],
];

/**
 * Eleven through nineteen, each its own word rather than "ten five". One
 * of them (hattombattu, 19) contains a unit word, so they fold first.
 */
const TEENS: [string, number][] = [
  ["ಹತ್ತೊಂಬತ್ತು", 19],
  ["ಹದಿನೆಂಟು", 18],
  ["ಹದಿನೇಳು", 17],
  ["ಹದಿನಾರು", 16],
  ["ಹದಿನೈದು", 15],
  ["ಹದಿನಾಲ್ಕು", 14],
  ["ಹದಿಮೂರು", 13],
  ["ಹನ್ನೆರಡು", 12],
  ["ಹನ್ನೊಂದು", 11],
];

/**
 * Twenty through ninety. Leaving these out was costing real score: the
 * day 10 haggle turns entirely on the number, and a flawless
 * "sari aunty, aivattu" matched its own text at 0.54 - under the 0.75
 * band the player is praised in - purely because the recognizer wrote
 * "50" where the content said the word.
 */
const TENS: [string, number][] = [
  ["ಇಪ್ಪತ್ತು", 20],
  ["ಮೂವತ್ತು", 30],
  ["ನಲವತ್ತು", 40],
  ["ಐವತ್ತು", 50],
  ["ಅರವತ್ತು", 60],
  ["ಎಪ್ಪತ್ತು", 70],
  ["ಎಂಬತ್ತು", 80],
  ["ತೊಂಬತ್ತು", 90],
];

/** Kannada unit words, for folding spoken numbers into digits. */
const UNITS: [string, number][] = [
  ["ಒಂದು", 1],
  ["ಎರಡು", 2],
  ["ಮೂರು", 3],
  ["ನಾಲ್ಕು", 4],
  ["ಐದು", 5],
  ["ಆರು", 6],
  ["ಏಳು", 7],
  ["ಎಂಟು", 8],
  ["ಒಂಬತ್ತು", 9],
  ["ಹತ್ತು", 10],
];

/** Hundreds that Kannada says as one word rather than "N hundred". */
const HUNDREDS: [string, number][] = [
  ["ಇನ್ನೂರು", 200],
  ["ಮುನ್ನೂರು", 300],
  ["ನಾನೂರು", 400],
  ["ಐನೂರು", 500],
  ["ಆರುನೂರು", 600],
  ["ಏಳುನೂರು", 700],
  ["ಎಂಟುನೂರು", 800],
  ["ಒಂಬೈನೂರು", 900],
  ["ನೂರು", 100],
];

const THOUSAND = "ಸಾವಿರ";
const HUNDRED = "ನೂರು";

/**
 * Write spoken numbers the way the recognizer writes them.
 *
 * Sarvam returns "500 roopaayi" for a line our content spells
 * "ainooru roopaayi". That matters more than it looks: several replies
 * differ from each other only by the amount - five thousand a month or
 * six - so the number is exactly the token that has to survive for the
 * match to tell them apart. Folding both sides to digits makes those
 * lines comparable again.
 *
 * Longest first, always: compounds, then teens, then tens, then the
 * "N thousand" and "N hundred" pairs, then the single-word hundreds,
 * then bare units. Fold a short word too early and it eats a piece of
 * the longer one it belongs to.
 */
export function foldNumerals(s: string): string {
  let out = s;
  const literal = (table: [string, number][]) => {
    for (const [word, n] of table) out = out.split(word).join(String(n));
  };
  literal(COMPOUNDS);
  literal(TEENS);
  literal(TENS);
  for (const [word, n] of UNITS) {
    out = out.replace(new RegExp(word + "\\s*" + THOUSAND, "g"), String(n * 1000));
    out = out.replace(new RegExp(word + "\\s*" + HUNDRED, "g"), String(n * 100));
  }
  out = out.split(THOUSAND).join("1000");
  literal(HUNDREDS);
  literal(UNITS);
  return out;
}

/**
 * Strip everything that cannot change which line was said: punctuation,
 * spacing, case, and the zero-width joiners Kannada text picks up from
 * different input methods.
 */
export function normalize(s: string): string {
  return foldNumerals(s)
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[^\p{Letter}\p{Mark}\p{Number}]/gu, "");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = row;
  }
  return prev[b.length];
}

/** 1 for identical, 0 for nothing in common. */
export function similarity(a: string, b: string): number {
  const x = normalize(a);
  const y = normalize(b);
  if (!x && !y) return 1;
  if (!x || !y) return 0;
  const d = levenshtein(x, y);
  return Math.max(0, 1 - d / Math.max(x.length, y.length));
}

/* -------------------------------------------------------------------------- */
/* Coverage                                                                    */
/* -------------------------------------------------------------------------- */

const LATIN = /[a-z]/i;

function tokens(s: string): string[] {
  return s
    .split(/\s+/)
    .map((t) => normalize(t))
    .filter(Boolean);
}

/**
 * How much of the target line turned up in what was heard.
 *
 * Edit distance alone is the wrong instrument here, because our lines
 * code-switch: "ನಮಸ್ಕಾರ. Indiranagar ಗೆ ಹೋಗಬೇಕು." is one line with an
 * English place name in it, and the recognizer will write that name in
 * Kannada script. Edit distance reads that as a large deletion and a
 * large insertion and scores a perfectly good answer at 0.59. Coverage
 * asks the better question: did each piece of the target show up
 * somewhere in the utterance, no matter what else was around it?
 *
 * Tokens are weighted by length, so getting ಹೋಗಬೇಕು right counts for
 * much more than getting the particle ಗೆ right.
 */
export function coverage(heard: string, target: string): number {
  const heardFlat = normalize(heard);
  const heardTokens = tokens(heard);
  const heardHasLatin = LATIN.test(heardFlat);

  let targetTokens = tokens(target);
  // A recognizer that wrote everything in Kannada cannot be expected to
  // produce the Latin spelling of a loan word, so stop asking for it.
  if (!heardHasLatin) {
    const withoutLatin = targetTokens.filter((t) => !LATIN.test(t));
    if (withoutLatin.length > 0) targetTokens = withoutLatin;
  }
  if (targetTokens.length === 0 || !heardFlat) return 0;

  let weighted = 0;
  let weight = 0;
  for (const t of targetTokens) {
    const w = t.length;
    // Found whole inside the utterance: tokenisation differences (a
    // particle glued onto the previous word) should not cost anything.
    const score = heardFlat.includes(t)
      ? 1
      : Math.max(0, ...heardTokens.map((h) => similarity(t, h)));
    weighted += w * score;
    weight += w;
  }
  return weight === 0 ? 0 : weighted / weight;
}

/**
 * The words of `target` the recognizer did not hear.
 *
 * coverage() already scores every token and then throws the detail away,
 * which left the player with a number and no idea which part went wrong.
 * This runs the same comparison and keeps the losers, so the feedback can
 * name the word instead of saying "Nearly. Once more." Latin tokens are
 * dropped on the same rule coverage() uses: a recognizer writing pure
 * Kannada cannot be asked for the Latin spelling of a loan word.
 *
 * Returns at most `limit` words, worst first. Empty when the line landed.
 */
export function missedWords(heard: string, target: string, limit = 2): string[] {
  const heardFlat = normalize(heard);
  const heardTokens = tokens(heard);
  if (!heardFlat) return [];

  // Carry the surface word alongside its normalised form. The comparison
  // has to run on the normalised one, but the player has to be shown the
  // word as it is actually written: normalising folds numerals, so a
  // target of "ಒಂದು ಚಹಾ" used to come back as the missing word "1".
  let words = target
    .split(/\s+/)
    .map((raw) => ({ raw: raw.replace(/^[^\p{Letter}\p{Number}]+|[^\p{Letter}\p{Number}]+$/gu, ""), norm: normalize(raw) }))
    .filter((w) => w.norm && w.raw);

  if (!LATIN.test(heardFlat)) {
    const withoutLatin = words.filter((w) => !LATIN.test(w.norm));
    if (withoutLatin.length > 0) words = withoutLatin;
  }

  return words
    .map((w) => ({
      raw: w.raw,
      score: heardFlat.includes(w.norm)
        ? 1
        : Math.max(0, ...heardTokens.map((h) => similarity(w.norm, h))),
    }))
    // Below this a token is not a pronunciation wobble, it is absent.
    .filter((x) => x.score < 0.6)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((x) => x.raw);
}

/**
 * Score a heard utterance against one line.
 *
 * Half edit distance, half coverage. Edit distance keeps a short line
 * from matching anything that merely contains it; coverage keeps a
 * correct answer from being punished for how the recognizer spelled a
 * loan word. Compared against both the Kannada and the transliteration,
 * taking the better of the two.
 */
export function scoreLine(
  heard: string,
  line: { native?: string; translit?: string }
): number {
  const against = (text?: string) =>
    text ? 0.5 * similarity(heard, text) + 0.5 * coverage(heard, text) : 0;
  return Math.max(against(line.native), against(line.translit));
}

export interface MatchResult {
  /** Index into the candidates, or -1 when nothing was clear enough. */
  index: number;
  accuracy: number;
  /** Every candidate's score, best first, for debugging and the debrief. */
  ranked: { index: number; score: number }[];
}

/** A line has to clear this to count as said at all. */
export const MATCH_FLOOR = 0.34;
/** And it has to beat the runner-up by this much to be unambiguous. */
export const MATCH_MARGIN = 0.08;

export function matchUtterance(
  heard: string,
  candidates: { native?: string; translit?: string }[]
): MatchResult {
  const ranked = candidates
    .map((c, index) => ({ index, score: scoreLine(heard, c) }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  const runnerUp = ranked[1];
  // With nothing to compare against, the floor is the only guard, so
  // raise it: otherwise any vaguely Kannada noise picks the only option.
  const floor = candidates.length === 1 ? MATCH_FLOOR + 0.16 : MATCH_FLOOR;
  if (!best || best.score < floor) {
    return { index: -1, accuracy: best?.score ?? 0, ranked };
  }
  if (runnerUp && best.score - runnerUp.score < MATCH_MARGIN) {
    return { index: -1, accuracy: best.score, ranked };
  }
  return { index: best.index, accuracy: best.score, ranked };
}
