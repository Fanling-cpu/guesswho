/**
 * 開心鬥一番 · 歡樂連炸 主遊戲控制器
 * 支援 1～3 人連線（Firebase Realtime Database，自動補 AI）、流暢廣東話語音、雲端戰績紀錄
 */
(function (global) {
  "use strict";

  const E = global.DoudizhuEngine;
  const AI = global.DoudizhuAI;
  const SND = global.DoudizhuSound;
  const Auth = global.MilesAuth;

  const SETTINGS_KEY = "happy_doudizhu_chain_bomb_v3";
  const ROOM_ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

  const DEFAULT_SETTINGS = {
    humanCount: 1, // 1 | 2 | 3
    cap: 0, // 0 代表不封頂
    rounds: 6, // 0 代表無限局
    turnTimer: 20, // 0 代表不限時
    baseBet: 1000,
  };

  let settings = loadSettings();
  let fxTimeoutId = null;

  // 連線狀態（單機 1 人時 online.active = false）
  const online = {
    active: false,
    roomCode: "",
    mySeat: 0,
    ref: null,
    lastEventSeq: 0,
    lastRecordedRound: 0,
    aiScheduledKey: "",
  };

  const state = {
    inMatch: false,
    round: 0,
    phase: "idle", // idle | lobby | bidding | playing | round_end | match_end
    players: [
      { id: 0, name: "玩家 1", isHuman: true, joined: true, coins: 0, hand: [], playsCount: 0, bombsPlayed: 0 },
      { id: 1, name: "銅鑼灣地主", isHuman: false, joined: true, coins: 0, hand: [], playsCount: 0, bombsPlayed: 0 },
      { id: 2, name: "旺角雀聖", isHuman: false, joined: true, coins: 0, hand: [], playsCount: 0, bombsPlayed: 0 },
    ],
    bottom: [],
    landlordIndex: -1,
    currentTurn: 0,
    bidStarter: 0,
    bidStep: 0,
    bidCalledBy: -1,
    bidPassed: [false, false, false],
    grabCount: 0,
    bombMult: 1,
    springMult: 1,
    springLabel: "",
    roundMaxChain: 0,
    matchMaxMult: 2,
    matchTotalBombs: 0,
    lastPlay: null,
    lastPlayer: -1,
    passCount: 0,
    selectedIds: new Set(),
    hintList: [],
    hintCursor: 0,
    autoPlay: false,
    consecutiveTimeouts: 0,
    turnSecondsLeft: 0,
    turnIntervalId: null,
    aiTimeoutId: null,
    playedCardsGlobal: [],
    lastRoundDeltas: [0, 0, 0],
    lastWinner: -1,
    eventSeq: 0,
    stateRev: 0,
    readyForNext: [false, false, false],
  };

  const el = {
    arena: document.getElementById("arena"),
    fxOverlay: document.getElementById("fx-overlay"),
    hudRound: document.getElementById("hud-round"),
    hudRoom: document.getElementById("hud-room"),
    hudBase: document.getElementById("hud-base"),
    hudCap: document.getElementById("hud-cap"),
    hudMult: document.getElementById("hud-mult"),
    hudChainTag: document.getElementById("hud-chain-tag"),
    multDetailBtn: document.getElementById("mult-detail-btn"),
    soundToggleBtn: document.getElementById("sound-toggle-btn"),
    rulesBtn: document.getElementById("rules-btn"),
    endMatchBtn: document.getElementById("end-match-btn"),
    restartMatchBtn: document.getElementById("restart-match-btn"),
    peekTableBtn: document.getElementById("peek-table-btn"),
    returnResultBtn: document.getElementById("return-result-btn"),
    selfProfile: document.getElementById("self-profile"),
    propPicker: document.getElementById("prop-picker"),
    propFlowerBtn: document.getElementById("prop-flower-btn"),
    propEggBtn: document.getElementById("prop-egg-btn"),
    propSquidBtn: document.getElementById("prop-squid-btn"),
    propSquidCount: document.getElementById("prop-squid-count"),
    propFxLayer: document.getElementById("prop-fx-layer"),
    bottomCards: document.getElementById("bottom-cards"),
    phaseBanner: document.getElementById("phase-banner"),
    handTray: document.getElementById("hand-tray"),
    actionButtons: document.getElementById("action-buttons"),
    timer0: document.getElementById("timer-0"),
    timer0Text: document.getElementById("timer-0-text"),
    autoPlayBtn: document.getElementById("auto-play-btn"),

    // 設定彈窗
    setupModal: document.getElementById("setup-modal"),
    closeSetupBtn: document.getElementById("close-setup-btn"),
    setupForm: document.getElementById("setup-form"),
    cfgUncapped: document.getElementById("cfg-uncapped"),
    cfgCapInput: document.getElementById("cfg-cap-input"),
    cfgInfiniteRounds: document.getElementById("cfg-infinite-rounds"),
    cfgRoundsInput: document.getElementById("cfg-rounds-input"),
    cfgNoTimer: document.getElementById("cfg-no-timer"),
    cfgTimerInput: document.getElementById("cfg-timer-input"),
    cfgBaseInput: document.getElementById("cfg-base-input"),
    basePreview: document.getElementById("base-preview"),
    joinCodeInput: document.getElementById("join-code-input"),
    joinRoomBtn: document.getElementById("join-room-btn"),
    rejoinRoomBtn: document.getElementById("rejoin-room-btn"),

    // 連線等候大廳
    lobbyModal: document.getElementById("lobby-modal"),
    lobbyCode: document.getElementById("lobby-code"),
    lobbySeats: document.getElementById("lobby-seats"),
    leaveLobbyBtn: document.getElementById("leave-lobby-btn"),

    // 倍數與結算彈窗
    multModal: document.getElementById("mult-modal"),
    closeMultBtn: document.getElementById("close-mult-btn"),
    multBreakdown: document.getElementById("mult-breakdown"),
    resultModal: document.getElementById("result-modal"),
    resultBanner: document.getElementById("result-banner"),
    resultMeta: document.getElementById("result-meta"),
    resultTbody: document.getElementById("result-tbody"),
    resultStats: document.getElementById("result-stats"),
    resultSettingsBtn: document.getElementById("result-settings-btn"),
    nextRoundBtn: document.getElementById("next-round-btn"),
  };

  // 座位視角轉換：自己永遠在畫面下方 slot 0，下家在右 slot 1，上家在左 slot 2
  function mySeat() {
    return online.active ? online.mySeat : 0;
  }
  function seatToSlot(seatIdx) {
    return (seatIdx - mySeat() + 3) % 3;
  }
  function slotToSeat(slotIdx) {
    return (mySeat() + slotIdx) % 3;
  }

  function getMyDisplayName() {
    const u = Auth ? Auth.getCurrentUsername() : "";
    return u || "你（連炸高手）";
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  function fmtNum(n) {
    return Math.round(n).toLocaleString("zh-HK");
  }

  function fmtCompact(n) {
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(abs % 1e8 === 0 ? 0 : 2)}億`;
    if (abs >= 1e4 && abs % 1000 === 0) return `${sign}${(abs / 1e4).toFixed(abs % 1e4 === 0 ? 0 : 1)}萬`;
    return fmtNum(n);
  }

  function clearTimers() {
    if (state.turnIntervalId) {
      clearInterval(state.turnIntervalId);
      state.turnIntervalId = null;
    }
    if (state.aiTimeoutId) {
      clearTimeout(state.aiTimeoutId);
      state.aiTimeoutId = null;
    }
  }

  function getPublicMultiplier(includeCap = true) {
    const baseMult = 3; // 初始倍數為 3
    const bidMult = Math.pow(2, state.grabCount);
    const raw = baseMult * bidMult * state.bombMult * state.springMult;
    if (includeCap && settings.cap > 0) {
      return Math.min(raw, settings.cap);
    }
    return raw;
  }

  function buildCardElement(card, opts = {}) {
    const { selectable = false, faceDown = false, isBombGold = false, chainTag = "" } = opts;
    const div = document.createElement("div");
    div.className = `card ${card.color}${card.isJoker ? " joker" : ""}${faceDown ? " back" : ""}${isBombGold && !faceDown ? " bomb-gold" : ""}`;
    div.dataset.id = String(card.id);

    if (!faceDown) {
      if (selectable && state.selectedIds.has(card.id)) div.classList.add("selected");
      if (chainTag) {
        const tag = document.createElement("span");
        tag.className = "chain-tag";
        tag.textContent = chainTag;
        div.appendChild(tag);
      }

      const corner = document.createElement("div");
      corner.className = "card-corner";
      const rankEl = document.createElement("span");
      rankEl.className = "card-rank";
      rankEl.textContent = card.label;
      const suitEl = document.createElement("span");
      suitEl.className = "card-suit";
      suitEl.textContent = card.isJoker ? "" : card.symbol;
      corner.appendChild(rankEl);
      corner.appendChild(suitEl);

      const art = document.createElement("div");
      art.className = "card-center-art";
      art.textContent = card.isJoker ? (card.rank === 17 ? "🃏" : "🎭") : card.symbol;

      div.appendChild(corner);
      div.appendChild(art);
    }
    return div;
  }

  // --- 無方框立體與全螢幕特效 ---
  function buildFirecrackerSvg(cls) {
    return `
      <svg class="${cls}" viewBox="0 0 120 180" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M60 36 C62 18, 76 14, 86 10" stroke="#fde047" stroke-width="5" stroke-linecap="round"/>
        <circle cx="88" cy="10" r="9" fill="#fef08a"/>
        <circle cx="88" cy="10" r="15" fill="#f97316" opacity="0.55"/>
        <rect x="34" y="36" width="52" height="114" rx="14" fill="url(#crkRed)"/>
        <rect x="34" y="50" width="52" height="14" fill="#facc15"/>
        <rect x="34" y="122" width="52" height="14" fill="#facc15"/>
        <text x="60" y="102" text-anchor="middle" fill="#fef08a" font-size="30" font-weight="900">炮</text>
        <defs>
          <linearGradient id="crkRed" x1="34" y1="36" x2="86" y2="150" gradientUnits="userSpaceOnUse">
            <stop stop-color="#ef4444"/><stop offset="0.55" stop-color="#dc2626"/><stop offset="1" stop-color="#7f1d1d"/>
          </linearGradient>
        </defs>
      </svg>`;
  }

  function buildFxHtml(type) {
    function renderActionWord(ch, cls, x, y, size, strokeColor, strokeW, gradId, rimColor) {
      return `
        <g class="fx-calli-char ${cls}">
          <g class="fx-action-skew">
            <text class="fx-action-text" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="${strokeColor}" stroke="${strokeColor}" stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round">${ch}</text>
            <text class="fx-action-text" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="none" stroke="${rimColor}" stroke-width="3.2" stroke-linejoin="round" opacity="0.9">${ch}</text>
            <text class="fx-action-text" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="url(#${gradId})">${ch}</text>
          </g>
        </g>`;
    }

    function renderCalliChar(ch, cls, x, y, size, rot, strokeColor, strokeW, gradId, rimColor) {
      const outerOpen = rot ? `<g transform="rotate(${rot} ${x} ${y})">` : "<g>";
      return `
        ${outerOpen}
          <g class="fx-calli-char ${cls}">
            <text class="fx-calli-text" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="${strokeColor}" stroke="${strokeColor}" stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round">${ch}</text>
            <text class="fx-calli-text" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="none" stroke="${rimColor}" stroke-width="3.2" stroke-linejoin="round" opacity="0.88">${ch}</text>
            <text class="fx-calli-text" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="url(#${gradId})">${ch}</text>
          </g>
        </g>`;
    }

    function renderSerifChar(ch, cls, x, y, size, rot, strokeColor, strokeW, gradId, rimColor) {
      return `
        <g transform="translate(${x}, ${y}) rotate(${rot})">
          <g class="fx-calli-char ${cls}">
            <text class="fx-serif-text" x="0" y="0" text-anchor="middle" dominant-baseline="central" font-size="${size}" fill="none" stroke="${strokeColor}" stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round">${ch}</text>
            <text class="fx-serif-text" x="0" y="0" text-anchor="middle" dominant-baseline="central" font-size="${size}" fill="url(#${gradId})" stroke="${rimColor}" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke fill">${ch}</text>
          </g>
        </g>`;
    }

    if (type === "rocket") {
      return `
        <div class="fx-scene fx-scene-rocket">
          <canvas class="fx-particle-canvas"></canvas>
          <svg class="fx-calli-svg fx-misc-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="fx-rk-hull" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#64748b"/>
                <stop offset="25%" stop-color="#f1f5f9"/>
                <stop offset="48%" stop-color="#ffffff"/>
                <stop offset="76%" stop-color="#cbd5e1"/>
                <stop offset="100%" stop-color="#334155"/>
              </linearGradient>
              <linearGradient id="fx-rk-red" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#7f1d1d"/>
                <stop offset="35%" stop-color="#ef4444"/>
                <stop offset="65%" stop-color="#dc2626"/>
                <stop offset="100%" stop-color="#450a0a"/>
              </linearGradient>
              <linearGradient id="fx-rk-gold" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#92400e"/>
                <stop offset="45%" stop-color="#fde047"/>
                <stop offset="100%" stop-color="#b45309"/>
              </linearGradient>
              <linearGradient id="fx-rk-glass" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#e0f2fe"/>
                <stop offset="42%" stop-color="#38bdf8"/>
                <stop offset="100%" stop-color="#0369a1"/>
              </linearGradient>
              <linearGradient id="fx-rk-flame-out" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="28%" stop-color="#fde047"/>
                <stop offset="68%" stop-color="#f97316" stop-opacity="0.85"/>
                <stop offset="100%" stop-color="#dc2626" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-rk-flame-in" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="60%" stop-color="#fef08a"/>
                <stop offset="100%" stop-color="#fb923c" stop-opacity="0"/>
              </linearGradient>
              <radialGradient id="fx-rk-pad" cx="50%" cy="94%" r="54%">
                <stop offset="0%" stop-color="#fffbeb" stop-opacity="0.88"/>
                <stop offset="32%" stop-color="#fb923c" stop-opacity="0.48"/>
                <stop offset="68%" stop-color="#9a3412" stop-opacity="0.22"/>
                <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
              </radialGradient>
              <linearGradient id="fx-rk-txt" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="38%" stop-color="#fde047"/>
                <stop offset="76%" stop-color="#f97316"/>
                <stop offset="100%" stop-color="#dc2626"/>
              </linearGradient>
            </defs>
            <rect class="fx-rk-pad-glow" x="0" y="0" width="1600" height="900" fill="url(#fx-rk-pad)"/>
            <g transform="translate(800, 440)">
              <g class="fx-rk-vehicle">
                <g transform="translate(0, 188)">
                  <g class="fx-rk-flame">
                    <path d="M-48,0 C-92,120 -80,268 -16,385 C-4,405 4,405 16,385 C80,268 92,120 48,0 Z" fill="url(#fx-rk-flame-out)"/>
                    <path d="M-28,0 C-50,95 -40,200 -6,295 C0,312 0,312 6,295 C40,200 50,95 28,0 Z" fill="url(#fx-rk-flame-in)"/>
                    <polygon points="0,32 18,62 0,92 -18,62" fill="#ffffff" opacity="0.92"/>
                    <polygon points="0,104 13,130 0,156 -13,130" fill="#fef08a" opacity="0.78"/>
                  </g>
                </g>
                <path d="M-56,72 L-122,190 L-98,205 L-52,162 Z" fill="url(#fx-rk-red)" stroke="#450a0a" stroke-width="2"/>
                <path d="M56,72 L122,190 L98,205 L52,162 Z" fill="url(#fx-rk-red)" stroke="#450a0a" stroke-width="2"/>
                <line x1="-60" y1="86" x2="-112" y2="184" stroke="#fde047" stroke-width="2.5" opacity="0.8"/>
                <line x1="60" y1="86" x2="112" y2="184" stroke="#fde047" stroke-width="2.5" opacity="0.8"/>
                <path d="M-76,42 C-76,12 -64,-2 -58,-2 L-50,42 L-50,174 L-76,174 Z" fill="url(#fx-rk-hull)" stroke="#334155" stroke-width="1.6"/>
                <path d="M76,42 C76,12 64,-2 58,-2 L50,42 L50,174 L76,174 Z" fill="url(#fx-rk-hull)" stroke="#334155" stroke-width="1.6"/>
                <rect x="-76" y="138" width="26" height="10" fill="url(#fx-rk-red)"/>
                <rect x="50" y="138" width="26" height="10" fill="url(#fx-rk-red)"/>
                <path d="M-42,166 L-52,194 L52,194 L42,166 Z" fill="#1e293b" stroke="#64748b" stroke-width="2"/>
                <rect x="-48" y="160" width="96" height="14" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="1.4"/>
                <path d="M0,-275 C42,-220 62,-135 58,30 L52,166 L-52,166 L-58,30 C-62,-135 -42,-220 0,-275 Z" fill="url(#fx-rk-hull)" stroke="#334155" stroke-width="2.2"/>
                <path d="M0,-275 C26,-240 44,-195 51,-152 L-51,-152 C-44,-195 -26,-240 0,-275 Z" fill="url(#fx-rk-red)"/>
                <rect x="-52" y="-154" width="104" height="11" rx="2" fill="url(#fx-rk-gold)"/>
                <rect x="-56" y="108" width="112" height="12" rx="2" fill="url(#fx-rk-red)"/>
                <rect x="-55" y="120" width="110" height="5" fill="url(#fx-rk-gold)"/>
                <circle cx="0" cy="-64" r="32" fill="#1e293b" stroke="url(#fx-rk-gold)" stroke-width="5"/>
                <circle cx="0" cy="-64" r="24" fill="url(#fx-rk-glass)"/>
                <ellipse cx="-7" cy="-72" rx="8" ry="4.5" transform="rotate(-30 -7 -72)" fill="#ffffff" opacity="0.85"/>
                <line x1="-54" y1="18" x2="54" y2="18" stroke="#64748b" stroke-width="1.5" opacity="0.55"/>
                <path d="M-8,88 L-10,192 L10,192 L8,88 Z" fill="url(#fx-rk-red)" stroke="#450a0a" stroke-width="1.5"/>
              </g>
            </g>
            <g>
              ${renderActionWord("火", "fx-ch-1", 695, 575, 168, "#7c1d11", 22, "fx-rk-txt", "#fffbeb")}
              ${renderActionWord("箭", "fx-ch-2", 905, 575, 168, "#7c1d11", 22, "fx-rk-txt", "#fffbeb")}
            </g>
          </svg>
        </div>`;
    }

    function renderFirecrackerGlyph(x, y, angle, scale = 1) {
      return `
        <g transform="translate(${x}, ${y}) rotate(${angle}) scale(${scale})">
          <path d="M-4,56 Q-9,74 -6,86 M0,56 L0,90 M4,56 Q9,74 6,86" stroke="#f59e0b" stroke-width="2.4" stroke-linecap="round" fill="none" opacity="0.9"/>
          <circle cx="0" cy="54" r="5" fill="#fde047" stroke="#991b1b" stroke-width="1.5"/>
          <rect x="-17" y="-44" width="34" height="92" rx="7" fill="url(#fx-fc-red)" stroke="#450a0a" stroke-width="2.2"/>
          <rect x="-17" y="-36" width="34" height="10" fill="url(#fx-fc-gold)"/>
          <rect x="-17" y="30" width="34" height="10" fill="url(#fx-fc-gold)"/>
          <polygon points="0,-16 11,2 0,20 -11,2" fill="url(#fx-fc-gold)" opacity="0.92"/>
          <polygon points="0,-10 6,2 0,14 -6,2" fill="#991b1b"/>
          <circle cx="0" cy="2" r="2.6" fill="#fef08a"/>
          <ellipse cx="0" cy="-44" rx="16" ry="5" fill="#7f1d1d" stroke="#f59e0b" stroke-width="1.6"/>
          <path d="M0,-45 C2,-58 10,-62 15,-69" stroke="#d97706" stroke-width="3.2" stroke-linecap="round" fill="none"/>
          <g transform="translate(16, -70)">
            <circle r="13" fill="url(#fx-fc-spark)"/>
            <path d="M-16,0 L16,0 M0,-16 L0,16 M-11,-11 L11,11 M11,-11 L-11,11" stroke="#fffbeb" stroke-width="2.2" stroke-linecap="round"/>
            <circle r="4.5" fill="#ffffff"/>
          </g>
        </g>`;
    }

    if (type === "chain2") {
      return `
        <div class="fx-scene fx-scene-chain2">
          <canvas class="fx-chain2-canvas"></canvas>
          <svg class="fx-calli-svg fx-chain2-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="fx-fc-red" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#6b0f0f"/>
                <stop offset="28%" stop-color="#dc2626"/>
                <stop offset="52%" stop-color="#f87171"/>
                <stop offset="76%" stop-color="#b91c1c"/>
                <stop offset="100%" stop-color="#450a0a"/>
              </linearGradient>
              <linearGradient id="fx-fc-gold" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#92400e"/>
                <stop offset="35%" stop-color="#fde047"/>
                <stop offset="55%" stop-color="#fffbeb"/>
                <stop offset="80%" stop-color="#d97706"/>
                <stop offset="100%" stop-color="#78350f"/>
              </linearGradient>
              <radialGradient id="fx-fc-spark">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="1"/>
                <stop offset="35%" stop-color="#fde047" stop-opacity="0.95"/>
                <stop offset="72%" stop-color="#f97316" stop-opacity="0.55"/>
                <stop offset="100%" stop-color="#dc2626" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="fx-c2-flash" cx="50%" cy="48%" r="54%">
                <stop offset="0%" stop-color="#fef08a" stop-opacity="0.52"/>
                <stop offset="28%" stop-color="#ea580c" stop-opacity="0.38"/>
                <stop offset="62%" stop-color="#7f1d1d" stop-opacity="0.3"/>
                <stop offset="100%" stop-color="#1a0303" stop-opacity="0"/>
              </radialGradient>
              <linearGradient id="fx-c2-swoosh" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#b91c1c" stop-opacity="0"/>
                <stop offset="18%" stop-color="#dc2626" stop-opacity="0.46"/>
                <stop offset="50%" stop-color="#f97316" stop-opacity="0.55"/>
                <stop offset="82%" stop-color="#dc2626" stop-opacity="0.46"/>
                <stop offset="100%" stop-color="#b91c1c" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-g2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#fffde7"/>
                <stop offset="34%" stop-color="#fde047"/>
                <stop offset="70%" stop-color="#f59e0b"/>
                <stop offset="100%" stop-color="#ea580c"/>
              </linearGradient>
            </defs>
            <rect class="fx-c2-veil" x="0" y="0" width="1600" height="900" fill="url(#fx-c2-flash)"/>
            <g class="fx-c2-shock">
              <ellipse cx="800" cy="465" rx="340" ry="220" fill="none" stroke="#fde047" stroke-width="18" stroke-opacity="0.16"/>
              <ellipse cx="800" cy="465" rx="340" ry="220" fill="none" stroke="#fde047" stroke-width="5" stroke-opacity="0.58"/>
            </g>
            <g class="fx-c2-shock-2">
              <ellipse cx="800" cy="465" rx="440" ry="285" fill="none" stroke="#f97316" stroke-width="14" stroke-opacity="0.14"/>
              <ellipse cx="800" cy="465" rx="440" ry="285" fill="none" stroke="#f97316" stroke-width="4" stroke-opacity="0.45"/>
            </g>
            <path class="fx-brush-swoosh" d="M350,555 C520,340 1080,340 1250,545" stroke="#fde047" stroke-width="5" stroke-opacity="0.5" fill="none" stroke-linecap="round"/>
            <path class="fx-brush-swoosh" d="M390,375 C600,590 1000,590 1210,385" stroke="#fb923c" stroke-width="4" stroke-opacity="0.42" fill="none" stroke-linecap="round"/>
            <g class="fx-c2-row-left">
              <path d="M120,315 Q255,365 385,435" stroke="#fde047" stroke-width="5" fill="none" stroke-linecap="round"/>
              <path d="M120,315 Q255,365 385,435" stroke="#dc2626" stroke-width="2.5" stroke-dasharray="8 6" fill="none"/>
              ${renderFirecrackerGlyph(138, 355, -24, 1.12)}
              ${renderFirecrackerGlyph(214, 392, -16, 1.18)}
              ${renderFirecrackerGlyph(294, 424, -8,  1.22)}
              ${renderFirecrackerGlyph(376, 452, 0,   1.16)}
            </g>
            <g class="fx-c2-row-right">
              <path d="M1480,315 Q1345,365 1215,435" stroke="#fde047" stroke-width="5" fill="none" stroke-linecap="round"/>
              <path d="M1480,315 Q1345,365 1215,435" stroke="#dc2626" stroke-width="2.5" stroke-dasharray="8 6" fill="none"/>
              ${renderFirecrackerGlyph(1462, 355, 24, 1.12)}
              ${renderFirecrackerGlyph(1386, 392, 16, 1.18)}
              ${renderFirecrackerGlyph(1306, 424, 8,  1.22)}
              ${renderFirecrackerGlyph(1224, 452, 0,  1.16)}
            </g>
            <path class="fx-brush-swoosh" d="M415,475 Q800,405 1185,468" stroke="url(#fx-c2-swoosh)" stroke-width="76" stroke-linecap="round" fill="none"/>
            <path class="fx-brush-swoosh" d="M445,510 Q800,458 1155,500" stroke="#fef08a" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round" fill="none"/>
            <g>
              ${renderCalliChar("雙", "fx-ch-1", 536, 495, 174, -4,  "#991b1b", 22, "fx-g2", "#fef9c3")}
              ${renderCalliChar("炮", "fx-ch-2", 712, 476, 158, 2.5, "#991b1b", 21, "fx-g2", "#fef9c3")}
              ${renderCalliChar("齊", "fx-ch-3", 884, 502, 160, -2.5,"#991b1b", 21, "fx-g2", "#fef9c3")}
              ${renderCalliChar("響", "fx-ch-4", 1064, 480, 178, 3.5,"#991b1b", 22, "fx-g2", "#fef9c3")}
            </g>
          </svg>
        </div>`;
    }

    if (type === "chain3") {
      return `
        <div class="fx-scene fx-scene-chain3">
          <svg class="fx-unified-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <radialGradient id="fx-vig3" cx="50%" cy="45%" r="68%">
                <stop offset="0%" stop-color="#fef3c7" stop-opacity="0.04"/>
                <stop offset="100%" stop-color="#78350f" stop-opacity="0.3"/>
              </radialGradient>
              <linearGradient id="fx-g3" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#fffbe0"/>
                <stop offset="35%" stop-color="#fde047"/>
                <stop offset="72%" stop-color="#f59e0b"/>
                <stop offset="100%" stop-color="#d97706"/>
              </linearGradient>
              <linearGradient id="fx-sw3" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#b91c1c" stop-opacity="0"/>
                <stop offset="22%" stop-color="#b91c1c" stop-opacity="0.28"/>
                <stop offset="78%" stop-color="#dc2626" stop-opacity="0.2"/>
                <stop offset="100%" stop-color="#b91c1c" stop-opacity="0"/>
              </linearGradient>
              <filter id="fx-sh3" x="-18%" y="-18%" width="136%" height="136%">
                <feDropShadow dx="0" dy="8" stdDeviation="9" flood-color="#5c1108" flood-opacity="0.68"/>
                <feDropShadow dx="0" dy="0" stdDeviation="16" flood-color="#fde047" flood-opacity="0.45"/>
              </filter>
            </defs>
            <image href="./assets/fx_chain3.jpg?v=26" x="0" y="0" width="1600" height="900" preserveAspectRatio="xMidYMid slice"/>
            <rect x="0" y="0" width="1600" height="900" fill="url(#fx-vig3)"/>
            <path class="fx-brush-swoosh" d="M325,585 Q585,520 915,578" stroke="url(#fx-sw3)" stroke-width="52" stroke-linecap="round" fill="none"/>
            <path class="fx-brush-swoosh" d="M355,612 Q615,568 890,602" stroke="#fef08a" stroke-opacity="0.32" stroke-width="3.5" stroke-linecap="round" fill="none"/>
            <g filter="url(#fx-sh3)">
              ${renderCalliChar("三", "fx-ch-1", 432, 608, 134, -3, "#b91c1c", 20, "fx-g3", "#fef9c3")}
              ${renderCalliChar("羊", "fx-ch-2", 562, 592, 152, 2,  "#b91c1c", 21, "fx-g3", "#fef9c3")}
              ${renderCalliChar("開", "fx-ch-3", 700, 616, 142, -2, "#b91c1c", 20, "fx-g3", "#fef9c3")}
              ${renderCalliChar("泰", "fx-ch-4", 834, 598, 148, 2.5,"#b91c1c", 21, "fx-g3", "#fef9c3")}
            </g>
            <g transform="translate(874, 614) rotate(-3)">
              <g class="fx-seal-g">
                <rect x="0" y="0" width="44" height="94" rx="7" fill="#991b1b" fill-opacity="0.93" stroke="#fde68a" stroke-width="2.4"/>
                <rect x="4" y="4" width="36" height="86" rx="4" fill="none" stroke="#fde68a" stroke-width="1" stroke-opacity="0.55"/>
                <text class="fx-seal-text" x="22" y="32" text-anchor="middle" fill="#fef08a" font-size="22">三</text>
                <text class="fx-seal-text" x="22" y="58" text-anchor="middle" fill="#fef08a" font-size="22">連</text>
                <text class="fx-seal-text" x="22" y="83" text-anchor="middle" fill="#fef08a" font-size="22">炸</text>
              </g>
            </g>
          </svg>
          <div class="fx-shimmer-layer"></div>
        </div>`;
    }
    if (type === "chain4") {
      return `
        <div class="fx-scene fx-scene-chain4">
          <svg class="fx-unified-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <radialGradient id="fx-vig4" cx="50%" cy="50%" r="68%">
                <stop offset="0%" stop-color="#a5f3fc" stop-opacity="0.04"/>
                <stop offset="100%" stop-color="#0f173e" stop-opacity="0.32"/>
              </radialGradient>
              <linearGradient id="fx-g4" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#f0fdff"/>
                <stop offset="38%" stop-color="#67e8f9"/>
                <stop offset="76%" stop-color="#22d3ee"/>
                <stop offset="100%" stop-color="#0284c7"/>
              </linearGradient>
              <linearGradient id="fx-sw4" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#1e3a8a" stop-opacity="0"/>
                <stop offset="28%" stop-color="#1e3a8a" stop-opacity="0.34"/>
                <stop offset="78%" stop-color="#0c4a6e" stop-opacity="0.24"/>
                <stop offset="100%" stop-color="#1e3a8a" stop-opacity="0"/>
              </linearGradient>
              <filter id="fx-sh4" x="-18%" y="-18%" width="136%" height="136%">
                <feDropShadow dx="0" dy="9" stdDeviation="10" flood-color="#071a4a" flood-opacity="0.82"/>
                <feDropShadow dx="0" dy="0" stdDeviation="16" flood-color="#38bdf8" flood-opacity="0.48"/>
              </filter>
            </defs>
            <image href="./assets/fx_chain4.jpg?v=26" x="0" y="0" width="1600" height="900" preserveAspectRatio="xMidYMid slice"/>
            <rect x="0" y="0" width="1600" height="900" fill="url(#fx-vig4)"/>
            <path class="fx-brush-swoosh" d="M550,544 Q770,572 1035,647" stroke="url(#fx-sw4)" stroke-width="58" stroke-linecap="round" fill="none"/>
            <path class="fx-brush-swoosh" d="M590,576 Q795,600 1015,674" stroke="#a5f3fc" stroke-opacity="0.3" stroke-width="3.5" stroke-linecap="round" fill="none"/>
            <g filter="url(#fx-sh4)">
              ${renderCalliChar("四", "fx-ch-1", 652, 560, 134, -3, "#1e3a8a", 20, "fx-g4", "#e0f2fe")}
              ${renderCalliChar("海", "fx-ch-2", 794, 546, 148, 2,  "#1e3a8a", 21, "fx-g4", "#e0f2fe")}
              ${renderCalliChar("昇", "fx-ch-3", 834, 686, 146, -2, "#1e3a8a", 21, "fx-g4", "#e0f2fe")}
              ${renderCalliChar("平", "fx-ch-4", 978, 674, 136, 2.5,"#1e3a8a", 20, "fx-g4", "#e0f2fe")}
            </g>
            <g transform="translate(1066, 590) rotate(2.5)">
              <g class="fx-seal-g">
                <rect x="0" y="0" width="44" height="94" rx="7" fill="#172554" fill-opacity="0.93" stroke="#7dd3fc" stroke-width="2.4"/>
                <rect x="4" y="4" width="36" height="86" rx="4" fill="none" stroke="#7dd3fc" stroke-width="1" stroke-opacity="0.55"/>
                <text class="fx-seal-text" x="22" y="32" text-anchor="middle" fill="#bae6fd" font-size="22">四</text>
                <text class="fx-seal-text" x="22" y="58" text-anchor="middle" fill="#bae6fd" font-size="22">連</text>
                <text class="fx-seal-text" x="22" y="83" text-anchor="middle" fill="#bae6fd" font-size="22">炸</text>
              </g>
            </g>
          </svg>
          <div class="fx-shimmer-layer"></div>
        </div>`;
    }
    if (type === "chain5") {
      return `
        <div class="fx-scene fx-scene-chain5">
          <svg class="fx-unified-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <radialGradient id="fx-vig5" cx="50%" cy="45%" r="68%">
                <stop offset="0%" stop-color="#a7f3d0" stop-opacity="0.04"/>
                <stop offset="100%" stop-color="#064e3b" stop-opacity="0.28"/>
              </radialGradient>
              <linearGradient id="fx-g5" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#d1fae5"/>
                <stop offset="38%" stop-color="#5eead4"/>
                <stop offset="76%" stop-color="#14b8a6"/>
                <stop offset="100%" stop-color="#0f766e"/>
              </linearGradient>
              <linearGradient id="fx-sw5" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#064e3b" stop-opacity="0"/>
                <stop offset="25%" stop-color="#064e3b" stop-opacity="0.24"/>
                <stop offset="80%" stop-color="#065f46" stop-opacity="0.2"/>
                <stop offset="100%" stop-color="#064e3b" stop-opacity="0"/>
              </linearGradient>
              <filter id="fx-sh5" x="-18%" y="-18%" width="136%" height="136%">
                <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#022c22" flood-opacity="0.8"/>
                <feDropShadow dx="0" dy="0" stdDeviation="16" flood-color="#5eead4" flood-opacity="0.42"/>
              </filter>
            </defs>
            <image href="./assets/fx_chain5.jpg?v=26" x="0" y="0" width="1600" height="900" preserveAspectRatio="xMidYMid slice"/>
            <rect x="0" y="0" width="1600" height="900" fill="url(#fx-vig5)"/>
            <path class="fx-brush-swoosh" d="M982,395 Q975,525 980,660" stroke="url(#fx-sw5)" stroke-width="48" stroke-linecap="round" fill="none"/>
            <path class="fx-brush-swoosh" d="M1126,462 Q1119,595 1124,724" stroke="url(#fx-sw5)" stroke-width="48" stroke-linecap="round" fill="none"/>
            <g filter="url(#fx-sh5)">
              ${renderCalliChar("五", "fx-ch-1", 982, 496, 134, -2, "#064e3b", 20, "fx-g5", "#ccfbf1")}
              ${renderCalliChar("嶽", "fx-ch-2", 976, 628, 144, 1.5,"#064e3b", 21, "fx-g5", "#ccfbf1")}
              ${renderCalliChar("獨", "fx-ch-3", 1126, 564, 142, -1.5,"#064e3b", 21, "fx-g5", "#ccfbf1")}
              ${renderCalliChar("尊", "fx-ch-4", 1120, 696, 138, 2,  "#064e3b", 20, "fx-g5", "#ccfbf1")}
            </g>
            <g transform="translate(852, 540) rotate(-2)">
              <g class="fx-seal-g">
                <rect x="0" y="0" width="44" height="94" rx="7" fill="#064e3b" fill-opacity="0.93" stroke="#5eead4" stroke-width="2.4"/>
                <rect x="4" y="4" width="36" height="86" rx="4" fill="none" stroke="#99f6e4" stroke-width="1" stroke-opacity="0.55"/>
                <text class="fx-seal-text" x="22" y="32" text-anchor="middle" fill="#ccfbf1" font-size="22">五</text>
                <text class="fx-seal-text" x="22" y="58" text-anchor="middle" fill="#ccfbf1" font-size="22">連</text>
                <text class="fx-seal-text" x="22" y="83" text-anchor="middle" fill="#ccfbf1" font-size="22">炸</text>
              </g>
            </g>
          </svg>
          <div class="fx-shimmer-layer"></div>
        </div>`;
    }
    if (type === "airplane") {
      return `
        <div class="fx-scene fx-scene-airplane">
          <canvas class="fx-particle-canvas"></canvas>
          <svg class="fx-calli-svg fx-misc-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="fx-jet-metal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#f8fafc"/>
                <stop offset="45%" stop-color="#cbd5e1"/>
                <stop offset="80%" stop-color="#64748b"/>
                <stop offset="100%" stop-color="#334155"/>
              </linearGradient>
              <linearGradient id="fx-jet-wing" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#e2e8f0"/>
                <stop offset="55%" stop-color="#94a3b8"/>
                <stop offset="100%" stop-color="#475569"/>
              </linearGradient>
              <linearGradient id="fx-jet-canopy" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#e0f2fe"/>
                <stop offset="35%" stop-color="#38bdf8"/>
                <stop offset="100%" stop-color="#0c4a6e"/>
              </linearGradient>
              <linearGradient id="fx-jet-burn" x1="1" y1="0" x2="0" y2="0">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="32%" stop-color="#38bdf8" stop-opacity="0.95"/>
                <stop offset="72%" stop-color="#6366f1" stop-opacity="0.5"/>
                <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-jet-trail" x1="1" y1="0" x2="0" y2="0">
                <stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.78"/>
                <stop offset="55%" stop-color="#38bdf8" stop-opacity="0.34"/>
                <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-air-txt" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="42%" stop-color="#7dd3fc"/>
                <stop offset="100%" stop-color="#0284c7"/>
              </linearGradient>
            </defs>
            <line class="fx-jet-trail-line" x1="40" y1="450" x2="920" y2="450" stroke="url(#fx-jet-trail)" stroke-width="26" stroke-linecap="round" opacity="0.45"/>
            <line class="fx-jet-trail-line" x1="20" y1="242" x2="720" y2="242" stroke="url(#fx-jet-trail)" stroke-width="7" stroke-linecap="round" opacity="0.68"/>
            <line class="fx-jet-trail-line" x1="20" y1="658" x2="720" y2="658" stroke="url(#fx-jet-trail)" stroke-width="7" stroke-linecap="round" opacity="0.68"/>
            <ellipse class="fx-jet-sonic" cx="800" cy="450" rx="68" ry="225" fill="none" stroke="#e0f2fe" stroke-width="10" stroke-opacity="0.46"/>
            <ellipse class="fx-jet-sonic" cx="800" cy="450" rx="46" ry="170" fill="#bae6fd" fill-opacity="0.16" stroke="#7dd3fc" stroke-width="4" stroke-opacity="0.68"/>
            <g transform="translate(800, 450) scale(1.16)">
              <g class="fx-jet-vehicle">
                <path d="M-195,-14 L-385,-20 L-195,-3 Z" fill="url(#fx-jet-burn)"/>
                <path d="M-195,14 L-385,20 L-195,3 Z" fill="url(#fx-jet-burn)"/>
                <polygon points="-135,-18 -212,-82 -185,-88 -95,-20" fill="url(#fx-jet-wing)" stroke="#334155" stroke-width="1.6"/>
                <polygon points="-135,18 -212,82 -185,88 -95,20" fill="url(#fx-jet-wing)" stroke="#334155" stroke-width="1.6"/>
                <polygon points="48,-16 -96,-186 -142,-176 -84,-22" fill="url(#fx-jet-wing)" stroke="#334155" stroke-width="1.8"/>
                <polygon points="48,16 -96,186 -142,176 -84,22" fill="url(#fx-jet-wing)" stroke="#334155" stroke-width="1.8"/>
                <line x1="-18" y1="-44" x2="-104" y2="-160" stroke="#475569" stroke-width="1.5" opacity="0.6"/>
                <line x1="-18" y1="44" x2="-104" y2="160" stroke="#475569" stroke-width="1.5" opacity="0.6"/>
                <circle cx="-116" cy="-180" r="4.5" fill="#ef4444"/>
                <circle cx="-116" cy="180" r="4.5" fill="#22c55e"/>
                <rect x="-198" y="-24" width="46" height="19" rx="4" fill="#1e293b" stroke="#64748b" stroke-width="1.4"/>
                <rect x="-198" y="5" width="46" height="19" rx="4" fill="#1e293b" stroke="#64748b" stroke-width="1.4"/>
                <path d="M235,0 C185,-14 118,-25 32,-26 L-172,-22 L-185,0 L-172,22 L32,26 C118,25 185,14 235,0 Z" fill="url(#fx-jet-metal)" stroke="#334155" stroke-width="1.8"/>
                <path d="M58,-22 L-145,-12 L-145,12 L58,22 Z" fill="#e2e8f0" opacity="0.45"/>
                <polygon points="-108,-14 -176,-54 -192,-46 -142,-12" fill="#64748b" stroke="#1e293b" stroke-width="1.4"/>
                <polygon points="-108,14 -176,54 -192,46 -142,12" fill="#64748b" stroke="#1e293b" stroke-width="1.4"/>
                <path d="M132,0 C114,-11 66,-13 38,0 C66,13 114,11 132,0 Z" fill="url(#fx-jet-canopy)" stroke="#e0f2fe" stroke-width="1.6"/>
                <path d="M114,-3 C98,-8 72,-8 58,-3" stroke="#ffffff" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.85"/>
              </g>
            </g>
            <g>
              ${renderActionWord("飛", "fx-ch-1", 695, 675, 166, "#0c4a6e", 22, "fx-air-txt", "#e0f2fe")}
              ${renderActionWord("機", "fx-ch-2", 905, 675, 166, "#0c4a6e", 22, "fx-air-txt", "#e0f2fe")}
            </g>
          </svg>
        </div>`;
    }
    if (type === "double_seq") {
      function miniPairGhost(cls, x, y, rot, label) {
        return `
          <g transform="translate(${x}, ${y}) rotate(${rot})">
            <g class="fx-pair-ghost ${cls}">
              <rect x="-34" y="-44" width="46" height="66" rx="7" fill="#1e1b4b" fill-opacity="0.86" stroke="#fde047" stroke-width="2.5"/>
              <text x="-23" y="-21" fill="#fde047" font-size="18" font-weight="900">${label}</text>
              <rect x="-10" y="-34" width="46" height="66" rx="7" fill="#3b0764" fill-opacity="0.92" stroke="#f0abfc" stroke-width="2.6"/>
              <text x="1" y="-11" fill="#fef08a" font-size="18" font-weight="900">${label}</text>
            </g>
          </g>`;
      }
      return `
        <div class="fx-scene fx-scene-double">
          <canvas class="fx-particle-canvas"></canvas>
          <svg class="fx-calli-svg fx-misc-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="fx-rib-a" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#fde047" stop-opacity="0"/>
                <stop offset="22%" stop-color="#fde047" stop-opacity="0.95"/>
                <stop offset="78%" stop-color="#f59e0b" stop-opacity="0.9"/>
                <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-rib-b" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#e879f9" stop-opacity="0"/>
                <stop offset="22%" stop-color="#e879f9" stop-opacity="0.92"/>
                <stop offset="78%" stop-color="#a855f7" stop-opacity="0.88"/>
                <stop offset="100%" stop-color="#a855f7" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-ds-txt" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#fffbeb"/>
                <stop offset="40%" stop-color="#fde047"/>
                <stop offset="78%" stop-color="#f472b6"/>
                <stop offset="100%" stop-color="#c026d3"/>
              </linearGradient>
            </defs>
            <path class="fx-pair-ribbon-a" d="M60,565 C310,365 560,695 820,495 C1060,315 1280,625 1540,435" stroke="url(#fx-rib-a)" stroke-width="22" stroke-linecap="round" fill="none"/>
            <path class="fx-pair-ribbon-a" d="M60,565 C310,365 560,695 820,495 C1060,315 1280,625 1540,435" stroke="#ffffff" stroke-opacity="0.65" stroke-width="4" stroke-linecap="round" fill="none"/>
            <path class="fx-pair-ribbon-b" d="M60,435 C310,635 560,305 820,515 C1060,695 1280,365 1540,565" stroke="url(#fx-rib-b)" stroke-width="22" stroke-linecap="round" fill="none"/>
            <path class="fx-pair-ribbon-b" d="M60,435 C310,635 560,305 820,515 C1060,695 1280,365 1540,565" stroke="#fae8ff" stroke-opacity="0.65" stroke-width="4" stroke-linecap="round" fill="none"/>
            ${miniPairGhost("fx-pg-1", 625, 315, -10, "Q")}
            ${miniPairGhost("fx-pg-2", 800, 290, 0,   "K")}
            ${miniPairGhost("fx-pg-3", 975, 315, 10,  "A")}
            <g>
              ${renderCalliChar("連", "fx-ch-1", 675, 565, 196, -4, "#4c1d95", 22, "fx-ds-txt", "#fef9c3")}
              ${renderCalliChar("對", "fx-ch-2", 925, 548, 204, 3.5,"#4c1d95", 22, "fx-ds-txt", "#fef9c3")}
            </g>
          </svg>
        </div>`;
    }
    if (type === "straight") {
      const fanCards = [
        { cls: "fx-sc-1", x: 525, y: 360, rot: -20, r: "10", suit: "♣", red: false },
        { cls: "fx-sc-2", x: 660, y: 300, rot: -10, r: "J",  suit: "♦", red: true  },
        { cls: "fx-sc-3", x: 800, y: 278, rot: 0,   r: "Q",  suit: "♠", red: false },
        { cls: "fx-sc-4", x: 940, y: 300, rot: 10,  r: "K",  suit: "♥", red: true  },
        { cls: "fx-sc-5", x: 1075, y: 360, rot: 20, r: "A",  suit: "♠", red: false },
      ];
      const fanCardsSvg = fanCards.map((c) => `
        <g transform="translate(${c.x}, ${c.y}) rotate(${c.rot})">
          <g class="fx-st-card ${c.cls}">
            <rect x="-42" y="-58" width="84" height="116" rx="10" fill="#0f2942" fill-opacity="0.92" stroke="#38bdf8" stroke-width="3"/>
            <rect x="-36" y="-52" width="72" height="104" rx="7" fill="#f8fafc"/>
            <text x="-27" y="-26" fill="${c.red ? "#dc2626" : "#0f172a"}" font-size="24" font-weight="900">${c.r}</text>
            <text x="0" y="22" text-anchor="middle" fill="${c.red ? "#dc2626" : "#0f172a"}" font-size="38">${c.suit}</text>
            <rect x="-42" y="-58" width="84" height="116" rx="10" fill="none" stroke="#fde047" stroke-width="1.3" stroke-opacity="0.8"/>
          </g>
        </g>`).join("");
      const ribs = [-56, -42, -28, -14, 0, 14, 28, 42, 56].map((deg) => {
        const rad = ((deg - 90) * Math.PI) / 180;
        const x2 = (Math.cos(rad) * 410).toFixed(1);
        const y2 = (Math.sin(rad) * 410).toFixed(1);
        return `<line x1="0" y1="0" x2="${x2}" y2="${y2}" stroke="#fde68a" stroke-opacity="0.34" stroke-width="2.2"/>`;
      }).join("");
      return `
        <div class="fx-scene fx-scene-straight">
          <canvas class="fx-particle-canvas"></canvas>
          <svg class="fx-calli-svg fx-misc-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <radialGradient id="fx-st-fanBg" cx="50%" cy="100%" r="92%">
                <stop offset="0%" stop-color="#0c4a6e" stop-opacity="0.15"/>
                <stop offset="38%" stop-color="#0284c7" stop-opacity="0.46"/>
                <stop offset="76%" stop-color="#0ea5e9" stop-opacity="0.58"/>
                <stop offset="100%" stop-color="#fef08a" stop-opacity="0.82"/>
              </radialGradient>
              <linearGradient id="fx-st-arc" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#38bdf8" stop-opacity="0"/>
                <stop offset="20%" stop-color="#7dd3fc" stop-opacity="0.95"/>
                <stop offset="50%" stop-color="#fef08a" stop-opacity="1"/>
                <stop offset="80%" stop-color="#38bdf8" stop-opacity="0.95"/>
                <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
              </linearGradient>
              <linearGradient id="fx-st-txt" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="38%" stop-color="#e0f2fe"/>
                <stop offset="72%" stop-color="#38bdf8"/>
                <stop offset="100%" stop-color="#fde047"/>
              </linearGradient>
            </defs>
            <g transform="translate(800, 690)">
              <g class="fx-st-fan">
                <path d="M-360,-230 A425,425 0 0,1 360,-230 L125,-80 A148,148 0 0,0 -125,-80 Z"
                      fill="url(#fx-st-fanBg)" stroke="#fde047" stroke-width="4" stroke-opacity="0.82"/>
                ${ribs}
                <path d="M-360,-230 A425,425 0 0,1 360,-230" fill="none" stroke="#fffbeb" stroke-width="5" stroke-opacity="0.8"/>
              </g>
            </g>
            <path class="fx-st-arc" d="M260,520 Q800,145 1340,520" stroke="url(#fx-st-arc)" stroke-width="14" stroke-linecap="round" fill="none"/>
            <path class="fx-st-arc" d="M310,565 Q800,215 1290,565" stroke="#e0f2fe" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round" fill="none"/>
            ${fanCardsSvg}
            <g>
              ${renderSerifChar("順", "fx-ch-1", 678, 565, 198, -3, "#0c4a6e", 22, "fx-st-txt", "#fef9c3")}
              ${renderSerifChar("子", "fx-ch-2", 922, 552, 202, 3,  "#0c4a6e", 22, "fx-st-txt", "#fef9c3")}
            </g>
          </svg>
        </div>`;
    }
    if (type === "spring") {
      return `
        <div class="fx-scene fx-scene-spring">
          <div class="fx-word fx-word-spring">🌸 春天 ×3 🌸</div>
        </div>`;
    }
    return `
      <div class="fx-scene fx-scene-bomb">
        <canvas class="fx-particle-canvas"></canvas>
        <svg class="fx-calli-svg fx-misc-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="fx-mc-glow" cx="50%" cy="68%" r="42%">
              <stop offset="0%" stop-color="#fde047" stop-opacity="0.68"/>
              <stop offset="38%" stop-color="#f97316" stop-opacity="0.4"/>
              <stop offset="78%" stop-color="#7c2d12" stop-opacity="0.18"/>
              <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
            </radialGradient>
            <linearGradient id="fx-mc-stem" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#44403c"/>
              <stop offset="22%" stop-color="#ea580c"/>
              <stop offset="50%" stop-color="#fde047"/>
              <stop offset="78%" stop-color="#ea580c"/>
              <stop offset="100%" stop-color="#292524"/>
            </linearGradient>
            <radialGradient id="fx-mc-cap-top" cx="50%" cy="72%" r="62%">
              <stop offset="0%" stop-color="#fef08a"/>
              <stop offset="30%" stop-color="#f97316"/>
              <stop offset="62%" stop-color="#9a3412"/>
              <stop offset="86%" stop-color="#44403c"/>
              <stop offset="100%" stop-color="#1c1917"/>
            </radialGradient>
            <radialGradient id="fx-mc-cap-lobe" cx="50%" cy="68%" r="65%">
              <stop offset="0%" stop-color="#fde047"/>
              <stop offset="38%" stop-color="#ea580c"/>
              <stop offset="74%" stop-color="#57534e"/>
              <stop offset="100%" stop-color="#292524"/>
            </radialGradient>
            <radialGradient id="fx-mc-base" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#fb923c" stop-opacity="0.72"/>
              <stop offset="52%" stop-color="#57534e" stop-opacity="0.62"/>
              <stop offset="100%" stop-color="#1c1917" stop-opacity="0"/>
            </radialGradient>
            <linearGradient id="fx-bm-txt" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#fffde7"/>
              <stop offset="38%" stop-color="#fde047"/>
              <stop offset="76%" stop-color="#f97316"/>
              <stop offset="100%" stop-color="#dc2626"/>
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="1600" height="900" fill="url(#fx-mc-glow)"/>
          <g class="fx-bomb-shock">
            <ellipse cx="800" cy="660" rx="260" ry="72" fill="none" stroke="#fde047" stroke-width="14" stroke-opacity="0.28"/>
            <ellipse cx="800" cy="660" rx="260" ry="72" fill="none" stroke="#fffbeb" stroke-width="4" stroke-opacity="0.8"/>
          </g>
          <g class="fx-mush-wrap">
            <ellipse cx="800" cy="650" rx="265" ry="62" fill="url(#fx-mc-base)"/>
            <circle cx="635" cy="645" r="78" fill="url(#fx-mc-base)"/>
            <circle cx="965" cy="645" r="78" fill="url(#fx-mc-base)"/>
            <path d="M712,645 C735,575 744,495 734,420 L866,420 C856,495 865,575 888,645 Z" fill="url(#fx-mc-stem)" opacity="0.94"/>
            <path d="M758,640 C772,565 776,495 772,425 L828,425 C824,495 828,565 842,640 Z" fill="#fef08a" opacity="0.65"/>
            <ellipse class="fx-mush-ring" cx="800" cy="518" rx="168" ry="26" fill="none" stroke="#f8fafc" stroke-width="11" stroke-opacity="0.55"/>
            <ellipse class="fx-mush-ring" cx="800" cy="518" rx="142" ry="20" fill="none" stroke="#fed7aa" stroke-width="4" stroke-opacity="0.65"/>
            <circle cx="622" cy="368" r="96" fill="url(#fx-mc-cap-lobe)"/>
            <circle cx="978" cy="368" r="96" fill="url(#fx-mc-cap-lobe)"/>
            <circle cx="695" cy="292" r="118" fill="url(#fx-mc-cap-top)"/>
            <circle cx="905" cy="292" r="118" fill="url(#fx-mc-cap-top)"/>
            <circle cx="800" cy="245" r="142" fill="url(#fx-mc-cap-top)"/>
            <ellipse cx="800" cy="405" rx="228" ry="62" fill="url(#fx-mc-cap-lobe)"/>
            <ellipse cx="800" cy="415" rx="158" ry="38" fill="#fde047" opacity="0.52"/>
          </g>
          <g>
            ${renderActionWord("炸", "fx-ch-1", 695, 425, 168, "#7f1d1d", 22, "fx-bm-txt", "#fef9c3")}
            ${renderActionWord("彈", "fx-ch-2", 905, 425, 168, "#7f1d1d", 22, "fx-bm-txt", "#fef9c3")}
          </g>
        </svg>
      </div>`;
  }

  let fxChain2RafId = null;

  function launchFxParticles(kind, canvas, durationMs = 1400) {
    if (!canvas) return;
    if (fxChain2RafId) {
      cancelAnimationFrame(fxChain2RafId);
      fxChain2RafId = null;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rawW = canvas.clientWidth || window.innerWidth;
    const rawH = canvas.clientHeight || window.innerHeight;
    const sc = rawW > 960 ? 960 / rawW : 1;
    const w = (canvas.width = Math.max(320, Math.round(rawW * sc)));
    const h = (canvas.height = Math.max(200, Math.round(rawH * sc)));
    const list = [];

    if (kind === "chain2") {
      const palette = ["#fffbeb", "#fde047", "#f59e0b", "#ef4444", "#fb923c"];
      const addBurst = (cx, cy, count, speedMul) => {
        for (let i = 0; i < count; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = (2.4 + Math.random() * 9.5) * speedMul * sc;
          const isPaper = Math.random() < 0.3;
          list.push({
            kind: isPaper ? "paper" : "spark",
            x: cx,
            y: cy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - (isPaper ? 2.2 : 1.3) * sc,
            r: (isPaper ? 6 + Math.random() * 6 : 2.0 + Math.random() * 3.6) * sc,
            color: palette[Math.floor(Math.random() * palette.length)],
            alpha: 1,
            decay: isPaper ? 0.013 + Math.random() * 0.008 : 0.02 + Math.random() * 0.015,
            g: (isPaper ? 0.13 : 0.2) * sc,
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 0.24,
          });
        }
      };
      addBurst(w * 0.22, h * 0.48, 28, 0.95);
      addBurst(w * 0.78, h * 0.48, 28, 0.95);
      addBurst(w * 0.5,  h * 0.48, 22, 1.1);
    } else if (kind === "rocket") {
      for (let i = 0; i < 38; i++) {
        const dir = i % 2 === 0 ? -1 : 1;
        list.push({
          kind: "smoke",
          x: w * 0.5 + (Math.random() - 0.5) * 75 * sc,
          y: h * 0.92 + (Math.random() - 0.5) * 32 * sc,
          vx: dir * (2.0 + Math.random() * 6.0) * sc,
          vy: -(0.3 + Math.random() * 1.8) * sc,
          r: (18 + Math.random() * 34) * sc,
          vr: 0.45 * sc,
          color: i % 3 === 0 ? "#fffbeb" : "#e2e8f0",
          alpha: 0.65,
          decay: 0.009 + Math.random() * 0.006,
        });
      }
      for (let i = 0; i < 40; i++) {
        const ang = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
        const spd = (3 + Math.random() * 8.5) * sc;
        list.push({
          kind: "spark",
          x: w * 0.5 + (Math.random() - 0.5) * 44 * sc,
          y: h * 0.88,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd * 0.6,
          r: (2 + Math.random() * 3) * sc,
          color: i % 2 ? "#fde047" : "#fb923c",
          alpha: 1,
          decay: 0.017 + Math.random() * 0.014,
          g: 0.16 * sc,
        });
      }
    } else if (kind === "airplane") {
      for (let i = 0; i < 42; i++) {
        list.push({
          kind: "streak",
          x: Math.random() * w * 0.75,
          y: h * (0.33 + Math.random() * 0.34),
          vx: (15 + Math.random() * 14) * sc,
          vy: 0,
          r: (1.5 + Math.random() * 2.4) * sc,
          color: i % 2 ? "#e0f2fe" : "#38bdf8",
          alpha: 0.85,
          decay: 0.022 + Math.random() * 0.014,
        });
      }
    } else if (kind === "double_seq") {
      for (let i = 0; i < 48; i++) {
        const t = i / 48;
        list.push({
          kind: "spark",
          x: w * (0.06 + t * 0.88),
          y: h * (0.54 + Math.sin(t * Math.PI * 3) * 0.12),
          vx: (1.2 + Math.random() * 3.2) * sc,
          vy: (Math.random() - 0.5) * 3.0 * sc,
          r: (2.2 + Math.random() * 3.2) * sc,
          color: i % 2 ? "#fde047" : "#e879f9",
          alpha: 1,
          decay: 0.017 + Math.random() * 0.012,
          g: 0.03 * sc,
        });
      }
    } else if (kind === "straight") {
      for (let i = 0; i < 46; i++) {
        const ang = -Math.PI * 0.85 + Math.random() * Math.PI * 0.7;
        const dist = (110 + Math.random() * 160) * sc;
        list.push({
          kind: "spark",
          x: w * 0.5 + Math.cos(ang) * dist,
          y: h * 0.74 + Math.sin(ang) * dist,
          vx: Math.cos(ang) * (2.2 + Math.random() * 3.4) * sc,
          vy: Math.sin(ang) * (2.2 + Math.random() * 3.4) * sc,
          r: (2.0 + Math.random() * 3.0) * sc,
          color: i % 2 ? "#7dd3fc" : "#fef08a",
          alpha: 1,
          decay: 0.016 + Math.random() * 0.012,
          g: 0.03 * sc,
        });
      }
    } else if (kind === "bomb") {
      const cx = w * 0.5;
      const cy = h * 0.72;
      for (let i = 0; i < 32; i++) {
        const isCap = i < 16;
        list.push({
          kind: "smoke",
          x: cx + (Math.random() - 0.5) * (isCap ? 130 : 90) * sc,
          y: isCap ? h * 0.38 + (Math.random() - 0.5) * 65 * sc : cy + (Math.random() - 0.5) * 24 * sc,
          vx: (Math.random() - 0.5) * (isCap ? 4.2 : 5.5) * sc,
          vy: (isCap ? -1.4 - Math.random() * 1.8 : -0.4 - Math.random() * 1.0) * sc,
          r: (18 + Math.random() * 28) * sc,
          vr: 0.5 * sc,
          color: i % 3 === 0 ? "#ea580c" : i % 3 === 1 ? "#78716c" : "#292524",
          alpha: 0.62,
          decay: 0.011 + Math.random() * 0.008,
        });
      }
      for (let i = 0; i < 40; i++) {
        const ang = -Math.PI * 0.1 - Math.random() * Math.PI * 0.8;
        const spd = (2.8 + Math.random() * 8.5) * sc;
        list.push({
          kind: "spark",
          x: cx + (Math.random() - 0.5) * 60 * sc,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: (2.0 + Math.random() * 3.5) * sc,
          color: ["#fffbeb", "#fde047", "#f97316"][i % 3],
          alpha: 1,
          decay: 0.018 + Math.random() * 0.014,
          g: 0.14 * sc,
        });
      }
    }

    const start = performance.now();
    function tick(now) {
      ctx.clearRect(0, 0, w, h);
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.x += p.vx;
        p.y += p.vy;
        p.alpha -= p.decay;
        if (p.alpha <= 0) {
          list.splice(i, 1);
          continue;
        }
        const a = Math.max(0, p.alpha);
        if (p.kind === "paper") {
          p.vx *= 0.97;
          p.vy = p.vy * 0.98 + (p.g || 0);
          p.rot += p.vrot;
          ctx.save();
          ctx.globalAlpha = a;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.r * 0.6, -p.r * 0.32, p.r * 1.2, p.r * 0.64);
          ctx.restore();
        } else if (p.kind === "smoke") {
          p.vx *= 0.96;
          p.vy *= 0.96;
          p.r += p.vr;
          ctx.globalAlpha = a * 0.45;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === "streak") {
          ctx.globalAlpha = a;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.r;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 3.5, p.y - p.vy * 3.5);
          ctx.stroke();
        } else {
          p.vx *= 0.96;
          p.vy = p.vy * 0.98 + (p.g || 0);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = a * 0.28;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 2.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = a;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.r * 0.85;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 2.1, p.y - p.vy * 2.1);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      if (now - start < durationMs && list.length > 0) {
        fxChain2RafId = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
        fxChain2RafId = null;
      }
    }
    fxChain2RafId = requestAnimationFrame(tick);
  }

  function showVisualFx(type, durationMs = 1200, shake = false) {
    if (fxTimeoutId) {
      clearTimeout(fxTimeoutId);
      fxTimeoutId = null;
    }
    if (fxChain2RafId) {
      cancelAnimationFrame(fxChain2RafId);
      fxChain2RafId = null;
    }
    el.fxOverlay.innerHTML = buildFxHtml(type);
    el.fxOverlay.hidden = false;
    if (type === "chain2" || type === "rocket" || type === "airplane" || type === "double_seq" || type === "straight" || type === "bomb") {
      const cvs = el.fxOverlay.querySelector(".fx-chain2-canvas, .fx-particle-canvas");
      launchFxParticles(type, cvs, durationMs);
    }
    if (shake) {
      el.arena.classList.remove("shake");
      void el.arena.offsetWidth;
      el.arena.classList.add("shake");
    }
    fxTimeoutId = setTimeout(() => {
      if (fxChain2RafId) {
        cancelAnimationFrame(fxChain2RafId);
        fxChain2RafId = null;
      }
      el.fxOverlay.hidden = true;
      el.fxOverlay.innerHTML = "";
      fxTimeoutId = null;
    }, durationMs);
  }

  // --- 九句流暢廣東話吹水對白（單次流暢合成，絕不截斷停頓） ---
  const TAUNT_LINES = [
    {
      text: "高抬貴手喎，我執死雞啫",
      tag: "串嘴炫耀",
      opts: { rate: "+6%", pitch: "+12Hz", volume: "+10%", browserRate: 1.06, browserPitch: 1.2 },
    },
    {
      text: "咪嘈冤巴閉啦！打牌就打牌啦！",
      tag: "嬲爆怒喝",
      opts: { rate: "+15%", pitch: "+7Hz", volume: "+20%", voiceGender: "male", browserRate: 1.15, browserPitch: 1.1 },
    },
    {
      text: "乜撚嘢牌嚟㗎...",
      ttsText: "乜懶嘢牌嚟㗎",
      tag: "慢速怨氣",
      opts: { rate: "-15%", pitch: "-5Hz", volume: "+4%", voiceGender: "male", browserRate: 0.85, browserPitch: 0.9 },
    },
    {
      text: "爛牌做地主呀屌！",
      tag: "慢速呻吟",
      opts: { rate: "-14%", pitch: "-4Hz", volume: "+6%", voiceGender: "male", browserRate: 0.86, browserPitch: 0.92 },
    },
    {
      text: "唔識派牌唔好派啦！",
      tag: "極速發火",
      opts: { rate: "+20%", pitch: "+9Hz", volume: "+20%", voiceGender: "male", browserRate: 1.2, browserPitch: 1.14 },
    },
    {
      text: "喂喂喂唔好偷望！",
      tag: "急促喝止",
      opts: { rate: "+22%", pitch: "+12Hz", volume: "+15%", browserRate: 1.22, browserPitch: 1.2 },
    },
    {
      text: "今鋪要贏，真係要食腦啦",
      tag: "冷靜慢講",
      opts: { rate: "-14%", pitch: "-4Hz", volume: "+0%", voiceGender: "male", browserRate: 0.86, browserPitch: 0.92 },
    },
    {
      text: "今晚贏鋪大!",
      tag: "開心興奮",
      opts: { rate: "+12%", pitch: "+13Hz", volume: "+14%", browserRate: 1.12, browserPitch: 1.22 },
    },
    {
      text: "比啲靚牌嚟！",
      tag: "充滿希望",
      opts: { rate: "+5%", pitch: "+11Hz", volume: "+10%", voiceGender: "female", browserRate: 1.05, browserPitch: 1.16 },
    },
  ];

  // --- 畫面渲染（皆依 mySeat 視角對映至 slot 0/1/2） ---
  function renderHud() {
    el.hudRound.textContent = state.inMatch
      ? settings.rounds > 0
        ? `第 ${state.round} / ${settings.rounds} 局`
        : `第 ${state.round} 局（無限）`
      : "準備開局";
    if (online.active) {
      el.hudRoom.hidden = false;
      el.hudRoom.textContent = `房號：${online.roomCode}`;
    } else {
      el.hudRoom.hidden = true;
    }
    if (el.hudBase) el.hudBase.textContent = `底注：${fmtCompact(settings.baseBet)}`;
    if (el.hudCap) el.hudCap.textContent = settings.cap === 0 ? "封頂：不封頂" : `封頂：${fmtNum(settings.cap)}倍`;

    const mult = getPublicMultiplier(true);
    el.hudMult.textContent = `×${fmtNum(mult)}`;
    const activeChain = state.lastPlay && state.lastPlay.info.type === "chain_bomb" ? state.lastPlay.info.bombCount : 0;
    el.hudChainTag.hidden = activeChain < 2;
    if (activeChain >= 2) {
      const k = Math.min(activeChain, 5);
      el.hudChainTag.textContent = `${E.getChainLabel(k)} · ${E.getChainSlogan(k)}`;
    }
    el.rulesBtn.hidden = state.inMatch;
    if (el.endMatchBtn) el.endMatchBtn.hidden = !state.inMatch;
    el.restartMatchBtn.hidden = !state.inMatch;
  }

  function renderPlayers() {
    for (let slot = 0; slot < 3; slot++) {
      const seat = slotToSeat(slot);
      const p = state.players[seat];
      document.getElementById(`name-${slot}`).textContent =
        seat === mySeat() ? `${p.name}（你）` : p.name;

      const coinsEl = document.getElementById(`coins-${slot}`);
      coinsEl.textContent = p.coins > 0 ? `+${fmtNum(p.coins)}` : fmtNum(p.coins);
      coinsEl.classList.toggle("pos", p.coins > 0);
      coinsEl.classList.toggle("neg", p.coins < 0);
      document.getElementById(`count-${slot}`).textContent = String((p.hand || []).length);

      const cardBox = document.querySelector(slot === 0 ? ".self-profile" : `#seat-${slot} .player-card`);
      if (cardBox) {
        const isActive = (state.phase === "bidding" || state.phase === "playing") && state.currentTurn === seat;
        cardBox.classList.toggle("active-turn", isActive);
      }

      const roleEl = document.getElementById(`role-${slot}`);
      if (state.landlordIndex >= 0) {
        roleEl.hidden = false;
        const isLL = state.landlordIndex === seat;
        roleEl.textContent = isLL ? "地主" : "農民";
        roleEl.classList.toggle("landlord", isLL);
      } else {
        roleEl.hidden = true;
      }

      if (slot > 0) {
        const openEl = document.getElementById(`open-hand-${slot}`);
        openEl.innerHTML = "";
        if (state.phase === "round_end" || state.phase === "match_end") {
          const rem = p.hand || [];
          if (rem.length > 0) {
            clearPlayedSlot(slot);
            openEl.hidden = false;
            const ann = E.annotateHandBombs(rem);
            for (const c of rem) {
              openEl.appendChild(
                buildCardElement(c, {
                  isBombGold: ann.bombCardIds.has(c.id),
                  chainTag: ann.chainBadges.get(c.id) || "",
                })
              );
            }
          } else {
            openEl.hidden = true;
          }
        } else {
          openEl.hidden = true;
        }
      }
    }
  }

  function renderBottomCards(reveal) {
    el.bottomCards.innerHTML = "";
    const llHand = state.landlordIndex >= 0 ? (state.players[state.landlordIndex]?.hand || []) : [];
    const llHandIds = new Set(llHand.map((x) => x.id));
    for (const c of state.bottom || []) {
      const cardEl = buildCardElement(c, { faceDown: !reveal });
      if (reveal && state.landlordIndex >= 0 && !llHandIds.has(c.id)) {
        cardEl.classList.add("bottom-card-used");
        const mask = document.createElement("div");
        mask.className = "bottom-used-mask";
        mask.textContent = "已出";
        cardEl.appendChild(mask);
      }
      el.bottomCards.appendChild(cardEl);
    }
  }

  let dragging = false;
  let dragToggleMode = true;
  let lastTouchedCardId = null;

  function dedupeCardsById(cards) {
    const seen = new Set();
    const out = [];
    for (const c of cards || []) {
      if (!c || c.id === undefined || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
    return out;
  }

  function renderHandTray() {
    el.handTray.innerHTML = "";
    const rawHand = state.players[mySeat()].hand || [];
    const hand = dedupeCardsById(rawHand);
    if (hand.length !== rawHand.length) {
      state.players[mySeat()].hand = hand;
    }
    const ann = E.annotateHandBombs(hand);

    for (const card of hand) {
      const cardEl = buildCardElement(card, {
        selectable: true,
        faceDown: false,
        isBombGold: ann.bombCardIds.has(card.id),
        chainTag: ann.chainBadges.get(card.id) || "",
      });
      cardEl.addEventListener("pointerdown", (ev) => {
        if (state.phase !== "playing" && state.phase !== "bidding") return;
        ev.preventDefault();
        dragging = true;
        lastTouchedCardId = card.id;
        dragToggleMode = !state.selectedIds.has(card.id);
        toggleCardSelection(card.id, dragToggleMode);
      });
      cardEl.addEventListener("pointerenter", () => {
        if (!dragging || lastTouchedCardId === card.id) return;
        lastTouchedCardId = card.id;
        toggleCardSelection(card.id, dragToggleMode);
      });
      el.handTray.appendChild(cardEl);
    }
  }

  // 支援 iOS / Android 手指橫掃連選多張牌
  el.handTray.addEventListener(
    "touchmove",
    (ev) => {
      if (!dragging || !ev.touches || !ev.touches[0]) return;
      const t = ev.touches[0];
      const hit = document.elementFromPoint(t.clientX, t.clientY);
      const cardEl = hit && hit.closest ? hit.closest(".hand-tray .card") : null;
      if (cardEl) {
        const cid = Number(cardEl.dataset.id);
        if (cid && cid !== lastTouchedCardId) {
          lastTouchedCardId = cid;
          toggleCardSelection(cid, dragToggleMode);
        }
      }
    },
    { passive: true }
  );

  document.addEventListener("pointerup", () => {
    dragging = false;
    lastTouchedCardId = null;
  });
  document.addEventListener("pointercancel", () => {
    dragging = false;
    lastTouchedCardId = null;
  });

  function toggleCardSelection(cardId, forceSelect) {
    if (forceSelect) state.selectedIds.add(cardId);
    else state.selectedIds.delete(cardId);
    SND.playSelect();
    el.handTray.querySelectorAll(`.card[data-id="${cardId}"]`).forEach((cardEl) => {
      cardEl.classList.toggle("selected", forceSelect);
    });
    updatePlayButtonState();
  }

  function renderCardCounter() {}

  function renderAutoPlayCancelButton() {
    el.actionButtons.innerHTML = "";
    const cancelBtn = document.createElement("button");
    cancelBtn.className = "game-btn btn-pass";
    cancelBtn.textContent = "🤖 自動託管中（點擊取消）";
    cancelBtn.onclick = () => {
      state.autoPlay = false;
      state.consecutiveTimeouts = 0;
      if (state.phase === "playing" && state.currentTurn === mySeat()) {
        if (online.active) applyRemoteState(serializeStateForFirebase());
        else runLocalPlayTurn();
      } else {
        el.actionButtons.innerHTML = "";
      }
    };
    el.actionButtons.appendChild(cancelBtn);
  }

  function setAutoPlayButtonHidden() {
    if (el.autoPlayBtn) el.autoPlayBtn.hidden = true;
  }

  function showBubbleBySeat(seatIdx, text) {
    const slot = seatToSlot(seatIdx);
    const b = document.getElementById(`bubble-${slot}`);
    if (!b) return;
    b.hidden = false;
    b.textContent = text;
  }

  function clearPlayedSlot(slot) {
    const z = document.getElementById(`played-${slot}`);
    const b = document.getElementById(`bubble-${slot}`);
    if (z) z.innerHTML = "";
    if (b) b.hidden = true;
  }

  function clearAllPlayedZones() {
    for (let slot = 0; slot < 3; slot++) clearPlayedSlot(slot);
  }

  function renderPlayedBySeat(seatIdx, cards) {
    const slot = seatToSlot(seatIdx);
    const zone = document.getElementById(`played-${slot}`);
    const b = document.getElementById(`bubble-${slot}`);
    if (zone) {
      zone.innerHTML = "";
      zone.classList.remove("bomb-cards-blast");
    }
    if (b) b.hidden = true;
    const ann = E.annotateHandBombs(cards);
    for (const c of cards) {
      zone.appendChild(
        buildCardElement(c, {
          isBombGold: ann.bombCardIds.has(c.id),
          chainTag: ann.chainBadges.get(c.id) || "",
        })
      );
    }
    const playedInfo = E.analyzeHand(cards);
    if (zone && playedInfo && playedInfo.type === "bomb") {
      const ring = document.createElement("div");
      ring.className = "bomb-card-ring";
      zone.appendChild(ring);
      void zone.offsetWidth;
      zone.classList.add("bomb-cards-blast");
      setTimeout(() => {
        zone.classList.remove("bomb-cards-blast");
        if (ring.parentNode === zone) ring.remove();
      }, 1150);
    }
  }

  function getPlayFxDurationMs(info) {
    if (!info) return 0;
    if (info.type === "chain_bomb") {
      const k = Math.min(info.bombCount || 2, 5);
      return ({ 2: 1300, 3: 1400, 4: 1450, 5: 1550 })[k] || 1550;
    }
    if (info.type === "rocket") return 1400;
    if (info.type === "bomb") return 1050;
    if (info.type === "airplane" || info.type === "airplane_single" || info.type === "airplane_pair") return 1150;
    if (info.type === "double_seq") return 1000;
    if (info.type === "straight") return 1000;
    return 0;
  }

  function triggerPlayAudioAndFx(info) {
    const spoken = E.getCantoneseSpeechForPlay(info);

    if (info.type === "rocket") {
      SND.playRocket();
      showVisualFx("rocket", 1600, true);
      SND.speakCantonese("火箭！", true);
      return;
    }

    if (info.type === "chain_bomb") {
      const k = Math.min(info.bombCount, 5);
      const slogan = E.getChainSlogan(k);
      const durationMap = { 2: 1450, 3: 1350, 4: 1550, 5: 1650 };
      const sfxMap = {
        2: () => SND.playChain2(),
        3: () => SND.playChain3(),
        4: () => SND.playChain4(),
        5: () => SND.playChain5(),
      };
      (sfxMap[k] || sfxMap[5])();
      showVisualFx(`chain${k}`, durationMap[k] || 1500, true);
      SND.speakCantonese(`${slogan}！`, true);
      return;
    }

    if (info.type === "bomb") {
      SND.playBomb();
      showVisualFx("bomb", 1300, true);
      SND.speakCantonese("炸彈！", true);
      return;
    }

    if (info.type === "airplane" || info.type === "airplane_single" || info.type === "airplane_pair") {
      SND.playAirplane();
      showVisualFx("airplane", 1250, false);
      SND.speakCantonese("飛機！", true);
      return;
    }

    if (info.type === "double_seq") {
      SND.playDoubleSeq();
      showVisualFx("double_seq", 1200, false);
      SND.speakCantonese("連對！", true);
      return;
    }

    if (info.type === "straight") {
      SND.playStraight();
      showVisualFx("straight", 1250, false);
      SND.speakCantonese("順子", true);
      return;
    }

    SND.playCard();
    if (spoken) SND.speakCantonese(spoken, false);
  }

  // --- Firebase 連線房間核心（沿用《估人物》重連機制：本機 OKEY 記憶房號與座位 + 直接 connect 重連） ---
  const CLIENT_ID_KEY = "miles_ddz_client_id";
  const OKEY = "ddz_online_v1";

  function getClientId() {
    try {
      let id = localStorage.getItem(CLIENT_ID_KEY);
      if (!id) {
        id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(CLIENT_ID_KEY, id);
      }
      return id;
    } catch {
      return `c_mem_${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  function saveActiveRoomSession(code, seat) {
    try {
      localStorage.setItem(
        OKEY,
        JSON.stringify({ room: String(code || "").toUpperCase(), me: Number(seat) })
      );
    } catch {
      /* ignore */
    }
  }

  function loadActiveRoomSession() {
    try {
      const raw = localStorage.getItem(OKEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || !obj.room || typeof obj.me !== "number") return null;
      return obj;
    } catch {
      return null;
    }
  }

  function clearActiveRoomSession() {
    try {
      localStorage.removeItem(OKEY);
    } catch {
      /* ignore */
    }
  }

  function connectOnlineRoom(code, me) {
    const db = Auth ? Auth.getDb() : null;
    if (!db) {
      alert("Firebase 無法連線，請檢查網路狀態。");
      return;
    }
    const cleanCode = String(code || "").trim().toUpperCase();
    detachOnline();
    online.active = true;
    online.roomCode = cleanCode;
    online.mySeat = Number(me);
    online.ref = db.ref(`doudizhu_rooms/${cleanCode}`);
    saveActiveRoomSession(cleanCode, online.mySeat);
    el.setupModal.hidden = true;
    subscribeOnlineRoom();
  }

  function detachOnline() {
    if (online.ref) {
      online.ref.off();
      online.ref = null;
    }
    online.active = false;
    online.roomCode = "";
    online.mySeat = 0;
    online.lastEventSeq = 0;
    online.lastStateRev = -1;
    online.lastFxId = "";
    online.lastRecordedRound = 0;
    online.aiScheduledKey = "";
    el.lobbyModal.hidden = true;
  }

  function sendOnlineFx(fxPayload) {
    if (!online.active || !online.ref) return;
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    online.ref
      .child("fx")
      .set({ ...fxPayload, id })
      .catch(() => {});
  }

  function serializeStateForFirebase(extraEvent = null) {
    const seq = extraEvent ? (state.eventSeq || 0) + 1 : state.eventSeq || 0;
    state.eventSeq = seq;
    state.stateRev = (state.stateRev || 0) + 1;
    return {
      settings: { ...settings },
      round: state.round,
      phase: state.phase,
      stateRev: state.stateRev,
      readyForNext: state.readyForNext || [false, false, false],
      players: state.players.map((p) => ({
        id: p.id,
        name: p.name,
        clientId: p.clientId || "",
        isHuman: p.isHuman,
        joined: p.joined,
        coins: p.coins,
        squids: p.squids !== undefined ? Number(p.squids) : 1,
        hand: p.hand || [],
        playsCount: p.playsCount || 0,
        bombsPlayed: p.bombsPlayed || 0,
      })),
      bottom: state.bottom || [],
      landlordIndex: state.landlordIndex,
      currentTurn: state.currentTurn,
      bidStarter: state.bidStarter,
      bidStep: state.bidStep,
      bidCalledBy: state.bidCalledBy,
      bidPassed: state.bidPassed,
      grabCount: state.grabCount,
      bombMult: state.bombMult,
      springMult: state.springMult,
      springLabel: state.springLabel,
      roundMaxChain: state.roundMaxChain,
      matchMaxMult: state.matchMaxMult,
      matchTotalBombs: state.matchTotalBombs,
      lastPlay: state.lastPlay,
      lastPlayer: state.lastPlayer,
      passCount: state.passCount,
      playedCardsGlobal: state.playedCardsGlobal || [],
      lastRoundDeltas: state.lastRoundDeltas || [0, 0, 0],
      lastWinner: state.lastWinner,
      eventSeq: seq,
      lastEvent: extraEvent ? { ...extraEvent, seq } : null,
      turnDeadline:
        (state.phase === "bidding" || state.phase === "playing") && settings.turnTimer > 0
          ? Date.now() + settings.turnTimer * 1000
          : 0,
      updatedAt: Date.now(),
    };
  }

  function pushOnlineState(extraEvent = null) {
    if (!online.active || !online.ref) return;
    online.ref.update(serializeStateForFirebase(extraEvent)).catch((err) => {
      el.phaseBanner.textContent = `連線同步失敗：${err.message || err}`;
    });
  }

  function createOnlineRoom() {
    const db = Auth ? Auth.getDb() : null;
    if (!db) {
      alert("Firebase 尚未連線，請確認網路狀態或使用 1 人單機模式。");
      return;
    }
    detachOnline();
    let code = "";
    for (let i = 0; i < 5; i++) code += ROOM_ALPHA[Math.floor(Math.random() * ROOM_ALPHA.length)];

    const hostName = getMyDisplayName();
    const myClientId = getClientId();
    const humanCount = settings.humanCount; // 2 or 3
    const players = [
      { id: 0, name: hostName, clientId: myClientId, isHuman: true, joined: true, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 },
      { id: 1, name: "等待玩家 2 加入…", clientId: "", isHuman: true, joined: false, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 },
      humanCount === 3
        ? { id: 2, name: "等待玩家 3 加入…", clientId: "", isHuman: true, joined: false, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 }
        : { id: 2, name: "AI 旺角雀聖", clientId: "", isHuman: false, joined: true, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 },
    ];

    state.inMatch = true;
    state.round = 0;
    state.phase = "lobby";
    state.players = players;
    state.matchMaxMult = 3;
    state.matchTotalBombs = 0;
    state.eventSeq = 0;

    online.active = true;
    online.roomCode = code;
    online.mySeat = 0;
    online.ref = db.ref(`doudizhu_rooms/${code}`);
    saveActiveRoomSession(code, 0);

    pushOnlineState();
    subscribeOnlineRoom();
  }

  async function joinOnlineRoom(rawCode) {
    const code = String(rawCode || "").trim().toUpperCase();
    if (code.length !== 5) {
      alert("請輸入正確的 5 位數房間號碼！");
      return;
    }
    const db = Auth ? Auth.getDb() : null;
    if (!db) {
      alert("Firebase 無法連線，請檢查網路狀態。");
      return;
    }

    // 沿用《估人物》邏輯：若本機已紀錄此房號與原座位，直接重連不走搶位 transaction，絕不會被誤判房間已滿
    const sv = loadActiveRoomSession();
    if (sv && sv.room === code) {
      connectOnlineRoom(code, sv.me);
      return;
    }

    const ref = db.ref(`doudizhu_rooms/${code}`);
    let assignedSeat = -1;
    let errorReason = "";
    const myName = getMyDisplayName();
    const myClientId = getClientId();

    try {
      const res = await ref.transaction((cur) => {
        if (!cur) {
          errorReason = "找不到此房間，請確認房號是否正確。";
          return cur;
        }
        const players = cur.players || [];

        // 1. 優先以裝置 clientId 辨識原座位
        const byClientIdx = players.findIndex((p) => p.isHuman && p.joined && p.clientId && p.clientId === myClientId);
        if (byClientIdx >= 0) {
          assignedSeat = byClientIdx;
          return cur;
        }

        // 2. 以已登入帳號名稱辨識原座位
        if (myName && myName !== "你（連炸高手）") {
          const sameNameIdx = players.findIndex((p) => p.isHuman && p.joined && p.name === myName);
          if (sameNameIdx >= 0) {
            players[sameNameIdx].clientId = myClientId;
            assignedSeat = sameNameIdx;
            cur.players = players;
            return cur;
          }
        }

        // 3. 新玩家加入空位
        const openIdx = players.findIndex((p) => p.isHuman && !p.joined);
        if (openIdx === -1) {
          errorReason = "此房間已滿！";
          return;
        }
        players[openIdx].joined = true;
        players[openIdx].clientId = myClientId;
        players[openIdx].name = myName === "你（連炸高手）" ? `玩家 ${openIdx + 1}` : myName;
        assignedSeat = openIdx;
        cur.players = players;
        cur.stateRev = Number(cur.stateRev || 0) + 1;
        return cur;
      });

      if (!res.committed || assignedSeat < 0) {
        alert(errorReason || "加入房間失敗，請再試一次。");
        return;
      }

      connectOnlineRoom(code, assignedSeat);
    } catch (err) {
      alert(`加入房間失敗：${err.message || err}`);
    }
  }

  async function tryAutoRejoinRoom() {
    const sv = loadActiveRoomSession();
    if (!sv || !sv.room) return;
    const db = Auth ? Auth.getDb() : null;
    if (!db) return;
    try {
      const snap = await db.ref(`doudizhu_rooms/${sv.room}`).once("value");
      const data = snap.val();
      if (!data) {
        clearActiveRoomSession();
        syncSetupForm();
        return;
      }
      if (data.phase === "match_end") {
        clearActiveRoomSession();
        syncSetupForm();
        return;
      }
      connectOnlineRoom(sv.room, sv.me);
    } catch {
      /* 若暫時斷網，設定視窗仍會顯示「▶️ 重新加入房間」按鈕供隨時一鍵重連 */
    }
  }

  function updateNextRoundReadyUI() {
    if (!el.nextRoundBtn) return;
    const isLastRound = state.phase === "match_end";
    const baseText = isLastRound ? "重新開賽" : "下一局";
    if (!online.active) {
      el.nextRoundBtn.disabled = false;
      el.nextRoundBtn.textContent = baseText;
      return;
    }
    const humans = state.players.filter((p) => p.isHuman).length;
    const readyCount = state.players.filter((p, i) => p.isHuman && state.readyForNext && state.readyForNext[i]).length;
    const myReady = Boolean(state.readyForNext && state.readyForNext[mySeat()]);
    if (myReady) {
      el.nextRoundBtn.disabled = true;
      el.nextRoundBtn.textContent = `✅ 已準備（等待其他玩家 ${readyCount}/${humans}）`;
    } else {
      el.nextRoundBtn.disabled = false;
      el.nextRoundBtn.textContent = readyCount > 0 ? `${baseText}（已準備 ${readyCount}/${humans}）` : baseText;
    }
  }

  function subscribeOnlineRoom() {
    if (!online.ref) return;
    const code = online.roomCode;
    online.ref.on("value", (snap) => {
      if (!online.active || online.roomCode !== code) return;
      const data = snap.val();
      if (!data) {
        clearActiveRoomSession();
        detachOnline();
        syncSetupForm();
        el.setupModal.hidden = false;
        alert("房間已關閉或不存在。");
        return;
      }

      // 1) 獨立處理吹水對白與道具動畫（絕不觸發 applyRemoteState，不重置倒數、不干擾出牌！）
      if (data.fx && data.fx.id && data.fx.id !== online.lastFxId) {
        online.lastFxId = data.fx.id;
        const fx = data.fx;
        if (fx.type === "taunt" && TAUNT_LINES[fx.tauntIdx]) {
          const line = TAUNT_LINES[fx.tauntIdx];
          showBubbleBySeat(fx.by, line.text);
          SND.speakCantonese(line.ttsText || line.text, line.opts);
        } else if (fx.type === "prop") {
          playPropAnimation(fx.prop, fx.by, fx.target);
        }
      }

      // 靜默同步各玩家剩餘墨魚數
      if (data.players && state.players && state.players.length === 3) {
        for (let i = 0; i < 3; i++) {
          if (data.players[i] && data.players[i].squids !== undefined) {
            state.players[i].squids = Number(data.players[i].squids);
          }
        }
        updatePropPickerUI();
      }

      // 2) 獨立處理結算畫面「全員點擊下一局／重新開賽」準備狀態
      if ((data.phase === "round_end" || data.phase === "match_end") && data.readyForNext) {
        state.readyForNext = [
          Boolean(data.readyForNext[0]),
          Boolean(data.readyForNext[1]),
          Boolean(data.readyForNext[2]),
        ];
        updateNextRoundReadyUI();
        // 只有所有真人玩家皆點擊確認後，房主才自動開啟下一局／新一輪比賽
        const allHumansReady = (data.players || []).every(
          (p, i) => !p.isHuman || state.readyForNext[i]
        );
        if (allHumansReady && online.mySeat === 0 && online.aiScheduledKey !== `ready-${data.round}-${data.phase}`) {
          online.aiScheduledKey = `ready-${data.round}-${data.phase}`;
          state.aiTimeoutId = setTimeout(() => {
            if (state.phase === "match_end") {
              state.round = 0;
              state.matchMaxMult = 3;
              state.matchTotalBombs = 0;
              state.players.forEach((p) => { p.coins = 0; p.squids = 1; });
            }
            startNextRound();
          }, 250);
        }
      }

      // 3) 若主遊戲狀態版本 stateRev 沒變，直接略過（防止發對白／掉道具／點準備時重繪牌桌或重置倒數）
      const rev = data.stateRev !== undefined ? Number(data.stateRev) : Number(data.updatedAt || 0);
      if (rev === online.lastStateRev && data.phase !== "force_ended") {
        return;
      }
      online.lastStateRev = rev;
      applyRemoteState(data);
    });
  }

  function applyRemoteState(data) {
    clearTimers();
    hideAllTurnPills();
    if (data.phase === "force_ended") {
      const ender = data.endedBy || "有玩家";
      const endedByOther = data.endedBySeat !== online.mySeat;
      clearActiveRoomSession();
      detachOnline();
      state.inMatch = false;
      state.phase = "idle";
      el.resultModal.hidden = true;
      if (el.returnResultBtn) el.returnResultBtn.hidden = true;
      setAutoPlayButtonHidden();
      renderHud();
      syncSetupForm();
      el.setupModal.hidden = false;
      el.phaseBanner.textContent = `${ender} 已結束本場對局。`;
      if (endedByOther) alert(`${ender} 已結束本場對局！`);
      return;
    }
    if (data.settings) settings = { ...settings, ...data.settings };
    state.inMatch = true;
    state.round = data.round || 0;
    state.phase = data.phase || "lobby";
    state.players = (data.players || []).map((p, idx) => ({
      id: idx,
      name: p.name || `玩家 ${idx + 1}`,
      clientId: p.clientId || "",
      isHuman: Boolean(p.isHuman),
      joined: Boolean(p.joined),
      coins: Number(p.coins || 0),
      squids: p.squids !== undefined ? Number(p.squids) : 1,
      hand: dedupeCardsById(p.hand ? Object.values(p.hand) : []),
      playsCount: Number(p.playsCount || 0),
      bombsPlayed: Number(p.bombsPlayed || 0),
    }));
    state.turnDeadline = Number(data.turnDeadline || 0);
    state.bottom = data.bottom ? Object.values(data.bottom) : [];
    state.landlordIndex = data.landlordIndex ?? -1;
    state.currentTurn = data.currentTurn ?? 0;
    state.bidStarter = data.bidStarter ?? 0;
    state.bidStep = data.bidStep ?? 0;
    state.bidCalledBy = data.bidCalledBy ?? -1;
    state.bidPassed = data.bidPassed ? Object.values(data.bidPassed) : [false, false, false];
    state.grabCount = data.grabCount || 0;
    state.bombMult = data.bombMult || 1;
    state.springMult = data.springMult || 1;
    state.springLabel = data.springLabel || "";
    state.roundMaxChain = data.roundMaxChain || 0;
    state.matchMaxMult = data.matchMaxMult || 2;
    state.matchTotalBombs = data.matchTotalBombs || 0;
    state.lastPlay = data.lastPlay
      ? { cards: Object.values(data.lastPlay.cards || []), info: data.lastPlay.info }
      : null;
    state.lastPlayer = data.lastPlayer ?? -1;
    state.passCount = data.passCount || 0;
    state.playedCardsGlobal = data.playedCardsGlobal ? Object.values(data.playedCardsGlobal) : [];
    state.lastRoundDeltas = data.lastRoundDeltas ? Object.values(data.lastRoundDeltas) : [0, 0, 0];
    state.lastWinner = data.lastWinner ?? -1;
    state.eventSeq = data.eventSeq || 0;
    state.stateRev = Number(data.stateRev || state.stateRev || 0);
    state.readyForNext = data.readyForNext
      ? [Boolean(data.readyForNext[0]), Boolean(data.readyForNext[1]), Boolean(data.readyForNext[2])]
      : [false, false, false];

    // 處理最新廣播事件（特效、音效、廣東話語音、吹水對白）
    const ev = data.lastEvent;
    if (ev && ev.seq > online.lastEventSeq) {
      online.lastEventSeq = ev.seq;
      if (ev.type === "play" && ev.info) {
        triggerPlayAudioAndFx(ev.info);
        renderPlayedBySeat(ev.by, ev.cards || []);
      } else if (ev.type === "pass") {
        SND.playPass();
        SND.speakCantonese("過", false);
        showBubbleBySeat(ev.by, "不出");
        const slot = seatToSlot(ev.by);
        document.getElementById(`played-${slot}`).innerHTML = "";
      } else if (ev.type === "bid") {
        if (ev.want) {
          SND.playCard();
          SND.speakCantonese(ev.isGrab ? "搶地主！" : "叫地主！", true);
          showBubbleBySeat(ev.by, ev.isGrab ? "搶地主！×2" : "叫地主！");
        } else {
          SND.playPass();
          SND.speakCantonese(ev.isGrab ? "唔搶" : "唔叫", false);
          showBubbleBySeat(ev.by, ev.isGrab ? "不搶" : "不叫");
        }
      } else if (ev.type === "taunt" && TAUNT_LINES[ev.tauntIdx]) {
        const line = TAUNT_LINES[ev.tauntIdx];
        showBubbleBySeat(ev.by, line.text);
        SND.speakCantonese(line.ttsText || line.text, line.opts);
      } else if (ev.type === "prop") {
        playPropAnimation(ev.prop, ev.by, ev.target);
      } else if (ev.type === "new_round") {
        clearAllPlayedZones();
        state.selectedIds.clear();
      }
    }

    // 大廳階段
    if (state.phase === "lobby") {
      renderLobbyModal();
      // 房主檢測全員入齊後自動發牌開局
      if (online.mySeat === 0 && state.players.every((p) => p.joined)) {
        state.aiTimeoutId = setTimeout(() => startNextRound(), 350);
      }
      return;
    }

    el.lobbyModal.hidden = true;
    renderHud();
    renderPlayers();
    renderBottomCards(state.landlordIndex >= 0);
    renderHandTray();
    renderCardCounter();

    if (state.phase === "bidding") {
      el.resultModal.hidden = true;
      if (el.returnResultBtn) el.returnResultBtn.hidden = true;
      setAutoPlayButtonHidden();
      el.phaseBanner.hidden = false;
      el.phaseBanner.textContent = `叫牌階段：輪到 ${state.players[state.currentTurn].name}`;
      if (state.currentTurn === mySeat()) {
        renderBiddingButtons();
        const remBid =
          state.turnDeadline > 0
            ? Math.max(1, Math.ceil((state.turnDeadline - Date.now()) / 1000))
            : null;
        startTurnCountdown(mySeat(), () => handleBidAction(mySeat(), false), remBid);
      } else {
        if (state.currentTurn === mySeat() && state.autoPlay) {
          renderAutoPlayCancelButton();
        } else {
          el.actionButtons.innerHTML = "";
        }
        hideAllTurnPills();
        startOpponentCountdown(
          seatToSlot(state.currentTurn),
          state.bidCalledBy >= 0 ? "搶地主" : "叫地主",
          state.turnDeadline
        );
        // 房主負責執行 AI 座位叫牌
        if (online.mySeat === 0 && !state.players[state.currentTurn].isHuman) {
          const key = `bid-${state.round}-${state.bidStep}`;
          if (online.aiScheduledKey !== key) {
            online.aiScheduledKey = key;
            state.aiTimeoutId = setTimeout(() => {
              const want = AI.decideBid(state.players[state.currentTurn].hand, state.bidCalledBy >= 0 ? 1 : 0);
              handleBidAction(state.currentTurn, want);
            }, 380);
          }
        }
      }
      return;
    }

    if (state.phase === "playing") {
      el.resultModal.hidden = true;
      setAutoPlayButtonHidden();
      const isLeading = state.lastPlay === null || state.lastPlayer === state.currentTurn;
      if (isLeading && state.passCount >= 2) clearAllPlayedZones();

      if (state.lastPlay && state.lastPlayer >= 0) {
        renderPlayedBySeat(state.lastPlayer, state.lastPlay.cards);
      }
      // 輪到下一位玩家行動前，若其牌桌區仍留著上一輪的舊牌，立即清除
      if (state.currentTurn !== state.lastPlayer) {
        const curZone = document.getElementById(`played-${seatToSlot(state.currentTurn)}`);
        if (curZone) curZone.innerHTML = "";
      }
      el.phaseBanner.hidden = true;

      if (state.currentTurn === mySeat() && !state.autoPlay) {
        state.hintList = AI.getHintList(
          state.players[mySeat()].hand,
          isLeading ? null : state.lastPlay.info,
          { allowComboChainBomb: true }
        );
        state.hintCursor = 0;
        renderPlayButtons(isLeading);
        const remPlay =
          state.turnDeadline > 0
            ? Math.max(1, Math.ceil((state.turnDeadline - Date.now()) / 1000))
            : null;
        startTurnCountdown(mySeat(), () => handleTimeoutHumanPlay(isLeading), remPlay);
      } else {
        if (state.currentTurn === mySeat() && state.autoPlay) {
          renderAutoPlayCancelButton();
        } else {
          el.actionButtons.innerHTML = "";
        }
        hideAllTurnPills();
        if (state.currentTurn !== mySeat()) {
          startOpponentCountdown(seatToSlot(state.currentTurn), "出牌", state.turnDeadline);
        }

        const shouldRunAuto =
          (state.currentTurn === mySeat() && state.autoPlay) ||
          (online.mySeat === 0 && !state.players[state.currentTurn].isHuman);
        if (shouldRunAuto) {
          const key = `play-${state.round}-${state.eventSeq}`;
          if (online.aiScheduledKey !== key) {
            online.aiScheduledKey = key;
            state.aiTimeoutId = setTimeout(() => {
              const chosen = AI.chooseAiPlay(state.players[state.currentTurn].hand, {
                lastPlay: isLeading ? null : state.lastPlay,
                lastPlayer: state.lastPlayer,
                currentPlayer: state.currentTurn,
                landlordIndex: state.landlordIndex,
                players: state.players,
                options: { allowComboChainBomb: true },
              });
              if (chosen) executePlay(state.currentTurn, chosen.cards, chosen.info);
              else executePass(state.currentTurn);
            }, 420);
          }
        }
      }
      return;
    }

    if (state.phase === "round_end" || state.phase === "match_end") {
      el.actionButtons.innerHTML = "";
      setAutoPlayButtonHidden();
      hideAllTurnPills();
      const winFxMs = ev && ev.type === "play" && ev.info ? getPlayFxDurationMs(ev.info) : 0;
      if (online.lastRecordedRound !== state.round) {
        online.lastRecordedRound = state.round;
        recordMyDoudizhuOutcome();
        if (state.springLabel) {
          setTimeout(() => {
            showVisualFx("spring", 1400, true);
            SND.speakCantonese("春天！", true);
          }, winFxMs);
        }
      }
      showResultModal(winFxMs);
    }
  }

  function renderLobbyModal() {
    el.lobbyModal.hidden = false;
    el.lobbyCode.textContent = online.roomCode;
    el.lobbySeats.innerHTML = state.players
      .map((p, i) => {
        const badge = !p.isHuman ? "🤖 AI 補位" : p.joined ? "✅ 已加入" : "⏳ 等待加入";
        return `<div><strong>座位 ${i + 1}：</strong>${p.name} <span style="float:right;color:#fde68a">${badge}</span></div>`;
      })
      .join("");
  }

  // --- 單機 / 房主開局 ---
  function startNewMatch() {
    clearTimers();
    if (settings.humanCount > 1) {
      createOnlineRoom();
      return;
    }
    clearActiveRoomSession();
    detachOnline();
    state.inMatch = true;
    state.round = 0;
    state.matchMaxMult = 3;
    state.matchTotalBombs = 0;
    state.players = [
      { id: 0, name: getMyDisplayName(), isHuman: true, joined: true, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 },
      { id: 1, name: "銅鑼灣地主", isHuman: false, joined: true, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 },
      { id: 2, name: "旺角雀聖", isHuman: false, joined: true, coins: 0, squids: 1, hand: [], playsCount: 0, bombsPlayed: 0 },
    ];
    startNextRound();
  }

  function startNextRound() {
    clearTimers();
    el.resultModal.hidden = true;
    if (el.returnResultBtn) el.returnResultBtn.hidden = true;
    state.round++;
    state.phase = "bidding";
    state.landlordIndex = -1;
    state.bidStarter = (state.round - 1) % 3;
    state.currentTurn = state.bidStarter;
    state.bidStep = 0;
    state.bidCalledBy = -1;
    state.bidPassed = [false, false, false];
    state.grabCount = 0;
    state.bombMult = 1;
    state.springMult = 1;
    state.springLabel = "";
    state.roundMaxChain = 0;
    state.lastPlay = null;
    state.lastPlayer = -1;
    state.passCount = 0;
    state.selectedIds.clear();
    state.hintList = [];
    state.hintCursor = 0;
    state.autoPlay = false;
    state.consecutiveTimeouts = 0;
    state.readyForNext = [false, false, false];
    state.playedCardsGlobal = [];
    setAutoPlayButtonHidden();

    const dealt = E.dealDeck();
    for (let i = 0; i < 3; i++) {
      state.players[i].hand = dealt.hands[i];
      state.players[i].playsCount = 0;
      state.players[i].bombsPlayed = 0;
    }
    state.bottom = dealt.bottom;
    clearAllPlayedZones();

    if (online.active) {
      pushOnlineState({ type: "new_round", by: 0 });
      return;
    }

    renderBottomCards(false);
    renderPlayers();
    renderHandTray();
    renderCardCounter();
    renderHud();
    el.phaseBanner.hidden = false;
    el.phaseBanner.textContent = "歡樂連炸叫牌階段：請選擇叫地主或搶地主！";
    runLocalBiddingTurn();
  }

  // --- 叫地主 / 搶地主 ---
  function runLocalBiddingTurn() {
    clearTimers();
    const idx = state.currentTurn;
    renderPlayers();
    renderHud();

    if (state.bidStep >= 4 || (state.bidCalledBy >= 0 && state.bidStep >= 3 && state.bidPassed[idx])) {
      finalizeLandlord();
      return;
    }
    if (state.bidPassed[idx]) {
      state.bidStep++;
      state.currentTurn = (state.currentTurn + 1) % 3;
      runLocalBiddingTurn();
      return;
    }

    if (idx === 0) {
      renderBiddingButtons();
      startTurnCountdown(0, () => handleBidAction(0, false));
    } else {
      if (idx === 0 && state.autoPlay) {
        renderAutoPlayCancelButton();
      } else {
        el.actionButtons.innerHTML = "";
      }
      el.timer0.hidden = true;
      startOpponentCountdown(seatToSlot(idx), state.bidCalledBy >= 0 ? "搶地主" : "叫地主", 0);
      state.aiTimeoutId = setTimeout(() => {
        const want = AI.decideBid(state.players[idx].hand, state.bidCalledBy >= 0 ? 1 : 0);
        handleBidAction(idx, want);
      }, 380);
    }
  }

  function renderBiddingButtons() {
    el.actionButtons.innerHTML = "";
    const hasCaller = state.bidCalledBy >= 0;

    const yesBtn = document.createElement("button");
    yesBtn.className = "game-btn btn-play";
    yesBtn.textContent = hasCaller ? "搶地主 (×2)" : "叫地主";
    yesBtn.onclick = () => handleBidAction(mySeat(), true);

    const noBtn = document.createElement("button");
    noBtn.className = "game-btn btn-pass";
    noBtn.textContent = hasCaller ? "不搶" : "不叫";
    noBtn.onclick = () => handleBidAction(mySeat(), false);

    el.actionButtons.appendChild(yesBtn);
    el.actionButtons.appendChild(noBtn);
  }

  function handleBidAction(idx, want) {
    if (state.phase !== "bidding" || state.currentTurn !== idx) return;
    el.actionButtons.innerHTML = "";
    clearTimers();
    hideAllTurnPills();
    const isGrab = state.bidCalledBy >= 0;
    if (want) {
      state.bidCalledBy = idx;
      if (isGrab) state.grabCount++;
      if (!online.active) {
        SND.playCard();
        showBubbleBySeat(idx, isGrab ? "搶地主！×2" : "叫地主！");
        SND.speakCantonese(isGrab ? "搶地主！" : "叫地主！", true);
      }
    } else {
      state.bidPassed[idx] = true;
      if (!online.active) {
        SND.playPass();
        showBubbleBySeat(idx, isGrab ? "不搶" : "不叫");
        SND.speakCantonese(isGrab ? "唔搶" : "唔叫", false);
      }
    }

    state.bidStep++;
    const activeCount = state.bidPassed.filter((x) => !x).length;

    if (state.bidCalledBy === -1 && activeCount === 0) {
      el.phaseBanner.textContent = "三家皆不叫地主，正在重新發牌⋯";
      state.round--;
      if (online.active) {
        startNextRound();
      } else {
        state.aiTimeoutId = setTimeout(() => startNextRound(), 950);
      }
      return;
    }

    if ((state.bidCalledBy >= 0 && activeCount === 1) || state.bidStep >= 4) {
      finalizeLandlord({ type: "bid", by: idx, want, isGrab });
      return;
    }

    let nextTurn = (idx + 1) % 3;
    while (state.bidPassed[nextTurn] && nextTurn !== idx) {
      state.bidStep++;
      nextTurn = (nextTurn + 1) % 3;
    }
    state.currentTurn = nextTurn;

    if (online.active) {
      pushOnlineState({ type: "bid", by: idx, want, isGrab });
    } else {
      runLocalBiddingTurn();
    }
  }

  function finalizeLandlord(triggerEvent = null) {
    if (state.phase !== "bidding") return;
    el.actionButtons.innerHTML = "";
    clearTimers();
    hideAllTurnPills();
    state.landlordIndex = state.bidCalledBy;
    const ll = state.players[state.landlordIndex];
    ll.hand = E.sortCards(dedupeCardsById([...ll.hand, ...state.bottom]));

    clearAllPlayedZones();
    state.phase = "playing";
    state.currentTurn = state.landlordIndex;
    state.lastPlay = null;
    state.lastPlayer = -1;
    state.passCount = 0;

    if (online.active) {
      pushOnlineState(triggerEvent);
      return;
    }

    renderBottomCards(true);
    renderPlayers();
    renderHandTray();
    renderCardCounter();
    renderHud();
    setAutoPlayButtonHidden();
    el.phaseBanner.hidden = true;
    state.aiTimeoutId = setTimeout(() => runLocalPlayTurn(), 350);
  }

  // --- 出牌階段 ---
  function runLocalPlayTurn() {
    clearTimers();
    hideAllTurnPills();
    renderPlayers();
    renderHud();

    const idx = state.currentTurn;
    const isLeading = state.lastPlay === null || state.lastPlayer === idx;
    if (isLeading) {
      state.lastPlay = null;
      state.passCount = 0;
      clearAllPlayedZones();
    } else {
      // 輪到目前玩家出牌前，清除其上一輪殘留的出牌顯示
      const curZone = document.getElementById(`played-${seatToSlot(idx)}`);
      if (curZone) curZone.innerHTML = "";
    }

    if (idx === 0 && !state.autoPlay) {
      state.hintList = AI.getHintList(
        state.players[0].hand,
        state.lastPlay ? state.lastPlay.info : null,
        { allowComboChainBomb: true }
      );
      state.hintCursor = 0;
      renderPlayButtons(isLeading);
      startTurnCountdown(0, () => handleTimeoutHumanPlay(isLeading));
    } else {
      if (idx === 0 && state.autoPlay) {
        renderAutoPlayCancelButton();
      } else {
        el.actionButtons.innerHTML = "";
      }
      el.timer0.hidden = true;
      if (idx > 0) startOpponentCountdown(seatToSlot(idx), "出牌", 0);
      state.aiTimeoutId = setTimeout(() => {
        const chosen = AI.chooseAiPlay(state.players[idx].hand, {
          lastPlay: state.lastPlay,
          lastPlayer: state.lastPlayer,
          currentPlayer: idx,
          landlordIndex: state.landlordIndex,
          players: state.players,
          options: { allowComboChainBomb: true },
        });
        if (chosen) executePlay(idx, chosen.cards, chosen.info);
        else executePass(idx);
      }, idx === 0 ? 280 : 450);
    }
  }

  function renderPlayButtons(isLeading) {
    el.actionButtons.innerHTML = "";

    if (!isLeading) {
      const passBtn = document.createElement("button");
      passBtn.className = "game-btn btn-pass";
      passBtn.textContent = "不出";
      passBtn.onclick = () => {
        state.consecutiveTimeouts = 0;
        executePass(mySeat());
      };
      el.actionButtons.appendChild(passBtn);
    }

    const hintBtn = document.createElement("button");
    hintBtn.className = "game-btn btn-hint";
    hintBtn.textContent = state.hintList.length > 0 ? "提示" : "要不起";
    hintBtn.onclick = () => {
      if (state.hintList.length === 0) {
        if (!isLeading) executePass(mySeat());
        return;
      }
      const pick = state.hintList[state.hintCursor % state.hintList.length];
      state.hintCursor++;
      state.selectedIds = new Set(pick.cards.map((c) => c.id));
      SND.playSelect();
      renderHandTray();
      updatePlayButtonState();
    };
    el.actionButtons.appendChild(hintBtn);

    const clearBtn = document.createElement("button");
    clearBtn.className = "game-btn btn-pass";
    clearBtn.textContent = "重選";
    clearBtn.onclick = () => {
      state.selectedIds.clear();
      renderHandTray();
      updatePlayButtonState();
    };
    el.actionButtons.appendChild(clearBtn);

    const playBtn = document.createElement("button");
    playBtn.id = "play-submit-btn";
    playBtn.className = "game-btn btn-play";
    playBtn.textContent = "出牌";
    playBtn.onclick = () => {
      const seat = mySeat();
      const selected = state.players[seat].hand.filter((c) => state.selectedIds.has(c.id));
      const info = E.analyzeHand(selected, { allowComboChainBomb: true });
      const target = isLeading ? null : state.lastPlay.info;
      if (!info || !E.canBeat(info, target)) {
        el.phaseBanner.hidden = false;
        el.phaseBanner.textContent = "所選牌型不合法或無法壓過上家！";
        setTimeout(() => {
          if (state.phase === "playing") el.phaseBanner.hidden = true;
        }, 1600);
        return;
      }
      state.consecutiveTimeouts = 0;
      executePlay(seat, E.sortCards(selected), info);
    };
    el.actionButtons.appendChild(playBtn);
    updatePlayButtonState();
  }

  function updatePlayButtonState() {
    const btn = document.getElementById("play-submit-btn");
    if (!btn) return;
    const seat = mySeat();
    const selected = (state.players[seat].hand || []).filter((c) => state.selectedIds.has(c.id));
    const info = E.analyzeHand(selected, { allowComboChainBomb: true });
    const isLeading = state.lastPlay === null || state.lastPlayer === seat;
    const target = isLeading ? null : state.lastPlay.info;
    const valid = Boolean(info && E.canBeat(info, target));
    btn.disabled = !valid;
    btn.textContent = info ? `出牌（${info.label}）` : "出牌";
  }

  function handleTimeoutHumanPlay(isLeading) {
    const seat = mySeat();
    state.consecutiveTimeouts = (state.consecutiveTimeouts || 0) + 1;
    if (state.consecutiveTimeouts >= 2 && !state.autoPlay) {
      state.autoPlay = true;
      showBubbleBySeat(seat, "連續超時，已自動託管");
    }
    if (isLeading) {
      const move = AI.chooseAiPlay(state.players[seat].hand, {
        lastPlay: null,
        lastPlayer: -1,
        currentPlayer: seat,
        landlordIndex: state.landlordIndex,
        players: state.players,
        options: { allowComboChainBomb: true },
      });
      if (move) executePlay(seat, move.cards, move.info);
    } else {
      executePass(seat);
    }
  }

  function executePlay(playerIdx, cards, info) {
    if (state.phase !== "playing" || state.currentTurn !== playerIdx) return;
    el.actionButtons.innerHTML = "";
    clearTimers();
    hideAllTurnPills();
    const p = state.players[playerIdx];
    const cardIdSet = new Set(cards.map((c) => c.id));
    p.hand = p.hand.filter((c) => !cardIdSet.has(c.id));
    p.playsCount++;
    state.playedCardsGlobal.push(...cards);

    if (playerIdx === mySeat()) {
      state.selectedIds.clear();
    }

    const isBombLike = info.type === "bomb" || info.type === "chain_bomb" || info.type === "rocket";
    if (isBombLike) {
      p.bombsPlayed++;
      state.matchTotalBombs++;
      const bombPower = info.type === "chain_bomb" ? Math.min(info.bombCount, 5) : 1;
      state.bombMult *= Math.pow(2, bombPower);
      if (info.type === "chain_bomb") {
        state.roundMaxChain = Math.max(state.roundMaxChain, Math.min(info.bombCount, 5));
      }
    }

    state.lastPlay = { cards, info };
    state.lastPlayer = playerIdx;
    state.passCount = 0;

    if (p.hand.length === 0) {
      finishRound(playerIdx, { type: "play", by: playerIdx, cards, info });
      return;
    }

    state.currentTurn = (playerIdx + 1) % 3;

    if (online.active) {
      pushOnlineState({ type: "play", by: playerIdx, cards, info });
      return;
    }

    renderHandTray();
    renderBottomCards(state.landlordIndex >= 0);
    renderPlayedBySeat(playerIdx, cards);
    renderCardCounter();
    triggerPlayAudioAndFx(info);
    renderPlayers();
    renderHud();
    el.phaseBanner.hidden = true;
    if (p.hand.length === 1) showBubbleBySeat(playerIdx, "只剩 1 張！");
    else if (p.hand.length === 2) showBubbleBySeat(playerIdx, "只剩 2 張！");
    runLocalPlayTurn();
  }

  function executePass(playerIdx) {
    if (state.phase !== "playing" || state.currentTurn !== playerIdx) return;
    el.actionButtons.innerHTML = "";
    clearTimers();
    hideAllTurnPills();
    if (playerIdx === mySeat()) state.selectedIds.clear();
    const passZone = document.getElementById(`played-${seatToSlot(playerIdx)}`);
    if (passZone) passZone.innerHTML = "";
    state.passCount++;
    if (state.passCount >= 2) {
      state.lastPlay = null;
    }
    state.currentTurn = (playerIdx + 1) % 3;

    if (online.active) {
      pushOnlineState({ type: "pass", by: playerIdx });
      return;
    }

    SND.playPass();
    SND.speakCantonese("過", false);
    renderHandTray();
    showBubbleBySeat(playerIdx, "不出");
    runLocalPlayTurn();
  }

  // --- 倒數計時 ---
  function startTurnCountdown(playerIdx, onExpire, overrideSeconds = null) {
    const limit = overrideSeconds !== null ? overrideSeconds : settings.turnTimer;
    if (limit <= 0) {
      el.timer0.hidden = true;
      return;
    }
    state.turnSecondsLeft = limit;
    el.timer0.hidden = false;
    el.timer0.classList.remove("urgent");
    el.timer0Text.textContent = String(state.turnSecondsLeft);

    state.turnIntervalId = setInterval(() => {
      state.turnSecondsLeft--;
      el.timer0Text.textContent = String(Math.max(0, state.turnSecondsLeft));
      if (state.turnSecondsLeft <= 5 && state.turnSecondsLeft > 0) {
        el.timer0.classList.add("urgent");
        SND.playTick();
      }
      if (state.turnSecondsLeft <= 0) {
        clearTimers();
        el.timer0.hidden = true;
        onExpire();
      }
    }, 1000);
  }

  function showTurnPill(slot, visible) {
    const pill = document.getElementById(`timer-${slot}`);
    if (!pill) return;
    pill.hidden = !visible;
    pill.classList.remove("urgent");
    if (visible) pill.textContent = settings.turnTimer > 0 ? `${settings.turnTimer}秒思考中` : "思考中";
  }

  function startOpponentCountdown(slot, label, deadlineMs = 0) {
    const pill = document.getElementById(`timer-${slot}`);
    if (!pill) return;
    pill.hidden = false;
    pill.classList.remove("urgent");
    if (settings.turnTimer <= 0) {
      pill.textContent = `${label}中…`;
      return;
    }
    const targetDeadline =
      deadlineMs && deadlineMs > Date.now()
        ? deadlineMs
        : Date.now() + settings.turnTimer * 1000;

    const tick = () => {
      const left = Math.max(0, Math.ceil((targetDeadline - Date.now()) / 1000));
      pill.textContent = `${label} ${left}秒`;
      pill.classList.toggle("urgent", left <= 5 && left > 0);
      if (left <= 0 && state.turnIntervalId) {
        clearInterval(state.turnIntervalId);
        state.turnIntervalId = null;
      }
    };
    tick();
    if (state.turnIntervalId) clearInterval(state.turnIntervalId);
    state.turnIntervalId = setInterval(tick, 250);
  }

  function hideAllTurnPills() {
    el.timer0.hidden = true;
    for (let s = 1; s <= 2; s++) showTurnPill(s, false);
  }

  // --- 結算與帳號戰績寫入 ---
  function recordMyDoudizhuOutcome() {
    if (!Auth || !Auth.getCurrentUsername()) return;
    const seat = mySeat();
    const llIdx = state.landlordIndex;
    const landlordWon = state.lastWinner === llIdx;
    const iWon = seat === llIdx ? landlordWon : !landlordWon;
    const delta = state.lastRoundDeltas[seat] || 0;
    const finalMult = getPublicMultiplier(true);
    Auth.recordDoudizhuResult({
      won: iWon,
      delta,
      role: seat === llIdx ? "地主" : "農民",
      mult: finalMult,
      baseBet: settings.baseBet,
    });
  }

  function finishRound(winnerIdx, playEvent = null) {
    clearTimers();
    hideAllTurnPills();
    state.lastWinner = winnerIdx;
    const llIdx = state.landlordIndex;
    const landlordWon = winnerIdx === llIdx;

    const farmers = [0, 1, 2].filter((i) => i !== llIdx);
    const isLandlordSpring = landlordWon && farmers.every((fi) => state.players[fi].playsCount === 0);
    const isAntiSpring = !landlordWon && state.players[llIdx].playsCount <= 1;
    if (isLandlordSpring || isAntiSpring) {
      state.springMult = 3;
      state.springLabel = "春天 ×3";
    }

    const finalMult = getPublicMultiplier(true);
    state.matchMaxMult = Math.max(state.matchMaxMult, finalMult);

    const totalPot = settings.baseBet * finalMult;
    const farmerShare = totalPot / 2;
    const deltas = [0, 0, 0];
    if (landlordWon) {
      deltas[llIdx] = totalPot;
      for (const fi of farmers) deltas[fi] = -farmerShare;
    } else {
      deltas[llIdx] = -totalPot;
      for (const fi of farmers) deltas[fi] = farmerShare;
    }

    state.lastRoundDeltas = deltas;
    const isLastRound = settings.rounds > 0 && state.round >= settings.rounds;
    for (let i = 0; i < 3; i++) {
      state.players[i].coins += deltas[i];
      if (isLastRound) {
        state.players[i].squids = 0; // 整場對局結束後墨魚清零
      } else {
        const iWon = landlordWon ? i === llIdx : i !== llIdx;
        if (iWon) state.players[i].squids = (state.players[i].squids || 0) + 1;
      }
    }
    state.readyForNext = [false, false, false];
    state.phase = isLastRound ? "match_end" : "round_end";

    if (online.active) {
      pushOnlineState(playEvent);
      return;
    }

    let winFxMs = 0;
    if (playEvent && playEvent.info) {
      renderHandTray();
      renderBottomCards(state.landlordIndex >= 0);
      renderPlayedBySeat(playEvent.by, playEvent.cards);
      triggerPlayAudioAndFx(playEvent.info);
      winFxMs = getPlayFxDurationMs(playEvent.info);
    }
    if (state.springLabel) {
      setTimeout(() => {
        showVisualFx("spring", 1400, true);
        SND.speakCantonese("春天！", true);
      }, winFxMs);
    }
    setAutoPlayButtonHidden();
    renderPlayers();
    renderHud();
    recordMyDoudizhuOutcome();
    showResultModal(winFxMs);
  }

  function showResultModal(extraFxDelayMs = 0) {
    const llIdx = state.landlordIndex;
    const landlordWon = state.lastWinner === llIdx;
    const finalMult = getPublicMultiplier(true);
    const totalPot = settings.baseBet * finalMult;
    const isLastRound = state.phase === "match_end";

    SND.playWin(landlordWon ? llIdx === mySeat() : llIdx !== mySeat());

    el.resultBanner.textContent = landlordWon ? "👑 地主大勝！" : "🌾 農民勝利！";
    if (state.springLabel) el.resultBanner.textContent += `（${state.springLabel}）`;

    el.resultMeta.textContent =
      `第 ${state.round}${settings.rounds > 0 ? ` / ${settings.rounds}` : ""} 局 · ` +
      `底注 ${fmtNum(settings.baseBet)} × 最終倍數 ×${fmtNum(finalMult)} ＝ ${fmtNum(totalPot)}` +
      (settings.cap === 0 ? "（不封頂）" : `（封頂 ${fmtNum(settings.cap)} 倍）`);

    el.resultTbody.innerHTML = "";
    for (let i = 0; i < 3; i++) {
      const p = state.players[i];
      const d = state.lastRoundDeltas[i] || 0;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${p.name}${i === mySeat() ? "（你）" : ""}</td>
        <td>${i === llIdx ? "地主" : "農民"}</td>
        <td class="${d >= 0 ? "win-num" : "lose-num"}">${d >= 0 ? "+" : ""}${fmtNum(d)}</td>
        <td class="${p.coins > 0 ? "win-num" : p.coins < 0 ? "lose-num" : ""}">${p.coins > 0 ? "+" : ""}${fmtNum(p.coins)}</td>
      `;
      el.resultTbody.appendChild(tr);
    }

    el.resultStats.innerHTML = isLastRound
      ? `<strong>🏆 全部 ${settings.rounds} 局總結算完成！</strong> 本場最高倍數：<strong>×${fmtNum(state.matchMaxMult)}</strong> · 累計炸彈／連炸次數：<strong>${state.matchTotalBombs} 次</strong>`
      : `本局最高連炸：<strong>${state.roundMaxChain} 連炸</strong> · 炸彈倍率：<strong>×${fmtNum(state.bombMult)}</strong>` +
        (state.springLabel ? ` · <strong>${state.springLabel}</strong>` : "");

    updateNextRoundReadyUI();
    el.resultSettingsBtn.hidden = !isLastRound;
    if (el.returnResultBtn) el.returnResultBtn.hidden = true;
    setTimeout(() => {
      el.resultModal.hidden = false;
    }, extraFxDelayMs + (state.springLabel ? 1150 : 350));
  }

  // --- 倍數明細 ---
  function openMultModal() {
    const bidMult = Math.pow(2, state.grabCount);
    const raw = getPublicMultiplier(false);
    const capped = getPublicMultiplier(true);
    const rows = [
      ["初始倍數", "×3"],
      [`搶地主次數（${state.grabCount} 次）`, `×${fmtNum(bidMult)}`],
      ["炸彈／火箭／連炸翻倍（×2～×32）", `×${fmtNum(state.bombMult)}`],
      ["春天（含反春 ×3）", `×${fmtNum(state.springMult)}`],
      ["理論總倍數", `×${fmtNum(raw)}`],
      ["封頂限制", settings.cap === 0 ? "不封頂" : `最高 ${fmtNum(settings.cap)} 倍`],
      ["實際套用最終倍數", `×${fmtNum(capped)}`],
    ];
    el.multBreakdown.innerHTML = rows
      .map(([k, v]) => `<div class="mult-row"><span>${k}</span><strong>${v}</strong></div>`)
      .join("");
    el.multModal.hidden = false;
  }

  // --- 設定視窗綁定 ---
  function syncSetupForm() {
    document.querySelectorAll("#human-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.humans) === settings.humanCount);
    });

    el.cfgUncapped.checked = settings.cap === 0;
    el.cfgCapInput.disabled = settings.cap === 0;
    if (settings.cap > 0) el.cfgCapInput.value = String(settings.cap);
    document.querySelectorAll("#cap-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.cap) === settings.cap);
    });

    el.cfgInfiniteRounds.checked = settings.rounds === 0;
    el.cfgRoundsInput.disabled = settings.rounds === 0;
    if (settings.rounds > 0) el.cfgRoundsInput.value = String(settings.rounds);
    updateRoundChipsUI();

    el.cfgNoTimer.checked = settings.turnTimer === 0;
    el.cfgTimerInput.disabled = settings.turnTimer === 0;
    if (settings.turnTimer > 0) el.cfgTimerInput.value = String(settings.turnTimer);
    document.querySelectorAll("#timer-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.timer) === settings.turnTimer);
    });

    el.cfgBaseInput.value = String(settings.baseBet);
    document.querySelectorAll("#base-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.base) === settings.baseBet);
    });
    updateBasePreview();
    el.closeSetupBtn.hidden = !state.inMatch;
    if (el.rejoinRoomBtn) {
      const sv = loadActiveRoomSession();
      if (sv && sv.room && (!online.active || online.roomCode !== sv.room)) {
        el.rejoinRoomBtn.hidden = false;
        el.rejoinRoomBtn.textContent = `▶️ 重新加入房間 ${sv.room}`;
      } else {
        el.rejoinRoomBtn.hidden = true;
      }
    }
  }

  function updateBasePreview() {
    const val = Math.max(1, Math.floor(Number(el.cfgBaseInput.value) || 1));
    el.basePreview.textContent = `目前底注：${fmtNum(val)}（無本生利從 0 開始，地主獨贏／獨輸全額，農民平分，可無限負錢）`;
  }

  document.querySelectorAll("#human-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      settings.humanCount = Number(btn.dataset.humans) || 1;
      document.querySelectorAll("#human-chips .chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  if (el.joinRoomBtn && el.joinCodeInput) {
    el.joinRoomBtn.addEventListener("click", () => joinOnlineRoom(el.joinCodeInput.value));
  }
  if (el.rejoinRoomBtn) {
    el.rejoinRoomBtn.addEventListener("click", () => {
      const sv = loadActiveRoomSession();
      if (sv && sv.room) connectOnlineRoom(sv.room, sv.me);
    });
  }

  if (el.leaveLobbyBtn) {
    el.leaveLobbyBtn.addEventListener("click", () => {
      if (online.active && online.mySeat === 0 && online.ref) {
        online.ref.remove().catch(() => {});
      }
      clearActiveRoomSession();
      detachOnline();
      el.setupModal.hidden = false;
    });
  }

  document.querySelectorAll("#cap-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cap = Number(btn.dataset.cap);
      el.cfgUncapped.checked = cap === 0;
      el.cfgCapInput.disabled = cap === 0;
      if (cap > 0) el.cfgCapInput.value = String(cap);
      document.querySelectorAll("#cap-chips .chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  el.cfgUncapped.addEventListener("change", () => {
    el.cfgCapInput.disabled = el.cfgUncapped.checked;
    document.querySelectorAll("#cap-chips .chip").forEach((c) => {
      c.classList.toggle("active", el.cfgUncapped.checked && Number(c.dataset.cap) === 0);
    });
  });

  el.cfgCapInput.addEventListener("input", () => {
    document.querySelectorAll("#cap-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.cap) === Number(el.cfgCapInput.value));
    });
  });

  function updateRoundChipsUI() {
    const isInf = el.cfgInfiniteRounds.checked;
    const val = Math.floor(Number(el.cfgRoundsInput.value) || 0);
    let matchedPreset = false;
    document.querySelectorAll("#round-chips .chip").forEach((c) => {
      if (c.dataset.rounds === "custom") return;
      const chipVal = Number(c.dataset.rounds);
      const isMatch = isInf ? chipVal === 0 : chipVal > 0 && chipVal === val;
      c.classList.toggle("active", isMatch);
      if (isMatch) matchedPreset = true;
    });
    const customChip = document.getElementById("round-custom-chip");
    if (customChip) {
      customChip.classList.toggle("active", !isInf && !matchedPreset);
    }
  }

  document.querySelectorAll("#round-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.rounds === "custom") {
        el.cfgInfiniteRounds.checked = false;
        el.cfgRoundsInput.disabled = false;
        el.cfgRoundsInput.focus();
        el.cfgRoundsInput.select();
        document.querySelectorAll("#round-chips .chip").forEach((c) => c.classList.remove("active"));
        btn.classList.add("active");
        return;
      }
      const r = Number(btn.dataset.rounds);
      el.cfgInfiniteRounds.checked = r === 0;
      el.cfgRoundsInput.disabled = r === 0;
      if (r > 0) el.cfgRoundsInput.value = String(r);
      updateRoundChipsUI();
    });
  });

  el.cfgInfiniteRounds.addEventListener("change", () => {
    el.cfgRoundsInput.disabled = el.cfgInfiniteRounds.checked;
    updateRoundChipsUI();
  });

  el.cfgRoundsInput.addEventListener("input", () => {
    if (el.cfgInfiniteRounds.checked) {
      el.cfgInfiniteRounds.checked = false;
      el.cfgRoundsInput.disabled = false;
    }
    updateRoundChipsUI();
  });

  document.querySelectorAll("#timer-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = Number(btn.dataset.timer);
      el.cfgNoTimer.checked = t === 0;
      el.cfgTimerInput.disabled = t === 0;
      if (t > 0) el.cfgTimerInput.value = String(t);
      document.querySelectorAll("#timer-chips .chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  el.cfgNoTimer.addEventListener("change", () => {
    el.cfgTimerInput.disabled = el.cfgNoTimer.checked;
    document.querySelectorAll("#timer-chips .chip").forEach((c) => {
      c.classList.toggle("active", el.cfgNoTimer.checked && Number(c.dataset.timer) === 0);
    });
  });

  document.querySelectorAll("#base-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      el.cfgBaseInput.value = btn.dataset.base;
      document.querySelectorAll("#base-chips .chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      updateBasePreview();
    });
  });

  el.cfgBaseInput.addEventListener("input", () => {
    document.querySelectorAll("#base-chips .chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.base) === Number(el.cfgBaseInput.value));
    });
    updateBasePreview();
  });

  el.setupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    settings.cap = el.cfgUncapped.checked ? 0 : Math.max(2, Math.floor(Number(el.cfgCapInput.value) || 2));
    settings.rounds = el.cfgInfiniteRounds.checked ? 0 : Math.max(1, Math.floor(Number(el.cfgRoundsInput.value) || 1));
    settings.turnTimer = el.cfgNoTimer.checked ? 0 : Math.max(3, Math.floor(Number(el.cfgTimerInput.value) || 20));
    settings.baseBet = Math.max(1, Math.floor(Number(el.cfgBaseInput.value) || 1000));
    saveSettings();
    el.setupModal.hidden = true;
    startNewMatch();
  });

  el.rulesBtn.addEventListener("click", () => {
    syncSetupForm();
    el.setupModal.hidden = false;
  });
  el.closeSetupBtn.addEventListener("click", () => {
    el.setupModal.hidden = true;
  });
  el.restartMatchBtn.addEventListener("click", () => {
    syncSetupForm();
    el.setupModal.hidden = false;
  });
  if (el.endMatchBtn) {
    el.endMatchBtn.addEventListener("click", () => {
      if (!state.inMatch) return;
      if (!confirm("確定要結束整場對局嗎？（連線模式下所有玩家會同步結束）")) return;
      clearTimers();
      el.resultModal.hidden = true;
      if (el.returnResultBtn) el.returnResultBtn.hidden = true;
      setAutoPlayButtonHidden();

      if (online.active && online.ref) {
        const refToRemove = online.ref;
        const myName = (state.players[mySeat()] && state.players[mySeat()].name) || getMyDisplayName();
        const payload = {
          ...serializeStateForFirebase({ type: "force_end", by: mySeat() }),
          phase: "force_ended",
          endedBy: myName,
          endedBySeat: mySeat(),
        };
        refToRemove
          .set(payload)
          .then(() => {
            setTimeout(() => refToRemove.remove().catch(() => {}), 1500);
          })
          .catch(() => {
            refToRemove.remove().catch(() => {});
          });
        return;
      }

      clearActiveRoomSession();
      detachOnline();
      state.inMatch = false;
      state.phase = "idle";
      renderHud();
      syncSetupForm();
      el.setupModal.hidden = false;
      el.phaseBanner.textContent = "對局已結束。";
    });
  }
  if (el.peekTableBtn && el.returnResultBtn) {
    el.peekTableBtn.addEventListener("click", () => {
      el.resultModal.hidden = true;
      el.returnResultBtn.hidden = false;
    });
    el.returnResultBtn.addEventListener("click", () => {
      el.returnResultBtn.hidden = true;
      el.resultModal.hidden = false;
    });
  }
  el.multDetailBtn.addEventListener("click", openMultModal);
  el.closeMultBtn.addEventListener("click", () => {
    el.multModal.hidden = true;
  });
  const SOUND_ICON_ON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" fill-opacity="0.22"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/></svg>`;
  const SOUND_ICON_OFF = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" fill-opacity="0.18"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`;
  el.soundToggleBtn.addEventListener("click", () => {
    const nextMuted = !SND.isMuted();
    SND.setMuted(nextMuted);
    el.soundToggleBtn.innerHTML = nextMuted ? SOUND_ICON_OFF : SOUND_ICON_ON;
    el.soundToggleBtn.classList.toggle("is-muted", nextMuted);
    const label = nextMuted ? "音效語音：關" : "音效語音：開";
    el.soundToggleBtn.title = label;
    el.soundToggleBtn.setAttribute("aria-label", label);
  });
  if (el.autoPlayBtn) {
    el.autoPlayBtn.addEventListener("click", () => {
      state.autoPlay = !state.autoPlay;
    });
  }
  el.nextRoundBtn.addEventListener("click", () => {
    if (online.active && online.ref) {
      const seat = mySeat();
      state.readyForNext = state.readyForNext || [false, false, false];
      state.readyForNext[seat] = true;
      updateNextRoundReadyUI();
      online.ref.child(`readyForNext/${seat}`).set(true).catch(() => {});
      return;
    }
    if (state.phase === "match_end") {
      startNewMatch();
    } else {
      startNextRound();
    }
  });
  el.resultSettingsBtn.addEventListener("click", () => {
    el.resultModal.hidden = true;
    syncSetupForm();
    el.setupModal.hidden = false;
  });

  // 特效預覽面板
  const fxPreviewToggleBtn = document.getElementById("fx-preview-toggle-btn");
  const fxPreviewPanel = document.getElementById("fx-preview-panel");
  const closeFxPreviewBtn = document.getElementById("close-fx-preview-btn");

  function previewFx(type) {
    if (type === "squid_ink") {
      showFullScreenSquidInk();
      return;
    }
    const map = {
      rocket: { ms: 1600, shake: true, say: "火箭！", sfx: () => SND.playRocket() },
      bomb: { ms: 1300, shake: true, say: "炸彈！", sfx: () => SND.playBomb() },
      chain2: { ms: 1450, shake: true, say: "雙炮齊響！", sfx: () => SND.playChain2() },
      chain3: { ms: 1350, shake: true, say: "三羊開泰！", sfx: () => SND.playChain3() },
      chain4: { ms: 1550, shake: true, say: "四海昇平！", sfx: () => SND.playChain4() },
      chain5: { ms: 1650, shake: true, say: "五嶽獨尊！", sfx: () => SND.playChain5() },
      airplane: { ms: 1250, shake: false, say: "飛機！", sfx: () => SND.playAirplane() },
      double_seq: { ms: 1200, shake: false, say: "連對！", sfx: () => SND.playDoubleSeq() },
      straight: { ms: 1250, shake: false, say: "順子", sfx: () => SND.playStraight() },
      spring: { ms: 1400, shake: true, say: "春天！", sfx: () => SND.playWin(true) },
    };
    const cfg = map[type];
    if (!cfg) return;
    cfg.sfx();
    showVisualFx(type, cfg.ms, cfg.shake);
    SND.speakCantonese(cfg.say, true);
  }
  global.previewFx = previewFx;

  [
    "./assets/fx_chain3.jpg?v=26",
    "./assets/fx_chain4.jpg?v=26",
    "./assets/fx_chain5.jpg?v=26",
  ].forEach((src) => {
    const img = new Image();
    img.src = src;
  });

  if (fxPreviewToggleBtn && fxPreviewPanel) {
    fxPreviewToggleBtn.addEventListener("click", () => {
      fxPreviewPanel.hidden = !fxPreviewPanel.hidden;
    });
    closeFxPreviewBtn.addEventListener("click", () => {
      fxPreviewPanel.hidden = true;
    });
    fxPreviewPanel.querySelectorAll("[data-fx]").forEach((btn) => {
      btn.addEventListener("click", () => previewFx(btn.dataset.fx));
    });
  }

  // 吹水對白面板（連線模式下同步廣播給同房所有玩家！）
  const tauntToggleBtn = document.getElementById("taunt-toggle-btn");
  const tauntPanel = document.getElementById("taunt-panel");
  const closeTauntBtn = document.getElementById("close-taunt-btn");
  const tauntList = document.getElementById("taunt-list");

  if (tauntList && tauntPanel && tauntToggleBtn) {
    TAUNT_LINES.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "taunt-btn";
      btn.innerHTML = `<span>${idx + 1}. ${item.text}</span><span class="taunt-tone">${item.tag}</span>`;
      btn.addEventListener("click", () => {
        if (online.active) {
          sendOnlineFx({ type: "taunt", by: mySeat(), tauntIdx: idx });
        } else {
          showBubbleBySeat(0, item.text);
          SND.speakCantonese(item.ttsText || item.text, item.opts);
        }
      });
      tauntList.appendChild(btn);
    });
    tauntToggleBtn.addEventListener("click", () => {
      tauntPanel.hidden = !tauntPanel.hidden;
    });
    closeTauntBtn.addEventListener("click", () => {
      tauntPanel.hidden = true;
    });
  }

  // 全螢幕／隱藏瀏覽器工具列支援（Android Chrome／電腦自動全螢幕；iOS Safari 捲動收合＋引導）
  const fullscreenBtn = document.getElementById("fullscreen-btn");
  function tryEnterFullscreen(showIosHint = false) {
    try {
      window.scrollTo(0, 1);
    } catch { /* ignore */ }
    const docEl = document.documentElement;
    const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.msRequestFullscreen;
    if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
      Promise.resolve(req.call(docEl)).catch(() => {
        if (showIosHint) {
          alert("iPhone Safari 隱藏工具列方式：\n1) 點網址列左側選單 →「隱藏工具列」\n2) 或按「分享 → 加入主畫面」，從桌面圖示打開即 100% 無工具列全螢幕！");
        }
      });
    } else if (!req && showIosHint) {
      alert("iPhone Safari 隱藏工具列方式：\n1) 點網址列左側選單 →「隱藏工具列」\n2) 或按「分享 → 加入主畫面」，從桌面圖示打開即 100% 無工具列全螢幕！");
    }
  }
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener("click", () => {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) exit.call(document).catch(() => {});
      } else {
        tryEnterFullscreen(true);
      }
    });
  }
  // 進入遊戲首次點擊時自動嘗試進入全螢幕隱藏工具列（Android Chrome／平板即時生效）
  document.addEventListener(
    "pointerdown",
    () => {
      const isTouch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
      if (isTouch) tryEnterFullscreen(false);
    },
    { once: true, passive: true }
  );

  // 精準同步手機直向旋轉時的 #appShell 尺寸（以 top:0; left:100%; rotate(90deg) 從頂端完整鋪滿，徹底消除 iOS 桌面 PWA 底部綠線）
  function syncRotatedShellSize() {
    const shell = document.getElementById("appShell");
    if (!shell) return;
    const isCoarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const isStandalone =
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      (window.matchMedia && window.matchMedia("(display-mode: fullscreen)").matches);
    const rawW = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const rawH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (isCoarse && rawH > rawW && rawW <= 920) {
      const fullH = isStandalone ? Math.max(rawH, window.screen.height || rawH) : rawH;
      const fullW = isStandalone ? Math.max(rawW, window.screen.width || rawW) : rawW;
      document.documentElement.style.height = `${Math.ceil(fullH)}px`;
      document.body.style.height = `${Math.ceil(fullH)}px`;
      shell.style.width = `${Math.ceil(fullH)}px`;
      shell.style.height = `${Math.ceil(fullW)}px`;
      shell.style.top = "0px";
      shell.style.left = `${Math.ceil(fullW)}px`;
    } else {
      document.documentElement.style.height = "";
      document.body.style.height = "";
      shell.style.width = "";
      shell.style.height = "";
      shell.style.top = "";
      shell.style.left = "";
    }
  }
  syncRotatedShellSize();
  requestAnimationFrame(syncRotatedShellSize);
  setTimeout(syncRotatedShellSize, 150);
  setTimeout(syncRotatedShellSize, 450);
  window.addEventListener("resize", syncRotatedShellSize);
  window.addEventListener("orientationchange", () => setTimeout(syncRotatedShellSize, 120));
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncRotatedShellSize);
  }

  /* =========================================================
     整蠱道具系統：雞蛋（無限）與墨魚（開局 1 隻，每贏 1 局 +1，對局結束清零）
     ========================================================= */
  let propSelectMode = null; // null | "flower" | "egg" | "squid"

  function getSeatCardElement(seatIdx) {
    const slot = seatToSlot(seatIdx);
    if (slot === 0) return el.selfProfile || document.querySelector(".self-profile");
    return document.querySelector(`#seat-${slot} .player-card`);
  }

  function getCenterInShell(targetEl) {
    const shell = document.getElementById("appShell");
    if (!shell || !targetEl) return { x: 200, y: 200 };
    const sr = shell.getBoundingClientRect();
    const tr = targetEl.getBoundingClientRect();
    const cx = (tr.left + tr.right) / 2;
    const cy = (tr.top + tr.bottom) / 2;
    const isCoarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const rawW = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const rawH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (isCoarse && rawH > rawW && rawW <= 920) {
      // 順時針旋轉 90° 的座標轉換
      return { x: cy - sr.top, y: sr.right - cx };
    }
    return { x: cx - sr.left, y: cy - sr.top };
  }

  function clearPropTargetSelection() {
    propSelectMode = null;
    for (let slot = 1; slot <= 2; slot++) {
      const card = document.querySelector(`#seat-${slot} .player-card`);
      if (!card) continue;
      card.classList.remove("prop-targetable");
      card.querySelectorAll(".prop-target-overlay").forEach((n) => n.remove());
    }
  }

  function closePropUI() {
    if (el.propPicker) el.propPicker.hidden = true;
    clearPropTargetSelection();
  }

  function updatePropPickerUI() {
    if (!el.propSquidCount || !el.propSquidBtn) return;
    const me = state.players[mySeat()];
    const count = me && me.squids !== undefined ? Number(me.squids) : 0;
    el.propSquidCount.textContent = `×${count}`;
    el.propSquidBtn.disabled = count <= 0;
  }

  function enterPropTargetMode(mode) {
    if (el.propPicker) el.propPicker.hidden = true;
    clearPropTargetSelection();
    propSelectMode = mode;
    for (let slot = 1; slot <= 2; slot++) {
      const card = document.querySelector(`#seat-${slot} .player-card`);
      if (!card) continue;
      card.classList.add("prop-targetable");
      const overlay = document.createElement("div");
      overlay.className = mode === "flower" ? "prop-target-overlay prop-target-flower" : "prop-target-overlay";
      overlay.textContent = mode === "flower" ? "送他！" : "掉他！";
      card.appendChild(overlay);
    }
  }

  function buildFlowerBouquetSvg() {
    return `
      <svg viewBox="0 0 240 135" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bq-wrap" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#fdf2f8"/>
            <stop offset="55%" stop-color="#fbcfe8"/>
            <stop offset="100%" stop-color="#f472b6"/>
          </linearGradient>
          <linearGradient id="bq-ribbon" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#f59e0b"/>
            <stop offset="50%" stop-color="#fde047"/>
            <stop offset="100%" stop-color="#d97706"/>
          </linearGradient>
        </defs>
        <!-- 花束後方優雅粉金包裝紙 -->
        <path d="M52,58 L120,126 L188,58 Q154,32 120,38 Q86,32 52,58 Z" fill="url(#bq-wrap)" stroke="#f472b6" stroke-width="2.2"/>
        <!-- 翠綠花葉簇 -->
        <ellipse cx="70" cy="48" rx="22" ry="10" transform="rotate(-32 70 48)" fill="#15803d"/>
        <ellipse cx="170" cy="48" rx="22" ry="10" transform="rotate(32 170 48)" fill="#15803d"/>
        <ellipse cx="94" cy="30" rx="18" ry="8.5" transform="rotate(-18 94 30)" fill="#22c55e"/>
        <ellipse cx="146" cy="30" rx="18" ry="8.5" transform="rotate(18 146 30)" fill="#22c55e"/>
        <ellipse cx="120" cy="24" rx="15" ry="9" fill="#16a34a"/>

        <!-- 盛開玫瑰與粉白牡丹花束（多層花瓣質感） -->
        <!-- 左側粉玫瑰 -->
        <g transform="translate(82, 54)">
          <circle r="19" fill="#ec4899"/>
          <circle r="13.5" fill="#f472b6"/>
          <path d="M-9,-3 C-5,-11 7,-11 10,-2 C12,5 4,11 -4,9 C-10,7 -11,1 -6,-3 C-2,-6 4,-5 5,0" fill="none" stroke="#fce7f3" stroke-width="2.2" stroke-linecap="round"/>
        </g>
        <!-- 右側粉玫瑰 -->
        <g transform="translate(158, 54)">
          <circle r="19" fill="#ec4899"/>
          <circle r="13.5" fill="#f472b6"/>
          <path d="M-9,-3 C-5,-11 7,-11 10,-2 C12,5 4,11 -4,9 C-10,7 -11,1 -6,-3 C-2,-6 4,-5 5,0" fill="none" stroke="#fce7f3" stroke-width="2.2" stroke-linecap="round"/>
        </g>
        <!-- 上左香檳金花 -->
        <g transform="translate(99, 36)">
          <circle r="16" fill="#f59e0b"/>
          <circle r="11" fill="#fde047"/>
          <circle r="4.5" fill="#fffbeb"/>
        </g>
        <!-- 上右香檳金花 -->
        <g transform="translate(141, 36)">
          <circle r="16" fill="#f59e0b"/>
          <circle r="11" fill="#fde047"/>
          <circle r="4.5" fill="#fffbeb"/>
        </g>
        <!-- 中央最大主紅玫瑰 -->
        <g transform="translate(120, 48)">
          <circle r="23" fill="#be123c"/>
          <circle r="17" fill="#e11d48"/>
          <circle r="11" fill="#fb7185"/>
          <path d="M-11,-4 C-6,-13 9,-13 12,-2 C14,6 5,13 -5,11 C-12,9 -13,1 -7,-4 C-2,-7 5,-6 6,0 C6,4 1,6 -2,4" fill="none" stroke="#ffe4e6" stroke-width="2.4" stroke-linecap="round"/>
        </g>
        <!-- 左右兩朵小紅玫瑰點綴 -->
        <g transform="translate(98, 67)">
          <circle r="14" fill="#e11d48"/>
          <circle r="8.5" fill="#fb7185"/>
          <circle r="3.5" fill="#ffe4e6"/>
        </g>
        <g transform="translate(142, 67)">
          <circle r="14" fill="#e11d48"/>
          <circle r="8.5" fill="#fb7185"/>
          <circle r="3.5" fill="#ffe4e6"/>
        </g>

        <!-- 前層交疊花束包裝紙與金色蝴蝶結 -->
        <path d="M68,72 L120,127 L172,72 Q144,86 120,82 Q96,86 68,72 Z" fill="url(#bq-wrap)" fill-opacity="0.95" stroke="#ec4899" stroke-width="1.8"/>
        <path d="M120,97 C104,88 94,95 98,104 C102,111 113,106 120,101 C127,106 138,111 142,104 C146,95 136,88 120,97 Z" fill="url(#bq-ribbon)" stroke="#b45309" stroke-width="1.4"/>
        <path d="M117,102 L106,126 M123,102 L134,126" stroke="#fde047" stroke-width="3.6" stroke-linecap="round"/>
        <circle cx="120" cy="99" r="5" fill="#fef08a" stroke="#b45309" stroke-width="1.4"/>

        <!-- 飛舞粉紅花瓣與金色閃耀星光 -->
        <ellipse cx="44" cy="30" rx="6.5" ry="3.5" transform="rotate(-25 44 30)" fill="#fb7185"/>
        <ellipse cx="196" cy="34" rx="6.5" ry="3.5" transform="rotate(28 196 34)" fill="#f472b6"/>
        <ellipse cx="52" cy="86" rx="5.5" ry="3" transform="rotate(20 52 86)" fill="#fda4af"/>
        <ellipse cx="188" cy="84" rx="5.5" ry="3" transform="rotate(-22 188 84)" fill="#fda4af"/>
        <path d="M36,56 L40,48 L44,56 L52,60 L44,64 L40,72 L36,64 L28,60 Z" fill="#fef08a"/>
        <path d="M196,52 L199,46 L202,52 L208,55 L202,58 L199,64 L196,58 L190,55 Z" fill="#fef08a"/>
        <path d="M118,8 L120,3 L122,8 L127,10 L122,12 L120,17 L118,12 L113,10 Z" fill="#fde047"/>
      </svg>`;
  }

  function buildEggSplatSvg() {
    return `
      <svg viewBox="0 0 220 110" xmlns="http://www.w3.org/2000/svg">
        <!-- 蛋白飛濺覆蓋 -->
        <path d="M25,52 C14,34 38,14 66,22 C82,6 122,4 142,20 C172,10 202,28 196,52 C214,68 196,94 166,86 C152,104 126,96 116,84 C104,106 86,108 78,86 C52,98 20,86 28,64 C10,62 12,50 25,52 Z"
              fill="#fefce8" fill-opacity="0.96" stroke="#fde68a" stroke-width="2.5"/>
        <!-- 滑落蛋白液滴 -->
        <ellipse cx="95" cy="100" rx="6" ry="9" fill="#fefce8" fill-opacity="0.95"/>
        <ellipse cx="152" cy="96" rx="5" ry="7" fill="#fefce8" fill-opacity="0.92"/>
        <!-- 金黃蛋黃與高光 -->
        <ellipse cx="110" cy="54" rx="29" ry="24" fill="#f59e0b"/>
        <ellipse cx="108" cy="52" rx="23" ry="18" fill="#fbbf24"/>
        <ellipse cx="98" cy="44" rx="8" ry="4.5" transform="rotate(-18 98 44)" fill="#fef9c3" fill-opacity="0.88"/>
        <!-- 碎裂蛋殼 -->
        <polygon points="56,28 74,14 82,29 70,38 62,32" fill="#f5deb3" stroke="#b45309" stroke-width="1.5"/>
        <polygon points="146,24 166,18 172,34 156,40 150,31" fill="#f5deb3" stroke="#b45309" stroke-width="1.5"/>
        <polygon points="140,72 158,66 164,82 146,84" fill="#fde68a" stroke="#b45309" stroke-width="1.4"/>
      </svg>`;
  }

  function buildMiniInkSplatSvg() {
    return `
      <svg viewBox="0 0 220 110" xmlns="http://www.w3.org/2000/svg">
        <path d="M22,55 C12,32 40,12 72,20 C94,4 134,8 152,24 C182,12 208,34 196,58 C210,78 184,96 154,88 C134,104 94,102 74,88 C42,98 14,80 22,55 Z"
              fill="#05070a" fill-opacity="0.96"/>
        <circle cx="32" cy="22" r="7" fill="#05070a"/>
        <circle cx="192" cy="24" r="8" fill="#05070a"/>
        <circle cx="176" cy="94" r="6" fill="#05070a"/>
      </svg>`;
  }

  function showFullScreenSquidInk() {
    if (!el.propFxLayer) return;
    SND.playSquidSplash();
    const wrap = document.createElement("div");
    wrap.className = "squid-screen-attack";
    /* 左一忽右一忽不規則黑色墨漬，覆蓋約 65% 畫面且重點遮蔽下方手牌區，1 秒後緩慢淡化 */
    wrap.innerHTML = `
      <div class="squid-center-pop">🦑</div>
      <svg class="ink-splat-svg" viewBox="0 0 1000 560" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
        <!-- 左上至左中大墨塊 -->
        <path d="M40,40 C120,5 250,25 300,95 C355,165 320,255 245,285 C165,315 55,285 20,205 C-10,135 0,60 40,40 Z" fill="#040507" fill-opacity="0.97"/>
        <circle cx="345" cy="115" r="24" fill="#040507"/>
        <circle cx="290" cy="30" r="16" fill="#040507"/>
        <!-- 右上至右中墨塊 -->
        <path d="M680,25 C775,-10 915,15 965,95 C1010,170 975,260 885,285 C795,310 705,270 665,195 C630,125 625,50 680,25 Z" fill="#040507" fill-opacity="0.96"/>
        <circle cx="620" cy="120" r="22" fill="#040507"/>
        <circle cx="650" cy="255" r="18" fill="#040507"/>
        <!-- 中央偏左噴濺墨團 -->
        <path d="M355,155 C425,115 545,130 585,200 C625,265 570,340 485,355 C395,370 325,320 315,245 C305,195 320,172 355,155 Z" fill="#040507" fill-opacity="0.95"/>
        <!-- 下方手牌區三大片交錯重墨（重點覆蓋大部分手牌，同時留些許縫隙） -->
        <path d="M75,345 C160,305 295,320 345,390 C395,460 365,555 265,570 C165,585 65,545 45,465 C30,405 40,365 75,345 Z" fill="#040507" fill-opacity="0.98"/>
        <path d="M335,365 C430,315 585,325 655,395 C715,455 675,560 555,575 C435,590 325,550 305,470 C290,415 305,382 335,365 Z" fill="#040507" fill-opacity="0.98"/>
        <path d="M645,350 C735,310 880,325 935,395 C985,460 950,555 845,570 C740,585 640,545 620,465 C605,405 615,368 645,350 Z" fill="#040507" fill-opacity="0.98"/>
        <!-- 零星墨點與垂流，營造左一忽右一忽質感 -->
        <circle cx="485" cy="75" r="28" fill="#040507"/>
        <circle cx="545" cy="95" r="14" fill="#040507"/>
        <circle cx="425" cy="95" r="12" fill="#040507"/>
        <circle cx="240" cy="330" r="19" fill="#040507"/>
        <circle cx="765" cy="315" r="22" fill="#040507"/>
        <circle cx="155" cy="520" r="18" fill="#040507"/>
        <circle cx="885" cy="295" r="15" fill="#040507"/>
        <ellipse cx="210" cy="308" rx="9" ry="26" fill="#040507"/>
        <ellipse cx="480" cy="368" rx="11" ry="30" fill="#040507"/>
        <ellipse cx="810" cy="305" rx="10" ry="28" fill="#040507"/>
      </svg>`;
    el.propFxLayer.appendChild(wrap);
    setTimeout(() => wrap.remove(), 2950);
  }

  function launchPropProjectile(emoji, fromSeat, targetSeat, onArrive) {
    const fromEl = getSeatCardElement(fromSeat);
    const toEl = getSeatCardElement(targetSeat);
    if (!el.propFxLayer || !fromEl || !toEl) {
      if (onArrive) onArrive(toEl);
      return;
    }
    const start = getCenterInShell(fromEl);
    const end = getCenterInShell(toEl);
    const flyer = document.createElement("div");
    flyer.className = "prop-flyer";
    flyer.textContent = emoji;
    el.propFxLayer.appendChild(flyer);

    const duration = 360;
    const t0 = performance.now();
    const arcHeight = Math.min(110, Math.max(45, Math.hypot(end.x - start.x, end.y - start.y) * 0.25));

    function step(now) {
      const p = Math.min(1, (now - t0) / duration);
      const x = start.x + (end.x - start.x) * p;
      const y = start.y + (end.y - start.y) * p - Math.sin(p * Math.PI) * arcHeight;
      const rot = p * 540;
      const scale = 1 + Math.sin(p * Math.PI) * 0.35;
      flyer.style.left = `${x}px`;
      flyer.style.top = `${y}px`;
      flyer.style.transform = `translate(-50%, -50%) rotate(${rot}deg) scale(${scale})`;
      if (p < 1) {
        requestAnimationFrame(step);
      } else {
        flyer.remove();
        if (onArrive) onArrive(toEl);
      }
    }
    requestAnimationFrame(step);
  }

  function playPropAnimation(prop, fromSeat, targetSeat) {
    if (prop === "flower") {
      launchPropProjectile("🌹", fromSeat, targetSeat, (targetEl) => {
        if (typeof SND.playFlowerBloom === "function") SND.playFlowerBloom();
        if (!targetEl) return;
        const bouquet = document.createElement("div");
        bouquet.className = "flower-bouquet-cover";
        bouquet.innerHTML = buildFlowerBouquetSvg();
        targetEl.appendChild(bouquet);
        setTimeout(() => bouquet.remove(), 2200);
      });
      return;
    }

    if (prop === "egg") {
      launchPropProjectile("🥚", fromSeat, targetSeat, (targetEl) => {
        SND.playEggSplat();
        if (!targetEl) return;
        const splat = document.createElement("div");
        splat.className = "egg-splat-cover";
        splat.innerHTML = buildEggSplatSvg();
        targetEl.appendChild(splat);
        setTimeout(() => splat.remove(), 2150);
      });
      return;
    }

    if (prop === "squid") {
      if (targetSeat === mySeat()) {
        showFullScreenSquidInk();
      } else {
        launchPropProjectile("🦑", fromSeat, targetSeat, (targetEl) => {
          SND.playSquidSplash();
          if (!targetEl) return;
          const splat = document.createElement("div");
          splat.className = "egg-splat-cover";
          splat.innerHTML = buildMiniInkSplatSvg();
          targetEl.appendChild(splat);
          setTimeout(() => splat.remove(), 2150);
        });
      }
    }
  }

  function throwPropAtSeat(mode, targetSeat) {
    const meIdx = mySeat();
    if (mode === "squid") {
      const cur = state.players[meIdx] ? Number(state.players[meIdx].squids || 0) : 0;
      if (cur <= 0) return;
      state.players[meIdx].squids = cur - 1;
      updatePropPickerUI();
    }
    if (online.active) {
      if (mode === "squid" && online.ref) {
        online.ref.child(`players/${meIdx}/squids`).set(state.players[meIdx].squids).catch(() => {});
      }
      sendOnlineFx({ type: "prop", prop: mode, by: meIdx, target: targetSeat });
    } else {
      playPropAnimation(mode, meIdx, targetSeat);
    }
  }

  if (el.selfProfile) {
    el.selfProfile.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!state.inMatch || (state.phase !== "bidding" && state.phase !== "playing")) return;
      if (propSelectMode) {
        clearPropTargetSelection();
        return;
      }
      updatePropPickerUI();
      if (el.propPicker) el.propPicker.hidden = !el.propPicker.hidden;
    });
  }

  if (el.propFlowerBtn) {
    el.propFlowerBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      enterPropTargetMode("flower");
    });
  }

  if (el.propEggBtn) {
    el.propEggBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      enterPropTargetMode("egg");
    });
  }

  if (el.propSquidBtn) {
    el.propSquidBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const me = state.players[mySeat()];
      if (!me || Number(me.squids || 0) <= 0) return;
      enterPropTargetMode("squid");
    });
  }

  for (let slot = 1; slot <= 2; slot++) {
    const card = document.querySelector(`#seat-${slot} .player-card`);
    if (card) {
      card.addEventListener("click", (ev) => {
        if (!propSelectMode) return;
        ev.stopPropagation();
        const mode = propSelectMode;
        clearPropTargetSelection();
        const targetSeat = slotToSeat(slot);
        throwPropAtSeat(mode, targetSeat);
      });
    }
  }

  document.addEventListener("click", (ev) => {
    const t = ev.target;
    if (t && t.closest && (t.closest("#self-profile") || t.closest("#prop-picker") || t.closest(".prop-targetable"))) {
      return;
    }
    closePropUI();
  });

  syncSetupForm();
  renderHud();
  renderPlayers();
  tryAutoRejoinRoom();
})(window);
