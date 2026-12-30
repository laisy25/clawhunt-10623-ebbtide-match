// Tiny WebAudio synth. No audio files are shipped or fetched.
import { readJson, writeJson } from './storage.js';

const MUTE_KEY = 'ebbtide.muted';

export function createSound() {
  let ctx = null;
  let muted = readJson(MUTE_KEY, false) === true;

  function ensureContext() {
    if (muted) return null;
    try {
      if (!ctx) {
        const AudioCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtor) return null;
        ctx = new AudioCtor();
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    } catch {
      return null;
    }
  }

  function tone(freq, duration, { type = 'sine', gain = 0.035, delay = 0 } = {}) {
    const ac = ensureContext();
    if (!ac) return;
    try {
      const start = ac.currentTime + delay;
      const osc = ac.createOscillator();
      const amp = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.exponentialRampToValueAtTime(gain, start + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(amp).connect(ac.destination);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    } catch {
      /* audio is optional */
    }
  }

  return {
    get muted() {
      return muted;
    },
    setMuted(value) {
      muted = !!value;
      writeJson(MUTE_KEY, muted);
    },
    toggleMuted() {
      this.setMuted(!muted);
      return muted;
    },
    unlock() {
      ensureContext();
    },
    select() {
      tone(620, 0.06, { type: 'triangle', gain: 0.022 });
    },
    invalid() {
      tone(180, 0.09, { type: 'sawtooth', gain: 0.02 });
    },
    match(combo = 1) {
      const base = 440 * Math.pow(1.06, Math.max(0, combo - 1));
      tone(base, 0.09, { type: 'sine', gain: 0.03 });
      tone(base * 1.5, 0.1, { type: 'triangle', gain: 0.018, delay: 0.045 });
    },
    hint() {
      tone(880, 0.08, { type: 'sine', gain: 0.022 });
      tone(660, 0.1, { type: 'sine', gain: 0.018, delay: 0.06 });
    },
    shuffle() {
      tone(330, 0.08, { type: 'triangle', gain: 0.02 });
      tone(250, 0.1, { type: 'triangle', gain: 0.018, delay: 0.05 });
    },
    start() {
      tone(392, 0.09, { type: 'sine', gain: 0.025 });
      tone(523, 0.12, { type: 'sine', gain: 0.022, delay: 0.07 });
    },
    win() {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.16, { gain: 0.03, delay: i * 0.09 }));
    },
    lose() {
      tone(330, 0.16, { type: 'triangle', gain: 0.028 });
      tone(220, 0.24, { type: 'triangle', gain: 0.025, delay: 0.14 });
    },
  };
}
