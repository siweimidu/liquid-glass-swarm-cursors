/*
 * Liquid Glass Cursors v5.0.0 — 共享多风格双通道音频引擎
 * 内置 6 套独立音频风格包（3 套合成 + 3 首实录曲）+ 独立音量控制 + 本地上传/外链音源解码播放 + 录制音频流输出：
 * 1. "groove"  : 128 BPM 清脆拨弦 / 毡槌钢琴律动 + 节拍重音机械打字（默认）
 * 2. "upstream": 104 BPM 上游原版 E 大调玻璃钢琴 + 3.2s 暖混响 + 原版机械打字
 * 3. "lofi"    :  96 BPM 深夜暖电钢 (Cmaj9->Am9->Fmaj9->G6/9) + 柔和木轴键音
 * 4. "星云漫步":  157.9s 免版权氛围电音（The Cynic Project《Calm Ambient 1》，CC0）
 * 5. "天际和鸣":  190.2s 免版权空灵和声（Vitalezzz《Celestial Harmony》，CC0）
 * 6. "原野追逐": 126.96s 电影原声（用户提供）
 */
(() => {
  "use strict";
  if (globalThis.LiquidGlassGroove) return;

  const PENTA = [0, 2, 4, 7, 9];
  const BASE_E4 = 64;
  const BASE_E2 = 40;
  const VALID_PACKS = new Set(["groove", "upstream", "lofi", "星云漫步", "天际和鸣", "原野追逐"]);
  const TRACK_PACKS = Object.freeze({
    "星云漫步": Object.freeze({ file: "assets/music/星云漫步.mp3", gain: 0.95, offset: 43, loopEnd: 154.09 }),
    "天际和鸣": Object.freeze({ file: "assets/music/天际和鸣.mp3", gain: 0.5, offset: 10, loopEnd: 180 }),
    "原野追逐": Object.freeze({ file: "assets/music/原野追逐.mp3", gain: 0.65, offset: 40, loopEnd: 120 }),
  });

  const GROOVE_CHORDS = [
    { root: 40, notes: [64, 66, 68, 71, 76, 71] }, // Eadd9
    { root: 37, notes: [61, 64, 68, 71, 73, 68] }, // C#m7
    { root: 33, notes: [64, 69, 71, 73, 76, 71] }, // Aadd9
    { root: 35, notes: [63, 66, 68, 71, 75, 68] }, // B6
  ];
  const PLUCK_STEPS = [0, 3, 6, 8, 10, 14];
  const PLUCK_ACCENTS = [1.0, 0.65, 0.85, 0.72, 0.92, 0.78];

  const LOFI_CHORDS = [
    { root: 36, notes: [60, 64, 67, 71, 74] }, // Cmaj9
    { root: 45, notes: [57, 60, 64, 67, 71] }, // Am9
    { root: 41, notes: [53, 60, 64, 67, 69] }, // Fmaj9
    { root: 43, notes: [55, 59, 62, 64, 69] }, // G6/9
  ];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rand = (a, b) => a + Math.random() * (b - a);

  class LiquidGlassGroove {
    constructor({
      musicOn = true,
      typingOn = true,
      soundPack = "groove",
      musicVol = 0.85,
      typingVol = 0.95,
      customMusicUrl = "",
      customTypingUrl = "",
      ctx = null,
    } = {}) {
      this.musicOn = !!musicOn;
      this.typingOn = !!typingOn;
      this.soundPack = VALID_PACKS.has(soundPack) ? soundPack : "groove";
      this.musicVol = clamp(Number(musicVol ?? 0.85), 0, 1);
      this.typingVol = clamp(Number(typingVol ?? 0.95), 0, 1);
      this.customMusicUrl = typeof customMusicUrl === "string" ? customMusicUrl.trim() : "";
      this.customTypingUrl = typeof customTypingUrl === "string" ? customTypingUrl.trim() : "";

      this.ctx = ctx || null;
      this.bpm = this._packBpm(this.soundPack);
      this.clockOverride = null;

      this.slots = new Map();
      this.lastKey = new Map();
      this.keyTimes = [];
      this.pressTimes = [];
      this.ends = [];

      this.out = null;
      this.comp = null;
      this.analyser = null;
      this._fftBuf = null;
      this._lastEnergy = 0;
      this._customBpm = 0;
      this.master = null;
      this.musicBus = null;
      this.sfxBus = null;
      this.bedBus = null;
      this.drumBus = null;
      this.verb = null;
      this.verbWet = null;
      this.noiseBuf = null;
      this.mediaDest = null;

      this._customMusicBuf = null;
      this._customTypingBuf = null;
      this._customMusicSrc = null;
      this._trackBufs = new Map();
      this._trackLoading = new Map();
      this._trackSrc = null;
      this._loadedMusicUrl = "";
      this._loadedTypingUrl = "";

      this.t0 = 0;
      this.grooveBase = 0;
      this.nextStep = 0;
      this.playingGroove = false;
      this._schedTimer = null;
    }

    _packBpm(pack) {
      if (this._customBpm >= 60 && this._customBpm <= 200) return this._customBpm;
      if (pack === "upstream") return 104;
      if (pack === "lofi") return 96;
      return 128;
    }

    setCustomBpm(bpm) {
      const n = Number(bpm);
      this._customBpm = Number.isFinite(n) && n >= 60 && n <= 200 ? Math.round(n) : 0;
      this.bpm = this._packBpm(this.soundPack);
    }

    _musicTarget() {
      if (!this.musicOn) return 0;
      const base = this.soundPack === "groove" ? 1.48 : this.soundPack === "upstream" ? 1.05 : 0.95;
      return clamp(this.musicVol, 0, 1) * base;
    }

    _sfxTarget() {
      if (!this.typingOn) return 0;
      const base = this.soundPack === "upstream" ? 1.25 : this.soundPack === "lofi" ? 1.15 : 1.5;
      return clamp(this.typingVol, 0, 1) * base;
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
      musicBus.gain.value = this._musicTarget();

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this._sfxTarget();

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
      try {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
        out.connect(analyser);
        this.analyser = analyser;
        this._fftBuf = new Uint8Array(analyser.frequencyBinCount);
      } catch (_) {}

      const verb = ctx.createConvolver();
      const verbWet = ctx.createGain();
      verbWet.gain.value = this.soundPack === "upstream" ? 0.45 : this.soundPack === "lofi" ? 0.34 : 0.22;
      verb.connect(verbWet);
      verbWet.connect(musicBus);

      this.out = out;
      this.comp = comp;
      this.master = master;
      this.musicBus = musicBus;
      this.sfxBus = sfxBus;
      this.bedBus = bedBus;
      this.drumBus = drumBus;
      this.verb = verb;
      this.verbWet = verbWet;
      this.noiseBuf = this._noise(0.8);
      this.t0 = this.now();
      this.grooveBase = this.t0;
      setTimeout(() => {
        if (this.verb === verb && this.ctx === ctx && !verb.buffer) {
          try { verb.buffer = this._impulse(1.2, 2.2); } catch (_) {}
        }
      }, 0);
      this.resume();
      this._refreshCustomBuffers();
      this._preloadTracks();
      return true;
    }

    resetSession(cfg = {}) {
      if (typeof cfg.musicOn === "boolean") this.musicOn = cfg.musicOn;
      if (typeof cfg.typingOn === "boolean") this.typingOn = cfg.typingOn;
      if (cfg.soundPack && VALID_PACKS.has(cfg.soundPack)) this.soundPack = cfg.soundPack;
      if (typeof cfg.musicVol === "number") this.musicVol = clamp(cfg.musicVol, 0, 1);
      if (typeof cfg.typingVol === "number") this.typingVol = clamp(cfg.typingVol, 0, 1);
      if (typeof cfg.customMusicUrl === "string") this.customMusicUrl = cfg.customMusicUrl.trim();
      if (typeof cfg.customTypingUrl === "string") this.customTypingUrl = cfg.customTypingUrl.trim();
      this.bpm = this._packBpm(this.soundPack);

      this.init();
      this._stopScheduler();
      this._stopCustomMusic();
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
        if (this.verbWet) {
          this.verbWet.gain.setValueAtTime(this.soundPack === "upstream" ? 0.45 : this.soundPack === "lofi" ? 0.34 : 0.22, t);
        }
        this._ramp(this.musicBus, this._musicTarget());
        this._ramp(this.sfxBus, this._sfxTarget());
      }
      this.resume();
      this._refreshCustomBuffers();
      this._preloadTracks();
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
      const invN = 1 / Math.max(1, n);
      const fadeSamples = Math.max(1, sr * 0.012);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < n; i++) {
          const k = i * invN;
          const omk = 1 - k;
          const a = 0.55 - 0.4 * k;
          lp += a * (Math.random() * 2 - 1 - lp);
          d[i] = lp * (omk * omk) * (i < fadeSamples ? i / fadeSamples : 1);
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

    _ramp(node, targetGain) {
      if (!this.ctx || !node) return;
      const t = this.now();
      node.gain.cancelScheduledValues(t);
      node.gain.setTargetAtTime(targetGain, t, 0.035);
    }

    _restoreGains() {
      if (!this.ctx) return;
      const t = this.now();
      if (this.out) {
        this.out.gain.cancelScheduledValues(t);
        this.out.gain.setTargetAtTime(0.9, t, 0.025);
      }
      if (this.bedBus) {
        this.bedBus.gain.cancelScheduledValues(t);
        this.bedBus.gain.setTargetAtTime(1.0, t, 0.03);
      }
    }

    setMusic(on) {
      this.musicOn = !!on;
      if (!this.ctx) this.init();
      this._ramp(this.musicBus, this._musicTarget());
      if (this.musicOn) {
        this._restoreGains();
        this.resume();
        if (!this.playingGroove) {
          this.start();
          if (!this.playingGroove) {
            clearTimeout(this._musicRetryT);
            this._musicRetryT = setTimeout(() => {
              if (this.musicOn && !this.playingGroove) this.start();
            }, 120);
          }
        } else if (this._customMusicBuf && !this._customMusicSrc) {
          this._startCustomMusic();
        } else if (TRACK_PACKS[this.soundPack]) {
          if (!this._trackSrc) this._startTrackMusic(this.soundPack);
        } else if (this.soundPack !== "upstream" && !this._customMusicBuf && !this._schedTimer) {
          this.grooveBase = this.now() + 0.02;
          this.nextStep = 0;
          this.scheduleUntil(this.now() + 2.0);
          this._startScheduler();
        }
      } else {
        clearTimeout(this._musicRetryT);
        this._stopScheduler();
        this._stopTrackMusic();
        this._stopCustomMusic();
        this.playingGroove = false;
      }
    }

    setTyping(on) {
      this.typingOn = !!on;
      if (!this.ctx) this.init();
      this._ramp(this.sfxBus, this._sfxTarget());
      if (this.typingOn) {
        this._restoreGains();
        this.resume();
      }
    }

    setVolumes(musicVol, typingVol) {
      if (typeof musicVol === "number" && !Number.isNaN(musicVol)) this.musicVol = clamp(musicVol, 0, 1);
      if (typeof typingVol === "number" && !Number.isNaN(typingVol)) this.typingVol = clamp(typingVol, 0, 1);
      this._ramp(this.musicBus, this._musicTarget());
      this._ramp(this.sfxBus, this._sfxTarget());
    }

    setSoundPack(pack) {
      if (!VALID_PACKS.has(pack)) return;
      const changed = pack !== this.soundPack;
      this.soundPack = pack;
      this.bpm = this._packBpm(pack);
      if (!this.ctx) this.init();
      this.resume();
      if (changed) {
        this._stopTrackMusic();
        this._stopCustomMusic();
        this._renewMusicBus();
      }
      if (this.verbWet && this.ctx) {
        this.verbWet.gain.setTargetAtTime(pack === "upstream" ? 0.45 : pack === "lofi" ? 0.34 : 0.22, this.now(), 0.05);
      }
      if (this.musicOn) this._restoreGains();
      this._ramp(this.musicBus, this._musicTarget());
      this._ramp(this.sfxBus, this._sfxTarget());
      if (this.musicOn && (changed || !this.playingGroove || (!TRACK_PACKS[pack] && !this._schedTimer && pack !== "upstream" && !this._customMusicBuf))) {
        this.playingGroove = true;
        this._stopScheduler();
        if (TRACK_PACKS[pack]) {
          this._startTrackMusic(pack);
        } else if (this._customMusicBuf) {
          if (!this._customMusicSrc) this._startCustomMusic();
        } else if (pack === "upstream") {
          const wasRunning = !!(this.ctx && this.ctx.state === "running");
          this.intro();
          if (!wasRunning) {
            clearTimeout(this._musicRetryT);
            this._musicRetryT = setTimeout(() => {
              if (this.musicOn && this.playingGroove && this.soundPack === "upstream") this.intro();
            }, 120);
          }
        } else {
          this.grooveBase = this.now() + 0.02;
          this.nextStep = 0;
          this.scheduleUntil(this.now() + 2.0);
          this._startScheduler();
        }
      }
    }

    setCustomAudio({ customMusicUrl, customTypingUrl } = {}) {
      if (typeof customMusicUrl === "string") this.customMusicUrl = customMusicUrl.trim();
      if (typeof customTypingUrl === "string") this.customTypingUrl = customTypingUrl.trim();
      this._refreshCustomBuffers();
    }

    async _decodeUrl(url) {
      if (!url || !this.ctx || typeof fetch !== "function") return null;
      try {
        const res = await fetch(url);
        const ab = await res.arrayBuffer();
        return await this.ctx.decodeAudioData(ab);
      } catch (_) {
        return null;
      }
    }

    _trackUrl(id) {
      const p = TRACK_PACKS[id] && TRACK_PACKS[id].file;
      if (!p) return "";
      try {
        if (globalThis.chrome && chrome.runtime && typeof chrome.runtime.getURL === "function") return chrome.runtime.getURL(p);
      } catch (_) {}
      return p;
    }

    _loadTrackBuffer(id) {
      if (this._trackBufs.has(id)) return Promise.resolve(this._trackBufs.get(id));
      if (this._trackLoading.has(id)) return this._trackLoading.get(id);
      const url = this._trackUrl(id);
      if (!url || !this.ctx || typeof fetch !== "function") return Promise.resolve(null);
      const p = this._decodeUrl(url)
        .then((buf) => { if (buf) this._trackBufs.set(id, buf); return buf; })
        .catch(() => null)
        .finally(() => this._trackLoading.delete(id));
      this._trackLoading.set(id, p);
      return p;
    }

    _preloadTracks() {
      if (!this.ctx || this.clockOverride != null) return;
      for (const id of Object.keys(TRACK_PACKS)) this._loadTrackBuffer(id);
    }

    _startTrackMusic(id) {
      this._stopTrackMusic();
      if (!this.ctx || !this.musicBus) return;
      const buf = this._trackBufs.get(id);
      if (!buf) {
        this._loadTrackBuffer(id).then((b) => {
          if (b && this.soundPack === id && this.musicOn && this.playingGroove) this._startTrackMusic(id);
        });
        return;
      }
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = buf; src.loop = true;
        const spec = TRACK_PACKS[id] || {};
        if (spec.loopEnd) src.loopEnd = Math.min(spec.loopEnd, buf.duration);
        const off = Math.max(0, Math.min(spec.offset || 0, buf.duration));
        if (off) src.loopStart = off;
        const g = this.ctx.createGain();
        const t = this.now();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(spec.gain || 0.8, t + 0.35);
        src.connect(g); g.connect(this.musicBus); src.start(t, off);
        this._trackSrc = { src, g, id };
      } catch (_) {}
    }

    _stopTrackMusic() {
      const cur = this._trackSrc;
      if (!cur) return;
      this._trackSrc = null;
      try {
        const t = this.now();
        cur.g.gain.cancelScheduledValues(t);
        cur.g.gain.setTargetAtTime(0.0001, t, 0.06);
        cur.src.stop(t + 0.25);
      } catch (_) {}
    }

    _renewMusicBus() {
      if (!this.ctx || !this.master) return;
      const old = this.musicBus;
      try { if (old) old.disconnect(); } catch (_) {}
      try { if (this.verbWet) this.verbWet.disconnect(); } catch (_) {}
      const mb = this.ctx.createGain(); mb.gain.value = this._musicTarget();
      const bed = this.ctx.createGain(); bed.gain.value = 1.0;
      const drum = this.ctx.createGain(); drum.gain.value = 1.0;
      bed.connect(mb); drum.connect(mb); mb.connect(this.master);
      if (this.verbWet) this.verbWet.connect(mb);
      this.musicBus = mb; this.bedBus = bed; this.drumBus = drum;
      try { if (old) old.gain.value = 0; } catch (_) {}
    }

    _refreshCustomBuffers() {
      if (!this.ctx || this.clockOverride != null) return;
      if (this.customMusicUrl !== this._loadedMusicUrl) {
        const u = this.customMusicUrl;
        this._loadedMusicUrl = u;
        this._customMusicBuf = null;
        this._stopCustomMusic();
        if (u) {
          this._decodeUrl(u).then((buf) => {
            if (this._loadedMusicUrl === u && buf) {
              this._customMusicBuf = buf;
              if (this.playingGroove && this.readyMusic()) {
                this._stopScheduler();
                this._startCustomMusic();
              }
            }
          });
        }
      }
      if (this.customTypingUrl !== this._loadedTypingUrl) {
        const u = this.customTypingUrl;
        this._loadedTypingUrl = u;
        this._customTypingBuf = null;
        if (u) {
          this._decodeUrl(u).then((buf) => {
            if (this._loadedTypingUrl === u && buf) this._customTypingBuf = buf;
          });
        }
      }
    }

    _startCustomMusic() {
      this._stopCustomMusic();
      if (!this._customMusicBuf || !this.ctx || !this.musicBus) return;
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = this._customMusicBuf;
        src.loop = true;
        const g = this.ctx.createGain();
        const t = this.now();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.75, t + 0.35);
        src.connect(g);
        g.connect(this.musicBus);
        src.start(t);
        this._customMusicSrc = { src, g };
      } catch (_) {}
    }

    _stopCustomMusic() {
      this._stopTrackMusic();
      const cur = this._customMusicSrc;
      if (!cur) return;
      this._customMusicSrc = null;
      try {
        const t = this.now();
        cur.g.gain.cancelScheduledValues(t);
        cur.g.gain.setTargetAtTime(0.0001, t, 0.08);
        cur.src.stop(t + 0.35);
      } catch (_) {}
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
      if (this.soundPack === "lofi") {
        const pair = Math.floor(step / 2);
        return this.grooveBase + pair * (2 * s16) + (step % 2 === 1 ? 0.55 * 2 * s16 : 0);
      }
      return this.grooveBase + step * s16;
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

    // ---- 包 1："groove" (128 BPM 拨弦律动) & 包 3："lofi" (96 BPM 深夜暖电钢) ----

    _tightKick(when, amp = 0.72, dur = 0.09, endHz = 52) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(110, when);
      osc.frequency.exponentialRampToValueAtTime(endHz, when + dur * 0.5);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(amp, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);

      osc.connect(g);
      g.connect(this.drumBus);
      osc.start(when);
      osc.stop(when + dur + 0.02);
    }

    _woodSnap(when, gainScale = 1) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0.06, 0.16, this.drumBus);

      const n1 = ctx.createBufferSource();
      n1.buffer = this.noiseBuf;
      const bp1 = ctx.createBiquadFilter();
      bp1.type = "bandpass";
      bp1.frequency.setValueAtTime(1350, when);
      bp1.Q.setValueAtTime(2.8, when);
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, when);
      g1.gain.linearRampToValueAtTime(0.24 * gainScale, when + 0.001);
      g1.gain.exponentialRampToValueAtTime(0.0001, when + 0.036);
      n1.connect(bp1);
      bp1.connect(g1);
      g1.connect(g);
      n1.start(when, Math.random() * 0.7, 0.05);

      const n2 = ctx.createBufferSource();
      n2.buffer = this.noiseBuf;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = "bandpass";
      bp2.frequency.setValueAtTime(3000, when);
      bp2.Q.setValueAtTime(2.6, when);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, when);
      g2.gain.linearRampToValueAtTime(0.15 * gainScale, when + 0.0008);
      g2.gain.exponentialRampToValueAtTime(0.0001, when + 0.02);
      n2.connect(bp2);
      bp2.connect(g2);
      g2.connect(g);
      n2.start(when, Math.random() * 0.7, 0.03);
    }

    _shakerHat(when, gain, dur, pan = 0.16) {
      const ctx = this.ctx;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(8400, when);
      const g = this._sendMusic(when, pan, 0.08, this.drumBus);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      n.connect(hp);
      hp.connect(g);
      n.start(when, Math.random() * 0.7, dur + 0.02);
    }

    _pluckBass(midi, when, accent = 1, dur = 0.17) {
      const ctx = this.ctx;
      const f = mtof(midi);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(460, when);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.45 * accent, when + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      lp.connect(g);
      g.connect(this.drumBus);

      const s = ctx.createOscillator();
      s.type = "sine";
      s.frequency.setValueAtTime(f, when);
      s.connect(lp);
      s.start(when);
      s.stop(when + dur + 0.02);

      const t = ctx.createOscillator();
      t.type = "triangle";
      t.frequency.setValueAtTime(f, when);
      const tg = ctx.createGain();
      tg.gain.value = 0.25;
      t.connect(tg);
      tg.connect(lp);
      t.start(when);
      t.stop(when + dur + 0.02);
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

    _rhodesPad(notes, when, dur, gainVal = 0.068) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0, 0.28, this.bedBus);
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

    // ---- 包 2："upstream" 原版 E 大调玻璃钢琴（含轻微非谐波玻璃泛音与毡槌） ----

    _upstreamPiano(midi, when, vel, pan, ring = 2.4) {
      const now = this.now();
      this.ends = this.ends.filter((e) => e > now);
      if (this.ends.length >= 28) return;
      const ctx = this.ctx;
      const f = mtof(midi);
      const v = this._sendMusic(when, pan, 0.85, this.bedBus);
      v.gain.setValueAtTime(0.32 * vel, when);
      const hi = f > 900;
      const parts = [
        [1, 1, 1],
        [2, 0.38, 0.55],
        [3, 0.12, 0.32],
        [2.756, 0.16, 0.42],
        [5.4, 0.05, 0.16],
      ];
      for (const [r, a, d] of parts) {
        if (f * r > 15000) continue;
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(f * r * (1 + (Math.random() - 0.5) * 0.002), when);
        const g = ctx.createGain();
        const dec = ring * d * (hi ? 0.65 : 1);
        g.gain.setValueAtTime(0.0001, when);
        g.gain.linearRampToValueAtTime(a, when + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0006, when + dec);
        o.connect(g);
        g.connect(v);
        o.start(when);
        o.stop(when + dec + 0.04);
      }
      const nh = ctx.createBufferSource();
      nh.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(Math.min(9000, f * 4 + 1200), when);
      bp.Q.setValueAtTime(1.2, when);
      const gh = ctx.createGain();
      gh.gain.setValueAtTime(0.0001, when);
      gh.gain.linearRampToValueAtTime(0.13, when + 0.001);
      gh.gain.exponentialRampToValueAtTime(0.0005, when + 0.03);
      nh.connect(bp);
      bp.connect(gh);
      gh.connect(v);
      nh.start(when, Math.random(), 0.045);
      this.ends.push(when + ring * (hi ? 0.65 : 1));
    }

    _upstreamPad(midi, when, vel, len) {
      const ctx = this.ctx;
      const g = this._sendMusic(when, 0, 0.9, this.bedBus);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(vel, when + len * 0.4);
      g.gain.exponentialRampToValueAtTime(0.0005, when + len);
      for (const det of [-4, 4]) {
        const o = ctx.createOscillator();
        o.type = "triangle";
        o.frequency.setValueAtTime(mtof(midi), when);
        o.detune.setValueAtTime(det, when);
        o.connect(g);
        o.start(when);
        o.stop(when + len + 0.04);
      }
    }

    scheduleUntil(untilTime) {
      if (!this.playingGroove || !this.readyMusic() || this._customMusicBuf || TRACK_PACKS[this.soundPack]) return;
      if (this.soundPack === "upstream") return;
      const maxHorizon = Math.max(untilTime, this.now());
      const barDur = this._stepDur() * 16;

      while (this._stepTime(this.nextStep) <= maxHorizon) {
        const step = this.nextStep++;
        const when = this._stepTime(step);
        if (when < this.now() - 0.05) continue;

        const bar = Math.floor(step / 16);
        const stepInBar = step % 16;

        if (this.soundPack === "lofi") {
          const chord = LOFI_CHORDS[bar % LOFI_CHORDS.length];
          if (stepInBar % 4 === 0) {
            this._tightKick(when, 0.65, 0.24, 44);
            if (this.bedBus) {
              this.bedBus.gain.setValueAtTime(0.55, when);
              this.bedBus.gain.setTargetAtTime(1.0, when + 0.004, 0.085);
            }
          }
          if (stepInBar === 4 || stepInBar === 12) this._woodSnap(when, 0.9);
          if (stepInBar % 4 === 2) this._shakerHat(when, 0.075, 0.028, 0.16);
          else if (stepInBar % 2 === 1) this._shakerHat(when, 0.024, 0.022, -0.14);
          if (stepInBar === 0 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
            const jump = bar % 2 === 1 && stepInBar === 14 ? 12 : 0;
            this._pluckBass(chord.root + jump, when, 0.72, 0.25);
          }
          if (stepInBar === 0) this._rhodesPad(chord.notes, when, barDur, 0.07);
          if (stepInBar === 6 || stepInBar === 14) this._feltPluck(chord.notes[stepInBar === 6 ? 2 : 3], when, 0.11, 0.35, 0.15, 0.28);
        } else {
          // 默认 "groove": 128 BPM 清脆拨弦 / 毡槌钢琴
          const chord = GROOVE_CHORDS[bar % GROOVE_CHORDS.length];
          if (stepInBar === 0 || stepInBar === 8) this._tightKick(when, 0.88, 0.09, 52);
          else if (stepInBar === 6 || stepInBar === 14) this._tightKick(when, 0.45, 0.09, 52);

          if (stepInBar === 4 || stepInBar === 12) this._woodSnap(when, 1.0);

          if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
            const jump = bar % 2 === 1 && stepInBar === 14 ? 12 : 0;
            this._pluckBass(chord.root + jump, when, stepInBar === 0 ? 1.0 : 0.78, 0.17);
          }

          const pIdx = PLUCK_STEPS.indexOf(stepInBar);
          if (pIdx !== -1) {
            const note = chord.notes[pIdx % chord.notes.length];
            const acc = PLUCK_ACCENTS[pIdx];
            const dur = pIdx === 0 ? 0.44 : pIdx === 4 ? 0.36 : 0.26;
            const pan = -0.22 + (pIdx / 5) * 0.44;
            this._feltPluck(note, when, 0.22 * acc, dur, pan, 0.22);
            if (stepInBar === 0) this._feltPluck(chord.notes[2], when, 0.13, 0.38, -pan * 0.6, 0.22);
          }
        }
      }
    }

    _startScheduler() {
      this._stopScheduler();
      if (this.clockOverride != null || this.soundPack === "upstream" || this._customMusicBuf || TRACK_PACKS[this.soundPack]) return;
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
      if (TRACK_PACKS[this.soundPack]) {
        this.playingGroove = true;
        this._startTrackMusic(this.soundPack);
        return;
      }
      if (this._customMusicBuf) {
        this.playingGroove = true;
        this._startCustomMusic();
        return;
      }
      const t = this.now() + 0.02;
      if (this.soundPack === "upstream") {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        const bp = this.ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.Q.value = 0.8;
        bp.frequency.setValueAtTime(260, t);
        bp.frequency.exponentialRampToValueAtTime(2400, t + 0.9);
        bp.frequency.exponentialRampToValueAtTime(900, t + 1.8);
        const g = this._sendMusic(t, 0, 0.6, this.bedBus);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.16, t + 0.7);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 2.2);
        src.connect(bp);
        bp.connect(g);
        src.start(t);
        src.stop(t + 2.3);
        for (const [m, d] of [[BASE_E2, 0], [BASE_E2 + 7, 0.08], [BASE_E2 + 12, 0.16]]) {
          this._upstreamPad(m, t + 0.3 + d, 0.07, 2.6);
        }
        return;
      }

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

      if (this.soundPack === "lofi") {
        this._rhodesPad(LOFI_CHORDS[0].notes, t + 0.1, 1.8, 0.07);
      } else {
        const s16 = this._stepDur();
        [64, 68, 71, 76].forEach((m, i) => {
          this._feltPluck(m, t + 0.08 + i * s16, 0.13, 0.65, -0.35 + i * 0.22, 0.26);
        });
      }
    }

    start() {
      if (!this.readyMusic()) return;
      const beat = 60 / this.bpm;
      const now = this.now();
      const aligned = now + beat - ((now - this.t0) % beat + beat) % beat;
      this.grooveBase = Math.max(now + 0.015, aligned);
      this.nextStep = 0;
      this.playingGroove = true;

      if (TRACK_PACKS[this.soundPack]) {
        this._startTrackMusic(this.soundPack);
        return;
      }
      if (this._customMusicBuf) {
        if (!this._customMusicSrc) this._startCustomMusic();
        return;
      }

      const s16 = this._stepDur();
      if (this.soundPack === "upstream") {
        [BASE_E2 + 24, BASE_E2 + 28, BASE_E2 + 31, BASE_E2 + 36, BASE_E2 + 40].forEach((m, i) => {
          this._upstreamPiano(m, aligned + i * s16, 0.2, -0.5 + i * 0.25, 2);
        });
        return;
      }

      [64, 66, 68, 71, 76].forEach((m, i) => {
        this._feltPluck(m, now + 0.015 + i * s16, 0.125, 0.45, -0.3 + i * 0.15, 0.24);
      });
      this.scheduleUntil(this.now() + 2.0);
      this._startScheduler();
    }

    place(kind, x, y, w, h, vw, vh, fs = 0) {
      if (kind === "text" || kind === "edit" || kind === "line") return;
      if (!this.readyMusic() || this._customMusicBuf || TRACK_PACKS[this.soundPack]) return;

      const area = (w * h) / Math.max(1, vw * vh);
      const pan = this._pan(x, vw);
      const deg = Math.min(4, Math.floor(clamp(x / Math.max(1, vw), 0, 0.999) * 5));

      if (this.soundPack === "upstream") {
        const oct = kind === "guide" ? 5 : area > 0.08 ? 1 : area > 0.015 ? 2 : area > 0.002 ? 3 : 4;
        const midi = BASE_E2 + oct * 12 + PENTA[deg];
        const { when, slot } = this._grid(2);
        if (this.slots.has(slot)) return;
        this.slots.set(slot, 1);
        if (this.slots.size > 64) this.slots.delete(this.slots.keys().next().value);
        const off = y < -40 || y > vh + 40 ? 0.45 : 1;
        const vel = ({ rect: 0.55, image: 0.5, dup: 0.5, guide: 0.3, restyle: 0.34 }[kind] || 0.4) * 0.42;
        const ring = oct <= 1 ? 3.6 : oct >= 4 ? 1.6 : 2.4;
        this._upstreamPiano(midi, when, vel * off, pan, ring);
        if (kind === "image") this._upstreamPiano(midi + (PENTA[(deg + 2) % 5] - PENTA[deg] + 12) % 12, when + 0.04, vel * 0.6 * off, pan, ring);
        if (kind === "dup") this._upstreamPiano(BASE_E2 + 12 + (deg % 2 ? 7 : 0), when, 0.15 * off, pan * 0.5, 2.8);
        return;
      }

      const now = this.now();
      this.ends = this.ends.filter((e) => e > now);
      if (this.ends.length >= 12) return;
      const slot = this._grid(4);
      if (this.slots.has(slot.slot)) return;
      this.slots.set(slot.slot, 1);
      if (this.slots.size > 48) this.slots.delete(this.slots.keys().next().value);

      const oct = area > 0.1 ? -1 : area > 0.015 ? 0 : 1;
      const midi = BASE_E4 + oct * 12 + PENTA[deg];
      const dur = clamp(0.5 + area * 1.4, 0.5, 1.0);
      const gain = clamp(0.085 + area * 0.09, 0.085, 0.13);
      this._feltPluck(midi, slot.when, gain, dur, pan, 0.24);
    }

    finale() {
      this.playingGroove = false;
      this._stopScheduler();
      this._stopCustomMusic();
      if (!this.readyMusic()) return;
      if (this.soundPack === "upstream") {
        const { when } = this._grid(2);
        const chord = [BASE_E2, BASE_E2 + 7, BASE_E2 + 12, BASE_E2 + 16, BASE_E2 + 19, BASE_E2 + 26, BASE_E2 + 28, BASE_E2 + 31, BASE_E2 + 36, BASE_E2 + 43];
        chord.forEach((m, i) => this._upstreamPiano(m, when + i * 0.035, 0.34 - i * 0.015, -0.6 + (i / chord.length) * 1.2, 5.5));
        this._upstreamPad(BASE_E2 + 12, when, 0.05, 5);
        return;
      }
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
      this._stopCustomMusic();
      if (!this.readyMusic()) return;
      const t = this.now() + 0.01;
      if (this.soundPack === "upstream") {
        this._upstreamPiano(BASE_E2 + 12, t + 0.05, 0.3, 0, 2.5);
        return;
      }
      [76, 71, 68, 64].forEach((m, i) => {
        this._feltPluck(m, t + i * 0.06, 0.11, 0.85, 0.25 - i * 0.16, 0.25);
      });
    }

    close(fade = 0.35) {
      this.playingGroove = false;
      this._stopScheduler();
      this._stopCustomMusic();
      if (!this.ctx || !this.out) return;
      const t = this.now();
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setTargetAtTime(0, t, Math.max(0.03, fade / 3));
    }

    // ---- 打字/交互音效（支持 3 套风格 + 自定义本地/外置打字音源） ----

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
      if (this._customTypingBuf) {
        try {
          const s = this.ctx.createBufferSource();
          s.buffer = this._customTypingBuf;
          s.playbackRate.setValueAtTime(rand(0.94, 1.06), when);
          const g = this._sendSfx(when, pan);
          g.gain.setValueAtTime(0.55 * vel, when);
          s.connect(g);
          s.start(when);
          return;
        } catch (_) {}
      }
      const hiFreq = this.soundPack === "lofi" ? rand(2200, 3400) : rand(3600, 5600);
      const loFreq = this.soundPack === "lofi" ? (space ? rand(280, 420) : rand(620, 1050)) : (space ? rand(380, 560) : rand(850, 1500));
      this._tick(when, pan, hiFreq, 2.2, rand(0.2, 0.3) * vel, rand(0.006, 0.011));
      this._tick(when + rand(0.001, 0.005), pan, loFreq, 1.6, (space ? 0.26 : rand(0.13, 0.2)) * vel, space ? 0.065 : rand(0.025, 0.042));
    }

    _beatAccent(t) {
      if (this.soundPack === "upstream") return 1;
      const eighth = 60 / this.bpm / 2;
      const rel = ((t - this.grooveBase) % eighth + eighth) % eighth;
      const dist = Math.min(rel, eighth - rel);
      return dist < 0.065 ? 1.24 : 0.82;
    }

    key(x, vw, id, n = 1, space = 0) {
      if (!this.readyTyping()) return;
      const t = this.now();
      const cool = this.soundPack === "upstream" ? 0.024 : 0.014;
      const maxRate = this.soundPack === "upstream" ? 80 : 120;
      if (t - (this.lastKey.get(id) ?? -1) < cool) return;
      this.keyTimes = this.keyTimes.filter((k) => t - k < 1);
      if (this.keyTimes.length > maxRate) return;
      this.lastKey.set(id, t);

      const pan = this._pan(x, vw);
      let at = t + 0.003;
      const maxBurst = this.soundPack === "upstream" ? 3 : 4;
      const count = Math.min(maxBurst, Math.max(1, n | 0));
      for (let k = 0; k < count && this.keyTimes.length <= maxRate; k++) {
        this.keyTimes.push(t);
        const accent = this._beatAccent(at);
        this._clack(at, pan, !!space && k === 0, rand(0.8, 1.0) * accent);
        at += this.soundPack === "upstream" ? rand(0.018, 0.032) : rand(0.011, 0.02);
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

    getEnergy() {
      if (!this.analyser || !this._fftBuf || (!this.musicOn && !this.typingOn)) {
        this._lastEnergy *= 0.85;
        return { level: this._lastEnergy, bass: 0, beat: 0 };
      }
      try {
        this.analyser.getByteFrequencyData(this._fftBuf);
        const buf = this._fftBuf;
        let bassSum = 0;
        let totalSum = 0;
        const bassN = Math.min(10, buf.length);
        for (let i = 0; i < buf.length; i++) {
          totalSum += buf[i];
          if (i < bassN) bassSum += buf[i];
        }
        const bass = bassSum / (bassN * 255);
        const level = totalSum / (buf.length * 255);
        const beat = Math.max(0, (bass - this._lastEnergy * 1.15) * 3.2);
        this._lastEnergy = this._lastEnergy * 0.65 + bass * 0.35;
        return { level: clamp(level * 1.8, 0, 1), bass: clamp(bass * 1.5, 0, 1), beat: clamp(beat, 0, 1) };
      } catch (_) {
        return { level: 0, bass: 0, beat: 0 };
      }
    }
  }

  globalThis.LiquidGlassGroove = LiquidGlassGroove;
})();
