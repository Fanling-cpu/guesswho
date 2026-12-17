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

  // 檢查出完 move 後，剩餘手牌是否能「必勝／1～2手清光」
  // 回傳：0 = 無法速勝, 2 = 1手清光（含直接歸零）, 1 = 2手內清光且握有炸彈／火箭／2控場
  function evaluateFinishAfterMove(hand, move, options) {
    const E = global.DoudizhuEngine;
    const usedIds = new Set(move.cards.map((c) => c.id));
    const rem = hand.filter((c) => !usedIds.has(c.id));

    if (rem.length === 0) return 3;
    if (E.analyzeHand(rem, options)) return 2;

    // 檢查剩餘手牌能否在 2 手內出完（且其中一手為炸彈／連炸／火箭，或剩餘 <= 6 張帶大牌控場）
    const remOpts = E.generatePlayableOptions(rem, null, options);
    const hasHighControl = rem.some((c) => c.rank >= 15);
    for (const o of remOpts) {
      const s2 = new Set(o.cards.map((c) => c.id));
      const rem2 = rem.filter((c) => !s2.has(c.id));
      if (rem2.length === 0) return 2;
      const info2 = E.analyzeHand(rem2, options);
      if (info2) {
        const eitherIsBomb = isBombType(o.info.type) || isBombType(info2.type);
        if (eitherIsBomb || (rem.length <= 6 && hasHighControl)) {
          return 1;
        }
      }
    }
    return 0;
  }

  // 檢查一手普通牌是否會拆毀炸彈或拆散大小王火箭
  function breaksBombOrRocket(hand, option) {
    if (isBombType(option.info.type)) return false;
    const counts = countRanks(hand);
    for (const c of option.cards) {
      if (counts.get(c.rank) === 4) return true;
    }
    if (counts.has(16) && counts.has(17) && option.cards.some((c) => c.rank >= 16)) {
      return true;
    }
    return false;
  }

  function bombStrengthKey(info) {
    if (info.type === "chain_bomb") return 100 + info.bombCount * 20 + info.mainRank;
    if (info.type === "rocket") return 60;
    return info.mainRank;
  }

  // 挑出能令 AI 1～2 手必勝的最佳炸彈／連炸／火箭（優先挑完整連炸、不拆連炸、剩最少手的方案）
  function findWinningBombMove(hand, bombMoves, options) {
    let best = null;
    let bestTier = 0;
    let bestCardsUsed = -1;
    for (const m of bombMoves) {
      const tier = evaluateFinishAfterMove(hand, m, options);
      if (tier <= 0) continue;
      // 優先選 tier 高（直接清光 > 1手清光 > 2手控場清光），同 tier 優先選用牌數多（完整連炸）
      if (
        tier > bestTier ||
        (tier === bestTier && m.cards.length > bestCardsUsed) ||
        (tier === bestTier && m.cards.length === bestCardsUsed && best && bombStrengthKey(m.info) < bombStrengthKey(best.info))
      ) {
        best = m;
        bestTier = tier;
        bestCardsUsed = m.cards.length;
      }
    }
    return best;
  }

  function chooseAiPlay(hand, context) {
    const { lastPlay, lastPlayer, currentPlayer, landlordIndex, players, options } = context;
    const target = lastPlay ? lastPlay.info : null;
    const candidates = global.DoudizhuEngine.generatePlayableOptions(hand, target, options);

    if (candidates.length === 0) return null;

    // 0. 若有一手直接清光手牌的出牌，立刻打出獲勝
    const winningMove = candidates.find((c) => c.cards.length === hand.length);
    if (winningMove) return winningMove;

    const bombMoves = candidates.filter((c) => isBombType(c.info.type));
    const allNormalMoves = candidates.filter((c) => !isBombType(c.info.type));
    // 過濾掉會拆毀炸彈或拆散火箭的愚蠢跟牌／領牌
    const cleanNormalMoves = allNormalMoves.filter((c) => !breaksBombOrRocket(hand, c));

    // 跟牌判斷：農民隊友配合
    if (target) {
      const isFarmer = currentPlayer !== landlordIndex;
      const teammateHoldingLead = isFarmer && lastPlayer !== landlordIndex && lastPlayer !== currentPlayer;
      const landlordCardsLeft = players[landlordIndex].hand.length;
      const teammate = isFarmer
        ? players.find((_, idx) => idx !== landlordIndex && idx !== currentPlayer)
        : null;
      const teammateCanFinish = Boolean(
        teammate && teammate.hand && teammate.hand.length > 0 && teammate.hand.length <= 3
      );

      // 1. 若不是壓隊友，先檢查所有可出炸彈／連炸／火箭中是否有「炸完 1～2 手必勝」的絕殺！
      // （例：手握四海昇平+1張、或三連炸+火箭+三條，無論對手出普通牌或炸彈，直接絕殺！）
      if (!teammateHoldingLead && bombMoves.length > 0) {
        const killerBomb = findWinningBombMove(hand, bombMoves, options);
        if (killerBomb) return killerBomb;
      }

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

      // 2. 優先用「不拆炸彈／不拆火箭」的正常牌跟牌
      if (cleanNormalMoves.length > 0) {
        cleanNormalMoves.sort((a, b) => optionPenalty(hand, a) - optionPenalty(hand, b));
        return cleanNormalMoves[0];
      }

      // 3. 無乾淨正常牌可壓時，評估是否動用炸彈／連炸／火箭
      if (bombMoves.length > 0 && !teammateHoldingLead) {
        // 優先找不拆散手頭連炸的最小有效炸彈
        const sortedBombs = [...bombMoves].sort((a, b) => bombStrengthKey(a.info) - bombStrengthKey(b.info));
        const bestBomb = sortedBombs[0];

        const opponentCardsLeft = isFarmer
          ? landlordCardsLeft
          : Math.min(
              ...players
                .filter((_, idx) => idx !== landlordIndex)
                .map((p) => p.hand.length)
            );
        const isCounterBombing = isBombType(target.type);
        const isHeavyChain = bestBomb.info.type === "chain_bomb" && bestBomb.info.bombCount >= 3;

        // 斷節奏／奪回牌權：對手出普通牌而自己接不住，且對手剩牌少或連出大牌型時出炸壓制
        const stallNormalRun =
          !isCounterBombing &&
          (opponentCardsLeft <= 6 ||
            (!isHeavyChain &&
              opponentCardsLeft <= 10 &&
              (target.length >= 4 || target.mainRank >= 14)));

        // 反炸條件：隊友快贏、或對手剩 <= 5 張瀕臨勝出（若不炸就會直接輸）
        const emergencyCounterBomb = isCounterBombing && (opponentCardsLeft <= 5 || teammateCanFinish);

        if (teammateCanFinish || stallNormalRun || emergencyCounterBomb) {
          return bestBomb;
        }
      }

      return null;
    }

    // 自由領牌（首家或所有人不出）
    // 若手上有「丟出炸彈／連炸／火箭後 1～2 手必勝」的絕殺牌（例如 四海昇平+單張3，或 三連炸+火箭+三條），主動領炸直接鎖定勝局！
    if (bombMoves.length > 0) {
      const leadKiller = findWinningBombMove(hand, bombMoves, options);
      if (leadKiller) {
        // 確認剩餘牌如果不能直接保證壓住全場（例如只剩單張3），先出大連炸／火箭清場後直接出最後一手必勝
        const tier = evaluateFinishAfterMove(hand, leadKiller, options);
        if (tier >= 2 || (tier === 1 && leadKiller.info.type === "chain_bomb")) {
          return leadKiller;
        }
      }
    }

    // 否則優先出不拆炸彈／不拆火箭的正常牌型
    if (cleanNormalMoves.length > 0) {
      cleanNormalMoves.sort((a, b) => optionPenalty(hand, a) - optionPenalty(hand, b));
      return cleanNormalMoves[0];
    }

    if (bombMoves.length > 0) {
      const sortedBombs = [...bombMoves].sort((a, b) => bombStrengthKey(a.info) - bombStrengthKey(b.info));
      return sortedBombs[0];
    }

    allNormalMoves.sort((a, b) => optionPenalty(hand, a) - optionPenalty(hand, b));
    return allNormalMoves[0];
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
