import { Chess } from 'chess.js';
import { uciToSan } from '../engine/moveClassifier';
import { formatLineEvalLabel } from '../engine/uciParser';
import type { RawEngineLine, RawPositionEval } from '../types/chess';
import { getSquareOverlayCoords } from './boardBadge';

export interface TopMoveChoice {
  rank: 1 | 2 | 3;
  uci: string;
  san: string;
  from: string;
  to: string;
  scoreLabel: string;
  color: string;
}

export interface NumberedArrowGeometry {
  rank: 1 | 2 | 3;
  uci: string;
  from: string;
  to: string;
  color: string;
  pathD: string;
  arrowHeadPoints: string;
  badgeX: number;
  badgeY: number;
}

export const TOP_MOVE_COLORS: Record<1 | 2 | 3, string> = {
  1: '#0f766e',
  2: '#4f46e5',
  3: '#b45309',
};

function collectNormalizedLines(evalPos: RawPositionEval): RawEngineLine[] {
  const candidates: RawEngineLine[] = [];

  if (Array.isArray(evalPos.lines) && evalPos.lines.length > 0) {
    for (const line of evalPos.lines) {
      if (line.moveUci && !candidates.some((c) => c.moveUci === line.moveUci)) {
        candidates.push(line);
      }
    }
  } else {
    if (evalPos.bestMoveUci) {
      candidates.push({
        moveUci: evalPos.bestMoveUci,
        scoreCp: evalPos.bestScoreCp,
        mateIn: evalPos.mateIn,
        pvUci: evalPos.pvUci ?? [evalPos.bestMoveUci],
      });
    }
    if (
      evalPos.secondBestMoveUci &&
      typeof evalPos.secondBestScoreCp === 'number' &&
      !candidates.some((c) => c.moveUci === evalPos.secondBestMoveUci)
    ) {
      candidates.push({
        moveUci: evalPos.secondBestMoveUci,
        scoreCp: evalPos.secondBestScoreCp,
        mateIn: evalPos.secondMateIn ?? null,
        pvUci: evalPos.secondPvUci ?? [evalPos.secondBestMoveUci],
      });
    }
    if (
      evalPos.thirdBestMoveUci &&
      typeof evalPos.thirdBestScoreCp === 'number' &&
      !candidates.some((c) => c.moveUci === evalPos.thirdBestMoveUci)
    ) {
      candidates.push({
        moveUci: evalPos.thirdBestMoveUci,
        scoreCp: evalPos.thirdBestScoreCp,
        mateIn: evalPos.thirdMateIn ?? null,
        pvUci: evalPos.thirdPvUci ?? [evalPos.thirdBestMoveUci],
      });
    }
  }

  return candidates;
}

export function extractTopMovesForPosition(
  fen: string,
  evalPos: RawPositionEval | undefined,
  maxChoices = 3,
): { legalMoveCount: number; choices: TopMoveChoice[] } {
  let legalMoves: Set<string> | null = null;
  let legalMoveCount = 0;

  try {
    const chess = new Chess(fen);
    const verbose = chess.moves({ verbose: true });
    legalMoveCount = verbose.length;
    legalMoves = new Set(verbose.map((m) => m.lan));
  } catch {
    legalMoves = null;
  }

  if (!evalPos || evalPos.isCheckmate || evalPos.isStalemate || (legalMoves !== null && legalMoveCount === 0)) {
    return { legalMoveCount, choices: [] };
  }

  const rawLines = collectNormalizedLines(evalPos);
  const limit = legalMoves !== null ? Math.min(maxChoices, legalMoveCount) : maxChoices;
  const choices: TopMoveChoice[] = [];

  for (const line of rawLines) {
    if (choices.length >= limit) break;
    if (line.moveUci.length < 4) continue;
    if (legalMoves !== null && !legalMoves.has(line.moveUci)) continue;

    const rank = (choices.length + 1) as 1 | 2 | 3;
    choices.push({
      rank,
      uci: line.moveUci,
      san: uciToSan(fen, line.moveUci),
      from: line.moveUci.slice(0, 2),
      to: line.moveUci.slice(2, 4),
      scoreLabel: formatLineEvalLabel(fen, line),
      color: TOP_MOVE_COLORS[rank],
    });
  }

  return {
    legalMoveCount: legalMoves !== null ? legalMoveCount : choices.length,
    choices,
  };
}

function buildArrowHeadPolygon(tipX: number, tipY: number, dirX: number, dirY: number, size: number): string {
  const perpX = -dirY;
  const perpY = dirX;
  const backX = tipX - dirX * size;
  const backY = tipY - dirY * size;
  const halfWidth = size * 0.52;
  const leftX = backX + perpX * halfWidth;
  const leftY = backY + perpY * halfWidth;
  const rightX = backX - perpX * halfWidth;
  const rightY = backY - perpY * halfWidth;
  return `${tipX.toFixed(1)},${tipY.toFixed(1)} ${leftX.toFixed(1)},${leftY.toFixed(1)} ${rightX.toFixed(1)},${rightY.toFixed(1)}`;
}

export function buildNumberedArrows(
  choices: TopMoveChoice[],
  orientation: 'white' | 'black',
): NumberedArrowGeometry[] {
  const sqSize = 100; // 800x800 SVG viewBox
  const centerFor = (sq: string) => {
    const coords = getSquareOverlayCoords(sq, orientation);
    if (!coords) return null;
    return {
      col: coords.col,
      row: coords.row,
      x: coords.col * sqSize + sqSize / 2,
      y: coords.row * sqSize + sqSize / 2,
    };
  };

  const targetCounts = new Map<string, number>();

  return choices
    .map((choice): NumberedArrowGeometry | null => {
      const from = centerFor(choice.from);
      const to = centerFor(choice.to);
      if (!from || !to) return null;

      const sameTargetIdx = targetCounts.get(choice.to) ?? 0;
      targetCounts.set(choice.to, sameTargetIdx + 1);

      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) return null;

      const isKnightMove =
        (Math.abs(from.col - to.col) === 1 && Math.abs(from.row - to.row) === 2) ||
        (Math.abs(from.col - to.col) === 2 && Math.abs(from.row - to.row) === 1);

      const startOffset = 22;
      const endOffset = sameTargetIdx > 0 ? 32 : 24;
      const headSize = choice.rank === 1 ? 26 : 22;

      if (isKnightMove) {
        const verticalFirst = Math.abs(dx) < Math.abs(dy);
        const startX = verticalFirst ? from.x : from.x + Math.sign(dx) * startOffset;
        const startY = verticalFirst ? from.y + Math.sign(dy) * startOffset : from.y;
        const cornerX = verticalFirst ? from.x : to.x;
        const cornerY = verticalFirst ? to.y : from.y;

        const legDx = to.x - cornerX;
        const legDy = to.y - cornerY;
        const legLen = Math.hypot(legDx, legDy) || 1;
        const dirX = legDx / legLen;
        const dirY = legDy / legLen;

        const tipX = to.x - dirX * endOffset;
        const tipY = to.y - dirY * endOffset;
        const lineEndX = tipX - dirX * (headSize * 0.65);
        const lineEndY = tipY - dirY * (headSize * 0.65);

        const pathD = `M ${startX.toFixed(1)} ${startY.toFixed(1)} L ${cornerX.toFixed(1)} ${cornerY.toFixed(1)} L ${lineEndX.toFixed(1)} ${lineEndY.toFixed(1)}`;
        const badgeT = sameTargetIdx === 0 ? 0.42 : sameTargetIdx === 1 ? 0.12 : 0.72;
        const badgeX = cornerX + (lineEndX - cornerX) * badgeT;
        const badgeY = cornerY + (lineEndY - cornerY) * badgeT;

        return {
          rank: choice.rank,
          uci: choice.uci,
          from: choice.from,
          to: choice.to,
          color: choice.color,
          pathD,
          arrowHeadPoints: buildArrowHeadPolygon(tipX, tipY, dirX, dirY, headSize),
          badgeX,
          badgeY,
        };
      }

      const dirX = dx / dist;
      const dirY = dy / dist;
      const startX = from.x + dirX * startOffset;
      const startY = from.y + dirY * startOffset;
      const tipX = to.x - dirX * endOffset;
      const tipY = to.y - dirY * endOffset;
      const lineEndX = tipX - dirX * (headSize * 0.65);
      const lineEndY = tipY - dirY * (headSize * 0.65);

      const pathD = `M ${startX.toFixed(1)} ${startY.toFixed(1)} L ${lineEndX.toFixed(1)} ${lineEndY.toFixed(1)}`;
      // Position numbered circle cleanly along shaft, staggered if multiple arrows converge on one target square
      const t = sameTargetIdx === 0 ? 0.64 : sameTargetIdx === 1 ? 0.42 : 0.25;
      const badgeX = startX + (lineEndX - startX) * t;
      const badgeY = startY + (lineEndY - startY) * t;

      return {
        rank: choice.rank,
        uci: choice.uci,
        from: choice.from,
        to: choice.to,
        color: choice.color,
        pathD,
        arrowHeadPoints: buildArrowHeadPolygon(tipX, tipY, dirX, dirY, headSize),
        badgeX,
        badgeY,
      };
    })
    .filter((item): item is NumberedArrowGeometry => item !== null);
}
