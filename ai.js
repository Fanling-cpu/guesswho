/**
 * 開心鬥一番 · 歡樂連炸 智能對手與出牌提示引擎
 */
(function (global) {
  "use strict";

  function countRanks(hand) {
    const map = new Map();
    for (const c of hand) map.set(c.rank, (map.get(c.rank) || 0) + 1);
    return map;
  }

  function evaluateHandStrength(hand) {
    const counts = countRanks(hand);
    let score = 0;

    // 雙王與高牌權重
    if (counts.has(16) && counts.has(17)) score += 10;
    else if (counts.has(17)) score += 4;
    else if (counts.has(16)) score += 3;

    score += (counts.get(15) || 0) * 2.4; // 2
    score += (counts.get(14) || 0) * 1.1; // A

    // 炸彈與連炸加成
    let bombRanks = [];
    for (const [r, cnt] of counts.entries()) {
      if (cnt === 4) {
        score += 7.5;
        if (r <= 14) bombRanks.push(r);
      } else if (cnt === 3) {
        score += 1.6;
      }
    }
    bombRanks.sort((a, b) => a - b);
    for (let i = 1; i < bombRanks.length; i++) {
      if (bombRanks[i] === bombRanks[i - 1] + 1) score += 4; // 連炸潛力
    }

    // 扣掉過多小單張
    let singleLow = 0;
    for (const [r, cnt] of counts.entries()) {
      if (cnt === 1 && r <= 10) singleLow++;
    }
    score -= Math.max(0, singleLow - 3) * 0.6;
    return score;
  }

  function decideBid(hand, currentBids) {
    const s = evaluateHandStrength(hand);
    const hasCalled = currentBids > 0;
    if (!hasCalled) return s >= 9.5;
    return s >= 12.5;
  }

  function decideDouble(hand, isLandlord) {
    const s = evaluateHandStrength(hand);
    if (isLandlord) {
      if (s >= 17) return 4; // 超級加倍
      if (s >= 12) return 2; // 加倍
      return 1;
    }
    if (s >= 16) return 4;
    if (s >= 11.5) return 2;
    return 1;
  }

  function isBombType(type) {
    return type === "bomb" || type === "chain_bomb" || type === "rocket";
  }

  function optionPenalty(hand, option) {
    const counts = countRanks(hand);
    const info = option.info;
    let penalty = 0;

    // 避免隨便拆炸彈
    if (!isBombType(info.type)) {
      for (const c of option.cards) {
        if (counts.get(c.rank) === 4) penalty += 60;
      }
      // 非對王時儘量保留大小王
      if (counts.has(16) && counts.has(17) && option.cards.some((c) => c.rank >= 16)) {
        penalty += 55;
      }
    }

    // 領牌時優先出長牌／組合牌，減少單張負擔
    penalty += info.mainRank * 0.8;
    if (info.type === "straight" || info.type === "double_seq" || info.type.startsWith("airplane")) {
      penalty -= 8 + option.cards.length * 0.6;
    } else if (info.type === "triple_one" || info.type === "triple_two") {
      penalty -= 5;
    } else if (info.type === "pair") {
      penalty -= 2;
    }

    if (info.type === "bomb") penalty += 35;
    if (info.type === "chain_bomb") penalty += 45;
    if (info.type === "rocket") penalty += 65;

    return penalty;
  }

  function chooseAiPlay(hand, context) {
    const { lastPlay, lastPlayer, currentPlayer, landlordIndex, players, options } = context;
    const target = lastPlay ? lastPlay.info : null;
    const candidates = global.DoudizhuEngine.generatePlayableOptions(hand, target, options);

    if (candidates.length === 0) return null;

    // 若有一手直接清光手牌的出牌，優先打出
    const winningMove = candidates.find((c) => c.cards.length === hand.length);
    if (winningMove) return winningMove;

    // 跟牌判斷：農民隊友配合
    if (target) {
      const isFarmer = currentPlayer !== landlordIndex;
      const teammateHoldingLead = isFarmer && lastPlayer !== landlordIndex && lastPlayer !== currentPlayer;
      const landlordCardsLeft = players[landlordIndex].hand.length;

      if (teammateHoldingLead) {
        // 若隊友牌很少或已經出了較大的牌（>= Q 或炸彈），直接過牌讓隊友跑
        if (
          players[lastPlayer].hand.length <= 4 ||
          isBombType(target.type) ||
          target.mainRank >= 12 ||
          target.length >= 4
        ) {
          return null;
        }
      }

      // 分離非炸彈與炸彈類選項
      const normalMoves = candidates.filter((c) => !isBombType(c.info.type));
      const bombMoves = candidates.filter((c) => isBombType(c.info.type));

      if (normalMoves.length > 0) {
        normalMoves.sort((a, b) => optionPenalty(hand, a) - optionPenalty(hand, b));
        const best = normalMoves[0];
        // 若為了接隊友小牌而拆炸彈，寧願不出
        if (teammateHoldingLead && optionPenalty(hand, best) > 45) return null;
        return best;
      }

      // 只有炸彈／連炸／王炸可出：絕不盲目為了大過對手就亂炸！
      // 必須評估「炸完自己能否順手清光手牌」或「隊友能否順勢贏局」才出手
      if (bombMoves.length > 0) {
        if (teammateHoldingLead) return null;

        const E = global.DoudizhuEngine;
        bombMoves.sort((a, b) => {
          const scoreA = a.info.type === "chain_bomb" ? 100 + a.info.bombCount * 20 + a.info.mainRank : a.info.type === "rocket" ? 60 : a.info.mainRank;
          const scoreB = b.info.type === "chain_bomb" ? 100 + b.info.bombCount * 20 + b.info.mainRank : b.info.type === "rocket" ? 60 : b.info.mainRank;
          return scoreA - scoreB;
        });

        const bestBomb = bombMoves[0];
        const usedIds = new Set(bestBomb.cards.map((c) => c.id));
        const rem = hand.filter((c) => !usedIds.has(c.id));

        // 1) 炸完立即清光，或剩餘牌剛好能「一手出完」（例：一對、三帶一、三帶二、順子、炸彈等）
        const remOneShot = rem.length === 0 || Boolean(E.analyzeHand(rem, options));

        // 2) 炸完剩餘牌極少（<= 5 張）且最多 2 手就能清光（並帶高牌或另有炸彈控場）
        let remTwoShotWithControl = false;
        if (!remOneShot && rem.length <= 5) {
          const remOpts = E.generatePlayableOptions(rem, null, options);
          const hasSecondBomb = remOpts.some((o) => isBombType(o.info.type));
          const hasHighControl = rem.some((c) => c.rank >= 15);
          if (hasSecondBomb || hasHighControl) {
            for (const o of remOpts) {
              const s2 = new Set(o.cards.map((c) => c.id));
              const rem2 = rem.filter((c) => !s2.has(c.id));
              if (rem2.length === 0 || Boolean(E.analyzeHand(rem2, options))) {
                remTwoShotWithControl = true;
                break;
              }
            }
          }
        }

        // 3) 若我是農民，檢查隊友是否只剩 <= 3 張即將跑完（炸斷地主幫隊友贏）
        const teammate = isFarmer
          ? players.find((_, idx) => idx !== landlordIndex && idx !== currentPlayer)
          : null;
        const teammateCanFinish = Boolean(
          teammate &&
          teammate.hand &&
          teammate.hand.length > 0 &&
          teammate.hand.length <= 3
        );

        // 4) 斷節奏／奪回牌權：當對手連出自己接不住的牌型（或高牌）且手牌逐漸減少時，適時用炸彈壓住節奏搶回主導權
        const opponentCardsLeft = isFarmer
          ? landlordCardsLeft
          : Math.min(
              ...players
                .filter((_, idx) => idx !== landlordIndex)
                .map((p) => p.hand.length)
            );
        const isCounterBombing = isBombType(target.type);
        const isHeavyChain = bestBomb.info.type === "chain_bomb" && bestBomb.info.bombCount >= 3;

        // 若對手出的是普通牌而自己沒牌可壓：對手剩牌偏少(<=6)，或對方連出大牌型(>=4張／A以上)且剩<=10張時，用普通炸／雙炮斷他節奏
        const stallNormalRun =
          !isCounterBombing &&
          (opponentCardsLeft <= 5 ||
            (!isHeavyChain &&
              opponentCardsLeft <= 10 &&
              (target.length >= 4 || target.mainRank >= 14)));

        // 若對手已經出炸彈：只有能跑完、幫隊友贏、或對手剩<=4張瀕臨獲勝時才反炸（不無腦為了大過對手亂炸）
        const emergencyCounterBomb = isCounterBombing && opponentCardsLeft <= 4;

        const shouldBomb =
          remOneShot ||
          remTwoShotWithControl ||
          teammateCanFinish ||
          stallNormalRun ||
          emergencyCounterBomb;
        if (!shouldBomb) return null;
        return bestBomb;
      }
      return null;
    }

    // 自由領牌（首家或所有人不出）
    const nonBombs = candidates.filter((c) => !isBombType(c.info.type));
    if (nonBombs.length > 0) {
      nonBombs.sort((a, b) => optionPenalty(hand, a) - optionPenalty(hand, b));
      return nonBombs[0];
    }

    candidates.sort((a, b) => optionPenalty(hand, a) - optionPenalty(hand, b));
    return candidates[0];
  }

  function getHintList(hand, target, options) {
    const candidates = global.DoudizhuEngine.generatePlayableOptions(hand, target, options);
    candidates.sort((a, b) => {
      const bombA = isBombType(a.info.type) ? 1 : 0;
      const bombB = isBombType(b.info.type) ? 1 : 0;
      if (bombA !== bombB) return bombA - bombB;
      return optionPenalty(hand, a) - optionPenalty(hand, b);
    });
    return candidates;
  }

  global.DoudizhuAI = {
    evaluateHandStrength,
    decideBid,
    decideDouble,
    chooseAiPlay,
    getHintList,
  };
})(window);
