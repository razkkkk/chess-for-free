import { Chess } from 'chess.js';
import { APP_CONFIG, type ClassificationThresholds } from '../config/appConfig';
import type {
  ChessPieceSymbol,
  ClassifiedGameAnalysis,
  ClassifiedPly,
  GameSummary,
  LabelCounts,
  MoveLabel,
  ParsedGameTimeline,
  RawGameAnalysis,
  RawPositionEval,
  TimelinePly,
} from '../types/chess';
import { selectMoveCommentary } from './commentary';
import { lookupOpeningName } from './openingBook';
import { clampEvalCp } from './uciParser';

export const MOVE_LABEL_ORDER: readonly MoveLabel[] = [
  'Opening',
  'Forced',
  'Genius',
  'Sharp',
  'Best',
  'Missed chance',
  'Superb',
  'Good',
  'Inaccuracy',
  'Mistake',
  'Blunder',
];

const PIECE_VALUES_CP: Record<ChessPieceSymbol, number> = {
  p: 100,
  n: 300,
  b: 300,
  r: 500,
  q: 900,
  k: 0,
};

export function createEmptyLabelCounts(): LabelCounts {
  return {
    Opening: 0,
    Forced: 0,
    Genius: 0,
    Sharp: 0,
    Best: 0,
    'Missed chance': 0,
    Superb: 0,
    Good: 0,
    Inaccuracy: 0,
    Mistake: 0,
    Blunder: 0,
  };
}

export function winProbability(
  cp: number,
  k: number = APP_CONFIG.analysis.winProbK,
  cap: number = APP_CONFIG.analysis.evalCapCp,
): number {
  const clamped = clampEvalCp(cp, cap);
  return 1 / (1 + Math.exp(-k * clamped));
}

export function computeEffectiveLoss(
  bestScoreMoverCp: number,
  playedScoreMoverCp: number,
  k: number = APP_CONFIG.analysis.winProbK,
  cap: number = APP_CONFIG.analysis.evalCapCp,
): {
  winProbBefore: number;
  winProbAfter: number;
  dW: number;
  effectiveLoss: number;
} {
  const winProbBefore = winProbability(bestScoreMoverCp, k, cap);
  const winProbAfter = winProbability(playedScoreMoverCp, k, cap);
  const rawDw = Math.max(0, winProbBefore - winProbAfter);
  const dW = Math.min(0.999999, rawDw);
  const effectiveLoss = dW === 0 ? 0 : (2 / k) * Math.log((1 + dW) / (1 - dW));
  return {
    winProbBefore,
    winProbAfter,
    dW,
    effectiveLoss,
  };
}

export function computePerMoveAccuracy(winProbBefore: number, winProbAfter: number): number {
  const { scale, decay, offset, min, max } = APP_CONFIG.analysis.accuracyFormula;
  const dropPctPoints = Math.max(0, (winProbBefore - winProbAfter) * 100);
  const raw = scale * Math.exp(-decay * dropPctPoints) - offset;
  return Math.max(min, Math.min(max, raw));
}

export function averageAccuracy(accuracies: number[]): number | null {
  if (accuracies.length === 0) return null;
  const total = accuracies.reduce((sum, val) => sum + val, 0);
  return total / accuracies.length;
}

export function getMaterialBalanceForColor(chess: Chess, color: 'w' | 'b'): number {
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const val = PIECE_VALUES_CP[sq.type];
      score += sq.color === color ? val : -val;
    }
  }
  return score;
}

function isSacrificeSquareCausedByMove(
  posBefore: Chess,
  posAfter: Chess,
  targetSquare: string,
  ply: TimelinePly,
  moverColor: 'w' | 'b',
): boolean {
  const oppColor: 'w' | 'b' = moverColor === 'w' ? 'b' : 'w';
  if (targetSquare === ply.to) {
    // The moved piece itself was placed onto an attacked/sacrificed square
    return ply.piece !== 'p';
  }

  const pieceBefore = posBefore.get(targetSquare as never);
  const pieceAfter = posAfter.get(targetSquare as never);
  if (!pieceBefore || !pieceAfter) return false;
  if (pieceBefore.color !== moverColor || pieceBefore.type === 'p' || pieceBefore.type === 'k') {
    return false;
  }

  const attackersBefore = posBefore.attackers(targetSquare as never, oppColor);
  const defendersBefore = posBefore.attackers(targetSquare as never, moverColor);
  const attackersAfter = posAfter.attackers(targetSquare as never, oppColor);
  const defendersAfter = posAfter.attackers(targetSquare as never, moverColor);

  // If this move vacated a defender square, reduced defenders, or uncovered a new attacker onto targetSquare
  if (defendersBefore.includes(ply.from as never)) return true;
  if (defendersAfter.length < defendersBefore.length) return true;
  if (attackersAfter.length > attackersBefore.length) return true;

  // Otherwise the piece was already hanging/poisoned before this move (not caused by this move)
  return false;
}

function parseUciComponents(uci: string): { from: string; to: string; promotion?: string } | null {
  if (!uci || uci.length < 4) return null;
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length >= 5 ? uci[4] : undefined,
  };
}

/**
 * Checks whether `ply` is a real non-pawn piece sacrifice caused by this move
 * that remains down material after several moves of the engine's best reply line (`pvUci`),
 * including what was captured on `ply`, so trades and poisoned pieces do not qualify.
 */
export function isGeniusPieceSacrifice(
  ply: TimelinePly,
  afterEval: RawPositionEval,
  thresholds: ClassificationThresholds = APP_CONFIG.analysis.thresholds,
): boolean {
  if (afterEval.isCheckmate || afterEval.pvUci.length === 0) {
    return false;
  }

  const posBefore = new Chess(ply.beforeFen);
  const posAfter = new Chess(ply.afterFen);
  const moverColor = ply.color;
  const materialBefore = getMaterialBalanceForColor(posBefore, moverColor);

  const sim = new Chess(ply.afterFen);
  const maxBasePlies = Math.min(afterEval.pvUci.length, thresholds.geniusLookaheadPlies);
  const maxExtendedPlies = Math.min(afterEval.pvUci.length, thresholds.geniusLookaheadPlies + 2);

  let sacrificedPieceCausedByMove = false;
  let pliesPlayed = 0;

  for (let i = 0; i < maxExtendedPlies; i++) {
    const moveParts = parseUciComponents(afterEval.pvUci[i]);
    if (!moveParts) break;

    let played;
    try {
      played = sim.move(moveParts);
    } catch {
      break;
    }

    pliesPlayed += 1;

    // Check if the opponent captured a non-pawn piece belonging to the mover
    if (played.color !== moverColor && played.captured && played.captured !== 'p' && played.captured !== 'k') {
      if (i === 0) {
        if (isSacrificeSquareCausedByMove(posBefore, posAfter, played.to, ply, moverColor)) {
          sacrificedPieceCausedByMove = true;
        }
      } else if (played.to === ply.to && ply.piece !== 'p') {
        sacrificedPieceCausedByMove = true;
      } else {
        // Check if this piece became vulnerable because of the original move
        if (isSacrificeSquareCausedByMove(posBefore, posAfter, played.to, ply, moverColor)) {
          sacrificedPieceCausedByMove = true;
        }
      }
    }

    if (pliesPlayed >= maxBasePlies) {
      // If the PV continues with an immediate capture right on the next ply, settle it first
      const nextUci = afterEval.pvUci[i + 1];
      if (!nextUci) break;
      const nextParts = parseUciComponents(nextUci);
      if (!nextParts) break;
      const targetPiece = sim.get(nextParts.to as never);
      if (!targetPiece) break;
    }
  }

  if (pliesPlayed === 0 || !sacrificedPieceCausedByMove) {
    return false;
  }

  const materialAfterLine = getMaterialBalanceForColor(sim, moverColor);
  const netMaterialChange = materialAfterLine - materialBefore;

  // Must remain down at least geniusMinSacrificeCp (default 200 cp, e.g. minor piece for pawn or exchange)
  // after the engine's best reply line, including what was captured on `ply`.
  return netMaterialChange <= -thresholds.geniusMinSacrificeCp;
}

export function isSimpleRecapture(ply: TimelinePly, prevPly?: TimelinePly): boolean {
  if (!prevPly) return false;
  return prevPly.isCapture && ply.isCapture && ply.to === prevPly.to;
}

export function classifyLossRange(
  effectiveLoss: number,
  thresholds: ClassificationThresholds = APP_CONFIG.analysis.thresholds,
): Extract<MoveLabel, 'Superb' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Blunder'> {
  if (effectiveLoss < thresholds.superbMaxLoss) {
    return 'Superb';
  }
  if (effectiveLoss < thresholds.goodMaxLoss) {
    return 'Good';
  }
  if (effectiveLoss < thresholds.mistakeMinLoss) {
    return 'Inaccuracy';
  }
  if (effectiveLoss < thresholds.blunderMinLoss) {
    return 'Mistake';
  }
  return 'Blunder';
}

export function uciToSan(fen: string, uci: string): string {
  const parts = parseUciComponents(uci);
  if (!parts) return uci || '—';
  try {
    const chess = new Chess(fen);
    const move = chess.move(parts);
    return move.san;
  } catch {
    return uci;
  }
}

export interface PreviousPlyErrorContext {
  ply: TimelinePly;
  effectiveLoss: number;
  bestScoreBeforeOppMover: number;
}

export function classifySingleMove(params: {
  ply: TimelinePly;
  beforeEval: RawPositionEval;
  afterEval: RawPositionEval;
  prevContext?: PreviousPlyErrorContext;
  openingBookLookup?: (fen: string) => string | undefined;
  thresholds?: ClassificationThresholds;
}): {
  label: MoveLabel;
  openingName?: string;
  bestScoreMover: number;
  playedScoreMover: number;
  rawLossCp: number;
  effectiveLoss: number;
  winProbBefore: number;
  winProbAfter: number;
  accuracy: number;
} {
  const thresholds = params.thresholds ?? APP_CONFIG.analysis.thresholds;
  const bookLookup = params.openingBookLookup ?? lookupOpeningName;
  const { ply, beforeEval, afterEval, prevContext } = params;

  const bestScoreMover = clampEvalCp(beforeEval.bestScoreCp);
  // afterEval is from the opponent's perspective, so negate it for mover's perspective
  const playedScoreMover = clampEvalCp(-afterEval.bestScoreCp);
  const rawLossCp = Math.max(0, bestScoreMover - playedScoreMover);

  const { winProbBefore, winProbAfter, effectiveLoss } = computeEffectiveLoss(
    bestScoreMover,
    playedScoreMover,
  );
  const accuracy = computePerMoveAccuracy(winProbBefore, winProbAfter);

  const base = {
    bestScoreMover,
    playedScoreMover,
    rawLossCp,
    effectiveLoss,
    winProbBefore,
    winProbAfter,
    accuracy,
  };

  // 1. Opening (book): position is in the CC0 lichess-org/chess-openings data
  const openingName = bookLookup(ply.afterFen);
  if (openingName) {
    return {
      ...base,
      label: 'Opening',
      openingName,
    };
  }

  // 2. Forced: Only one legal move
  if (ply.legalMoveCountBefore === 1) {
    return {
      ...base,
      label: 'Forced',
    };
  }

  // 3. Genius (brilliant): real piece sacrifice caused by this move surviving engine's best reply line,
  // effectiveLoss < 20, mover not worse afterwards (>= 0), not already winning by > 500 before (<= 500)
  if (
    effectiveLoss < thresholds.geniusMaxLoss &&
    bestScoreMover <= thresholds.geniusMaxBeforeAdvantage &&
    playedScoreMover >= thresholds.geniusMinAfterEval &&
    isGeniusPieceSacrifice(ply, afterEval, thresholds)
  ) {
    return {
      ...base,
      label: 'Genius',
    };
  }

  const isEngineTopChoice =
    (beforeEval.bestMoveUci !== '' && ply.uci === beforeEval.bestMoveUci) ||
    (afterEval.isCheckmate && beforeEval.mateIn === 1);

  // 4. Sharp (great): best move, and the second-best loses 150+ more (effectiveLoss); not a simple recapture
  const rawSecondCp =
    typeof beforeEval.secondBestScoreCp === 'number'
      ? beforeEval.secondBestScoreCp
      : beforeEval.lines?.[1]?.scoreCp;
  const secondBestMoveUci = beforeEval.secondBestMoveUci ?? beforeEval.lines?.[1]?.moveUci;
  const hasDistinctSecondLine =
    typeof rawSecondCp === 'number' &&
    Number.isFinite(rawSecondCp) &&
    (!secondBestMoveUci || secondBestMoveUci !== beforeEval.bestMoveUci);

  if (
    isEngineTopChoice &&
    hasDistinctSecondLine &&
    !isSimpleRecapture(ply, prevContext?.ply)
  ) {
    const secondBestScoreMover = clampEvalCp(rawSecondCp);
    const pvGap = computeEffectiveLoss(bestScoreMover, secondBestScoreMover);
    if (pvGap.effectiveLoss >= thresholds.sharpMinGapLoss) {
      return {
        ...base,
        label: 'Sharp',
      };
    }
  }

  // 5. Best: Engine's first choice (or immediate M1)
  if (isEngineTopChoice) {
    return {
      ...base,
      label: 'Best',
    };
  }

  // 6. Missed chance (miss): opponent just lost 100+, and this move loses 100+ by not punishing it,
  // without leaving the mover worse than before the opponent's error.
  if (
    prevContext &&
    prevContext.effectiveLoss >= thresholds.missedChanceOppMinLoss &&
    effectiveLoss >= thresholds.missedChanceMoverMinLoss &&
    playedScoreMover >= -prevContext.bestScoreBeforeOppMover
  ) {
    return {
      ...base,
      label: 'Missed chance',
    };
  }

  // 7–11. Continuous effectiveLoss ranges: Superb < 20, Good 20 to < 50,
  // Inaccuracy 50 to < 100, Mistake 100 to < 200, Blunder >= 200.
  return {
    ...base,
    label: classifyLossRange(effectiveLoss, thresholds),
  };
}

export function classifyGameFromRaw(
  game: GameSummary,
  timeline: ParsedGameTimeline,
  raw: RawGameAnalysis,
): ClassifiedGameAnalysis {
  const whiteCounts = createEmptyLabelCounts();
  const blackCounts = createEmptyLabelCounts();
  const whiteAccuracies: number[] = [];
  const blackAccuracies: number[] = [];
  const plies: ClassifiedPly[] = [];

  const lastTemplateByLabel: Partial<Record<MoveLabel, number>> = {};
  let lastGlobalTemplateKey = '';
  let prevContext: PreviousPlyErrorContext | undefined;

  for (let i = 0; i < timeline.plies.length; i++) {
    const ply = timeline.plies[i];
    const beforeEval = raw.positions[i];
    const afterEval = raw.positions[i + 1];
    if (!beforeEval || !afterEval) {
      break;
    }

    const res = classifySingleMove({
      ply,
      beforeEval,
      afterEval,
      prevContext,
    });
    const bestMoveSan = uciToSan(ply.beforeFen, beforeEval.bestMoveUci);

    if (ply.color === 'w') {
      whiteCounts[res.label] += 1;
      whiteAccuracies.push(res.accuracy);
    } else {
      blackCounts[res.label] += 1;
      blackAccuracies.push(res.accuracy);
    }

    const commentaryPick = selectMoveCommentary({
      ply,
      label: res.label,
      bestMoveSan,
      effectiveLoss: res.effectiveLoss,
      openingName: res.openingName,
      totalPlies: timeline.plies.length,
      lastTemplateByLabel,
      lastGlobalTemplateKey,
    });
    lastTemplateByLabel[res.label] = commentaryPick.templateIndex;
    lastGlobalTemplateKey = `${res.label}:${commentaryPick.templateIndex}`;

    plies.push({
      plyIndex: ply.plyIndex,
      moveNumber: ply.moveNumber,
      color: ply.color,
      san: ply.san,
      uci: ply.uci,
      piece: ply.piece,
      label: res.label,
      bestMoveUci: beforeEval.bestMoveUci,
      bestMoveSan,
      bestScoreMover: res.bestScoreMover,
      playedScoreMover: res.playedScoreMover,
      rawLossCp: res.rawLossCp,
      effectiveLoss: res.effectiveLoss,
      winProbBefore: res.winProbBefore,
      winProbAfter: res.winProbAfter,
      accuracy: res.accuracy,
      openingName: res.openingName,
      commentary: commentaryPick.commentary,
      factualSummary: commentaryPick.factualSummary,
      tip: commentaryPick.tip,
    });

    prevContext = {
      ply,
      effectiveLoss: res.effectiveLoss,
      bestScoreBeforeOppMover: res.bestScoreMover,
    };
  }

  const playerCounts = game.playerColor === 'white' ? { ...whiteCounts } : { ...blackCounts };
  const whiteAccuracy = averageAccuracy(whiteAccuracies);
  const blackAccuracy = averageAccuracy(blackAccuracies);
  const playerAccuracy = game.playerColor === 'white' ? whiteAccuracy : blackAccuracy;

  return {
    gameId: game.id,
    searchedUsername: game.searchedUsername,
    playerColor: game.playerColor,
    endTime: game.endTime,
    engineVersion: raw.engineVersion,
    depth: raw.depth,
    cacheVersion: raw.cacheVersion ?? APP_CONFIG.analysis.cacheVersion,
    rulesVersion: APP_CONFIG.analysis.rulesVersion,
    plies,
    counts: {
      white: whiteCounts,
      black: blackCounts,
    },
    playerCounts,
    accuracy: {
      white: whiteAccuracy,
      black: blackAccuracy,
    },
    playerAccuracy,
    classifiedAt: Date.now(),
  };
}
