// Sintetizzatore chiptune Web Audio API stile NES (Ricoh 2A03)
// 100% locale, offline, gratuito e senza file audio esterni.

type NoteTuple = [number, number]; // [frequenza Hz (0 = pausa), durata in battute da ottavo]

// Melodia classica Korobeiniki (Theme A)
const KOROBEINIKI_LEAD: NoteTuple[] = [
  // Frase A1
  [659.25, 2], [493.88, 1], [523.25, 1], [587.33, 2], [523.25, 1], [493.88, 1],
  [440.00, 2], [440.00, 1], [523.25, 1], [659.25, 2], [587.33, 1], [523.25, 1],
  [493.88, 3], [523.25, 1], [587.33, 2], [659.25, 2],
  [523.25, 2], [440.00, 2], [440.00, 2], [0, 2],
  // Frase A2
  [0, 1], [587.33, 2], [698.46, 1], [880.00, 2], [783.99, 1], [698.46, 1],
  [659.25, 3], [523.25, 1], [659.25, 2], [587.33, 1], [523.25, 1],
  [493.88, 2], [493.88, 1], [523.25, 1], [587.33, 2], [659.25, 2],
  [523.25, 2], [440.00, 2], [440.00, 2], [0, 2],
  // Frase B
  [659.25, 4], [523.25, 4],
  [587.33, 4], [493.88, 4],
  [523.25, 4], [440.00, 4],
  [415.30, 4], [493.88, 2], [0, 2],
  [659.25, 4], [523.25, 4],
  [587.33, 4], [493.88, 4],
  [523.25, 2], [659.25, 2], [880.00, 4],
  [830.61, 6], [0, 2],
];

const KOROBEINIKI_BASS: NoteTuple[] = [
  [164.81, 2], [329.63, 2], [164.81, 2], [329.63, 2],
  [110.00, 2], [220.00, 2], [110.00, 2], [220.00, 2],
  [123.47, 2], [246.94, 2], [164.81, 2], [329.63, 2],
  [110.00, 2], [220.00, 2], [110.00, 2], [0, 2],
  [146.83, 2], [293.66, 2], [146.83, 2], [293.66, 2],
  [130.81, 2], [261.63, 2], [130.81, 2], [261.63, 2],
  [123.47, 2], [246.94, 2], [164.81, 2], [329.63, 2],
  [110.00, 2], [220.00, 2], [110.00, 2], [0, 2],
  [110.00, 2], [220.00, 2], [130.81, 2], [261.63, 2],
  [123.47, 2], [246.94, 2], [164.81, 2], [329.63, 2],
  [110.00, 2], [220.00, 2], [146.83, 2], [293.66, 2],
  [164.81, 2], [329.63, 2], [164.81, 2], [0, 2],
  [110.00, 2], [220.00, 2], [130.81, 2], [261.63, 2],
  [123.47, 2], [246.94, 2], [164.81, 2], [329.63, 2],
  [110.00, 2], [220.00, 2], [110.00, 2], [220.00, 2],
  [164.81, 4], [123.47, 2], [0, 2],
];

class NesTetrisAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private musicTimer: number | null = null;
  private musicPlaying = false;
  private leadIdx = 0;
  private bassIdx = 0;
  private nextLeadTime = 0;
  private nextBassTime = 0;
  private tempoFactor = 1.0;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopMusic();
    }
  }

  public setTempoFactor(factor: number): void {
    this.tempoFactor = Math.max(0.85, Math.min(1.65, factor));
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    startTime?: number,
    freqEnd?: number
  ): void {
    if (this.muted || freq <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = startTime ?? ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.008);
    gain.gain.setValueAtTime(volume * 0.85, now + Math.max(0.01, duration * 0.7));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public startMusic(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (this.musicPlaying) return;

    this.musicPlaying = true;
    const now = ctx.currentTime + 0.05;
    this.nextLeadTime = now;
    this.nextBassTime = now;

    const scheduleLoop = () => {
      if (!this.musicPlaying || this.muted || !this.ctx) return;
      const eighthSec = 0.195 / this.tempoFactor;
      const lookahead = 0.25;

      while (this.nextLeadTime < this.ctx.currentTime + lookahead) {
        const [freq, beats] = KOROBEINIKI_LEAD[this.leadIdx];
        const dur = beats * eighthSec;
        if (freq > 0) {
          this.playTone(freq, dur * 0.86, "square", 0.045, this.nextLeadTime);
        }
        this.nextLeadTime += dur;
        this.leadIdx = (this.leadIdx + 1) % KOROBEINIKI_LEAD.length;
      }

      while (this.nextBassTime < this.ctx.currentTime + lookahead) {
        const [freq, beats] = KOROBEINIKI_BASS[this.bassIdx];
        const dur = beats * eighthSec;
        if (freq > 0) {
          this.playTone(freq, dur * 0.8, "triangle", 0.075, this.nextBassTime);
        }
        this.nextBassTime += dur;
        this.bassIdx = (this.bassIdx + 1) % KOROBEINIKI_BASS.length;
      }

      this.musicTimer = window.setTimeout(scheduleLoop, 60);
    };

    scheduleLoop();
  }

  public pauseMusic(): void {
    this.musicPlaying = false;
    if (this.musicTimer !== null) {
      window.clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  public stopMusic(): void {
    this.pauseMusic();
    this.leadIdx = 0;
    this.bassIdx = 0;
  }

  public sfxMove(): void {
    this.playTone(320, 0.032, "square", 0.04, undefined, 240);
  }

  public sfxRotate(): void {
    this.playTone(460, 0.045, "square", 0.045, undefined, 690);
  }

  public sfxLock(): void {
    this.playTone(130, 0.065, "triangle", 0.085, undefined, 75);
  }

  public sfxLineClear(count: number): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (count >= 4) {
      // Tetris 4-line fanfare!
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
      notes.forEach((f, i) => {
        this.playTone(f, i === notes.length - 1 ? 0.24 : 0.07, "square", 0.065, now + i * 0.065);
      });
    } else {
      const notes = [440, 554.37, 659.25];
      notes.forEach((f, i) => {
        this.playTone(f, 0.075, "square", 0.055, now + i * 0.055);
      });
    }
  }

  public sfxLevelUp(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.playTone(f, 0.08, "square", 0.05, now + i * 0.06);
    });
  }

  public sfxPause(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(659.25, 0.07, "square", 0.055, now);
    this.playTone(523.25, 0.09, "square", 0.055, now + 0.08);
  }

  public sfxGameOver(): void {
    this.stopMusic();
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [392.0, 369.99, 349.23, 329.63, 293.66, 261.63];
    notes.forEach((f, i) => {
      this.playTone(f, i === notes.length - 1 ? 0.35 : 0.1, "square", 0.055, now + i * 0.1);
    });
  }

  // --- Modern TETR.IO-style tactile SFX ---

  public sfxModernMove(): void {
    this.playTone(540, 0.022, "triangle", 0.045, undefined, 460);
  }

  public sfxModernRotate(): void {
    this.playTone(680, 0.032, "triangle", 0.05, undefined, 940);
  }

  public sfxModernHold(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(420, 0.04, "sine", 0.06, now, 620);
    this.playTone(620, 0.05, "sine", 0.045, now + 0.035, 840);
  }

  public sfxModernHardDrop(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Punchy low-end thud
    this.playTone(165, 0.09, "triangle", 0.16, now, 52);
    // Crisp percussive snap
    const bufferSize = Math.floor(ctx.sampleRate * 0.035);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1400;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
  }

  public sfxModernClear(lines: number, combo: number, tSpin: boolean): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Pitch sale progressivamente con ogni combo (stile TETR.IO!)
    const semitones = Math.min(14, Math.max(0, combo));
    const comboMult = Math.pow(2, semitones / 12);

    if (lines >= 4 || tSpin) {
      const base = tSpin ? 523.25 : 440;
      [1, 1.25, 1.5, 2].forEach((ratio, i) => {
        this.playTone(
          base * ratio * comboMult,
          i === 3 ? 0.22 : 0.09,
          "triangle",
          0.075,
          now + i * 0.038
        );
      });
    } else {
      const root = (lines === 3 ? 523.25 : lines === 2 ? 440 : 392) * comboMult;
      this.playTone(root, 0.09, "triangle", 0.07, now, root * 1.12);
      if (lines >= 2) {
        this.playTone(root * 1.25, 0.11, "sine", 0.06, now + 0.035);
      }
    }
  }

  public sfxModernFinish(): void {
    this.stopMusic();
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      this.playTone(f, i === 4 ? 0.35 : 0.1, "triangle", 0.08, now + i * 0.065);
    });
  }
}

export const tetrisAudio = new NesTetrisAudio();
