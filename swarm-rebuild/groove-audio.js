/*
 * Liquid Glass Cursors — 共享双通道律动音频引擎（112 BPM Lo-Fi / 玻璃流行节拍 + 响亮机械打字音效）
 * 同时供 MV3 Offscreen 后台音频页与页面内降级合成路径调用，保持完全一致的听感与双总线开关语义。
 */
(() => {
  "use strict";
  if (globalThis.LiquidGlassGroove) return;

  const PENTA = [0, 2, 4, 7, 9];
  const BASE_C4 = 60;
  const CHORDS = [
    { root: 41, notes: [65, 69, 72, 76] }, // Fmaj7
    { root: 40, notes: [64, 67, 71, 74] }, // Em7
    { root: 38, notes: [62, 65, 69, 72] }, // Dm7
    { root: 36, notes: [60, 64, 67, 71] }, // Cmaj7
  ];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rand = (a, b) => a + Math.random() * (b - a);
  const jitter = (pct) => 1 + (Math.random() * 2 - 1) * pct;

  class LiquidGlassGroove {
    constructor({ musicOn = true, typingOn = true, ctx = null } = {}) {
      this.musicOn = !!musicOn;
      this.typingOn = !!typingOn;
      this.ctx = ctx || null;
      this.bpm = 112;
      this.clockOverride = null;

      this.slots = new Map();
      this.lastKey = new Map();
      this.keyTimes = [];
      this.pressTimes = [];
      this.ends = [];

      this.out = null;
      this.comp = null;
      this.master = null;
      this.musicBus = null;
      this.sfxBus = null;
      this.bedBus = null;
      this.drumBus = null;
      this.verb = null;
      this.noiseBuf = null;

      this.t0 = 0;
      this.grooveBase = 0;
      this.nextStep = 0;
      this.playingGroove = false;
      this._schedTimer = null;
    }

    init() {
      if (this.out) {
        this.resume();
        return true;
      }
      if (!this.ctx) {
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) return false;
          this.ctx = new Ctx({ latencyHint: "interactive" });
        } catch (_) {
          return false;
        }
      }
      const ctx = this.ctx;
      const out = ctx.createGain();
      out.gain.value = 0.9;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 10;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.25;

      const master = ctx.createGain();
      master.gain.value = 1.0;

      const musicBus = ctx.createGain();
      musicBus.gain.value = this.musicOn ? 0.78 : 0;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.typingOn ? 1.0 : 0;

      const bedBus = ctx.createGain();
      bedBus.gain.value = 1.0;

      const drumBus = ctx.createGain();
      drumBus.gain.value = 1.0;

      bedBus.connect(musicBus);
      drumBus.connect(musicBus);
      musicBus.connect(master);
      sfxBus.connect(master);
      master.connect(comp);
      comp.connect(out);
      out.connect(ctx.destination);

      const verb = ctx.createConvolver();
      verb.buffer = this._impulse(2.4, 2.4);
      const wet = ctx.createGain();
      wet.gain.value = 0.35;
      verb.connect(wet);
      wet.connect(musicBus);

      this.out = out;
      this.comp = comp;
      this.master = master;
      this.musicBus = musicBus;
      this.sfxBus = sfxBus;
      this.bedBus = bedBus;
      this.drumBus = drumBus;
      this.verb = verb;
      this.noiseBuf = this._noise(1.5);
      this.t0 = this.now();
      this.grooveBase = this.t0;
      this.resume();
      return true;
    }

    resetSession(cfg = {}) {
      if (typeof cfg.musicOn === "boolean") this.musicOn = cfg.musicOn;
      if (typeof cfg.typingOn === "boolean") this.typingOn = cfg.typingOn;
      this.init();
      this._stopScheduler();
      this.playingGroove = false;
      this.slots.clear();
      this.lastKey.clear();
      this.keyTimes.length = 0;
      this.pressTimes.length = 0;
      this.ends.length = 0;
      if (this.ctx) {
        const t = this.now();
        this.t0 = t;
        this.grooveBase = t;
        this.nextStep = 0;
        if (this.out) {
          this.out.gain.cancelScheduledValues(t);
          this.out.gain.setValueAtTime(0.9, t);
        }
        if (this.bedBus) {
          this.bedBus.gain.cancelScheduledValues(t);
          this.bedBus.gain.setValueAtTime(1.0, t);
        }
        this._ramp(this.musicBus, this.musicOn, 0.78);
        this._ramp(this.sfxBus, this.typingOn, 1.0);
      }
      this.resume();
    }

    get blocked() {
      return !!this.ctx && this.ctx.state !== "running" && this.clockOverride == null;
    }

    now() {
      return this.clockOverride != null ? this.clockOverride : (this.ctx ? this.ctx.currentTime : 0);
    }

    resume() {
      if (this.clockOverride == null && this.ctx && this.ctx.state === "suspended" && typeof this.ctx.resume === "function") {
        this.ctx.resume().catch(() => {});
      }
    }

    _impulse(secs, decay) {
      const sr = this.ctx.sampleRate;
      const n = Math.floor(sr * secs);
      const b = this.ctx.createBuffer(2, n, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < n; i++) {
          const k = i / n;
          const a = 0.52 - 0.38 * k;
          lp += a * (Math.random() * 2 - 1 - lp);
          d[i] = lp * Math.pow(1 - k, decay) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
        }
      }
      return b;
    }

    _noise(secs) {
      const sr = this.ctx.sampleRate;
      const b = this.ctx.createBuffer(1, Math.floor(sr * secs), sr);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return b;
    }

    _ramp(node, on, targetOn) {
      if (!this.ctx || !node) return;
      const t = this.now();
      node.gain.cancelScheduledValues(t);
      node.gain.setTargetAtTime(on ? targetOn : 0, t, 0.035);
    }

    setMusic(on) {
      this.musicOn = !!on;
      this._ramp(this.musicBus, this.musicOn, 0.78);
      if (this.musicOn) this.resume();
    }

    setTyping(on) {
      this.typingOn = !!on;
      this._ramp(this.sfxBus, this.typingOn, 1.0);
      if (this.typingOn) this.resume();
    }

    readyMusic() {
      return !!this.ctx && this.musicOn && (this.clockOverride != null || this.ctx.state === "running");
    }

    readyTyping() {
      return !!this.ctx && this.typingOn && (this.clockOverride != null || this.ctx.state === "running");
    }

    _stepDur() {
      return 60 / this.bpm / 4;
    }

    _stepTime(step) {
      const s16 = this._stepDur();
      const pair = Math.floor(step / 2);
      const within = step % 2;
      return this.grooveBase + pair * (2 * s16) + (within === 1 ? 0.54 * 2 * s16 : 0);
    }

    _grid(div = 4) {
      const step = 60 / this.bpm / div;
      const now = this.now() + 0.015;
      const k = Math.ceil((now - this.t0) / step);
      return { when: this.t0 + k * step, slot: `${div}:${k}` };
    }

    _pan(x, vw) {
      return clamp((x / Math.max(1, vw)) * 1.6 - 0.8, -0.8, 0.8);
    }

    _sendMusic(when, pan, send, destBus) {
      const g = this.ctx.createGain();
      const p = this.ctx.createStereoPanner();
      p.pan.setValueAtTime(pan, when);
      g.connect(p);
      p.connect(destBus || this.bedBus);
      if (send > 0 && this.verb) {
        const s = this.ctx.createGain();
        s.gain.setValueAtTime(send, when);
        p.connect(s);
        s.connect(this.verb);
      }
      return g;
    }

    _sendSfx(when, pan) {
      const g = this.ctx.createGain();
      const p = this.ctx.createStereoPanner();
      p.pan.setValueAtTime(pan, when);
      g.connect(p);
      p.connect(this.sfxBus);
      return g;
    }

    _kick(when) {
      const ctx = this.ctx;
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(150, when);
      sub.frequency.exponentialRampToValueAtTime(48, when + 0.09);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, when);
      sg.gain.linearRampToValueAtTime(0.9, when + 0.002);
      sg.gain.exponentialRampToValueAtTime(0.0001, when + 0.32);
      sub.connect(sg);
      sg.connect(this.drumBus);
      sub.start(when);
      sub.stop(when + 0.35);

      const clk = ctx.createOscillator();
      clk.type = "sine";
      clk.frequency.setValueAtTime(2000, when);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.15, when);
      cg.gain.exponentialRampToValueAtTime(0.0001, when + 0.004);
      clk.connect(cg);
      cg.connect(this.drumBus);
      clk.start(when);
      clk.stop(when + 0.008);

      // 侧链压缩泵感作用于铺底和弦总线（不影响鼓和贝斯）
      if (this.bedBus) {
        this.bedBus.gain.setValueAtTime(0.35, when);
        this.bedBus.gain.setTargetAtTime(1.0, when + 0.002, 0.075);
      }
    }

    _clap(when) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0.05, 0.25, this.drumBus);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1600, when);
      bp.Q.setValueAtTime(1.2, when);
      bp.connect(g);

      for (let i = 0; i < 3; i++) {
        const t = when + i * 0.009;
        const n = ctx.createBufferSource();
        n.buffer = this.noiseBuf;
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.32, t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.009);
        n.connect(bg);
        bg.connect(bp);
        n.start(t, Math.random() * 0.6, 0.015);
      }
      const tail = ctx.createBufferSource();
      tail.buffer = this.noiseBuf;
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.24, when + 0.02);
      tg.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
      tail.connect(tg);
      tg.connect(bp);
      tail.start(when + 0.02, Math.random() * 0.6, 0.18);
    }

    _hat(when, gain, dur, pan = 0.2) {
      const ctx = this.ctx;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(7500, when);
      const g = this._sendMusic(when, pan, 0.08, this.drumBus);
      g.gain.setValueAtTime(gain, when);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      n.connect(hp);
      hp.connect(g);
      n.start(when, Math.random() * 0.8, dur + 0.02);
    }

    _bass(midi, when) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(700, when);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.26, when + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.2);
      lp.connect(g);
      g.connect(this.drumBus);

      const s = ctx.createOscillator();
      s.type = "sine";
      s.frequency.setValueAtTime(f, when);
      s.connect(lp);
      s.start(when);
      s.stop(when + 0.22);

      const t = ctx.createOscillator();
      t.type = "triangle";
      t.frequency.setValueAtTime(f, when);
      const tg = ctx.createGain();
      tg.gain.value = 0.3;
      t.connect(tg);
      tg.connect(lp);
      t.start(when);
      t.stop(when + 0.22);
    }

    _padChord(notes, when, dur, gainVal = 0.045) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0, 0.25, this.bedBus);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1400, when);
      lp.connect(g);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gainVal, when + Math.min(0.08, dur * 0.2));
      g.gain.setValueAtTime(gainVal * 0.9, when + Math.max(0.1, dur - 0.12));
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      for (const midi of notes) {
        const f = mtof(midi);
        for (const det of [-7, 7]) {
          const o = ctx.createOscillator();
          o.type = "sawtooth";
          o.frequency.setValueAtTime(f, when);
          o.detune.setValueAtTime(det, when);
          o.connect(lp);
          o.start(when);
          o.stop(when + dur + 0.03);
        }
      }
    }

    _stabChord(notes, when) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, -0.1, 0.2, this.bedBus);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.05, when + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.25);

      for (const midi of notes) {
        const f = mtof(midi);
        const car = ctx.createOscillator();
        car.type = "sine";
        car.frequency.setValueAtTime(f, when);
        const mod = ctx.createOscillator();
        mod.type = "sine";
        mod.frequency.setValueAtTime(f, when);
        const mg = ctx.createGain();
        mg.gain.setValueAtTime(f * 2.5, when);
        mg.gain.exponentialRampToValueAtTime(f * 0.2, when + 0.22);
        mod.connect(mg);
        mg.connect(car.frequency);
        const ng = ctx.createGain();
        ng.gain.value = 0.28;
        car.connect(ng);
        ng.connect(g);
        car.start(when);
        mod.start(when);
        car.stop(when + 0.27);
        mod.stop(when + 0.27);
      }
    }

    _glassBell(midi, when, gain, dur, pan, send = 0.35) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const g = this._sendMusic(when, pan, send, this.bedBus);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      const car = ctx.createOscillator();
      car.type = "sine";
      car.frequency.setValueAtTime(f, when);

      const mod = ctx.createOscillator();
      mod.type = "sine";
      mod.frequency.setValueAtTime(f * 3.5, when);
      const mg = ctx.createGain();
      mg.gain.setValueAtTime(f * 3.0, when);
      mg.gain.exponentialRampToValueAtTime(0.01, when + dur * 0.65);

      mod.connect(mg);
      mg.connect(car.frequency);
      car.connect(g);
      car.start(when);
      mod.start(when);
      car.stop(when + dur + 0.03);
      mod.stop(when + dur + 0.03);
      this.ends.push(when + dur);
    }

    scheduleUntil(untilTime) {
      if (!this.playingGroove || !this.readyMusic()) return;
      const s16 = this._stepDur();
      const barDur = s16 * 16;
      const maxHorizon = Math.max(untilTime, this.now());

      while (this._stepTime(this.nextStep) <= maxHorizon) {
        const step = this.nextStep++;
        const when = this._stepTime(step);
        if (when < this.now() - 0.05) continue;

        const bar = Math.floor(step / 16);
        const stepInBar = step % 16;
        const chord = CHORDS[bar % CHORDS.length];

        if (stepInBar % 4 === 0) {
          this._kick(when);
        }
        if (stepInBar === 4 || stepInBar === 12) {
          this._clap(when);
        }
        if (stepInBar % 4 === 2) {
          if (bar % 2 === 1 && stepInBar === 14) {
            this._hat(when, 0.08, 0.22, 0.25);
          } else {
            this._hat(when, 0.11, 0.035, 0.18);
          }
          const jump = bar % 2 === 1 && stepInBar === 14 ? 12 : 0;
          this._bass(chord.root + jump, when);
        } else if (stepInBar % 2 === 1) {
          this._hat(when, 0.035, 0.03, -0.15);
        }

        if (stepInBar === 0) {
          this._padChord(chord.notes, when, barDur, 0.045);
        }
        if (stepInBar === 6 || stepInBar === 14) {
          this._stabChord(chord.notes, when);
        }
      }
    }

    _startScheduler() {
      this._stopScheduler();
      if (this.clockOverride != null) return;
      this._schedTimer = setInterval(() => {
        if (!this.playingGroove) return;
        this.scheduleUntil(this.now() + 2.0);
      }, 200);
    }

    _stopScheduler() {
      if (this._schedTimer != null) {
        clearInterval(this._schedTimer);
        this._schedTimer = null;
      }
    }

    intro() {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.03;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.setValueAtTime(1.1, t);
      bp.frequency.setValueAtTime(300, t);
      bp.frequency.exponentialRampToValueAtTime(3000, t + 1.85);

      const g = this._sendMusic(t, 0, 0.35, this.bedBus);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.12, t + 1.1);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.0);

      src.connect(bp);
      bp.connect(g);
      src.start(t);
      src.stop(t + 2.05);

      this._padChord(CHORDS[0].notes, t + 0.1, 1.8, 0.045);
    }

    start() {
      if (!this.readyMusic()) return;
      const beat = 60 / this.bpm;
      const now = this.now();
      const aligned = now + beat - ((now - this.t0) % beat + beat) % beat;
      this.grooveBase = Math.max(now + 0.02, aligned);
      this.nextStep = 0;
      this.playingGroove = true;

      const s16 = this._stepDur();
      const arp = [60, 64, 67, 72, 76];
      arp.forEach((m, i) => {
        this._glassBell(m, now + 0.02 + i * s16, 0.09, 0.75, -0.35 + i * 0.18, 0.35);
      });

      this.scheduleUntil(this.now() + 2.0);
      this._startScheduler();
    }

    place(kind, x, y, w, h, vw, vh, fs = 0) {
      if (kind === "text" || kind === "edit" || kind === "line") {
        if (this.readyTyping()) this._clickBody(this.now() + 0.003, this._pan(x, vw), false, 0.6);
        return;
      }
      if (!this.readyMusic()) return;

      const now = this.now();
      this.ends = this.ends.filter((e) => e > now);
      if (this.ends.length >= 12) return;

      const slot = this._grid(4);
      if (this.slots.has(slot.slot)) return;
      this.slots.set(slot.slot, 1);
      if (this.slots.size > 48) {
        this.slots.delete(this.slots.keys().next().value);
      }

      const area = clamp((w * h) / Math.max(1, vw * vh), 0, 1);
      const oct = area > 0.1 ? -1 : area > 0.015 ? 0 : 1;
      const deg = Math.min(4, Math.floor(clamp(x / Math.max(1, vw), 0, 0.999) * 5));
      const midi = BASE_C4 + oct * 12 + PENTA[deg];
      const dur = clamp(0.6 + area * 2.5, 0.6, 1.4);
      const gain = clamp(0.07 + area * 0.15, 0.07, 0.11);
      this._glassBell(midi, slot.when, gain, dur, this._pan(x, vw), 0.35);
    }

    snap(x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now() + 0.002;
      const g = this._sendSfx(t, this._pan(x, vw));
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);

      for (const freq of [2637, 3951]) {
        const o = this.ctx.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(freq, t);
        o.connect(g);
        o.start(t);
        o.stop(t + 0.13);
      }
    }

    finale() {
      this.playingGroove = false;
      this._stopScheduler();
      if (!this.readyMusic()) return;
      const s16 = this._stepDur();
      const barDur = s16 * 16;
      const now = this.now();
      const k = Math.max(0, Math.ceil((now + 0.02 - this.grooveBase) / barDur));
      const barTime = Math.max(now + 0.03, this.grooveBase + k * barDur);
      const chord = [65, 69, 72, 76, 79, 81]; // Fmaj9
      chord.forEach((m, i) => {
        this._glassBell(m, barTime + i * 0.035, 0.095, 2.2, -0.45 + (i / 5) * 0.9, 0.42);
      });
      this._padChord([53, 57, 60, 64], barTime, 4.0, 0.05);
    }

    release() {
      this.playingGroove = false;
      this._stopScheduler();
      if (!this.readyMusic()) return;
      const t = this.now() + 0.01;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.setValueAtTime(1.0, t);
      bp.frequency.setValueAtTime(3000, t);
      bp.frequency.exponentialRampToValueAtTime(200, t + 0.95);

      const g = this._sendMusic(t, 0, 0.3, this.bedBus);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);

      src.connect(bp);
      bp.connect(g);
      src.start(t);
      src.stop(t + 1.05);

      this._glassBell(48, t + 0.05, 0.11, 1.8, 0, 0.4);
    }

    close(fade = 0.35) {
      this.playingGroove = false;
      this._stopScheduler();
      if (!this.ctx || !this.out) return;
      const t = this.now();
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setTargetAtTime(0, t, Math.max(0.03, fade / 3));
    }

    // ---- 响亮 4 层机械打字音（sfxBus，不进混响、不量化、立即响应） ----

    _clickBurst(when, pan, gainVal) {
      const ctx = this.ctx;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(3000 * jitter(0.08), when);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(5200 * jitter(0.08), when);
      bp.Q.setValueAtTime(1.5, when);
      const g = this._sendSfx(when, pan);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gainVal, when + 0.0005);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.004);
      n.connect(hp);
      hp.connect(bp);
      bp.connect(g);
      n.start(when, Math.random() * 0.8, 0.01);
    }

    _clickBody(when, pan, space, scale = 1.0) {
      const ctx = this.ctx;
      const gScale = scale * jitter(0.15);

      // 1. 咔嗒瞬态
      this._clickBurst(when, pan, 0.55 * gScale);

      // 2. 塑料 "嗒" 音体
      const fBody = rand(1150, 1500) * jitter(0.08);
      const oBody = ctx.createOscillator();
      oBody.type = "sine";
      oBody.frequency.setValueAtTime(fBody, when);
      oBody.frequency.exponentialRampToValueAtTime(fBody * 0.7, when + 0.025);
      const gb = this._sendSfx(when, pan);
      gb.gain.setValueAtTime(0.0001, when);
      gb.gain.linearRampToValueAtTime(0.38 * gScale, when + 0.001);
      gb.gain.exponentialRampToValueAtTime(0.0001, when + 0.025);
      oBody.connect(gb);
      oBody.start(when);
      oBody.stop(when + 0.03);

      // 3. 触底低频敲击声（空格键更深沉并带沙沙声）
      const oThock = ctx.createOscillator();
      oThock.type = "sine";
      const thStart = (space ? 120 : 230) * jitter(0.08);
      const thEnd = (space ? 80 : 140) * jitter(0.08);
      const thDur = space ? 0.09 : 0.04;
      oThock.frequency.setValueAtTime(thStart, when);
      oThock.frequency.exponentialRampToValueAtTime(thEnd, when + thDur);
      const gt = this._sendSfx(when, pan);
      gt.gain.setValueAtTime(0.0001, when);
      gt.gain.linearRampToValueAtTime((space ? 0.4 : 0.3) * gScale, when + 0.001);
      gt.gain.exponentialRampToValueAtTime(0.0001, when + thDur);
      oThock.connect(gt);
      oThock.start(when);
      oThock.stop(when + thDur + 0.01);

      if (space) {
        const ns = ctx.createBufferSource();
        ns.buffer = this.noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(900 * jitter(0.08), when);
        const gs = this._sendSfx(when, pan);
        gs.gain.setValueAtTime(0.12 * gScale, when);
        gs.gain.exponentialRampToValueAtTime(0.0001, when + 0.03);
        ns.connect(bp);
        bp.connect(gs);
        ns.start(when, Math.random() * 0.8, 0.035);
      }

      // 4. 按键回弹轻咔嗒
      this._clickBurst(when + rand(0.018, 0.03), pan, 0.18 * gScale);
    }

    key(x, vw, id, n = 1, space = 0) {
      if (!this.readyTyping()) return;
      const now = this.now();
      if (now - (this.lastKey.get(id) ?? -1) < 0.024) return;
      this.keyTimes = this.keyTimes.filter((t) => now - t < 1);
      if (this.keyTimes.length >= 24) return;
      this.lastKey.set(id, now);

      const pan = this._pan(x, vw);
      let at = now + 0.002;
      const burst = Math.min(3, Math.max(1, n | 0));
      for (let k = 0; k < burst && this.keyTimes.length < 24; k++) {
        this.keyTimes.push(now);
        const drop = 1 / (1 + 0.04 * this.keyTimes.length);
        this._clickBody(at, pan, !!space && k === 0, drop);
        at += rand(0.018, 0.032);
      }
    }

    press(x, vw) {
      if (!this.readyTyping()) return;
      const now = this.now();
      this.pressTimes = this.pressTimes.filter((t) => now - t < 1);
      if (this.pressTimes.length >= 40) return;
      this.pressTimes.push(now);

      const pan = this._pan(x, vw);
      const t = now + 0.002;
      this._clickBurst(t, pan, 0.5);

      const o = this.ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(1800 * jitter(0.06), t);
      o.frequency.exponentialRampToValueAtTime(1100, t + 0.02);
      const g = this._sendSfx(t, pan);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.001);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.025);

      this._clickBurst(t + 0.07, pan, 0.22);
    }

    grow(step, x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now() + 0.002;
      const f = 1200 * Math.pow(2, (step / 12) * 2);
      const o = this.ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t);
      const g = this._sendSfx(t, this._pan(x, vw));
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.001);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.02);
    }
  }

  globalThis.LiquidGlassGroove = LiquidGlassGroove;
})();
