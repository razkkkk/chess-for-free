import { describe, expect, it } from 'vitest';
import { COMMENTARY_TEMPLATES } from '../config/commentaryTemplates';
import type { GameSummary, RawGameAnalysis, RawPositionEval } from '../types/chess';
import { parseGameTimeline } from '../utils/pgnTimeline';
import {
  classifyGameFromRaw,
  classifyLossRange,
  classifySingleMove,
  computeEffectiveLoss,
  computePerMoveAccuracy,
  isGeniusPieceSacrifice,
  MOVE_LABEL_ORDER,
} from './moveClassifier';

function makeEval(
  fen: string,
  bestMoveUci: string,
  bestScoreCp: number,
  pvUci: string[] = [bestMoveUci],
  overrides: Partial<RawPositionEval> = {},
): RawPositionEval {
  return {
    fen,
    bestMoveUci,
    bestScoreCp,
    mateIn: null,
    pvUci,
    isCheckmate: false,
    isStalemate: false,
    ...overrides,
  };
}

describe('computeEffectiveLoss and computePerMoveAccuracy', () => {
  it('handles decided games (+9 to +6 not Blunder) and swings (+3 to -3, +10 to -10 Blunder)', () => {
    const nineToSix = computeEffectiveLoss(900, 600);
    expect(nineToSix.effectiveLoss).toBeGreaterThan(50);
    expect(nineToSix.effectiveLoss).toBeLessThan(100);

    const threeToMinusThree = computeEffectiveLoss(300, -300);
    expect(threeToMinusThree.effectiveLoss).toBeGreaterThanOrEqual(200);
    expect(threeToMinusThree.effectiveLoss).toBeCloseTo(600, 0);

    const tenToMinusTen = computeEffectiveLoss(1000, -1000);
    expect(tenToMinusTen.effectiveLoss).toBeGreaterThanOrEqual(200);
    expect(tenToMinusTen.effectiveLoss).toBeCloseTo(2000, 0);
  });

  it('computes per-move accuracy via 103.1668 * exp(-0.04354 * d) - 3.1669 clamped to 0-100', () => {
    expect(computePerMoveAccuracy(0.6, 0.6)).toBeCloseTo(99.9999, 4);
    expect(computePerMoveAccuracy(0.5, 0.6)).toBeCloseTo(99.9999, 4); // gain clamps d to 0
    // d = 10 percentage points (0.60 -> 0.50)
    const d10 = 103.1668 * Math.exp(-0.04354 * 10) - 3.1669;
    expect(computePerMoveAccuracy(0.6, 0.5)).toBeCloseTo(d10, 4);
    // Large drop (d = 90) clamps to 0
    expect(computePerMoveAccuracy(0.95, 0.05)).toBe(0);
  });
});

describe('classifySingleMove — all 11 labels, priority order, and boundaries', () => {
  it('labels Opening first when resulting position is in CC0 lichess-org/chess-openings', () => {
    const timeline = parseGameTimeline('1. e4 e5 2. Nf3');
    const firstPly = timeline.plies[0];
    // Even if engine preferred d2d4 or forced/eval differed, Opening wins at priority #1
    const res = classifySingleMove({
      ply: firstPly,
      beforeEval: makeEval(firstPly.beforeFen, 'd2d4', 200),
      afterEval: makeEval(firstPly.afterFen, 'e7e5', 0),
    });
    expect(res.label).toBe('Opening');
    expect(res.openingName).toBeDefined();
  });

  it('labels Forced when there is only one legal move (out of opening)', () => {
    const timeline = parseGameTimeline('[SetUp "1"]\n[FEN "k7/8/Q1K5/8/8/8/8/8 b - - 0 1"]\n\n1... Kb8');
    const ply = timeline.plies[0];
    const res = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, 'a8b8', -1000),
      afterEval: makeEval(ply.afterFen, 'a6b7', 1000),
    });
    expect(res.label).toBe('Forced');
  });

  it('labels Genius for a real piece sacrifice surviving the engine best line', () => {
    const greekFen = 'rnbq1rk1/ppp2ppp/4pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7';
    const greekTimeline = parseGameTimeline(`[SetUp "1"]\n[FEN "${greekFen}"]\n\n7. Bxh7+`);
    expect(greekTimeline.plies).toHaveLength(1);
    const ply = greekTimeline.plies[0];

    const afterEval = makeEval(ply.afterFen, 'g8h7', -250, [
      'g8h7',
      'f3g5',
      'h7g8',
      'd1h5',
      'f8e8',
    ]);
    const beforeEval = makeEval(ply.beforeFen, ply.uci, 260, [ply.uci, 'g8h7']);

    expect(isGeniusPieceSacrifice(ply, afterEval)).toBe(true);
    const res = classifySingleMove({ ply, beforeEval, afterEval });
    expect(res.label).toBe('Genius');
  });

  it('does NOT label Genius when already winning by > 500 before or worse afterwards', () => {
    const greekFen = 'rnbq1rk1/ppp2ppp/4pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7';
    const ply = parseGameTimeline(`[SetUp "1"]\n[FEN "${greekFen}"]\n\n7. Bxh7+`).plies[0];
    const afterEval = makeEval(ply.afterFen, 'g8h7', -480, ['g8h7', 'f3g5', 'h7g8', 'd1h5']);

    // Already winning by > 500 before (bestScoreMover = 550 > 500) -> falls back to Best
    const tooWinning = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, ply.uci, 550),
      afterEval,
    });
    expect(tooWinning.label).toBe('Best');

    // Mover worse afterwards (-20 < 0) -> falls back to Best
    const worseAfter = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, ply.uci, -10),
      afterEval: makeEval(ply.afterFen, 'g8h7', 20, ['g8h7', 'f3g5', 'h7g8', 'd1h5']),
    });
    expect(worseAfter.label).toBe('Best');
  });

  it('does NOT label Genius for trades or tactical lines that win material back', () => {
    const tradeFen = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3';
    const tradePly = parseGameTimeline(`[SetUp "1"]\n[FEN "${tradeFen}"]\n\n3. Bxc6`).plies[0];
    const tradeAfter = makeEval(tradePly.afterFen, 'd7c6', -20, ['d7c6', 'd2d3', 'f8d6', 'e1g1']);
    expect(isGeniusPieceSacrifice(tradePly, tradeAfter)).toBe(false);
    expect(
      classifySingleMove({
        ply: tradePly,
        beforeEval: makeEval(tradePly.beforeFen, tradePly.uci, 20),
        afterEval: tradeAfter,
        openingBookLookup: () => undefined,
      }).label,
    ).toBe('Best');

    const pseudoFen = 'rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P1n1/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const pseudoPly = parseGameTimeline(`[SetUp "1"]\n[FEN "${pseudoFen}"]\n\n4. Bxf7+`).plies[0];
    const pseudoAfter = makeEval(pseudoPly.afterFen, 'e8f7', -150, [
      'e8f7',
      'f3e5',
      'f7e8',
      'e5g4',
    ]);
    expect(isGeniusPieceSacrifice(pseudoPly, pseudoAfter)).toBe(false);
  });

  it('does NOT label Genius for poisoned pieces (captured poisoned pawn or pre-existing hanging piece)', () => {
    const poisonedCaptureFen =
      'rnbqkbnr/ppp1pppp/8/3p4/4P3/1Q6/PPPP1PPP/RNB1KBNR w KQkq - 0 3';
    const poisonedCapturePly = parseGameTimeline(
      `[SetUp "1"]\n[FEN "${poisonedCaptureFen}"]\n\n3. Qxb7`,
    ).plies[0];
    const declinedPoison = makeEval(poisonedCapturePly.afterFen, 'b8c6', -50, [
      'b8c6',
      'b7b3',
      'g8f6',
      'g1f3',
    ]);
    expect(isGeniusPieceSacrifice(poisonedCapturePly, declinedPoison)).toBe(false);

    const preHangingFen = 'rnbqkbnr/ppp1pppp/3p4/4N3/4P3/8/PPPP1PPP/RNBQKB1R w KQkq - 0 3';
    const unrelatedPly = parseGameTimeline(`[SetUp "1"]\n[FEN "${preHangingFen}"]\n\n3. h3`).plies[0];
    const afterUnrelated = makeEval(unrelatedPly.afterFen, 'd6e5', -200, [
      'd6e5',
      'd2d4',
      'e5d4',
      'd1d4',
    ]);
    expect(isGeniusPieceSacrifice(unrelatedPly, afterUnrelated)).toBe(false);
  });

  it('labels Genius when move newly uncovers/exposes a friendly piece (Legal trap)', () => {
    const legalsFen = 'r2qkbnr/ppp2ppp/2np4/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5';
    const ply = parseGameTimeline(`[SetUp "1"]\n[FEN "${legalsFen}"]\n\n5. Nxe5`).plies[0];
    const afterEval = makeEval(
      ply.afterFen,
      'g4d1',
      -1000,
      ['g4d1', 'c4f7', 'e8e7', 'c3d5'],
      { mateIn: -2 },
    );
    const beforeEval = makeEval(ply.beforeFen, ply.uci, 420, [ply.uci, 'g4d1']);

    expect(isGeniusPieceSacrifice(ply, afterEval)).toBe(true);
    expect(classifySingleMove({ ply, beforeEval, afterEval }).label).toBe('Genius');
  });

  it('labels Sharp when best move clears MultiPV 2 by 150+ effectiveLoss, and rejects simple recaptures', () => {
    const midFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 6';
    const quietTimeline = parseGameTimeline(`[SetUp "1"]\n[FEN "${midFen}"]\n\n6. Bg5 d6`);
    const sharpPly = quietTimeline.plies[0];

    // Second-best line loses >= 150 effectiveLoss (+120 vs -60 -> ~179 effectiveLoss) -> Sharp
    const sharpRes = classifySingleMove({
      ply: sharpPly,
      beforeEval: makeEval(sharpPly.beforeFen, sharpPly.uci, 120, [sharpPly.uci], {
        secondBestMoveUci: 'h2h3',
        secondBestScoreCp: -60,
      }),
      afterEval: makeEval(sharpPly.afterFen, 'd7d6', -120),
    });
    expect(sharpRes.label).toBe('Sharp');

    // Second-best line loses < 150 effectiveLoss (+120 vs +40 -> ~79 effectiveLoss) -> Best,
    // EVEN IF third line loses 400+ (Sharp compares only lines 1 and 2!)
    const normalBestRes = classifySingleMove({
      ply: sharpPly,
      beforeEval: makeEval(sharpPly.beforeFen, sharpPly.uci, 120, [sharpPly.uci], {
        secondBestMoveUci: 'h2h3',
        secondBestScoreCp: 40,
        thirdBestMoveUci: 'a2a3',
        thirdBestScoreCp: -400,
        lines: [
          { moveUci: sharpPly.uci, scoreCp: 120, mateIn: null, pvUci: [sharpPly.uci] },
          { moveUci: 'h2h3', scoreCp: 40, mateIn: null, pvUci: ['h2h3'] },
          { moveUci: 'a2a3', scoreCp: -400, mateIn: null, pvUci: ['a2a3'] },
        ],
      }),
      afterEval: makeEval(sharpPly.afterFen, 'd7d6', -120),
    });
    expect(normalBestRes.label).toBe('Best');

    // Simple recapture on d4 after Nxd4 -> even with 300cp MultiPV 2 gap, must be Best, NOT Sharp
    const recaptureFen = 'r1bqkbnr/ppp2ppp/2np4/4p3/3NP3/8/PPP2PPP/RNBQKB1R b KQkq - 0 4';
    const recapTimeline = parseGameTimeline(`[SetUp "1"]\n[FEN "${recaptureFen}"]\n\n4... Nxd4 5. Qxd4`);
    const oppCapturePly = recapTimeline.plies[0];
    const recapturePly = recapTimeline.plies[1];
    const recapRes = classifySingleMove({
      ply: recapturePly,
      beforeEval: makeEval(recapturePly.beforeFen, recapturePly.uci, 50, [recapturePly.uci], {
        secondBestMoveUci: 'c2c3',
        secondBestScoreCp: -280,
      }),
      afterEval: makeEval(recapturePly.afterFen, 'g8f6', -50),
      prevContext: {
        ply: oppCapturePly,
        effectiveLoss: 0,
        bestScoreBeforeOppMover: 0,
      },
    });
    expect(recapRes.label).toBe('Best');

    // When MultiPV returns only one line (lines: [line1], no secondBest*), Sharp must not trigger
    const singleLineBest = classifySingleMove({
      ply: sharpPly,
      beforeEval: makeEval(sharpPly.beforeFen, sharpPly.uci, 120, [sharpPly.uci], {
        lines: [{ moveUci: sharpPly.uci, scoreCp: 120, mateIn: null, pvUci: [sharpPly.uci] }],
      }),
      afterEval: makeEval(sharpPly.afterFen, 'd7d6', -120, ['d7d6'], {
        lines: [{ moveUci: 'd7d6', scoreCp: -120, mateIn: null, pvUci: ['d7d6'] }],
      }),
    });
    expect(singleLineBest.label).toBe('Best');

    // When MultiPV returns only one line and mover does not play top move, loss bands apply cleanly
    const singleLineInaccuracy = classifySingleMove({
      ply: sharpPly,
      beforeEval: makeEval(sharpPly.beforeFen, 'h2h3', 260, ['h2h3'], {
        lines: [{ moveUci: 'h2h3', scoreCp: 260, mateIn: null, pvUci: ['h2h3'] }],
      }),
      afterEval: makeEval(sharpPly.afterFen, 'd7d6', -146, ['d7d6'], {
        lines: [{ moveUci: 'd7d6', scoreCp: -146, mateIn: null, pvUci: ['d7d6'] }],
      }),
    });
    expect(singleLineInaccuracy.label).toBe('Inaccuracy');
  });

  it('labels Missed chance when opponent lost 100+ and mover fails to punish without becoming worse than before error', () => {
    const midFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 b - - 6 6';
    const timeline = parseGameTimeline(`[SetUp "1"]\n[FEN "${midFen}"]\n\n6... d6 7. h3`);
    const oppErrPly = timeline.plies[0]; // Black
    const moverPly = timeline.plies[1]; // White

    // Before Black's error, Black was at -20 (so White was at +20).
    // Black blundered (~350 loss), leaving White at +370 best.
    // White misses the tactic and plays h3 (+50 for White -> White lost ~320 >= 100),
    // but White (+50) is NOT worse than before Black's error (+20) -> Missed chance!
    const missedRes = classifySingleMove({
      ply: moverPly,
      beforeEval: makeEval(moverPly.beforeFen, 'c1g5', 370),
      afterEval: makeEval(moverPly.afterFen, 'c8e6', -50),
      prevContext: {
        ply: oppErrPly,
        effectiveLoss: 340,
        bestScoreBeforeOppMover: -20,
      },
    });
    expect(missedRes.label).toBe('Missed chance');

    // If White actually leaves themselves WORSE than before Black's error (-180 < +20) -> Blunder!
    const blunderRes = classifySingleMove({
      ply: moverPly,
      beforeEval: makeEval(moverPly.beforeFen, 'c1g5', 370),
      afterEval: makeEval(moverPly.afterFen, 'c8e6', 180),
      prevContext: {
        ply: oppErrPly,
        effectiveLoss: 340,
        bestScoreBeforeOppMover: -20,
      },
    });
    expect(blunderRes.label).toBe('Blunder');

    // If opponent only lost < 100 (e.g. 60), it is Mistake/Blunder rather than Missed chance
    const oppSmallErr = classifySingleMove({
      ply: moverPly,
      beforeEval: makeEval(moverPly.beforeFen, 'c1g5', 180),
      afterEval: makeEval(moverPly.afterFen, 'c8e6', -30),
      prevContext: {
        ply: oppErrPly,
        effectiveLoss: 60,
        bestScoreBeforeOppMover: -20,
      },
    });
    expect(oppSmallErr.label).toBe('Mistake');
  });

  it('labels Best, Superb, Good, Inaccuracy, Mistake, Blunder with continuous thresholds including 49.5, 99.5, 199.5', () => {
    const midFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 6';
    const ply = parseGameTimeline(`[SetUp "1"]\n[FEN "${midFen}"]\n\n6. Bg5`).plies[0];

    // Direct continuous threshold band assertions for 49.5, 99.5, 199.5 and neighbors
    expect(classifyLossRange(19.5)).toBe('Superb');
    expect(classifyLossRange(20)).toBe('Good');
    expect(classifyLossRange(49.5)).toBe('Good');
    expect(classifyLossRange(50)).toBe('Inaccuracy');
    expect(classifyLossRange(99.5)).toBe('Inaccuracy');
    expect(classifyLossRange(100)).toBe('Mistake');
    expect(classifyLossRange(199.5)).toBe('Mistake');
    expect(classifyLossRange(200)).toBe('Blunder');

    // Best
    expect(
      classifySingleMove({
        ply,
        beforeEval: makeEval(ply.beforeFen, ply.uci, 25),
        afterEval: makeEval(ply.afterFen, 'd7d6', -25),
      }).label,
    ).toBe('Best');

    // Superb (effectiveLoss ~19.5 < 20, not engine first choice)
    const superbMove = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, 'h2h3', 235),
      afterEval: makeEval(ply.afterFen, 'd7d6', -212),
    });
    expect(superbMove.effectiveLoss).toBeCloseTo(19.5, 1);
    expect(superbMove.label).toBe('Superb');

    // Good (effectiveLoss ~49.5 -> 20 to < 50)
    const goodBoundaryMove = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, 'h2h3', 235),
      afterEval: makeEval(ply.afterFen, 'd7d6', -178),
    });
    expect(goodBoundaryMove.effectiveLoss).toBeCloseTo(49.5, 1);
    expect(goodBoundaryMove.label).toBe('Good');

    // Inaccuracy (effectiveLoss ~99.5 -> 50 to < 100)
    const inaccuracyBoundaryMove = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, 'h2h3', 260),
      afterEval: makeEval(ply.afterFen, 'd7d6', -146),
    });
    expect(inaccuracyBoundaryMove.effectiveLoss).toBeCloseTo(99.5, 1);
    expect(inaccuracyBoundaryMove.label).toBe('Inaccuracy');

    // Mistake (effectiveLoss ~199.5 -> 100 to < 200)
    const mistakeBoundaryMove = classifySingleMove({
      ply,
      beforeEval: makeEval(ply.beforeFen, 'h2h3', 40),
      afterEval: makeEval(ply.afterFen, 'd7d6', 162),
    });
    expect(mistakeBoundaryMove.effectiveLoss).toBeCloseTo(199.5, 1);
    expect(mistakeBoundaryMove.label).toBe('Mistake');

    // Blunder (>= 200)
    expect(
      classifySingleMove({
        ply,
        beforeEval: makeEval(ply.beforeFen, 'h2h3', 0),
        afterEval: makeEval(ply.afterFen, 'd7d6', 250),
      }).label,
    ).toBe('Blunder');

    // Decided game: +9 to +6 (+900 -> +600) is NOT a Blunder!
    expect(
      classifySingleMove({
        ply,
        beforeEval: makeEval(ply.beforeFen, 'h2h3', 900),
        afterEval: makeEval(ply.afterFen, 'd7d6', -600),
      }).label,
    ).toBe('Inaccuracy');

    // Swing +3 to -3 (+300 -> -300) IS a Blunder
    expect(
      classifySingleMove({
        ply,
        beforeEval: makeEval(ply.beforeFen, 'h2h3', 300),
        afterEval: makeEval(ply.afterFen, 'd7d6', 300),
      }).label,
    ).toBe('Blunder');

    // Swing +10 to -10 (+1000 -> -1000) IS a Blunder
    expect(
      classifySingleMove({
        ply,
        beforeEval: makeEval(ply.beforeFen, 'h2h3', 1000),
        afterEval: makeEval(ply.afterFen, 'd7d6', 1000),
      }).label,
    ).toBe('Blunder');
  });

  it('computes game label counts, per-player accuracy averages, and supports all 11 templates', () => {
    const midFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 6';
    const timeline = parseGameTimeline(`[SetUp "1"]\n[FEN "${midFen}"]\n\n6. Bg5 d6 7. Nd5`);
    const game: GameSummary = {
      id: 'cached-raw-1',
      archiveUrl: 'https://api.chess.com/pub/player/alice/games/2026/12',
      url: 'https://www.chess.com/game/live/cached-raw-1',
      pgn: `[SetUp "1"]\n[FEN "${midFen}"]\n\n6. Bg5 d6 7. Nd5 1-0`,
      endTime: 1796000000,
      timeClass: 'blitz',
      timeControlRaw: '180',
      timeControlFormatted: '3 min',
      rated: true,
      rules: 'chess',
      white: { username: 'alice', rating: 1500, resultCode: 'win' },
      black: { username: 'bob', rating: 1500, resultCode: 'resigned' },
      searchedUsername: 'alice',
      playerColor: 'white',
      opponent: { username: 'bob', rating: 1500, resultCode: 'resigned' },
      playerRating: 1500,
      playerResult: 'win',
      resultDetail: 'Won by resignation',
    };

    const raw: RawGameAnalysis = {
      gameId: game.id,
      engineVersion: 'stockfish-19.0.2-lite-single',
      depth: 14,
      multiPv: 2,
      cacheVersion: 2,
      analyzedAt: 1000,
      positions: [
        makeEval(timeline.initialFen, 'c1g5', 25, ['c1g5'], {
          secondBestMoveUci: 'h2h3',
          secondBestScoreCp: -190,
        }), // White plays Sharp!
        makeEval(timeline.plies[0].afterFen, 'h7h6', -25),
        makeEval(timeline.plies[1].afterFen, 'c3d5', 160), // Black d6 lost ~135 -> Mistake
        makeEval(timeline.plies[2].afterFen, 'f6d5', -160, ['f6d5', 'c4d5']), // White Nd5 best trade!
      ],
    };

    const classified = classifyGameFromRaw(game, timeline, raw);
    expect(classified.plies).toHaveLength(3);
    expect(classified.plies[0].label).toBe('Sharp');
    expect(classified.plies[1].label).toBe('Mistake');
    expect(classified.plies[2].label).toBe('Best');

    expect(classified.counts.white.Sharp).toBe(1);
    expect(classified.counts.white.Best).toBe(1);
    expect(classified.counts.black.Mistake).toBe(1);
    expect(classified.playerCounts.Sharp).toBe(1);
    expect(classified.playerCounts.Mistake).toBe(0);

    // Accuracy checks
    expect(classified.accuracy.white).toBeCloseTo(99.9999, 3);
    expect(classified.accuracy.black).toBeLessThan(65);
    expect(classified.playerAccuracy).toBeCloseTo(classified.accuracy.white!, 5);

    expect(MOVE_LABEL_ORDER).toHaveLength(11);
    expect(Object.keys(COMMENTARY_TEMPLATES)).toHaveLength(11);
  });
});
