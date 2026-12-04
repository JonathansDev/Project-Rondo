type AudioContextConstructor = typeof AudioContext;

interface WindowWithWebkitAudio extends Window {
  readonly AudioContext?: AudioContextConstructor;
  readonly webkitAudioContext?: AudioContextConstructor;
}

let sharedAudioContext: AudioContext | null = null;
let audioUnlocked = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (sharedAudioContext !== null) {
    return sharedAudioContext;
  }
  const win = window as WindowWithWebkitAudio;
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  try {
    sharedAudioContext = new Ctor();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

/**
 * Unlocks Web Audio playback inside a user gesture (e.g. submitting an order).
 * Required on iOS Safari before playPickupAlert() can emit sound later.
 */
export async function unlockAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (ctx === null) {
    return false;
  }
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    const silentBuffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = silentBuffer;
    source.connect(ctx.destination);
    source.start(0);
    audioUnlocked = ctx.state === "running";
    return audioUnlocked;
  } catch {
    return false;
  }
}

/** Returns true once the Web Audio context has been unlocked and is running. */
export function isAudioUnlocked(): boolean {
  if (sharedAudioContext === null) {
    return false;
  }
  return audioUnlocked && sharedAudioContext.state === "running";
}

function scheduleTone(
  ctx: AudioContext,
  frequency: number,
  startTime: number,
  duration: number,
  peakGain: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

/**
 * Plays a pleasant rising chime via Web Audio API and vibrates on Android
 * devices that support navigator.vibrate (Rule 13).
 */
export function playPickupAlert(): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate([200, 100, 200]);
    } catch {
      // Vibration is unsupported or blocked; continue with audio chime.
    }
  }

  const ctx = getAudioContext();
  if (ctx === null) {
    return;
  }

  const startChime = (): void => {
    const now = ctx.currentTime;
    // Rising C-major arpeggio chime (C5 -> E5 -> G5 -> C6)
    scheduleTone(ctx, 523.25, now, 0.28, 0.22);
    scheduleTone(ctx, 659.25, now + 0.14, 0.3, 0.24);
    scheduleTone(ctx, 783.99, now + 0.28, 0.35, 0.24);
    scheduleTone(ctx, 1046.5, now + 0.42, 0.55, 0.28);
  };

  if (ctx.state === "suspended") {
    void ctx
      .resume()
      .then(() => {
        audioUnlocked = true;
        startChime();
      })
      .catch(() => {
        // Audio remains locked until next user interaction.
      });
    return;
  }

  startChime();
}
