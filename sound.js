/**
 * 開心鬥一番 · 歡樂連炸 專屬即時音效（重爆／鯨鳴／鷹嘯）與多語氣廣東話播報引擎
 */
(function (global) {
  "use strict";

  let ctx = null;
  let muted = false;
  let noiseBuffer = null;
  let staticManifest = null;
  const audioBlobCache = new Map();
  const decodedBufferCache = new Map();
  const activeBufferSources = new Set();
  const activeVoiceAudios = new Set();

  // 載入預先生成的靜態廣東話語音清單（讓 GitHub Pages／手機免後端即可播放神經網路人聲）
  fetch("./audio/manifest.json?v=38")
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => {
      if (m) staticManifest = m;
    })
    .catch(() => {});

  // iOS Safari / Android Chrome 首次觸控解鎖音效，並預載真實自然鯨鳴與鷹嘯音檔
  const REAL_SFX_URLS = {
    chain4: "./audio/sfx_chain4_whale.mp3?v=25",
    chain5: "./audio/sfx_chain5_eagle.mp3?v=25",
    rocket: "./audio/sfx_rocket_takeoff.m4a?v=34",
    bomb: "./audio/sfx_bomb_explode.m4a?v=33",
  };
  let realSfxPreloaded = false;
  function preloadRealSfx() {
    if (realSfxPreloaded) return;
    const ac = ensureCtx();
    if (!ac) return;
    realSfxPreloaded = true;
    Object.values(REAL_SFX_URLS).forEach((url) => {
      if (decodedBufferCache.has(url)) return;
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((arr) => (arr ? ac.decodeAudioData(arr) : null))
        .then((buf) => {
          if (buf) decodedBufferCache.set(url, buf);
        })
        .catch(() => {});
    });
  }
  const unlockAudio = () => {
    ensureCtx();
    preloadRealSfx();
  };
  global.addEventListener("touchstart", unlockAudio, { once: true, passive: true });
  global.addEventListener("pointerdown", unlockAudio, { once: true, passive: true });

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function getNoiseBuffer(ac) {
    if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
    const length = Math.floor(ac.sampleRate * 1.8);
    const buffer = ac.createBuffer(1, length, ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffer = buffer;
    return buffer;
  }

  function tone(freq, duration, type = "sine", gainVal = 0.14, delay = 0, pan = 0) {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    osc.connect(gain);
    if (typeof ac.createStereoPanner === "function" && pan !== 0) {
      const panner = ac.createStereoPanner();
      panner.pan.setValueAtTime(pan, now);
      gain.connect(panner);
      panner.connect(ac.destination);
    } else {
      gain.connect(ac.destination);
    }
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function noiseBurst(duration, filterType, freq, q, gainVal, delay = 0, pan = 0) {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);

    const filter = ac.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);

    const gain = ac.createGain();
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    if (typeof ac.createStereoPanner === "function" && pan !== 0) {
      const panner = ac.createStereoPanner();
      panner.pan.setValueAtTime(pan, now);
      gain.connect(panner);
      panner.connect(ac.destination);
    } else {
      gain.connect(ac.destination);
    }
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  function playSelect() {
    tone(740, 0.045, "triangle", 0.06);
  }

  function playCard() {
    tone(430, 0.075, "triangle", 0.11);
    tone(640, 0.055, "sine", 0.07, 0.025);
  }

  function playPass() {
    tone(250, 0.09, "sine", 0.07);
    tone(205, 0.11, "sine", 0.06, 0.05);
  }

  function playDoubleSeq() {
    [440, 554, 659, 880].forEach((f, idx) => tone(f, 0.14, "triangle", 0.11, idx * 0.06));
  }

  // 順子專屬音效（折扇展開清風聲＋清越玉磬五連音）
  function playStraight() {
    if (muted) return;
    const ac = ensureCtx();
    if (ac) {
      const dur = 0.36;
      const len = Math.max(1, Math.floor(ac.sampleRate * dur));
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
      }
      const src = ac.createBufferSource();
      src.buffer = buf;
      const flt = ac.createBiquadFilter();
      flt.type = "bandpass";
      flt.Q.value = 1.6;
      const now = ac.currentTime;
      flt.frequency.setValueAtTime(600, now);
      flt.frequency.exponentialRampToValueAtTime(2200, now + dur);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(flt);
      flt.connect(g);
      g.connect(ac.destination);
      src.start(now);
    }
    [587.33, 659.25, 783.99, 880, 1174.66].forEach((f, idx) => {
      tone(f, 0.28, "sine", 0.1, idx * 0.055);
      tone(f * 1.5, 0.16, "triangle", 0.04, idx * 0.055 + 0.012);
    });
  }

  function playAirplane() {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.45);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.9);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.96);
  }

  // 普通炸彈音效（溫和飽滿蘑菇雲爆破聲，離線備援 Web Audio）
  function playBomb() {
    if (muted) return;
    playUrlOverlapping(REAL_SFX_URLS.bomb).then((ok) => {
      if (!ok) {
        noiseBurst(0.45, "lowpass", 420, 1.0, 0.28, 0);
        tone(95, 0.42, "sine", 0.24, 0);
      }
    });
  }

  // 二連炸「雙炮齊響」專屬重爆音效：雙重巨爆衝擊波 + 密集連環炸裂聲
  function playChain2() {
    const ac = ensureCtx();
    if (!ac) return;
    // 左右雙重超重低音主爆
    [0, 0.16].forEach((delay, idx) => {
      const pan = idx === 0 ? -0.55 : 0.55;
      const now = ac.currentTime + delay;
      const sub = ac.createOscillator();
      const subGain = ac.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(135, now);
      sub.frequency.exponentialRampToValueAtTime(28, now + 0.55);
      subGain.gain.setValueAtTime(0.42, now);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
      sub.connect(subGain);
      subGain.connect(ac.destination);
      sub.start(now);
      sub.stop(now + 0.64);

      // 爆破衝擊轟鳴
      noiseBurst(0.62, "lowpass", 520, 0.9, 0.44, delay, pan);
      noiseBurst(0.32, "bandpass", 1400, 1.4, 0.28, delay + 0.02, pan);
    });

    // 八連炮仗急促炸裂火花
    for (let i = 0; i < 8; i++) {
      const pan = i % 2 === 0 ? -0.8 : 0.8;
      noiseBurst(0.09, "bandpass", 2100 + (i % 3) * 500, 2.0, 0.26, 0.04 + i * 0.075, pan);
    }
  }

  // 三連炸「三羊開泰」專屬音效：喜慶金鑼 + 五聲音階璀璨鐘鳴
  function playChain3() {
    noiseBurst(0.55, "bandpass", 1100, 1.8, 0.22, 0);
    tone(196, 0.85, "triangle", 0.2, 0);
    tone(293.66, 0.75, "sine", 0.14, 0.02);
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    notes.forEach((f, idx) => {
      tone(f, 0.36, "triangle", 0.15, 0.06 + idx * 0.085);
      tone(f * 2, 0.22, "sine", 0.06, 0.07 + idx * 0.085);
    });
  }

  // 四連炸「四海昇平」真實自然音效：座頭鯨長鳴＋澎湃海浪＋躍出落水巨響
  function playChain4() {
    if (muted) return;
    playUrlOverlapping(REAL_SFX_URLS.chain4).then((ok) => {
      if (!ok) {
        // 離線退回備援海浪
        noiseBurst(1.2, "bandpass", 650, 0.9, 0.2, 0);
      }
    });
  }

  // 五連炸「五嶽獨尊」真實自然音效：蒼鷹高亢長嘯＋山谷回響＋震撼天鼓
  function playChain5() {
    if (muted) return;
    // 震撼低音天鼓鋪底
    tone(72, 0.65, "sine", 0.24, 0);
    playUrlOverlapping(REAL_SFX_URLS.chain5).then((ok) => {
      if (!ok) {
        noiseBurst(0.4, "lowpass", 340, 1.0, 0.22, 0);
      }
    });
  }

  // 火箭升空轟鳴音效（真實多引擎點火升空爆裂聲，離線備援 Web Audio）
  function playRocket() {
    if (muted) return;
    playUrlOverlapping(REAL_SFX_URLS.rocket).then((ok) => {
      if (!ok) {
        noiseBurst(0.95, "lowpass", 520, 0.9, 0.28, 0);
        tone(82, 0.7, "sawtooth", 0.12, 0);
      }
    });
  }

  function playTick() {
    tone(920, 0.05, "square", 0.05);
  }

  function playWin(isWin) {
    if (isWin) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => tone(f, 0.22, "triangle", 0.14, idx * 0.09));
    } else {
      [392, 349.23, 311.13, 261.63].forEach((f, idx) => tone(f, 0.22, "sine", 0.12, idx * 0.1));
    }
  }

  function playEggSplat() {
    noiseBurst(0.14, "bandpass", 1350, 1.4, 0.24, 0);
    noiseBurst(0.18, "lowpass", 620, 0.9, 0.22, 0.03);
    tone(220, 0.12, "triangle", 0.12, 0);
  }

  function playFlowerBloom() {
    [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5].forEach((f, idx) => {
      tone(f, 0.28, "triangle", 0.09, idx * 0.045);
      tone(f * 2, 0.16, "sine", 0.04, idx * 0.045 + 0.015);
    });
  }

  function playSquidSplash() {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.32);
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.38);
    noiseBurst(0.36, "lowpass", 880, 0.8, 0.32, 0.02);
    noiseBurst(0.24, "bandpass", 1600, 1.2, 0.2, 0.08);
  }

  function speakBrowserCantonese(text, opts = {}) {
    if (!global.speechSynthesis) return;
    try {
      const utter = new SpeechSynthesisUtterance(text);
      const voices = global.speechSynthesis.getVoices();
      const hkVoice =
        voices.find((v) => /zh[-_]hk/i.test(v.lang)) ||
        voices.find((v) => /Sinji|Cantonese|香港/i.test(v.name)) ||
        voices.find((v) => /zh/i.test(v.lang));
      if (hkVoice) utter.voice = hkVoice;
      utter.lang = "zh-HK";
      utter.rate = opts.browserRate || (opts.excited ? 1.15 : 1.05);
      utter.pitch = opts.browserPitch || (opts.excited ? 1.18 : 1.06);
      global.speechSynthesis.speak(utter);
    } catch {
      /* ignore */
    }
  }

  /**
   * 透過 Web Audio API 疊加播放音檔（iOS Safari／Android／電腦皆可多段人聲自然重疊不被中斷）
   */
  async function playUrlOverlapping(url) {
    if (muted || !url) return false;
    const ac = ensureCtx();
    if (ac) {
      try {
        let buffer = decodedBufferCache.get(url);
        if (!buffer) {
          const res = await fetch(url);
          if (!res.ok) throw new Error("fetch failed");
          const arr = await res.arrayBuffer();
          buffer = await ac.decodeAudioData(arr);
          decodedBufferCache.set(url, buffer);
        }
        if (muted) return true;
        if (ac.state === "suspended") {
          await ac.resume().catch(() => {});
        }
        const src = ac.createBufferSource();
        src.buffer = buffer;
        src.connect(ac.destination);
        activeBufferSources.add(src);
        src.onended = () => activeBufferSources.delete(src);
        src.start(0);
        return true;
      } catch {
        /* 退回多實例 HTMLAudioElement */
      }
    }

    try {
      const audio = new Audio(url);
      activeVoiceAudios.add(audio);
      const cleanup = () => activeVoiceAudios.delete(audio);
      audio.addEventListener("ended", cleanup, { once: true });
      audio.addEventListener("error", cleanup, { once: true });
      await audio.play();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 廣東話人聲朗讀（允許重疊播放，不會被下一張出牌語音中斷）
   */
  async function speakCantonese(text, excitedOrOpts = false) {
    if (muted || !text) return;
    const opts =
      typeof excitedOrOpts === "object" && excitedOrOpts !== null
        ? excitedOrOpts
        : { excited: Boolean(excitedOrOpts) };
    const key = JSON.stringify([text, opts.excited || false, opts.rate || "", opts.pitch || "", opts.volume || "", opts.voiceGender || "female", Boolean(opts.fixPaai2)]);

    // 1. 優先使用預先生成的靜態廣東話 MP3（GitHub Pages／手機／電腦皆支援重疊播放）
    const staticUrl = staticManifest && staticManifest[text];
    if (staticUrl) {
      const ok = await playUrlOverlapping(staticUrl);
      if (ok) return;
    }

    try {
      let url = audioBlobCache.get(key);
      if (!url) {
        const res = await fetch("./api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            excited: Boolean(opts.excited),
            rate: opts.rate || null,
            pitch: opts.pitch || null,
            volume: opts.volume || null,
            voiceGender: opts.voiceGender || "female",
            fixPaai2: Boolean(opts.fixPaai2),
          }),
        });
        const ctype = res.headers.get("Content-Type") || "";
        if (res.ok && (ctype.includes("audio/mpeg") || ctype.includes("audio/wav"))) {
          const blob = await res.blob();
          url = URL.createObjectURL(blob);
          audioBlobCache.set(key, url);
        } else {
          speakBrowserCantonese(text, opts);
          return;
        }
      }
      const ok = await playUrlOverlapping(url);
      if (!ok) speakBrowserCantonese(text, opts);
    } catch {
      speakBrowserCantonese(text, opts);
    }
  }

  function setMuted(val) {
    muted = Boolean(val);
    if (muted) {
      for (const src of activeBufferSources) {
        try { src.stop(); } catch { /* ignore */ }
      }
      activeBufferSources.clear();
      for (const audio of activeVoiceAudios) {
        try { audio.pause(); } catch { /* ignore */ }
      }
      activeVoiceAudios.clear();
      if (global.speechSynthesis) {
        global.speechSynthesis.cancel();
      }
    }
  }

  function isMuted() {
    return muted;
  }

  global.DoudizhuSound = {
    playSelect,
    playCard,
    playPass,
    playDoubleSeq,
    playStraight,
    playAirplane,
    playBomb,
    playChain2,
    playChain3,
    playChain4,
    playChain5,
    playRocket,
    playTick,
    playWin,
    playEggSplat,
    playFlowerBloom,
    playSquidSplash,
    speakCantonese,
    setMuted,
    isMuted,
  };
})(window);
