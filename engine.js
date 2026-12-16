/**
 * 開心鬥一番 · 歡樂連炸 核心牌型與發牌引擎（全繁體中文）
 */
(function (global) {
  "use strict";

  const SUITS = [
    { key: "spade", symbol: "♠", color: "black", name: "黑桃" },
    { key: "heart", symbol: "♥", color: "red", name: "紅心" },
    { key: "club", symbol: "♣", color: "black", name: "梅花" },
    { key: "diamond", symbol: "♦", color: "red", name: "方塊" },
  ];

  const RANK_LABELS = {
    3: "3",
    4: "4",
    5: "5",
    6: "6",
    7: "7",
    8: "8",
    9: "9",
    10: "10",
    11: "J",
    12: "Q",
    13: "K",
    14: "A",
    15: "2",
    16: "小王",
    17: "大王",
  };

  // 廣東話自然朗讀用點數讀法
  const CANTONESE_RANK = {
    3: "三",
    4: "四",
    5: "五",
    6: "六",
    7: "七",
    8: "八",
    9: "九",
    10: "十",
    11: "積",
    12: "囡",
    13: "傾",
    14: "煙",
    15: "二",
    16: "細王",
    17: "大王",
  };

  const CHAIN_LABELS = {
    2: "二連炸",
    3: "三連炸",
    4: "四連炸",
    5: "五連炸",
  };

  const CHAIN_SLOGANS = {
    2: "雙炮齊響",
    3: "三羊開泰",
    4: "四海昇平",
    5: "五嶽獨尊",
  };

  const HAND_NAMES = {
    single: "單張",
    pair: "對子",
    triple: "三條",
    triple_one: "三帶一",
    triple_two: "三帶一對",
    straight: "順子",
    double_seq: "連對",
    airplane: "飛機",
    airplane_single: "飛機帶單",
    airplane_pair: "飛機帶對",
    four_two_single: "四帶二",
    four_two_pair: "四帶兩對",
    bomb: "炸彈",
    chain_bomb: "連炸",
    rocket: "火箭",
  };

  function getChainLabel(k) {
    return CHAIN_LABELS[k] || `${k}連炸`;
  }

  function getChainSlogan(k) {
    if (k >= 5) return CHAIN_SLOGANS[5];
    return CHAIN_SLOGANS[k] || `${k}連炸`;
  }

  function createDeck() {
    const deck = [];
    let id = 1;
    for (let rank = 3; rank <= 15; rank++) {
      for (const suit of SUITS) {
        deck.push({
          id: id++,
          rank,
          label: RANK_LABELS[rank],
          suit: suit.key,
          symbol: suit.symbol,
          color: suit.color,
          isJoker: false,
        });
      }
    }
    deck.push({
      id: id++,
      rank: 16,
      label: "小王",
      suit: "joker_small",
      symbol: "☆",
      color: "black",
      isJoker: true,
    });
    deck.push({
      id: id++,
      rank: 17,
      label: "大王",
      suit: "joker_big",
      symbol: "★",
      color: "red",
      isJoker: true,
    });
    return deck;
  }

  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function sortCards(cards) {
    return [...cards].sort((a, b) => b.rank - a.rank || a.id - b.id);
  }

  /**
   * 均勢火爆版「歡樂連炸」發牌演算法：
   * - 約 70% 對局為「均勢對轟局」：
   *   1) 均勢雙炮局：三家皆有 雙炮齊響（二連炸）或 兩個單炸，雙方炸彈數與牌力相近
   *   2) 雙三連炸對轟局：兩家同持三連炸（地主與農民抗衡），第三家持二連炸／雙單炸
   * - 約 30% 對局保留自然起伏（四連炸／三連炸對決雙炮與火箭），增添驚喜感
   * - 非炸彈餘牌整組配成「三條 + 對子 + 帶牌」，讓玩家自然湊出 三帶一／三帶一對／對子！
   */
  function dealDeck() {
    const deck = createDeck();
    const byRank = new Map();
    for (const c of deck) {
      if (!byRank.has(c.rank)) byRank.set(c.rank, []);
      byRank.get(c.rank).push(c);
    }
    for (const list of byRank.values()) shuffleArray(list);

    const hands = [[], [], []];
    const bottom = [];

    const takeRank = (r) => {
      const cards = byRank.get(r);
      byRank.delete(r);
      return cards || [];
    };

    // 挑選一組連續 len 個尚未使用的點數（3..14，不含 2 以保留 2 作高牌／單炸）
    const pickConsecutiveRanks = (len, allowTwo = false) => {
      const maxR = allowTwo ? 15 : 14;
      const starts = [];
      for (let s = 3; s <= maxR - len + 1; s++) {
        let ok = true;
        for (let k = 0; k < len; k++) {
          if (!byRank.has(s + k) || byRank.get(s + k).length < 4) {
            ok = false;
            break;
          }
        }
        if (ok) starts.push(s);
      }
      if (starts.length === 0) return null;
      const s = starts[Math.floor(Math.random() * starts.length)];
      const res = [];
      for (let k = 0; k < len; k++) res.push(s + k);
      return res;
    };

    // 挑選 2 個單炸（在均勢局中盡量一大一小以平衡牌力）
    const pickTwoSingleBombs = (balanced = true) => {
      const avail = [...byRank.keys()]
        .filter((r) => r <= 15 && byRank.get(r).length === 4)
        .sort((a, b) => a - b);
      if (avail.length < 2) return avail;
      if (balanced) {
        const lowPool = avail.slice(0, Math.ceil(avail.length / 2));
        const highPool = avail.slice(Math.floor(avail.length / 2));
        const lo = lowPool[Math.floor(Math.random() * lowPool.length)];
        const hiCandidates = highPool.filter((r) => r !== lo && Math.abs(r - lo) > 1);
        const hi =
          hiCandidates.length > 0
            ? hiCandidates[Math.floor(Math.random() * hiCandidates.length)]
            : avail.find((r) => r !== lo);
        return [lo, hi];
      }
      shuffleArray(avail);
      return avail.slice(0, 2);
    };

    const giveChainOrDoubleBomb = (p, preferChainProb, balanced = true) => {
      if (Math.random() < preferChainProb) {
        const chain = pickConsecutiveRanks(2, false);
        if (chain) {
          for (const r of chain) hands[p].push(...takeRank(r));
          return;
        }
      }
      const pairBombs = pickTwoSingleBombs(balanced);
      for (const r of pairBombs) hands[p].push(...takeRank(r));
    };

    const order = shuffleArray([0, 1, 2]);
    const modeRoll = Math.random();
    let reserveBottom = null;

    if (modeRoll < 0.01) {
      // 【傳說局：五嶽獨尊機會局】（約 1%）
      // 一家起手拿 4連炸（16張）+ 相鄰第 5 個點數 1 張，而該第 5 點數其餘 3 張恰好在底牌；
      // 只要搶到地主拿到 3 張底牌（17+3=20張），即可湊成「五嶽獨尊（五連炸 ×32）」！
      const chain5 = pickConsecutiveRanks(5, false);
      if (chain5) {
        const fifthRank = Math.random() < 0.5 ? chain5[0] : chain5[4];
        const fourRanks = chain5.filter((r) => r !== fifthRank);
        for (const r of fourRanks) hands[order[0]].push(...takeRank(r));
        const fifthCards = takeRank(fifthRank);
        hands[order[0]].push(fifthCards[0]); // 第 17 張
        reserveBottom = fifthCards.slice(1, 4); // 其餘 3 張放底牌
      }
      giveChainOrDoubleBomb(order[1], 0.8, true);
      giveChainOrDoubleBomb(order[2], 0.75, true);
    } else if (modeRoll < 0.46) {
      // 【均勢局 A：三家均勢雙炮／雙單炸】（45%）
      // 三家每人皆持有 雙炮齊響（2連炸）或 兩個單炸，確保牌力旗鼓相當
      const allChain = Math.random() < 0.65;
      for (const p of order) {
        giveChainOrDoubleBomb(p, allChain ? 0.92 : 0.55, true);
      }
    } else if (modeRoll < 0.75) {
      // 【均勢局 B：雙三連炸對轟局】（25%）
      // 兩家同持三連炸（讓農民與地主雙方都有三連炸互轟），第三家持雙炮或雙單炸
      const c1 = pickConsecutiveRanks(3, false);
      if (c1) for (const r of c1) hands[order[0]].push(...takeRank(r));
      const c2 = pickConsecutiveRanks(3, false);
      if (c2) {
        for (const r of c2) hands[order[1]].push(...takeRank(r));
      } else {
        giveChainOrDoubleBomb(order[1], 0.85, true);
      }
      giveChainOrDoubleBomb(order[2], 0.75, true);
    } else {
      // 【變化局：自然起伏局】（25%）
      // 偶爾出現四連炸或單邊三連炸，但其餘兩家仍保有雙炮或雙單炸可反打
      const bigLen = Math.random() < 0.38 ? 4 : 3;
      const bigChain = pickConsecutiveRanks(bigLen, true);
      if (bigChain) {
        for (const r of bigChain) hands[order[0]].push(...takeRank(r));
      }
      giveChainOrDoubleBomb(order[1], 0.7, false);
      giveChainOrDoubleBomb(order[2], 0.55, false);
    }

    if (reserveBottom) {
      bottom.push(...reserveBottom);
    }

    // 剩餘非炸彈牌：整組切分為「三條（3張）」、「對子（2張）」與少量帶牌（1張），
    // 讓每位玩家剩餘手牌都能順手湊出「三帶一／三帶一對／對子」
    const triples = [];
    const pairs = [];
    const kickers = [];

    // 處理大小王：若空間允許，有 40% 機率配給炸彈較弱或牌數較少的一家當火箭，其餘作高牌單張分給不同玩家
    if (byRank.has(16) && byRank.has(17)) {
      const smallJ = takeRank(16)[0];
      const bigJ = takeRank(17)[0];
      if (Math.random() < 0.4) {
        const rocketTarget = order.find((p) => hands[p].length <= 15);
        if (rocketTarget !== undefined) {
          hands[rocketTarget].push(smallJ, bigJ);
        } else {
          kickers.push(smallJ, bigJ);
        }
      } else {
        kickers.push(smallJ, bigJ);
      }
    }

    const remRanks = shuffleArray([...byRank.keys()]);
    for (const r of remRanks) {
      const cards = takeRank(r);
      if (cards.length === 4) {
        // 微調比例：降低三帶二出現頻率（28% 三條+1單、37% 對子+2單、35% 兩組對子），保留自然單張與變化
        const splitRoll = Math.random();
        if (splitRoll < 0.28) {
          triples.push(cards.slice(0, 3));
          kickers.push(cards[3]);
        } else if (splitRoll < 0.65) {
          pairs.push(cards.slice(0, 2));
          kickers.push(cards[2], cards[3]);
        } else {
          pairs.push(cards.slice(0, 2));
          pairs.push(cards.slice(2, 4));
        }
      } else if (cards.length === 3) {
        if (Math.random() < 0.5) {
          triples.push(cards);
        } else {
          pairs.push(cards.slice(0, 2));
          kickers.push(cards[2]);
        }
      } else if (cards.length === 2) {
        if (Math.random() < 0.7) {
          pairs.push(cards);
        } else {
          kickers.push(...cards);
        }
      } else {
        kickers.push(...cards);
      }
    }

    // 1) 優先確保每位玩家都能拿到 1 組三條（方便組 三帶一／三帶一對）
    shuffleArray(triples);
    for (const p of shuffleArray([0, 1, 2])) {
      if (triples.length > 0 && hands[p].length + 3 <= 17) {
        hands[p].push(...triples.pop());
      }
    }
    while (triples.length > 0) {
      const t = triples.pop();
      const cand = shuffleArray([0, 1, 2].filter((p) => hands[p].length + 3 <= 17));
      if (cand.length > 0) {
        hands[cand[0]].push(...t);
      } else {
        pairs.push(t.slice(0, 2));
        kickers.push(t[2]);
      }
    }

    // 2) 再將對子平均分給各玩家（搭配三條組成 三帶一對，或留作對子出牌）
    shuffleArray(pairs);
    for (const pair of pairs) {
      // 優先發給目前手牌最少、仍需湊對的玩家
      const cand = [0, 1, 2]
        .filter((p) => hands[p].length + 2 <= 17)
        .sort((a, b) => hands[a].length - hands[b].length);
      if (cand.length > 0) {
        hands[cand[0]].push(...pair);
      } else {
        kickers.push(...pair);
      }
    }

    // 3) 剩餘帶牌（高牌優先均分給不同玩家，其餘補滿 17 張，最後 3 張作地主底牌）
    kickers.sort((a, b) => b.rank - a.rank);
    let cursor = Math.floor(Math.random() * 3);
    for (const c of kickers) {
      const cand = [0, 1, 2].filter((p) => hands[p].length < 17);
      if (cand.length > 0) {
        // 輪流分配高牌，確保三家牌力均衡
        let chosen = cand[0];
        for (let step = 0; step < 3; step++) {
          const p = (cursor + step) % 3;
          if (hands[p].length < 17) {
            chosen = p;
            cursor = (p + 1) % 3;
            break;
          }
        }
        hands[chosen].push(c);
      } else {
        bottom.push(c);
      }
    }

    return {
      hands: hands.map(sortCards),
      bottom: sortCards(bottom),
    };
  }

  function countByRank(cards) {
    const map = new Map();
    for (const c of cards) {
      map.set(c.rank, (map.get(c.rank) || 0) + 1);
    }
    return map;
  }

  function isConsecutive(ranks) {
    if (ranks.length < 2) return true;
    for (let i = 1; i < ranks.length; i++) {
      if (ranks[i] !== ranks[i - 1] + 1) return false;
    }
    return true;
  }

  /**
   * 標記手牌（或桌面出牌）中的所有炸彈牌（變金黃色），
   * 並在二連炸／三連炸／四連炸／五連炸的「首張牌」加上註記！
   */
  function annotateHandBombs(cards) {
    const sorted = sortCards(cards);
    const byRank = new Map();
    for (const c of sorted) {
      if (!byRank.has(c.rank)) byRank.set(c.rank, []);
      byRank.get(c.rank).push(c);
    }

    const bombCardIds = new Set();
    const chainBadges = new Map(); // cardId -> "二連炸" | "三連炸" | "四連炸" | "五連炸"

    // 王炸（火箭）兩張同在時亦標記為金黃色
    if (byRank.has(16) && byRank.has(17)) {
      bombCardIds.add(byRank.get(16)[0].id);
      bombCardIds.add(byRank.get(17)[0].id);
    }

    // 所有四張相同點數的炸彈標為金黃色
    const chainCandidateRanks = [];
    for (const [r, list] of byRank.entries()) {
      if (list.length === 4) {
        for (const c of list) bombCardIds.add(c.id);
        if (r <= 14) chainCandidateRanks.push(r); // 2 不參與連炸
      }
    }

    // 找出相鄰連炸群組（由小到大排序後分組）
    chainCandidateRanks.sort((a, b) => a - b);
    let i = 0;
    while (i < chainCandidateRanks.length) {
      let j = i;
      while (
        j + 1 < chainCandidateRanks.length &&
        chainCandidateRanks[j + 1] === chainCandidateRanks[j] + 1
      ) {
        j++;
      }
      const runLen = j - i + 1;
      if (runLen >= 2) {
        // 因手牌由大到小排列，該連炸群組最左方（首張）為最高點數的第一張牌
        const highestRank = chainCandidateRanks[j];
        const firstCard = byRank.get(highestRank)[0];
        chainBadges.set(firstCard.id, getChainLabel(Math.min(runLen, 5)));
      }
      i = j + 1;
    }

    return { bombCardIds, chainBadges };
  }

  /**
   * 解析手牌牌型：
   * 支援單張、對子、三條、三帶一、三帶一對、順子、連對、飛機（含帶單/對）、
   * 四帶二、四帶兩對、炸彈、二/三/四/五連炸、火箭
   */
  function analyzeHand(cards, options = { allowComboChainBomb: true }) {
    if (!cards || cards.length === 0) return null;
    const len = cards.length;
    const counts = countByRank(cards);
    const entries = [...counts.entries()].sort((a, b) => a[0] - b[0]);

    // 火箭（王炸）
    if (len === 2 && counts.get(16) === 1 && counts.get(17) === 1) {
      return { type: "rocket", mainRank: 17, length: 2, bombCount: 1, label: "火箭" };
    }

    // 單張
    if (len === 1) {
      return { type: "single", mainRank: entries[0][0], length: 1, label: RANK_LABELS[entries[0][0]] };
    }

    // 對子
    if (len === 2 && entries.length === 1) {
      return { type: "pair", mainRank: entries[0][0], length: 2, label: `對${RANK_LABELS[entries[0][0]]}` };
    }

    // 三條
    if (len === 3 && entries.length === 1) {
      return { type: "triple", mainRank: entries[0][0], length: 3, label: `三個${RANK_LABELS[entries[0][0]]}` };
    }

    // 普通炸彈（4張相同）
    if (len === 4 && entries.length === 1) {
      return {
        type: "bomb",
        mainRank: entries[0][0],
        length: 4,
        bombCount: 1,
        label: `${RANK_LABELS[entries[0][0]]} 炸彈`,
      };
    }

    // 連炸（二連炸／三連炸／四連炸／五連炸，不含 2 或王）
    if (
      options.allowComboChainBomb &&
      len >= 8 &&
      len % 4 === 0 &&
      entries.every(([, cnt]) => cnt === 4) &&
      entries.every(([r]) => r <= 14)
    ) {
      const ranks = entries.map(([r]) => r);
      if (isConsecutive(ranks)) {
        const k = ranks.length;
        return {
          type: "chain_bomb",
          mainRank: ranks[0],
          length: len,
          bombCount: k,
          label: `${getChainLabel(k)}（${getChainSlogan(k)}）`,
        };
      }
    }

    // 三帶一
    if (len === 4 && entries.length === 2) {
      const triple = entries.find(([, cnt]) => cnt === 3);
      if (triple) {
        return { type: "triple_one", mainRank: triple[0], length: 4, label: `三帶一（${RANK_LABELS[triple[0]]}）` };
      }
    }

    // 三帶一對
    if (len === 5 && entries.length === 2) {
      const triple = entries.find(([, cnt]) => cnt === 3);
      const pair = entries.find(([, cnt]) => cnt === 2);
      if (triple && pair) {
        return { type: "triple_two", mainRank: triple[0], length: 5, label: `三帶一對（${RANK_LABELS[triple[0]]}）` };
      }
    }

    // 順子（5張以上連牌，最高到 A）
    if (
      len >= 5 &&
      entries.length === len &&
      entries.every(([r, cnt]) => cnt === 1 && r <= 14) &&
      isConsecutive(entries.map(([r]) => r))
    ) {
      return {
        type: "straight",
        mainRank: entries[0][0],
        length: len,
        label: `順子（${RANK_LABELS[entries[0][0]]}–${RANK_LABELS[entries[len - 1][0]]}）`,
      };
    }

    // 連對（3對以上，最高到 A）
    if (
      len >= 6 &&
      len % 2 === 0 &&
      entries.every(([r, cnt]) => cnt === 2 && r <= 14) &&
      isConsecutive(entries.map(([r]) => r))
    ) {
      return {
        type: "double_seq",
        mainRank: entries[0][0],
        length: len,
        label: `連對（${RANK_LABELS[entries[0][0]]}–${RANK_LABELS[entries[entries.length - 1][0]]}）`,
      };
    }

    // 四帶二（單）
    if (len === 6) {
      const quad = entries.find(([, cnt]) => cnt === 4);
      if (quad) {
        return { type: "four_two_single", mainRank: quad[0], length: 6, label: `四帶二（${RANK_LABELS[quad[0]]}）` };
      }
    }

    // 四帶兩對
    if (len === 8) {
      const quad = entries.find(([, cnt]) => cnt === 4);
      const otherPairs = entries.filter(([r, cnt]) => r !== quad?.[0] && cnt === 2);
      const otherQuads = entries.filter(([, cnt]) => cnt === 4);
      if (quad && (otherPairs.length === 2 || otherQuads.length === 2)) {
        return { type: "four_two_pair", mainRank: quad[0], length: 8, label: `四帶兩對（${RANK_LABELS[quad[0]]}）` };
      }
    }

    // 飛機（不帶翼）
    if (
      len >= 6 &&
      len % 3 === 0 &&
      entries.every(([r, cnt]) => cnt === 3 && r <= 14) &&
      isConsecutive(entries.map(([r]) => r))
    ) {
      return {
        type: "airplane",
        mainRank: entries[0][0],
        length: len,
        wingCount: entries.length,
        label: `飛機（${RANK_LABELS[entries[0][0]]}–${RANK_LABELS[entries[entries.length - 1][0]]}）`,
      };
    }

    // 飛機帶單
    if (len >= 8 && len % 4 === 0) {
      const k = len / 4;
      const candidateTriples = entries.filter(([r, cnt]) => cnt >= 3 && r <= 14).map(([r]) => r);
      for (let i = 0; i <= candidateTriples.length - k; i++) {
        const seq = candidateTriples.slice(i, i + k);
        if (isConsecutive(seq)) {
          return {
            type: "airplane_single",
            mainRank: seq[0],
            length: len,
            wingCount: k,
            label: `飛機帶單（${RANK_LABELS[seq[0]]}–${RANK_LABELS[seq[k - 1]]}）`,
          };
        }
      }
    }

    // 飛機帶對
    if (len >= 10 && len % 5 === 0) {
      const k = len / 5;
      const candidateTriples = entries.filter(([r, cnt]) => cnt >= 3 && r <= 14).map(([r]) => r);
      for (let i = 0; i <= candidateTriples.length - k; i++) {
        const seq = candidateTriples.slice(i, i + k);
        if (!isConsecutive(seq)) continue;
        const remCounts = new Map(counts);
        for (const r of seq) remCounts.set(r, remCounts.get(r) - 3);
        let validPairs = true;
        let pairCount = 0;
        for (const [, c] of remCounts.entries()) {
          if (c === 0) continue;
          if (c % 2 !== 0) {
            validPairs = false;
            break;
          }
          pairCount += c / 2;
        }
        if (validPairs && pairCount === k) {
          return {
            type: "airplane_pair",
            mainRank: seq[0],
            length: len,
            wingCount: k,
            label: `飛機帶對（${RANK_LABELS[seq[0]]}–${RANK_LABELS[seq[k - 1]]}）`,
          };
        }
      }
    }

    return null;
  }

  function canBeat(candidate, target) {
    if (!candidate) return false;
    if (!target) return true;

    // 大小順序：五連炸 > 四連炸 > 三連炸 > 二連炸（雙炮齊響）> 火箭 > 普通炸彈 > 一般牌型
    if (candidate.type === "chain_bomb") {
      if (target.type === "chain_bomb") {
        if (candidate.bombCount !== target.bombCount) {
          return candidate.bombCount > target.bombCount;
        }
        return candidate.mainRank > target.mainRank;
      }
      return true;
    }
    if (target.type === "chain_bomb") return false;

    if (candidate.type === "rocket") return true;
    if (target.type === "rocket") return false;

    if (candidate.type === "bomb") {
      if (target.type === "bomb") return candidate.mainRank > target.mainRank;
      return true;
    }
    if (target.type === "bomb") return false;

    return (
      candidate.type === target.type &&
      candidate.length === target.length &&
      candidate.mainRank > target.mainRank
    );
  }

  function generatePlayableOptions(hand, target, options = { allowComboChainBomb: true }) {
    const results = [];
    const byRank = new Map();
    for (const c of sortCards(hand)) {
      if (!byRank.has(c.rank)) byRank.set(c.rank, []);
      byRank.get(c.rank).push(c);
    }
    const ranksAsc = [...byRank.keys()].sort((a, b) => a - b);

    const pushOption = (cards) => {
      const info = analyzeHand(cards, options);
      if (info && canBeat(info, target)) {
        results.push({ cards: sortCards(cards), info });
      }
    };

    if (!target || target.type === "single") {
      for (const r of ranksAsc) pushOption([byRank.get(r)[0]]);
    }
    if (!target || target.type === "pair") {
      for (const r of ranksAsc) {
        if (byRank.get(r).length >= 2) pushOption(byRank.get(r).slice(0, 2));
      }
    }
    if (!target || target.type === "triple") {
      for (const r of ranksAsc) {
        if (byRank.get(r).length >= 3) pushOption(byRank.get(r).slice(0, 3));
      }
    }
    if (!target || target.type === "triple_one") {
      for (const r of ranksAsc) {
        if (byRank.get(r).length >= 3) {
          const base = byRank.get(r).slice(0, 3);
          for (const kr of ranksAsc) {
            if (kr !== r) pushOption([...base, byRank.get(kr)[0]]);
          }
        }
      }
    }
    if (!target || target.type === "triple_two") {
      for (const r of ranksAsc) {
        if (byRank.get(r).length >= 3) {
          const base = byRank.get(r).slice(0, 3);
          for (const kr of ranksAsc) {
            if (kr !== r && byRank.get(kr).length >= 2) {
              pushOption([...base, ...byRank.get(kr).slice(0, 2)]);
            }
          }
        }
      }
    }
    if (!target || target.type === "straight") {
      const minLen = target ? target.length : 5;
      const maxLen = target ? target.length : 12;
      for (let len = minLen; len <= maxLen; len++) {
        for (let start = 3; start <= 15 - len; start++) {
          let ok = true;
          const picks = [];
          for (let r = start; r < start + len; r++) {
            if (!byRank.has(r)) {
              ok = false;
              break;
            }
            picks.push(byRank.get(r)[0]);
          }
          if (ok) pushOption(picks);
        }
      }
    }
    if (!target || target.type === "double_seq") {
      const minPairs = target ? target.length / 2 : 3;
      const maxPairs = target ? target.length / 2 : 10;
      for (let pLen = minPairs; pLen <= maxPairs; pLen++) {
        for (let start = 3; start <= 15 - pLen; start++) {
          let ok = true;
          const picks = [];
          for (let r = start; r < start + pLen; r++) {
            if (!byRank.has(r) || byRank.get(r).length < 2) {
              ok = false;
              break;
            }
            picks.push(...byRank.get(r).slice(0, 2));
          }
          if (ok) pushOption(picks);
        }
      }
    }
    if (!target || target.type === "airplane" || target.type === "airplane_single" || target.type === "airplane_pair") {
      const minK = target ? (target.wingCount || Math.floor(target.length / 3)) : 2;
      const maxK = target ? minK : 5;
      for (let k = minK; k <= maxK; k++) {
        for (let start = 3; start <= 15 - k; start++) {
          let ok = true;
          const triCards = [];
          const triRanks = new Set();
          for (let r = start; r < start + k; r++) {
            if (!byRank.has(r) || byRank.get(r).length < 3) {
              ok = false;
              break;
            }
            triCards.push(...byRank.get(r).slice(0, 3));
            triRanks.add(r);
          }
          if (!ok) continue;
          if (!target || target.type === "airplane") pushOption(triCards);

          if (!target || target.type === "airplane_single") {
            const singles = [];
            for (const r of ranksAsc) {
              if (!triRanks.has(r)) singles.push(byRank.get(r)[0]);
            }
            if (singles.length >= k) pushOption([...triCards, ...singles.slice(0, k)]);
          }

          if (!target || target.type === "airplane_pair") {
            const pairs = [];
            for (const r of ranksAsc) {
              if (!triRanks.has(r) && byRank.get(r).length >= 2) {
                pairs.push(...byRank.get(r).slice(0, 2));
              }
            }
            if (pairs.length >= k * 2) pushOption([...triCards, ...pairs.slice(0, k * 2)]);
          }
        }
      }
    }
    if (!target || target.type === "four_two_single") {
      for (const r of ranksAsc) {
        if (byRank.get(r).length === 4) {
          const kickers = [];
          for (const kr of ranksAsc) {
            if (kr !== r) kickers.push(byRank.get(kr)[0]);
          }
          if (kickers.length >= 2) pushOption([...byRank.get(r), ...kickers.slice(0, 2)]);
        }
      }
    }
    if (!target || target.type === "four_two_pair") {
      for (const r of ranksAsc) {
        if (byRank.get(r).length === 4) {
          const pairs = [];
          for (const kr of ranksAsc) {
            if (kr !== r && byRank.get(kr).length >= 2) pairs.push(...byRank.get(kr).slice(0, 2));
          }
          if (pairs.length >= 4) pushOption([...byRank.get(r), ...pairs.slice(0, 4)]);
        }
      }
    }

    // 普通炸彈
    for (const r of ranksAsc) {
      if (byRank.get(r).length === 4) pushOption(byRank.get(r));
    }

    // 組合連炸（二連炸／三連炸／四連炸／五連炸）
    if (options.allowComboChainBomb) {
      const bombRanks = ranksAsc.filter((r) => r <= 14 && byRank.get(r).length === 4);
      for (let i = 0; i < bombRanks.length; i++) {
        const seq = [bombRanks[i]];
        for (let j = i + 1; j < bombRanks.length; j++) {
          if (bombRanks[j] === seq[seq.length - 1] + 1) {
            seq.push(bombRanks[j]);
            const combo = seq.flatMap((r) => byRank.get(r));
            pushOption(combo);
          } else {
            break;
          }
        }
      }
    }

    // 火箭
    if (byRank.has(16) && byRank.has(17)) {
      pushOption([byRank.get(16)[0], byRank.get(17)[0]]);
    }

    const seen = new Set();
    const deduped = [];
    for (const item of results) {
      const key = item.cards.map((c) => c.id).join(",");
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(item);
      }
    }
    return deduped;
  }

  /**
   * 產生對應牌型的廣東話朗讀文字
   */
  function getCantoneseSpeechForPlay(info) {
    if (!info) return "";
    switch (info.type) {
      case "single":
        return CANTONESE_RANK[info.mainRank] || RANK_LABELS[info.mainRank];
      case "pair":
        return `對${CANTONESE_RANK[info.mainRank] || RANK_LABELS[info.mainRank]}`;
      case "triple":
        return `三個${CANTONESE_RANK[info.mainRank] || RANK_LABELS[info.mainRank]}`;
      case "triple_one":
        return "三帶一";
      case "triple_two":
        return "三帶一對";
      case "four_two_single":
        return "四帶二";
      case "four_two_pair":
        return "四帶兩對";
      case "straight":
        return "順子";
      case "double_seq":
        return "連對";
      case "airplane":
      case "airplane_single":
      case "airplane_pair":
        return "飛機";
      case "bomb":
        return "炸彈";
      case "chain_bomb":
        return getChainSlogan(info.bombCount);
      case "rocket":
        return "火箭";
      default:
        return "";
    }
  }

  global.DoudizhuEngine = {
    RANK_LABELS,
    CANTONESE_RANK,
    HAND_NAMES,
    getChainLabel,
    getChainSlogan,
    dealDeck,
    sortCards,
    annotateHandBombs,
    analyzeHand,
    canBeat,
    generatePlayableOptions,
    getCantoneseSpeechForPlay,
  };
})(window);
