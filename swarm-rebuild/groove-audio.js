/*
 * Liquid Glass Cursors v4.2.0 — 共享双通道音频引擎
 * 106 BPM Neo-Soul / Apple 发布会质感暖电钢律动配乐 + 原项目纯过滤白噪声放大版机械打字音效
 */
(() => {
  "use strict";
  if (globalThis.LiquidGlassGroove) return;

  const PENTA = [0, 2, 4, 7, 9]; // C D E G A
  const BASE_C4 = 60;
  const CHORDS = [
    { root: 36, notes: [60, 64, 67, 71, 74] }, // Cmaj9
    { root: 45, notes: [57, 60, 64, 67, 71] }, // Am9
    { root: 41, notes: [53, 60, 64, 67, 69] }, // Fmaj9
    { root: 43, notes: [55, 59, 62, 64, 69] }, // G6/9
  ];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rand = (a, b) => a + Math.random() * (b - a);

  class LiquidGlassGroove {
    constructor({ musicOn = true, typingOn = true, ctx = null } = {}) {
      this.musicOn = !!musicOn;
      this.typingOn = !!typingOn;
      this.ctx = ctx || null;
      this.bpm = 106;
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
      sfxBus.gain.value = this.typingOn ? 1.35 : 0;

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
        this._ramp(this.sfxBus, this.typingOn, 1.35);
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
      this._ramp(this.sfxBus, this.typingOn, 1.35);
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
      return this.grooveBase + pair * (2 * s16) + (within === 1 ? 0.55 * 2 * s16 : 0);
    }

    _grid(div = 4) {
      const s16 = this._stepDur();
      const now = this.now() + 0.015;
      const k = Math.max(0, Math.ceil((now - this.grooveBase) / s16));
      const when = div === 4 ? this._stepTime(k) : this.grooveBase + Math.ceil((now - this.grooveBase) / (s16 * 2)) * (s16 * 2);
      return { when, slot: `${div}:${k}` };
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

    // ---- 106 BPM 温润 Neo-Soul / Apple 发布会律动声部 ----

    _softKick(when) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(95, when);
      osc.frequency.exponentialRampToValueAtTime(44, when + 0.06);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.62, when + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.28);

      osc.connect(g);
      g.connect(this.drumBus);
      osc.start(when);
      osc.stop(when + 0.3);

      // 轻柔呼吸侧链泵感（仅作用于 bedBus，不影响鼓与贝斯）
      if (this.bedBus) {
        this.bedBus.gain.setValueAtTime(0.52, when);
        this.bedBus.gain.setTargetAtTime(1.0, when + 0.004, 0.085);
      }
    }

    _rimSnap(when) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0.08, 0.22, this.drumBus);

      // 温暖木质边击主体 (bandpass 950Hz)
      const n1 = ctx.createBufferSource();
      n1.buffer = this.noiseBuf;
      const bp1 = ctx.createBiquadFilter();
      bp1.type = "bandpass";
      bp1.frequency.setValueAtTime(950, when);
      bp1.Q.setValueAtTime(2.6, when);
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, when);
      g1.gain.linearRampToValueAtTime(0.22, when + 0.0015);
      g1.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
      n1.connect(bp1);
      bp1.connect(g1);
      g1.connect(g);
      n1.start(when, Math.random() * 0.6, 0.075);

      // 极短轻脆响指瞬态 (2600Hz)
      const n2 = ctx.createBufferSource();
      n2.buffer = this.noiseBuf;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = "bandpass";
      bp2.frequency.setValueAtTime(2600, when);
      bp2.Q.setValueAtTime(3.2, when);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, when);
      g2.gain.linearRampToValueAtTime(0.11, when + 0.0008);
      g2.gain.exponentialRampToValueAtTime(0.0001, when + 0.014);
      n2.connect(bp2);
      bp2.connect(g2);
      g2.connect(g);
      n2.start(when, Math.random() * 0.6, 0.025);
    }

    _shakerHat(when, gain, dur, pan = 0.18) {
      const ctx = this.ctx;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(8500, when);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(10500, when);
      bp.Q.setValueAtTime(0.9, when);

      const g = this._sendMusic(when, pan, 0.08, this.drumBus);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      n.connect(hp);
      hp.connect(bp);
      bp.connect(g);
      n.start(when, Math.random() * 0.7, dur + 0.02);
    }

    _warmBass(midi, when) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(420, when);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.28, when + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.26);
      lp.connect(g);
      g.connect(this.drumBus);

      const s = ctx.createOscillator();
      s.type = "sine";
      s.frequency.setValueAtTime(f, when);
      s.connect(lp);
      s.start(when);
      s.stop(when + 0.28);

      const t = ctx.createOscillator();
      t.type = "triangle";
      t.frequency.setValueAtTime(f, when);
      const tg = ctx.createGain();
      tg.gain.value = 0.25;
      t.connect(tg);
      tg.connect(lp);
      t.start(when);
      t.stop(when + 0.28);
    }

    _rhodesPad(notes, when, dur, gainVal = 0.065) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0, 0.26, this.bedBus);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1100, when);
      lp.connect(g);

      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gainVal, when + Math.min(0.06, dur * 0.2));
      g.gain.setValueAtTime(gainVal * 0.85, when + Math.max(0.08, dur - 0.14));
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      for (const midi of notes) {
        const f = mtof(midi);
        const o1 = ctx.createOscillator();
        o1.type = "sine";
        o1.frequency.setValueAtTime(f, when);
        o1.connect(lp);
        o1.start(when);
        o1.stop(when + dur + 0.03);

        const o2 = ctx.createOscillator();
        o2.type = "sine";
        o2.frequency.setValueAtTime(f * 2, when);
        const g2 = ctx.createGain();
        g2.gain.value = 0.18;
        o2.connect(g2);
        g2.connect(lp);
        o2.start(when);
        o2.stop(when + dur + 0.03);
      }
    }

    _rhodesStab(notes, when) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, -0.08, 0.28, this.bedBus);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1600, when);
      lp.connect(g);

      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.055, when + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.28);

      for (const midi of notes) {
        const f = mtof(midi);
        const o1 = ctx.createOscillator();
        o1.type = "sine";
        o1.frequency.setValueAtTime(f, when);
        o1.connect(lp);
        o1.start(when);
        o1.stop(when + 0.3);

        const o2 = ctx.createOscillator();
        o2.type = "sine";
        o2.frequency.setValueAtTime(f * 2, when);
        const g2 = ctx.createGain();
        g2.gain.value = 0.2;
        o2.connect(g2);
        g2.connect(lp);
        o2.start(when);
        o2.stop(when + 0.3);
      }
    }

    // 暖木琴 / 毡槌玻璃琴音色（纯正弦 + 柔和 2 次谐波 + 极轻毡槌瞬态，零金属刺耳感）
    _feltGlassKey(midi, when, gain, dur, pan, send = 0.38) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const g = this._sendMusic(when, pan, send, this.bedBus);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(Math.min(4800, f * 3.4), when);
      lp.connect(g);

      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      const o1 = ctx.createOscillator();
      o1.type = "sine";
      o1.frequency.setValueAtTime(f, when);
      o1.connect(lp);
      o1.start(when);
      o1.stop(when + dur + 0.03);

      const o2 = ctx.createOscillator();
      o2.type = "sine";
      o2.frequency.setValueAtTime(f * 2, when);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.25, when);
      g2.gain.exponentialRampToValueAtTime(0.01, when + dur * 0.45);
      o2.connect(g2);
      g2.connect(lp);
      o2.start(when);
      o2.stop(when + dur + 0.03);

      // 极轻毡槌敲击瞬态
      const nh = ctx.createBufferSource();
      nh.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(Math.min(2800, f * 2 + 400), when);
      bp.Q.setValueAtTime(1.4, when);
      const gh = ctx.createGain();
      gh.gain.setValueAtTime(0.0001, when);
      gh.gain.linearRampToValueAtTime(0.12, when + 0.001);
      gh.gain.exponentialRampToValueAtTime(0.0001, when + 0.022);
      nh.connect(bp);
      bp.connect(gh);
      gh.connect(g);
      nh.start(when, Math.random() * 0.6, 0.03);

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
          this._softKick(when);
        }
        if (stepInBar === 4 || stepInBar === 12) {
          this._rimSnap(when);
        }
        if (stepInBar % 4 === 2) {
          if (bar % 2 === 1 && stepInBar === 14) {
            this._shakerHat(when, 0.055, 0.16, 0.22);
          } else {
            this._shakerHat(when, 0.085, 0.028, 0.16);
          }
        } else if (stepInBar % 2 === 1) {
          this._shakerHat(when, 0.028, 0.024, -0.14);
        }

        if (stepInBar === 0 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
          const jump = bar % 2 === 1 && stepInBar === 14 ? 12 : 0;
          this._warmBass(chord.root + jump, when);
        }

        if (stepInBar === 0) {
          this._rhodesPad(chord.notes, when, barDur, 0.065);
        }
        if (stepInBar === 6 || stepInBar === 14) {
          this._rhodesStab(chord.notes.slice(0, 4), when);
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
      bp.Q.setValueAtTime(1.0, t);
      bp.frequency.setValueAtTime(280, t);
      bp.frequency.exponentialRampToValueAtTime(1800, t + 1.8);

      const g = this._sendMusic(t, 0, 0.35, this.bedBus);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 1.0);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);

      src.connect(bp);
      bp.connect(g);
      src.start(t);
      src.stop(t + 1.95);

      this._rhodesPad(CHORDS[0].notes, t + 0.1, 1.85, 0.07);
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
        this._feltGlassKey(m, now + 0.02 + i * s16, 0.085, 0.9, -0.3 + i * 0.15, 0.38);
      });

      this.scheduleUntil(this.now() + 2.0);
      this._startScheduler();
    }

    place(kind, x, y, w, h, vw, vh, fs = 0) {
      if (kind === "text" || kind === "edit" || kind === "line") {
        if (this.readyTyping()) this._clack(this.now() + 0.003, this._pan(x, vw), false, 0.65);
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
      const dur = clamp(0.75 + area * 2.2, 0.75, 1.5);
      const gain = clamp(0.08 + area * 0.12, 0.08, 0.115);
      this._feltGlassKey(midi, slot.when, gain, dur, this._pan(x, vw), 0.38);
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
      const chord = [60, 64, 67, 71, 74, 76]; // Cmaj9
      chord.forEach((m, i) => {
        this._feltGlassKey(m, barTime + i * 0.04, 0.095, 2.4, -0.45 + (i / 5) * 0.9, 0.42);
      });
      this._rhodesPad(CHORDS[0].notes, barTime, 4.0, 0.07);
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
      bp.frequency.setValueAtTime(2400, t);
      bp.frequency.exponentialRampToValueAtTime(200, t + 0.95);

      const g = this._sendMusic(t, 0, 0.3, this.bedBus);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);

      src.connect(bp);
      bp.connect(g);
      src.start(t);
      src.stop(t + 1.05);

      this._feltGlassKey(48, t + 0.05, 0.11, 2.0, 0, 0.4);
    }

    close(fade = 0.35) {
      this.playingGroove = false;
      this._stopScheduler();
      if (!this.ctx || !this.out) return;
      const t = this.now();
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setTargetAtTime(0, t, Math.max(0.03, fade / 3));
    }

    // ---- 原项目纯过滤白噪声放大版机械打字/交互音效（sfxBus 1.35，不进混响、不量化） ----

    _tick(when, pan, freq, q, vel, len) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(freq, when);
      bp.Q.setValueAtTime(q, when);
      const g = this._sendSfx(when, pan);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(vel, when + 0.0008);
      g.gain.exponentialRampToValueAtTime(0.0004, when + len);
      src.connect(bp);
      bp.connect(g);
      src.start(when, Math.random() * 1.1);
      src.stop(when + len + 0.02);
    }

    _clack(when, pan, space, vel = 1) {
      // 上层清脆机械轴心声（~1.8x 原音量）+ 下层轴体低频“笃”声
      this._tick(when, pan, rand(3600, 5600), 2.2, rand(0.36, 0.54) * vel, rand(0.007, 0.012));
      this._tick(
        when + rand(0.001, 0.005),
        pan,
        space ? rand(380, 560) : rand(850, 1500),
        1.6,
        (space ? 0.46 : rand(0.24, 0.36)) * vel,
        space ? 0.068 : rand(0.026, 0.044)
      );
    }

    key(x, vw, id, n = 1, space = 0) {
      if (!this.readyTyping()) return;
      const now = this.now();
      if (now - (this.lastKey.get(id) ?? -1) < 0.024) return;
      this.keyTimes = this.keyTimes.filter((t) => now - t < 1);
      if (this.keyTimes.length >= 40) return;
      this.lastKey.set(id, now);

      const pan = this._pan(x, vw);
      let at = now + 0.003;
      const burst = Math.min(3, Math.max(1, n | 0));
      for (let k = 0; k < burst && this.keyTimes.length < 40; k++) {
        this.keyTimes.push(now);
        const drop = 1 / Math.sqrt(1 + 0.08 * this.keyTimes.length);
        this._clack(at, pan, !!space && k === 0, rand(0.85, 1.05) * drop);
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
      const t = now + 0.003;
      this._tick(t, pan, rand(2100, 2700), 4, 0.52, 0.012);
      this._tick(t + 0.002, pan, rand(650, 850), 2, 0.28, 0.022);
      this._tick(t + rand(0.055, 0.075), pan, rand(2900, 3400), 4, 0.25, 0.008);
    }

    grow(step, x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now() + 0.003;
      this._tick(t, this._pan(x, vw), 2400 + step * 260, 5, 0.24, 0.011);
    }

    snap(x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now() + 0.003;
      const pan = this._pan(x, vw);
      this._tick(t, pan, 4800, 3, 0.56, 0.013);
      this._tick(t + 0.002, pan, 1200, 2, 0.34, 0.032);
    }
  }

  globalThis.LiquidGlassGroove = LiquidGlassGroove;
})();
