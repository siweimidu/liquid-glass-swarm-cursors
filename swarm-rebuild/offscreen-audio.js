/*
 * Chrome MV3 Offscreen 独立双通道音频引擎
 * 运行在扩展自身源上下文（chrome-extension://.../offscreen.html），100% 绕过任意第三方网页的
 * Autoplay 策略与严苛 CSP 限制，确保点击扩展图标后立即响起背景音乐与机械打字音效。
 */
(() => {
  "use strict";

  const PENTA = [0, 2, 4, 7, 9];
  const E2 = 40;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  class OffscreenSound {
    constructor() {
      this.musicOn = true;
      this.typingOn = true;
      this.ctx = null;
      this.bpm = 104;
      this.slots = new Map();
      this.lastKey = new Map();
      this.keyTimes = [];
      this.pressTimes = [];
      this.ends = [];
      this.activePort = null;
    }

    init() {
      if (this.ctx) {
        this.resume();
        return true;
      }
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new Ctx({ latencyHint: "interactive" });
      } catch (_) {
        return false;
      }
      const ctx = this.ctx;
      const out = ctx.createGain();
      out.gain.value = 1;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 14;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.3;

      const musicBus = ctx.createGain();
      musicBus.gain.value = this.musicOn ? 0.9 : 0;
      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.typingOn ? 0.9 : 0;

      musicBus.connect(comp);
      sfxBus.connect(comp);
      comp.connect(out);
      out.connect(ctx.destination);

      const verb = ctx.createConvolver();
      verb.buffer = this.impulse(3.2, 2.4);
      const wet = ctx.createGain();
      wet.gain.value = 0.5;
      verb.connect(wet);
      wet.connect(musicBus);

      this.out = out;
      this.musicBus = musicBus;
      this.sfxBus = sfxBus;
      this.verb = verb;
      this.noiseBuf = this.noise(1.5);
      this.t0 = ctx.currentTime;
      this.resume();
      return true;
    }

    resetSession(cfg) {
      if (typeof cfg?.musicOn === "boolean") this.musicOn = cfg.musicOn;
      if (typeof cfg?.typingOn === "boolean") this.typingOn = cfg.typingOn;
      this.init();
      this.slots.clear();
      this.lastKey.clear();
      this.keyTimes.length = 0;
      this.pressTimes.length = 0;
      this.ends.length = 0;
      if (this.out && this.ctx) {
        const t = this.ctx.currentTime;
        this.out.gain.cancelScheduledValues(t);
        this.out.gain.setValueAtTime(1, t);
      }
      this._ramp(this.musicBus, this.musicOn);
      this._ramp(this.sfxBus, this.typingOn);
      this.resume();
    }

    resume() {
      if (this.ctx && this.ctx.state === "suspended" && this.ctx.resume) {
        this.ctx.resume().catch(() => {});
      }
    }

    get blocked() {
      return !!this.ctx && this.ctx.state !== "running";
    }

    now() {
      return this.ctx ? this.ctx.currentTime : 0;
    }

    impulse(secs, decay) {
      const sr = this.ctx.sampleRate;
      const n = Math.floor(sr * secs);
      const b = this.ctx.createBuffer(2, n, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < n; i++) {
          const k = i / n;
          const a = 0.55 - 0.4 * k;
          lp += a * (Math.random() * 2 - 1 - lp);
          d[i] = lp * Math.pow(1 - k, decay) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
        }
      }
      return b;
    }

    noise(secs) {
      const sr = this.ctx.sampleRate;
      const b = this.ctx.createBuffer(1, Math.floor(sr * secs), sr);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return b;
    }

    _ramp(node, on) {
      if (!this.ctx || !node) return;
      const t = this.ctx.currentTime;
      node.gain.cancelScheduledValues(t);
      node.gain.setTargetAtTime(on ? 0.9 : 0, t, 0.035);
    }

    setMusic(on) {
      this.musicOn = !!on;
      this._ramp(this.musicBus, this.musicOn);
      if (this.musicOn) this.resume();
    }

    setTyping(on) {
      this.typingOn = !!on;
      this._ramp(this.sfxBus, this.typingOn);
      if (this.typingOn) this.resume();
    }

    readyMusic() {
      return this.ctx && this.musicOn && this.ctx.state === "running";
    }

    readyTyping() {
      return this.ctx && this.typingOn && this.ctx.state === "running";
    }

    grid(div = 4) {
      const step = 60 / this.bpm / div;
      const now = this.now() + 0.015;
      const k = Math.ceil((now - this.t0) / step);
      return { when: this.t0 + k * step, slot: `${div}:${k}` };
    }

    pan(x, vw) {
      return clamp((x / Math.max(1, vw)) * 1.6 - 0.8, -0.8, 0.8);
    }

    bus(when, pan, send, channel = "music") {
      const g = this.ctx.createGain();
      const p = this.ctx.createStereoPanner();
      p.pan.setValueAtTime(pan, when);
      g.connect(p);
      p.connect(channel === "sfx" ? this.sfxBus : this.musicBus);
      if (send > 0 && channel !== "sfx") {
        const s = this.ctx.createGain();
        s.gain.setValueAtTime(send, when);
        p.connect(s);
        s.connect(this.verb);
      }
      return g;
    }

    piano(freq, gain, dur, when, pan, send = 0.28) {
      const cutoff = 1100 + freq * 3;
      const g = this.bus(when, pan, send, "music");
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(cutoff * 2.4, when);
      lp.frequency.exponentialRampToValueAtTime(Math.max(400, cutoff * 0.55), when + dur * 0.85);
      lp.connect(g);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.009);
      g.gain.exponentialRampToValueAtTime(gain * 0.3, when + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      const partials = [
        [1, 1, 1],
        [2, 0.3, 0.55],
        [3, 0.09, 0.32],
      ];
      for (const [n, a, k] of partials) {
        const o = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        o.type = "triangle";
        o.frequency.setValueAtTime(freq * n, when);
        og.gain.setValueAtTime(a, when);
        og.gain.exponentialRampToValueAtTime(0.001, when + dur * k);
        o.connect(og);
        og.connect(lp);
        o.start(when);
        o.stop(when + dur + 0.03);
      }
      this.ends.push(when + dur);
    }

    pad(freq, gain, dur, when, pan) {
      const g = this.bus(when, pan, 0.45, "music");
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(Math.max(480, freq * 2.2), when);
      lp.connect(g);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + Math.min(0.6, dur * 0.3));
      g.gain.linearRampToValueAtTime(0.0001, when + dur);
      for (const d of [-4, 4]) {
        const o = this.ctx.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(freq, when);
        o.detune.setValueAtTime(d, when);
        o.connect(lp);
        o.start(when);
        o.stop(when + dur + 0.03);
      }
      this.ends.push(when + dur);
    }

    intro() {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.06;
      const notes = [E2 + 12, E2 + 19, E2 + 24, E2 + 28, E2 + 31];
      notes.forEach((m, i) => {
        const when = t + i * 0.24;
        const pan = -0.35 + i * 0.18;
        this.piano(mtof(m), 0.075, 2.2, when, pan, 0.36);
        this.pad(mtof(m - 12), 0.025, 2.5, when, pan);
      });
    }

    start() {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.02;
      this.piano(mtof(E2 + 24), 0.085, 2.2, t, -0.25, 0.35);
      this.piano(mtof(E2 + 31), 0.075, 2.4, t + 0.08, 0.25, 0.35);
    }

    clack(freq, gain, q, ms, when, pan) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(freq, when);
      bp.Q.setValueAtTime(q, when);
      const g = this.bus(when, pan, 0, "sfx");
      g.gain.setValueAtTime(gain, when);
      g.gain.exponentialRampToValueAtTime(0.0001, when + ms / 1000);
      n.connect(bp);
      bp.connect(g);
      n.start(when, Math.random() * 0.8, ms / 1000 + 0.01);
    }

    press(x, vw) {
      if (!this.readyTyping()) return;
      const now = this.now();
      this.pressTimes = this.pressTimes.filter((k) => now - k < 1);
      if (this.pressTimes.length > 40) return;
      this.pressTimes.push(now);
      const pan = this.pan(x, vw);
      this.clack(2300, 0.05, 3.5, 14, now + 0.003, pan);
      this.clack(760, 0.03, 2, 20, now + 0.005, pan);
    }

    grow(x, vw, step = 0) {
      if (!this.readyTyping()) return;
      this.clack(2400 + step * 260, 0.032, 4.5, 12, this.now() + 0.004, this.pan(x, vw));
    }

    place(kind, x, y, w, h, vw, vh, fs = 0) {
      const now = this.now();
      const big = kind === "guide" || kind === "line" ? 0.5 : clamp((w * h) / (vw * vh * 0.18), 0, 1);
      const slot = this.grid(big > 0.35 ? 2 : 4);
      const count = (this.slots.get(slot.slot) || 0) + 1;
      if (count > 2) return;
      this.slots.set(slot.slot, count);
      if (this.slots.size > 40) {
        const k0 = this.slots.keys().next().value;
        this.slots.delete(k0);
      }

      const pan = this.pan(x, vw);
      const u = clamp(x / Math.max(1, vw), 0, 1);
      const oct = big > 0.4 ? 1 : big > 0.1 ? 2 : 3;
      const ix = Math.min(4, Math.floor(u * 5));
      const midi = E2 + oct * 12 + PENTA[ix];
      const freq = mtof(midi);

      this.pressTimes = this.pressTimes.filter((t) => now - t < 1);
      if (this.pressTimes.length < 10 && this.readyTyping()) {
        this.pressTimes.push(now);
        const drop = 1 / Math.sqrt(this.pressTimes.length);
        const f = clamp(1800 - Math.log10(Math.max(100, w * h)) * 180, 950, 1750);
        this.clack(f * (0.95 + Math.random() * 0.1), 0.055 * drop, 2.5, 22, now, pan);
      }

      if (!this.readyMusic()) return;
      this.ends = this.ends.filter((e) => e > now);
      if (this.ends.length >= 16) return;
      const crowd = 1 / Math.sqrt(1 + this.ends.length * 0.35);
      const dur = (big > 0.4 ? 1.8 : 0.95 + big * 0.7) / (count > 1 ? 1.3 : 1);
      const gain = (0.04 + big * 0.055) * crowd;

      if (kind === "guide") this.piano(mtof(E2 + 36 + PENTA[ix]), 0.04 * crowd, 1.4, slot.when, pan, 0.36);
      else this.piano(freq, gain, dur, slot.when, pan);
    }

    snap(x, vw) {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.005;
      this.piano(mtof(E2 + 43), 0.055, 0.7, t, this.pan(x, vw), 0.25);
    }

    key(id, x, vw) {
      if (!this.readyTyping()) return;
      const now = this.now();
      if (now - (this.lastKey.get(id) || 0) < 0.045) return;
      this.keyTimes = this.keyTimes.filter((t) => now - t < 1);
      if (this.keyTimes.length >= 16) return;
      this.lastKey.set(id, now);
      this.keyTimes.push(now);
      const drop = 1 / Math.sqrt(this.keyTimes.length);
      this.clack(2100 + Math.random() * 900, 0.042 * drop, 3, 18, now, this.pan(x, vw));
    }

    finale() {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.05;
      const pan = (i) => -0.35 + (i / 3) * 0.7;
      [E2 + 12, E2 + 19, E2 + 24, E2 + 28].forEach((m, i) => {
        const w = t + i * 0.14;
        this.piano(mtof(m), 0.085, 3.4, w, pan(i), 0.42);
        this.pad(mtof(m), 0.04, 3.6, w, pan(i));
      });
    }

    release() {
      if (!this.readyMusic()) return;
      const t = this.now() + 0.02;
      this.piano(mtof(E2 + 31), 0.065, 2.2, t, -0.2, 0.4);
      this.piano(mtof(E2 + 36), 0.065, 2.4, t + 0.12, 0.2, 0.4);
    }

    close(fade = 0.35) {
      if (!this.ctx || !this.out) return;
      const t = this.now();
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setTargetAtTime(0, t, fade / 3);
    }
  }

  const engine = new OffscreenSound();
  // 加载后立即尝试预热 AudioContext
  engine.init();

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "swarm-audio") return;
    engine.activePort = port;
    const replyState = () => {
      try {
        port.postMessage({
          type: "state",
          blocked: engine.blocked,
          musicOn: engine.musicOn,
          typingOn: engine.typingOn,
        });
      } catch (_) {}
    };

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      switch (msg.cmd) {
        case "init":
          engine.resetSession(msg);
          replyState();
          break;
        case "setMusic":
          engine.setMusic(msg.on);
          replyState();
          break;
        case "setTyping":
          engine.setTyping(msg.on);
          replyState();
          break;
        case "intro":
          engine.intro();
          break;
        case "start":
          engine.start();
          break;
        case "place":
          engine.place(msg.kind, msg.x, msg.y, msg.w, msg.h, msg.vw, msg.vh, msg.fs);
          break;
        case "snap":
          engine.snap(msg.x, msg.vw);
          break;
        case "key":
          engine.key(msg.id, msg.x, msg.vw);
          break;
        case "press":
          engine.press(msg.x, msg.vw);
          break;
        case "grow":
          engine.grow(msg.x, msg.vw, msg.step || 0);
          break;
        case "finale":
          engine.finale();
          break;
        case "release":
          engine.release();
          break;
        case "close":
          engine.close(msg.fade || 0.35);
          break;
        case "resume":
          engine.resume();
          replyState();
          break;
      }
    });

    port.onDisconnect.addListener(() => {
      if (engine.activePort === port) {
        engine.activePort = null;
        engine.close(0.2);
      }
    });
  });
})();
