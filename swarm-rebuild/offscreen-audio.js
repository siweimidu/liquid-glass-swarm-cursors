/*
 * Chrome MV3 Offscreen 独立双通道音频桥接外壳
 * 实际音频合成与 112 BPM 律动编排由共享引擎 LiquidGlassGroove（groove-audio.js）完成。
 */
(() => {
  "use strict";

  const engine = new LiquidGlassGroove({ musicOn: true, typingOn: true });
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
          engine.key(msg.x, msg.vw, msg.id, msg.n || 1, msg.space || 0);
          break;
        case "press":
          engine.press(msg.x, msg.vw);
          break;
        case "grow":
          engine.grow(msg.step || 0, msg.x, msg.vw);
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
