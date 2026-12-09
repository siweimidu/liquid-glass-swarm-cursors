/*
 * 双通道音频混音基类（音乐通道与打字/交互音效通道完全解耦）
 * 零依赖，可直接用于 Chrome 扩展与标准 Web 应用。
 */
(() => {
  "use strict";

  class DualAudioMixer {
    constructor(opts = {}) {
      this.musicOn = opts.musicOn !== false;
      this.typingOn = opts.typingOn !== false;
      this.ctx = null;
      this.out = null;
      this.comp = null;
      this.musicBus = null;
      this.sfxBus = null;
      this.verb = null;
    }

    init(offlineCtx) {
      if (this.ctx) return true;
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        this.ctx = offlineCtx || new Ctx({ latencyHint: "interactive" });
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
      musicBus.gain.value = this.musicOn ? 1 : 0;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.typingOn ? 1 : 0;

      musicBus.connect(comp);
      sfxBus.connect(comp);
      comp.connect(out);
      out.connect(ctx.destination);

      this.out = out;
      this.comp = comp;
      this.musicBus = musicBus;
      this.sfxBus = sfxBus;
      return true;
    }

    get blocked() {
      return !!this.ctx && this.ctx.state !== "running";
    }

    get needsUnlock() {
      return (this.musicOn || this.typingOn) && this.blocked;
    }

    resume() {
      if (this.ctx && this.ctx.state === "suspended" && this.ctx.resume) {
        return this.ctx.resume().catch(() => {});
      }
      return Promise.resolve();
    }

    readyMusic() {
      return !!this.ctx && this.musicOn && this.ctx.state === "running";
    }

    readyTyping() {
      return !!this.ctx && this.typingOn && this.ctx.state === "running";
    }

    _ramp(node, on) {
      if (!this.ctx || !node) return;
      const t = this.ctx.currentTime;
      node.gain.cancelScheduledValues(t);
      node.gain.setTargetAtTime(on ? 1 : 0, t, 0.035);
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

    toggleMusic() {
      this.setMusic(!this.musicOn);
      return this.musicOn;
    }

    toggleTyping() {
      this.setTyping(!this.typingOn);
      return this.typingOn;
    }

    setAll(on) {
      this.setMusic(on);
      this.setTyping(on);
    }
  }

  window.__DualAudioMixer = DualAudioMixer;
})();
