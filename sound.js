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
  fetch("./audio/manifest.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => {
      if (m) staticManifest = m;
    })
    .catch(() => {});

  // iOS Safari / Android Chrome 首次觸控解鎖音效
  const unlockAudio = () => {
    ensureCtx();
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

  // 普通炸彈音效
  function playBomb() {
    noiseBurst(0.38, "lowpass", 420, 1.2, 0.3, 0);
    tone(110, 0.34, "sawtooth", 0.16, 0);
    tone(65, 0.4, "sine", 0.22, 0.02);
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

  // 四連炸「四海昇平」專屬音效：深海鯨魚長鳴 + 澎湃海浪 + 青藍和弦
  function playChain4() {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime;

    // 1. 深海鯨魚長鳴（滑音共振 + 溫潤顫音）
    const whaleOsc = ac.createOscillator();
    const whaleHarm = ac.createOscillator();
    const lfo = ac.createOscillator();
    const lfoGain = ac.createGain();
    const whaleFilter = ac.createBiquadFilter();
    const whaleGain = ac.createGain();

    whaleOsc.type = "sine";
    whaleOsc.frequency.setValueAtTime(175, now);
    whaleOsc.frequency.exponentialRampToValueAtTime(420, now + 0.42);
    whaleOsc.frequency.exponentialRampToValueAtTime(290, now + 0.85);
    whaleOsc.frequency.exponentialRampToValueAtTime(145, now + 1.38);

    whaleHarm.type = "triangle";
    whaleHarm.frequency.setValueAtTime(350, now);
    whaleHarm.frequency.exponentialRampToValueAtTime(840, now + 0.42);
    whaleHarm.frequency.exponentialRampToValueAtTime(580, now + 0.85);
    whaleHarm.frequency.exponentialRampToValueAtTime(290, now + 1.38);

    lfo.frequency.setValueAtTime(5.5, now);
    lfoGain.gain.setValueAtTime(12, now);
    lfo.connect(lfoGain);
    lfoGain.connect(whaleOsc.frequency);

    whaleFilter.type = "lowpass";
    whaleFilter.frequency.setValueAtTime(950, now);

    whaleGain.gain.setValueAtTime(0.001, now);
    whaleGain.gain.linearRampToValueAtTime(0.26, now + 0.2);
    whaleGain.gain.setValueAtTime(0.24, now + 0.9);
    whaleGain.gain.exponentialRampToValueAtTime(0.001, now + 1.42);

    const harmGain = ac.createGain();
    harmGain.gain.setValueAtTime(0.08, now);

    whaleOsc.connect(whaleFilter);
    whaleHarm.connect(harmGain);
    harmGain.connect(whaleFilter);
    whaleFilter.connect(whaleGain);
    whaleGain.connect(ac.destination);

    lfo.start(now);
    whaleOsc.start(now);
    whaleHarm.start(now);
    lfo.stop(now + 1.45);
    whaleOsc.stop(now + 1.45);
    whaleHarm.stop(now + 1.45);

    // 2. 海浪湧動
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);
    const waveFilter = ac.createBiquadFilter();
    waveFilter.type = "bandpass";
    waveFilter.frequency.setValueAtTime(200, now);
    waveFilter.frequency.exponentialRampToValueAtTime(1400, now + 0.55);
    waveFilter.frequency.exponentialRampToValueAtTime(300, now + 1.35);
    const waveGain = ac.createGain();
    waveGain.gain.setValueAtTime(0.02, now);
    waveGain.gain.linearRampToValueAtTime(0.18, now + 0.4);
    waveGain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
    src.connect(waveFilter);
    waveFilter.connect(waveGain);
    waveGain.connect(ac.destination);
    src.start(now);
    src.stop(now + 1.42);
  }

  // 五連炸「五嶽獨尊」專屬音效：雄鷹長嘯 + 震撼天鼓 + 巍峨山岳史詩和弦
  function playChain5() {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime;

    // 1. 雄鷹高亢長嘯（尖銳滑降嘯聲 + 喉音嘶鳴 + 山谷迴音）
    [0, 0.24].forEach((echoDelay, idx) => {
      const t0 = now + echoDelay;
      const volScale = idx === 0 ? 1.0 : 0.35;

      const osc = ac.createOscillator();
      const fm = ac.createOscillator();
      const fmGain = ac.createGain();
      const bp = ac.createBiquadFilter();
      const gain = ac.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(2950, t0);
      osc.frequency.exponentialRampToValueAtTime(3450, t0 + 0.08);
      osc.frequency.exponentialRampToValueAtTime(2150, t0 + 0.55);
      osc.frequency.exponentialRampToValueAtTime(1650, t0 + 0.92);

      // 高頻粗礪顫音營造真實鷹鳴質感
      fm.frequency.setValueAtTime(42, t0);
      fmGain.gain.setValueAtTime(95, t0);
      fm.connect(fmGain);
      fmGain.connect(osc.frequency);

      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2500, t0);
      bp.Q.setValueAtTime(3.2, t0);

      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.24 * volScale, t0 + 0.06);
      gain.gain.setValueAtTime(0.2 * volScale, t0 + 0.48);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.98);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(ac.destination);

      fm.start(t0);
      osc.start(t0);
      fm.stop(t0 + 1.0);
      osc.stop(t0 + 1.0);
    });

    // 2. 震撼天鼓 + 巍峨五嶽史詩和弦
    tone(72, 0.7, "sine", 0.32, 0);
    noiseBurst(0.32, "lowpass", 340, 1.0, 0.26, 0);
    [164.81, 246.94, 329.63, 493.88, 659.25].forEach((f, idx) => {
      tone(f, 1.15, "triangle", 0.1, 0.15 + idx * 0.055);
    });
  }

  function playRocket() {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.58);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.74);
    noiseBurst(0.65, "bandpass", 950, 0.8, 0.2, 0);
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
    playSquidSplash,
    speakCantonese,
    setMuted,
    isMuted,
  };
})(window);
