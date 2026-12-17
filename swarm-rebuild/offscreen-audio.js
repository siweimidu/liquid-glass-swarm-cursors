/*
 * Chrome MV3 Offscreen 独立双通道音频桥接外壳（v5.0.0）
 * 支持 3 套风格包、独立音乐/打字音量调节与本地/外链自定义音源。
 */
(() => {
  "use strict";

  const engine = new LiquidGlassGroove({ musicOn: true, typingOn: true });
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
          soundPack: engine.soundPack,
        });
      } catch (_) {}
    };

    port.onMessage.addListener((msg) => {
      if (engine.activePort !== port) return; // 旧连接迟到的 close/setMusic 等消息一律丢弃：不能杀死新会话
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
        case "setSoundPack":
          engine.setSoundPack(msg.pack);
          replyState();
          break;
        case "setVolumes":
          engine.setVolumes(msg.musicVol, msg.typingVol);
          break;
        case "setCustomAudio":
          engine.setCustomAudio({ customMusicUrl: msg.customMusicUrl, customTypingUrl: msg.customTypingUrl });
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
