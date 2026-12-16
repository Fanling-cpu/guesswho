/**
 * Miles的遊戲世界 — 共用 Firebase 設定、帳號系統與雙遊戲戰績管理
 * 與《估人物》共用同一個 Firebase Realtime Database（guesswho-27396）
 */
(function (global) {
  "use strict";

  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyDLG2ok1dZiSQWaJwaffB3QGjrlaNlBZsg",
    authDomain: "guesswho-27396.firebaseapp.com",
    databaseURL: "https://guesswho-27396-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "guesswho-27396",
    storageBucket: "guesswho-27396.firebasestorage.app",
    messagingSenderId: "909941587825",
    appId: "1:909941587825:web:3b6c138badc18201c040d0",
  };

  const SESSION_KEY = "miles_world_user_v1";
  const LOCAL_DB_KEY = "miles_world_accounts_local_v1";

  let _db = null;

  function getDb() {
    if (_db) return _db;
    if (typeof global.firebase === "undefined") return null;
    try {
      if (!global.firebase.apps.length) {
        global.firebase.initializeApp(FIREBASE_CONFIG);
      }
      _db = global.firebase.database();
    } catch {
      _db = null;
    }
    return _db;
  }

  // 將任意用戶名轉為 Firebase 安全節點鍵值（UTF-8 hex，支援中文、空格、符號）
  function encodeKey(username) {
    const bytes = new TextEncoder().encode(String(username).trim());
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function defaultProfile(username, password) {
    return {
      username,
      password: String(password ?? ""),
      createdAt: Date.now(),
      doudizhu: {
        played: 0,
        wins: 0,
        totalMoney: 0,
        history: [], // 最多保留過去 30 場
      },
      guesswho: {
        played: 0,
        wins: 0,
        losses: 0,
        history: [],
      },
      ludo: {
        played: 0,
        wins: 0,
        losses: 0,
        history: [],
      },
    };
  }

  function normalizeProfile(raw, fallbackName = "") {
    const base = defaultProfile(raw?.username || fallbackName, raw?.password ?? "");
    const dd = raw?.doudizhu || {};
    const gw = raw?.guesswho || {};
    const ld = raw?.ludo || {};
    return {
      username: raw?.username || base.username,
      password: String(raw?.password ?? ""),
      createdAt: raw?.createdAt || base.createdAt,
      doudizhu: {
        played: Number(dd.played || 0),
        wins: Number(dd.wins || 0),
        totalMoney: Number(dd.totalMoney || 0),
        history: Array.isArray(dd.history)
          ? dd.history
          : dd.history
          ? Object.values(dd.history)
          : [],
      },
      guesswho: {
        played: Number(gw.played || 0),
        wins: Number(gw.wins || 0),
        losses: Number(gw.losses || 0),
        history: Array.isArray(gw.history)
          ? gw.history
          : gw.history
          ? Object.values(gw.history)
          : [],
      },
      ludo: {
        played: Number(ld.played || 0),
        wins: Number(ld.wins || 0),
        losses: Number(ld.losses || 0),
        history: Array.isArray(ld.history)
          ? ld.history
          : ld.history
          ? Object.values(ld.history)
          : [],
      },
    };
  }

  function readLocalAccounts() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_DB_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function writeLocalAccounts(map) {
    try {
      localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(map));
    } catch {
      /* ignore */
    }
  }

  function getCurrentUsername() {
    return (localStorage.getItem(SESSION_KEY) || "").trim();
  }

  function setCurrentUsername(name) {
    if (name) localStorage.setItem(SESSION_KEY, name);
    else localStorage.removeItem(SESSION_KEY);
  }

  async function fetchProfile(username) {
    const name = String(username || "").trim();
    if (!name) return null;
    const key = encodeKey(name);
    const db = getDb();
    if (db) {
      try {
        const snap = await db.ref(`accounts/${key}`).once("value");
        if (snap.exists()) {
          const prof = normalizeProfile(snap.val(), name);
          const local = readLocalAccounts();
          local[key] = prof;
          writeLocalAccounts(local);
          return prof;
        }
      } catch {
        /* 離線時改讀本地快取 */
      }
    }
    const local = readLocalAccounts();
    return local[key] ? normalizeProfile(local[key], name) : null;
  }

  async function saveProfile(prof) {
    const key = encodeKey(prof.username);
    const local = readLocalAccounts();
    local[key] = prof;
    writeLocalAccounts(local);
    const db = getDb();
    if (db) {
      try {
        await db.ref(`accounts/${key}`).set(prof);
      } catch {
        /* 離線仍保留本地紀錄 */
      }
    }
  }

  async function register(username, password) {
    const name = String(username || "").trim();
    if (!name) throw new Error("請輸入用戶名");
    const existing = await fetchProfile(name);
    if (existing) throw new Error("此用戶名已被註冊，請直接登入或換一個名稱");
    const prof = defaultProfile(name, String(password ?? ""));
    await saveProfile(prof);
    setCurrentUsername(name);
    return prof;
  }

  async function login(username, password) {
    const name = String(username || "").trim();
    if (!name) throw new Error("請輸入用戶名");
    const existing = await fetchProfile(name);
    if (!existing) throw new Error("找不到此帳號，請先註冊新帳號");
    if (String(existing.password) !== String(password ?? "")) {
      throw new Error("密碼錯誤，請重新輸入");
    }
    setCurrentUsername(name);
    return existing;
  }

  function logout() {
    setCurrentUsername("");
  }

  async function recordDoudizhuResult({ won, delta, role, mult, baseBet }) {
    const name = getCurrentUsername();
    if (!name) return null;
    const prof = (await fetchProfile(name)) || defaultProfile(name, "");
    const dd = prof.doudizhu;
    dd.played += 1;
    if (won) dd.wins += 1;
    dd.totalMoney += Number(delta || 0);
    dd.history.unshift({
      won: Boolean(won),
      delta: Number(delta || 0),
      role: role || "農民",
      mult: Number(mult || 2),
      baseBet: Number(baseBet || 0),
      at: Date.now(),
    });
    if (dd.history.length > 30) dd.history = dd.history.slice(0, 30);
    await saveProfile(prof);
    return prof;
  }

  async function recordGuessWhoResult({ won, mode = "單機" }) {
    const name = getCurrentUsername();
    if (!name) return null;
    const prof = (await fetchProfile(name)) || defaultProfile(name, "");
    const gw = prof.guesswho;
    gw.played += 1;
    if (won) gw.wins += 1;
    else gw.losses += 1;
    gw.history.unshift({
      won: Boolean(won),
      mode,
      at: Date.now(),
    });
    if (gw.history.length > 30) gw.history = gw.history.slice(0, 30);
    await saveProfile(prof);
    return prof;
  }

  async function recordLudoResult({ won, color = "紅隊", mode = "單機" }) {
    const name = getCurrentUsername();
    if (!name) return null;
    const prof = (await fetchProfile(name)) || defaultProfile(name, "");
    const ld = prof.ludo;
    ld.played += 1;
    if (won) ld.wins += 1;
    else ld.losses += 1;
    ld.history.unshift({
      won: Boolean(won),
      color,
      mode,
      at: Date.now(),
    });
    if (ld.history.length > 30) ld.history = ld.history.slice(0, 30);
    await saveProfile(prof);
    return prof;
  }

  global.MilesAuth = {
    FIREBASE_CONFIG,
    getDb,
    getCurrentUsername,
    fetchProfile,
    register,
    login,
    logout,
    recordDoudizhuResult,
    recordGuessWhoResult,
    recordLudoResult,
  };

  /* 全站防縮放鎖定（防止 iOS/Android 雙擊放大、連點手牌放大與兩指縮放） */
  (function lockMobileViewport() {
    const prevent = (e) => e.preventDefault();
    document.addEventListener("gesturestart", prevent, { passive: false });
    document.addEventListener("gesturechange", prevent, { passive: false });
    document.addEventListener("gestureend", prevent, { passive: false });
    document.addEventListener("dblclick", prevent, { passive: false });

    document.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches && e.touches.length > 1) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    let lastTapTime = 0;
    document.addEventListener(
      "touchend",
      (e) => {
        const target = e.target;
        /* 手牌使用 pointerdown 選牌，直接在 touchend 阻擋預設行為即可徹底杜絕連點兩張牌觸發 iOS 放大 */
        if (target && target.closest && target.closest(".card, .hand-tray")) {
          e.preventDefault();
          return;
        }
        if (target && target.closest && target.closest("input, textarea, select, button, a")) {
          lastTapTime = 0;
          return;
        }
        const now = Date.now();
        if (now - lastTapTime <= 450) {
          e.preventDefault();
        }
        lastTapTime = now;
      },
      { passive: false }
    );

    /* Android / 支援 Orientation Lock 的手機瀏覽器在進入牌桌頁時嘗試鎖定橫向 */
    const setupLandscapeLock = () => {
      const isPhone =
        window.matchMedia &&
        window.matchMedia("(pointer: coarse)").matches &&
        Math.min(window.screen.width, window.screen.height) <= 920;

      if (isPhone && document.getElementById("appShell") !== null) {
        const tryLockLandscape = () => {
          try {
            if (screen.orientation && typeof screen.orientation.lock === "function") {
              screen.orientation.lock("landscape").catch(() => {});
            }
          } catch {
            /* iOS Safari 不支援原生鎖定，已由 CSS #appShell 自動旋轉 90° 接管 */
          }
        };
        tryLockLandscape();
        document.addEventListener("pointerdown", tryLockLandscape, { once: true, passive: true });
      }
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", setupLandscapeLock, { once: true });
    } else {
      setupLandscapeLock();
    }
  })();
})(window);
