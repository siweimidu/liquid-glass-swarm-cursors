/*
 * Liquid Glass Cursors v4.3.0 — 共享双通道音频引擎
 * 128 BPM Apple 动效宣传片质感极简清脆拨弦/毡槌钢琴律动配乐 + 节拍重音高速原版机械打字音效
 */
(() => {
  "use strict";
  if (globalThis.LiquidGlassGroove) return;

  // E 大调五声音阶 (E F# G# B C#) 与 Eadd9 -> C#m7 -> Aadd9 -> B6 进行
  const PENTA = [0, 2, 4, 7, 9];
  const BASE_E4 = 64;
  const CHORDS = [
    { root: 40, notes: [64, 66, 68, 71, 76, 71] }, // Eadd9 (E4 F#4 G#4 B4 E5 B4)
    { root: 37, notes: [61, 64, 68, 71, 73, 68] }, // C#m7  (C#4 E4 G#4 B4 C#5 G#4)
    { root: 33, notes: [64, 69, 71, 73, 76, 71] }, // Aadd9 (E4 A4 B4 C#5 E5 B4)
    { root: 35, notes: [63, 66, 68, 71, 75, 68] }, // B6    (D#4 F#4 G#4 B4 D#5 G#4)
  ];
  const PLUCK_STEPS = [0, 3, 6, 8, 10, 14];
  const PLUCK_ACCENTS = [1.0, 0.65, 0.85, 0.72, 0.92, 0.78];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rand = (a, b) => a + Math.random() * (b - a);

  class LiquidGlassGroove {
    constructor({ musicOn = true, typingOn = true, ctx = null } = {}) {
      this.musicOn = !!musicOn;
      this.typingOn = !!typingOn;
      this.ctx = ctx || null;
      this.bpm = 128;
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
      musicBus.gain.value = this.musicOn ? 1.35 : 0;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.typingOn ? 1.45 : 0;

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
      verb.buffer = this._impulse(1.8, 2.8);
      const wet = ctx.createGain();
      wet.gain.value = 0.22;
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
      this.mediaDest = null;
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
        this._ramp(this.musicBus, this.musicOn, 1.35);
        this._ramp(this.sfxBus, this.typingOn, 1.45);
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

    getMediaStream() {
      if (!this.ctx || !this.out || typeof this.ctx.createMediaStreamDestination !== "function") return null;
      if (!this.mediaDest) {
        this.mediaDest = this.ctx.createMediaStreamDestination();
        this.out.connect(this.mediaDest);
      }
      return this.mediaDest.stream;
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
          d[i] = lp * Math.pow(1 - k, decay) * (i < sr * 0.01 ? i / (sr * 0.01) : 1);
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
      this._ramp(this.musicBus, this.musicOn, 1.35);
      if (this.musicOn) this.resume();
    }

    setTyping(on) {
      this.typingOn = !!on;
      this._ramp(this.sfxBus, this.typingOn, 1.45);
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
      return this.grooveBase + step * this._stepDur();
    }

    _grid(div = 4) {
      const s16 = this._stepDur();
      const now = this.now() + 0.012;
      const unit = div === 4 ? s16 : s16 * 2;
      const k = Math.max(0, Math.ceil((now - this.grooveBase) / unit));
      return { when: this.grooveBase + k * unit, slot: `${div}:${k}` };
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

    // ---- 128 BPM 清脆极简拨弦 / 毡槌钢琴声部 ----

    _tightKick(when, amp = 0.72) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(110, when);
      osc.frequency.exponentialRampToValueAtTime(52, when + 0.045);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(amp, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.09);

      osc.connect(g);
      g.connect(this.drumBus);
      osc.start(when);
      osc.stop(when + 0.11);
    }

    _woodSnap(when) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0.06, 0.16, this.drumBus);

      const n1 = ctx.createBufferSource();
      n1.buffer = this.noiseBuf;
      const bp1 = ctx.createBiquadFilter();
      bp1.type = "bandpass";
      bp1.frequency.setValueAtTime(1400, when);
      bp1.Q.setValueAtTime(3.0, when);
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, when);
      g1.gain.linearRampToValueAtTime(0.24, when + 0.001);
      g1.gain.exponentialRampToValueAtTime(0.0001, when + 0.032);
      n1.connect(bp1);
      bp1.connect(g1);
      g1.connect(g);
      n1.start(when, Math.random() * 0.7, 0.04);

      const n2 = ctx.createBufferSource();
      n2.buffer = this.noiseBuf;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = "bandpass";
      bp2.frequency.setValueAtTime(3200, when);
      bp2.Q.setValueAtTime(2.6, when);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, when);
      g2.gain.linearRampToValueAtTime(0.16, when + 0.0008);
      g2.gain.exponentialRampToValueAtTime(0.0001, when + 0.018);
      n2.connect(bp2);
      bp2.connect(g2);
      g2.connect(g);
      n2.start(when, Math.random() * 0.7, 0.025);
    }

    _pluckBass(midi, when, accent = 1) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(480, when);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.45 * accent, when + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.17);
      lp.connect(g);
      g.connect(this.drumBus);

      const s = ctx.createOscillator();
      s.type = "sine";
      s.frequency.setValueAtTime(f, when);
      s.connect(lp);
      s.start(when);
      s.stop(when + 0.17);

      const t = ctx.createOscillator();
      t.type = "triangle";
      t.frequency.setValueAtTime(f, when);
      const tg = ctx.createGain();
      tg.gain.value = 0.25;
      t.connect(tg);
      tg.connect(lp);
      t.start(when);
      t.stop(when + 0.17);
    }

    _feltPluck(midi, when, gain, dur = 0.28, pan = 0, send = 0.22) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const g = this._sendMusic(when, pan, send, this.bedBus);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(Math.min(5200, f * 3.8), when);
      lp.frequency.exponentialRampToValueAtTime(Math.max(700, f * 1.4), when + dur * 0.85);
      lp.connect(g);

      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      // 纯正弦 + 柔和 2/3 次泛音快速衰减，绝无锯齿波刺耳声
      const partials = [
        [1, 1.0, 1.0],
        [2, 0.3, 0.5],
        [3, 0.1, 0.28],
      ];
      for (const [r, a, k] of partials) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(f * r, when);
        const og = ctx.createGain();
        og.gain.setValueAtTime(a, when);
        og.gain.exponentialRampToValueAtTime(0.001, when + dur * k);
        o.connect(og);
        og.connect(lp);
        o.start(when);
        o.stop(when + dur + 0.02);
      }

      // 极轻木质拨片 / 毡槌瞬态
      const np = ctx.createBufferSource();
      np.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(Math.min(3400, f * 2.4 + 500), when);
      bp.Q.setValueAtTime(1.8, when);
      const gp = ctx.createGain();
      gp.gain.setValueAtTime(0.0001, when);
      gp.gain.linearRampToValueAtTime(0.11, when + 0.001);
      gp.gain.exponentialRampToValueAtTime(0.0001, when + 0.016);
      np.connect(bp);
      bp.connect(gp);
      gp.connect(g);
      np.start(when, Math.random() * 0.6, 0.025);

      this.ends.push(when + dur);
    }

    scheduleUntil(untilTime) {
      if (!this.playingGroove || !this.readyMusic()) return;
      const maxHorizon = Math.max(untilTime, this.now());

      while (this._stepTime(this.nextStep) <= maxHorizon) {
        const step = this.nextStep++;
        const when = this._stepTime(step);
        if (when < this.now() - 0.05) continue;

        const bar = Math.floor(step / 16);
        const stepInBar = step % 16;
        const chord = CHORDS[bar % CHORDS.length];

        // 紧实短促底鼓：正拍强、切分鬼音轻
        if (stepInBar === 0 || stepInBar === 8) {
          this._tightKick(when, 0.88);
        } else if (stepInBar === 6 || stepInBar === 14) {
          this._tightKick(when, 0.45);
        }

        // 干脆木质响指：第 2、4 拍
        if (stepInBar === 4 || stepInBar === 12) {
          this._woodSnap(when);
        }

        // 短促拨弦贝斯
        if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
          const jump = bar % 2 === 1 && stepInBar === 14 ? 12 : 0;
          const acc = stepInBar === 0 ? 1.0 : 0.78;
          this._pluckBass(chord.root + jump, when, acc);
        }

        // 切分清脆毡槌拨弦音型（零持续 Pad 闷响）
        const pIdx = PLUCK_STEPS.indexOf(stepInBar);
        if (pIdx !== -1) {
          const note = chord.notes[pIdx % chord.notes.length];
          const acc = PLUCK_ACCENTS[pIdx];
          const dur = pIdx === 0 ? 0.44 : pIdx === 4 ? 0.36 : 0.26;
          const pan = -0.22 + (pIdx / 5) * 0.44;
          this._feltPluck(note, when, 0.22 * acc, dur, pan, 0.22);
          if (stepInBar === 0) {
            // 每小节首拍加轻柔上五度/大三度双音点亮质感
            this._feltPluck(chord.notes[2], when, 0.13, 0.38, -pan * 0.6, 0.22);
          }
        }
      }
    }

    _startScheduler() {
      this._stopScheduler();
      if (this.clockOverride != null) return;
      this._schedTimer = setInterval(() => {
        if (!this.playingGroove) return;
        this.scheduleUntil(this.now() + 2.0);
      }, 160);
    }

    _stopScheduler() {
      if (this._schedTimer != null) {
        clearInterval(this._schedTimer);
        this._schedTimer = null;
      }
    }

    intro() {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.02;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.setValueAtTime(1.1, t);
      bp.frequency.setValueAtTime(340, t);
      bp.frequency.exponentialRampToValueAtTime(2400, t + 1.2);

      const g = this._sendMusic(t, 0, 0.25, this.bedBus);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.08, t + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);

      src.connect(bp);
      bp.connect(g);
      src.start(t);
      src.stop(t + 1.4);

      const s16 = this._stepDur();
      [64, 68, 71, 76].forEach((m, i) => {
        this._feltPluck(m, t + 0.08 + i * s16, 0.13, 0.65, -0.35 + i * 0.22, 0.26);
      });
    }

    start() {
      if (!this.readyMusic()) return;
      const beat = 60 / this.bpm;
      const now = this.now();
      const aligned = now + beat - ((now - this.t0) % beat + beat) % beat;
      this.grooveBase = Math.max(now + 0.015, aligned);
      this.nextStep = 0;
      this.playingGroove = true;

      const s16 = this._stepDur();
      [64, 66, 68, 71, 76].forEach((m, i) => {
        this._feltPluck(m, now + 0.015 + i * s16, 0.125, 0.45, -0.3 + i * 0.15, 0.24);
      });

      this.scheduleUntil(this.now() + 2.0);
      this._startScheduler();
    }

    place(kind, x, y, w, h, vw, vh, fs = 0) {
      if (kind === "text" || kind === "edit" || kind === "line") return;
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
      const midi = BASE_E4 + oct * 12 + PENTA[deg];
      const dur = clamp(0.5 + area * 1.4, 0.5, 1.0);
      const gain = clamp(0.085 + area * 0.09, 0.085, 0.13);
      this._feltPluck(midi, slot.when, gain, dur, this._pan(x, vw), 0.24);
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
      [52, 59, 64, 66, 68, 71, 76].forEach((m, i) => {
        this._feltPluck(m, barTime + i * 0.04, 0.145, 1.5, -0.45 + (i / 6) * 0.9, 0.3);
      });
    }

    release() {
      this.playingGroove = false;
      this._stopScheduler();
      if (!this.readyMusic()) return;
      const t = this.now() + 0.01;
      [76, 71, 68, 64].forEach((m, i) => {
        this._feltPluck(m, t + i * 0.06, 0.11, 0.85, 0.25 - i * 0.16, 0.25);
      });
    }

    close(fade = 0.35) {
      this.playingGroove = false;
      this._stopScheduler();
      if (!this.ctx || !this.out) return;
      const t = this.now();
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setTargetAtTime(0, t, Math.max(0.03, fade / 3));
    }

    // ---- 128 BPM 节拍重音 + 高速连打上游原版机械打字音效（sfxBus 1.45，不进混响） ----

    _tick(when, pan, freq, q, vel, len) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(freq, when);
      bp.Q.setValueAtTime(q, when);
      const g = this._sendSfx(when, pan);
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(vel, when + 0.0008);
      g.gain.exponentialRampToValueAtTime(0.0004, when + len);
      src.connect(bp);
      bp.connect(g);
      src.start(when, Math.random() * 1.2);
      src.stop(when + len + 0.02);
      src.onended = () => g.disconnect();
    }

    _clack(when, pan, space, vel = 1) {
      this._tick(when, pan, rand(3600, 5600), 2.2, rand(0.2, 0.3) * vel, rand(0.006, 0.011));
      this._tick(
        when + rand(0.001, 0.005),
        pan,
        space ? rand(380, 560) : rand(850, 1500),
        1.6,
        (space ? 0.26 : rand(0.13, 0.2)) * vel,
        space ? 0.065 : rand(0.025, 0.042)
      );
    }

    _beatAccent(t) {
      const eighth = 60 / this.bpm / 2;
      const rel = ((t - this.grooveBase) % eighth + eighth) % eighth;
      const dist = Math.min(rel, eighth - rel);
      return dist < 0.065 ? 1.24 : 0.82;
    }

    key(x, vw, id, n = 1, space = 0) {
      if (!this.readyTyping()) return;
      const t = this.now();
      if (t - (this.lastKey.get(id) ?? -1) < 0.014) return;
      this.keyTimes = this.keyTimes.filter((k) => t - k < 1);
      if (this.keyTimes.length > 120) return;
      this.lastKey.set(id, t);

      const pan = this._pan(x, vw);
      let at = t + 0.003;
      const count = Math.min(4, Math.max(1, n | 0));
      for (let k = 0; k < count && this.keyTimes.length <= 120; k++) {
        this.keyTimes.push(t);
        const accent = this._beatAccent(at);
        this._clack(at, pan, !!space && k === 0, rand(0.8, 1.0) * accent);
        at += rand(0.011, 0.02);
      }
    }

    press(x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now();
      this.pressTimes = this.pressTimes.filter((k) => t - k < 1);
      if (this.pressTimes.length > 40) return;
      this.pressTimes.push(t);

      const pan = this._pan(x, vw);
      this._tick(t + 0.004, pan, rand(2100, 2700), 4, 0.32, 0.012);
      this._tick(t + 0.005, pan, rand(650, 850), 2, 0.16, 0.022);
      this._tick(t + rand(0.055, 0.075), pan, rand(2900, 3400), 4, 0.15, 0.008);
    }

    grow(step, x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now() + 0.004;
      this._tick(t, this._pan(x, vw), 2400 + step * 260, 5, 0.12, 0.01);
    }

    snap(x, vw) {
      if (!this.readyTyping()) return;
      const t = this.now() + 0.004;
      const pan = this._pan(x, vw);
      this._tick(t, pan, 4800, 3, 0.36, 0.012);
      this._tick(t + 0.002, pan, 1200, 2, 0.2, 0.03);
    }
  }

  globalThis.LiquidGlassGroove = LiquidGlassGroove;
})();
