let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!ctx) {
    try {
      ctx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

export function playTone(
  frequency: number,
  durationMs: number,
  type: OscillatorType = 'triangle',
  gainPeak = 0.08
): void {
  const audio = getCtx();
  if (!audio) return;
  try {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, audio.currentTime);
    gain.gain.setValueAtTime(0.0001, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(gainPeak, audio.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + durationMs / 1000 + 0.02);
  } catch {
    // Non-fatal audio error
  }
}

export function playLockSound(): void {
  playTone(520, 90, 'triangle', 0.07);
}

export function playRevealSound(): void {
  playTone(320, 120, 'square', 0.05);
  setTimeout(() => playTone(640, 180, 'triangle', 0.07), 90);
}

export function playTickSound(): void {
  playTone(880, 60, 'sine', 0.045);
}
