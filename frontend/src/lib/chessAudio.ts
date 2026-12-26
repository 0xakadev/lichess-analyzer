export type ChessSoundType =
  | "move"
  | "capture"
  | "castle"
  | "promote"
  | "check"
  | "checkmate"
  | "gameWin"
  | "gameLoss"
  | "gameDraw"
  | "brilliant"
  | "correct"
  | "wrong";

export interface MoveSoundInput {
  san?: string | null;
  isCapture?: boolean;
  isCastle?: boolean;
  isPromotion?: boolean;
  isCheck?: boolean;
  isCheckmate?: boolean;
  isDraw?: boolean;
  classification?: string | null;
}

export interface SoundOptions {
  enabled?: boolean;
  volume?: number;
}

export function classifyMoveSound(info: MoveSoundInput): ChessSoundType {
  const san = info.san ?? "";
  if (info.isCheckmate || san.endsWith("#")) return "checkmate";
  if (info.isDraw) return "gameDraw";
  if (info.isCheck || san.endsWith("+")) return "check";
  if (info.isPromotion || san.includes("=")) return "promote";
  if (info.isCastle || san.startsWith("O-O") || san.startsWith("0-0")) return "castle";
  if (info.isCapture || san.includes("x")) return "capture";
  return "move";
}

export function shouldPlayBrilliantChime(classification?: string | null): boolean {
  return classification === "brilliant";
}

class ChessSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private getContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const duration = 0.12;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private woodTap(
    ctx: AudioContext,
    startTime: number,
    gainLevel: number,
    options?: {
      noiseFreq?: number;
      noiseQ?: number;
      noiseDuration?: number;
      bodyStartHz?: number;
      bodyEndHz?: number;
      bodyDuration?: number;
      bodyGain?: number;
      noiseGain?: number;
    }
  ): void {
    const noiseFreq = options?.noiseFreq ?? 950;
    const noiseQ = options?.noiseQ ?? 2.2;
    const noiseDuration = options?.noiseDuration ?? 0.032;
    const bodyStartHz = options?.bodyStartHz ?? 175;
    const bodyEndHz = options?.bodyEndHz ?? 82;
    const bodyDuration = options?.bodyDuration ?? 0.048;
    const bodyGainLevel = options?.bodyGain ?? 0.42;
    const noiseGainLevel = options?.noiseGain ?? 0.45;

    // Bandpass-filtered noise transient for crisp wooden piece contact
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(noiseFreq, startTime);
    filter.Q.setValueAtTime(noiseQ, startTime);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, startTime);
    nGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, gainLevel * noiseGainLevel), startTime + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.0001, startTime + noiseDuration);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(startTime);
    noise.stop(startTime + noiseDuration + 0.01);

    // Resonant low-mid body thud of the board
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(bodyStartHz, startTime);
    osc.frequency.exponentialRampToValueAtTime(bodyEndHz, startTime + bodyDuration);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, startTime);
    bGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, gainLevel * bodyGainLevel), startTime + 0.003);
    bGain.gain.exponentialRampToValueAtTime(0.0001, startTime + bodyDuration);
    osc.connect(bGain);
    bGain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + bodyDuration + 0.015);
  }

  private tone(
    ctx: AudioContext,
    startTime: number,
    freq: number,
    duration: number,
    peakGain: number,
    type: OscillatorType = "sine",
    freqEnd?: number
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, peakGain), startTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  play(type: ChessSoundType, volume = 0.7): void {
    const v = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0));
    if (v <= 0) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime + 0.004;

    try {
      switch (type) {
        case "move": {
          this.woodTap(ctx, now, v);
          break;
        }
        case "capture": {
          this.woodTap(ctx, now, v * 1.15, {
            noiseFreq: 1650,
            noiseQ: 1.6,
            noiseDuration: 0.04,
            bodyStartHz: 260,
            bodyEndHz: 72,
            bodyDuration: 0.056,
            noiseGain: 0.56,
            bodyGain: 0.48,
          });
          this.woodTap(ctx, now + 0.024, v * 0.45, {
            noiseFreq: 1200,
            noiseQ: 2.0,
            noiseDuration: 0.022,
            bodyStartHz: 205,
            bodyEndHz: 95,
            bodyDuration: 0.028,
            noiseGain: 0.35,
            bodyGain: 0.25,
          });
          break;
        }
        case "castle": {
          this.woodTap(ctx, now, v * 0.95);
          this.woodTap(ctx, now + 0.088, v * 0.92, {
            noiseFreq: 860,
            bodyStartHz: 158,
            bodyEndHz: 76,
          });
          break;
        }
        case "promote": {
          this.woodTap(ctx, now, v * 0.9);
          this.tone(ctx, now + 0.035, 523.25, 0.14, v * 0.18, "triangle");
          this.tone(ctx, now + 0.1, 783.99, 0.22, v * 0.2, "sine");
          break;
        }
        case "check": {
          this.woodTap(ctx, now, v);
          this.tone(ctx, now + 0.02, 880, 0.13, v * 0.15, "triangle");
          this.tone(ctx, now + 0.028, 1318.51, 0.15, v * 0.11, "sine");
          break;
        }
        case "checkmate": {
          // Crisp final strike + warm resonant major fanfare cadence
          this.woodTap(ctx, now, v * 1.15, {
            noiseFreq: 1500,
            bodyStartHz: 240,
            bodyEndHz: 68,
            bodyDuration: 0.068,
          });
          const notes = [
            { f: 261.63, t: 0.04, d: 0.56, g: 0.17 },
            { f: 329.63, t: 0.105, d: 0.56, g: 0.16 },
            { f: 392.0, t: 0.17, d: 0.58, g: 0.16 },
            { f: 523.25, t: 0.25, d: 0.68, g: 0.2 },
          ];
          for (const n of notes) {
            this.tone(ctx, now + n.t, n.f, n.d, v * n.g, "triangle");
            this.tone(ctx, now + n.t, n.f * 2, n.d * 0.6, v * n.g * 0.28, "sine");
          }
          break;
        }
        case "gameWin": {
          this.tone(ctx, now, 523.25, 0.2, v * 0.16, "triangle");
          this.tone(ctx, now + 0.07, 659.25, 0.22, v * 0.16, "triangle");
          this.tone(ctx, now + 0.14, 783.99, 0.36, v * 0.19, "sine");
          break;
        }
        case "gameLoss": {
          this.tone(ctx, now, 329.63, 0.18, v * 0.16, "triangle");
          this.tone(ctx, now + 0.09, 293.66, 0.2, v * 0.15, "triangle");
          this.tone(ctx, now + 0.18, 246.94, 0.34, v * 0.16, "sine");
          break;
        }
        case "gameDraw": {
          this.tone(ctx, now, 392.0, 0.18, v * 0.14, "sine");
          this.tone(ctx, now + 0.095, 293.66, 0.26, v * 0.14, "sine");
          break;
        }
        case "brilliant": {
          this.tone(ctx, now, 1318.51, 0.18, v * 0.09, "sine");
          this.tone(ctx, now + 0.055, 1975.53, 0.24, v * 0.08, "sine");
          break;
        }
        case "correct": {
          this.tone(ctx, now, 698.46, 0.12, v * 0.15, "triangle");
          this.tone(ctx, now + 0.06, 880.0, 0.14, v * 0.16, "triangle");
          this.tone(ctx, now + 0.12, 1046.5, 0.22, v * 0.18, "sine");
          break;
        }
        case "wrong": {
          this.tone(ctx, now, 148, 0.14, v * 0.26, "sawtooth", 96);
          this.woodTap(ctx, now, v * 0.65, {
            noiseFreq: 420,
            bodyStartHz: 140,
            bodyEndHz: 75,
            bodyDuration: 0.11,
            noiseGain: 0.2,
            bodyGain: 0.35,
          });
          break;
        }
      }
    } catch {
      // Never let audio errors interrupt chess gameplay
    }
  }
}

const engine = new ChessSoundEngine();

export function playChessSound(type: ChessSoundType, opts?: SoundOptions): void {
  const enabled = opts?.enabled ?? true;
  if (!enabled) return;
  const volume = opts?.volume ?? 0.7;
  if (volume <= 0) return;
  engine.play(type, volume);
}

export function playMoveAudio(info: MoveSoundInput, opts?: SoundOptions): void {
  const enabled = opts?.enabled ?? true;
  if (!enabled) return;
  const volume = opts?.volume ?? 0.7;
  if (volume <= 0) return;

  const soundType = classifyMoveSound(info);
  engine.play(soundType, volume);

  if (shouldPlayBrilliantChime(info.classification) && soundType !== "checkmate") {
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        engine.play("brilliant", volume);
      }, 95);
    }
  }
}
