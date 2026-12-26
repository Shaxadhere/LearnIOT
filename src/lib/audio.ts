import type { AudioVoice } from "./types";

/**
 * Web-Audio engine that gives each sound-producing part its own "voice".
 * Timbres are shaped to resemble the real transducers: piezo discs are harsh and
 * resonant around 2–4 kHz, small speakers are boomier, motors hum, relays click.
 */
interface Voice {
  osc: OscillatorNode;
  gain: GainNode;
  filters: AudioNode[];
  noise?: AudioBufferSourceNode;
  timbre: AudioVoice["timbre"];
}

class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  private voices = new Map<string, Voice>();
  private noiseBuf: AudioBuffer | null = null;
  muted = false;
  volume = 0.6;
  micStream: MediaStream | null = null;
  analyser: AnalyserNode | null = null;

  ensure() {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.ratio.value = 6;
      this.master.connect(comp).connect(this.ctx.destination);
      this.master.gain.value = this.muted ? 0 : this.volume;
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.02);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.master && this.ctx && !this.muted) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  private build(t: AudioVoice["timbre"]): Voice | null {
    const ctx = this.ensure();
    if (!ctx || !this.master) return null;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filters: AudioNode[] = [];
    let noise: AudioBufferSourceNode | undefined;
    switch (t) {
      case "piezo":
      case "active": {
        osc.type = "square";
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 350;
        const pk = ctx.createBiquadFilter();
        pk.type = "peaking";
        pk.frequency.value = t === "active" ? 2600 : 3200;
        pk.Q.value = 2.5;
        pk.gain.value = 9;
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 9000;
        osc.connect(hp).connect(pk).connect(lp).connect(gain);
        filters.push(hp, pk, lp);
        break;
      }
      case "speaker": {
        osc.type = "square";
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 4500;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 120;
        osc.connect(hp).connect(lp).connect(gain);
        filters.push(lp, hp);
        break;
      }
      case "motor":
      case "buzz": {
        osc.type = "sawtooth";
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = t === "buzz" ? 600 : 1100;
        osc.connect(lp).connect(gain);
        filters.push(lp);
        if (this.noiseBuf) {
          noise = ctx.createBufferSource();
          noise.buffer = this.noiseBuf;
          noise.loop = true;
          const nb = ctx.createBiquadFilter();
          nb.type = "bandpass";
          nb.frequency.value = 2500;
          nb.Q.value = 0.8;
          const ng = ctx.createGain();
          ng.gain.value = 0.15;
          noise.connect(nb).connect(ng).connect(gain);
          noise.start();
          filters.push(nb, ng);
        }
        break;
      }
      case "servo":
      case "stepper": {
        osc.type = "square";
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = t === "servo" ? 1800 : 900;
        bp.Q.value = 1.2;
        osc.connect(bp).connect(gain);
        filters.push(bp);
        break;
      }
    }
    gain.connect(this.master);
    osc.start();
    return { osc, gain, filters, noise, timbre: t };
  }

  voice(key: string, v: AudioVoice | null) {
    const ctx = this.ctx;
    const cur = this.voices.get(key);
    if (!v || v.gain <= 0.0005 || !v.freq) {
      if (cur && ctx) {
        cur.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
        const c = cur;
        this.voices.delete(key);
        setTimeout(() => {
          try {
            c.osc.stop();
            c.noise?.stop();
            c.gain.disconnect();
          } catch {
            /* ignore */
          }
        }, 120);
      }
      return;
    }
    let voice = cur;
    if (!voice || voice.timbre !== v.timbre) {
      if (cur) this.voice(key, null);
      const nv = this.build(v.timbre);
      if (!nv) return;
      voice = nv;
      this.voices.set(key, voice);
    }
    const t = this.ctx!.currentTime;
    voice.osc.frequency.setTargetAtTime(Math.max(20, Math.min(18000, v.freq)), t, 0.004);
    voice.gain.gain.setTargetAtTime(Math.min(0.5, v.gain), t, 0.006);
  }

  click(kind: "relay" | "tick" | "pop" | "snap", gain = 1) {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = kind === "relay" ? 2800 : kind === "tick" ? 4500 : kind === "snap" ? 3500 : 900;
    bp.Q.value = kind === "relay" ? 1.4 : 2;
    const g = ctx.createGain();
    const dur = kind === "relay" ? 0.035 : kind === "tick" ? 0.012 : 0.05;
    const peak = (kind === "relay" ? 0.9 : kind === "tick" ? 0.25 : 0.5) * gain;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
    if (kind === "relay") {
      // low "thunk" of the armature
      const o = ctx.createOscillator();
      o.frequency.value = 180;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.25 * gain, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      o.connect(og).connect(this.master);
      o.start(t);
      o.stop(t + 0.04);
    }
  }

  stopAll() {
    for (const k of [...this.voices.keys()]) this.voice(k, null);
  }

  /** Microphone level 0..1 for sound sensors */
  async enableMic() {
    const ctx = this.ensure();
    if (!ctx || this.analyser) return !!this.analyser;
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const src = ctx.createMediaStreamSource(this.micStream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      src.connect(this.analyser);
      return true;
    } catch {
      return false;
    }
  }

  micLevel(): number {
    if (!this.analyser) return 0;
    const d = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(d);
    let s = 0;
    for (const x of d) s += x * x;
    return Math.min(1, Math.sqrt(s / d.length) * 4);
  }
}

export const audio = new AudioEngine();
