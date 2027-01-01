import type { TimelinePly } from '../types/chess';

export interface SquareGridPosition {
  square: string;
  col: number;
  row: number;
}

export function getMovedPieceDestinationSquare(
  ply: Pick<TimelinePly, 'to' | 'color' | 'isKingsideCastle' | 'isQueensideCastle'>,
): string {
  if (ply.isKingsideCastle) {
    return ply.color === 'w' ? 'g1' : 'g8';
  }
  if (ply.isQueensideCastle) {
    return ply.color === 'w' ? 'c1' : 'c8';
  }
  return ply.to;
}

export function getSquareOverlayCoords(
  square: string,
  orientation: 'white' | 'black',
): SquareGridPosition | null {
  const match = square.trim().toLowerCase().match(/^([a-h])([1-8])$/);
  if (!match) return null;

  const fileIdx = match[1].charCodeAt(0) - 97; // a=0 .. h=7
  const rankIdx = Number(match[2]) - 1; // 1=0 .. 8=7

  const col = orientation === 'white' ? fileIdx : 7 - fileIdx;
  const row = orientation === 'white' ? 7 - rankIdx : rankIdx;

  return {
    square: `${match[1]}${match[2]}`,
    col,
    row,
  };
}
