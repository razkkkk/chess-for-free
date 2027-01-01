import { APP_CONFIG } from '../config/appConfig';
import type { RawEngineLine, RawPositionEval } from '../types/chess';

export interface ParsedUciInfo {
  depth: number;
  multipv: number;
  scoreType: 'cp' | 'mate';
  scoreValue: number;
  bound: 'exact' | 'lowerbound' | 'upperbound';
  pv: string[];
}

export function clampEvalCp(cp: number, cap: number = APP_CONFIG.analysis.evalCapCp): number {
  if (!Number.isFinite(cp)) return 0;
  return Math.max(-cap, Math.min(cap, Math.round(cp)));
}

export function normalizeEngineScore(
  scoreType: 'cp' | 'mate',
  scoreValue: number,
  cap: number = APP_CONFIG.analysis.evalCapCp,
): { scoreCp: number; mateIn: number | null } {
  if (scoreType === 'mate') {
    if (scoreValue === 0) {
      return { scoreCp: -cap, mateIn: 0 };
    }
    return {
      scoreCp: scoreValue > 0 ? cap : -cap,
      mateIn: scoreValue,
    };
  }
  return {
    scoreCp: clampEvalCp(scoreValue, cap),
    mateIn: null,
  };
}

export function parseUciInfoLine(line: string): ParsedUciInfo | null {
  if (!line.startsWith('info ')) return null;

  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  if (!depthMatch || !scoreMatch) return null;

  const depth = Number(depthMatch[1]);
  const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
  const multipv = multipvMatch ? Number(multipvMatch[1]) : 1;
  const scoreType = scoreMatch[1] as 'cp' | 'mate';
  const scoreValue = Number(scoreMatch[2]);

  let bound: ParsedUciInfo['bound'] = 'exact';
  if (/\blowerbound\b/.test(line)) bound = 'lowerbound';
  else if (/\bupperbound\b/.test(line)) bound = 'upperbound';

  const pvMatch = line.match(/\bpv\s+(.+)$/);
  const pv = pvMatch
    ? pvMatch[1]
        .trim()
        .split(/\s+/)
        .filter((token) => /^[a-h][1-8][a-h][1-8][nbrq]?$/.test(token))
    : [];

  return {
    depth,
    multipv,
    scoreType,
    scoreValue,
    bound,
    pv,
  };
}

export function parseBestMoveLine(
  line: string,
): { bestMove: string; ponder?: string } | null {
  const match = line.match(/^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/);
  if (!match) return null;
  const bestMove = match[1] === '(none)' ? '' : match[1];
  return {
    bestMove,
    ponder: match[2],
  };
}

export function getSideToMoveFromFen(fen: string): 'w' | 'b' {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

export function toWhitePerspective(evalPos: RawPositionEval): {
  whiteCp: number;
  whiteMateIn: number | null;
  sideToMove: 'w' | 'b';
} {
  const sideToMove = getSideToMoveFromFen(evalPos.fen);
  const sign = sideToMove === 'w' ? 1 : -1;
  const whiteCp = evalPos.bestScoreCp * sign;
  const whiteMateIn =
    evalPos.mateIn === null ? null : evalPos.mateIn === 0 ? 0 : evalPos.mateIn * sign;
  return { whiteCp, whiteMateIn, sideToMove };
}

export function formatLineEvalLabel(
  fen: string,
  line: Pick<RawEngineLine, 'scoreCp' | 'mateIn'>,
): string {
  const sideToMove = getSideToMoveFromFen(fen);
  const sign = sideToMove === 'w' ? 1 : -1;
  const whiteCp = line.scoreCp * sign;
  const whiteMateIn =
    line.mateIn === null ? null : line.mateIn === 0 ? 0 : line.mateIn * sign;

  if (whiteMateIn !== null && whiteMateIn !== 0) {
    return whiteMateIn > 0 ? `M${whiteMateIn}` : `-M${Math.abs(whiteMateIn)}`;
  }
  const pawns = whiteCp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return pawns > 0 ? `+${pawns.toFixed(1)}` : pawns.toFixed(1);
}

export function formatEvalLabel(evalPos: RawPositionEval): string {
  const { whiteCp, whiteMateIn, sideToMove } = toWhitePerspective(evalPos);
  if (evalPos.isCheckmate) {
    return sideToMove === 'b' ? '1-0' : '0-1';
  }
  if (evalPos.isStalemate) {
    return '0.0';
  }
  if (whiteMateIn !== null && whiteMateIn !== 0) {
    return whiteMateIn > 0 ? `M${whiteMateIn}` : `-M${Math.abs(whiteMateIn)}`;
  }
  const pawns = whiteCp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return pawns > 0 ? `+${pawns.toFixed(1)}` : pawns.toFixed(1);
}

export function whiteWinPercentForBar(evalPos: RawPositionEval): number {
  const { whiteCp, sideToMove } = toWhitePerspective(evalPos);
  if (evalPos.isCheckmate) {
    return sideToMove === 'b' ? 100 : 0;
  }
  if (evalPos.isStalemate) {
    return 50;
  }
  const k = APP_CONFIG.analysis.winProbK;
  const prob = 1 / (1 + Math.exp(-k * whiteCp));
  return Math.max(4, Math.min(96, Math.round(prob * 100)));
}
