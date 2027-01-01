import { describe, expect, it } from 'vitest';
import { parseGameTimeline } from './pgnTimeline';
import { getMovedPieceDestinationSquare, getSquareOverlayCoords } from './boardBadge';

describe('boardBadge positioning helpers', () => {
  it('resolves all four corner squares accurately in white and flipped black orientations', () => {
    // White bottom: a8=(0,0) top-left, h8=(7,0) top-right, a1=(0,7) bottom-left, h1=(7,7) bottom-right
    expect(getSquareOverlayCoords('a8', 'white')).toEqual({ square: 'a8', col: 0, row: 0 });
    expect(getSquareOverlayCoords('h8', 'white')).toEqual({ square: 'h8', col: 7, row: 0 });
    expect(getSquareOverlayCoords('a1', 'white')).toEqual({ square: 'a1', col: 0, row: 7 });
    expect(getSquareOverlayCoords('h1', 'white')).toEqual({ square: 'h1', col: 7, row: 7 });

    // Flipped (Black bottom): h1=(0,0) top-left, a1=(7,0) top-right, h8=(0,7) bottom-left, a8=(7,7) bottom-right
    expect(getSquareOverlayCoords('h1', 'black')).toEqual({ square: 'h1', col: 0, row: 0 });
    expect(getSquareOverlayCoords('a1', 'black')).toEqual({ square: 'a1', col: 7, row: 0 });
    expect(getSquareOverlayCoords('h8', 'black')).toEqual({ square: 'h8', col: 0, row: 7 });
    expect(getSquareOverlayCoords('a8', 'black')).toEqual({ square: 'a8', col: 7, row: 7 });
  });

  it('places castling badge on the King destination square in both normal and flipped orientations', () => {
    const timeline = parseGameTimeline(
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O d6 6. c3 Bd7 7. d4 Qe7 8. Re1 O-O-O',
    );
    const whiteCastle = timeline.plies.find((p) => p.san === 'O-O')!;
    const blackLongCastle = timeline.plies.find((p) => p.san === 'O-O-O')!;

    expect(getMovedPieceDestinationSquare(whiteCastle)).toBe('g1');
    expect(getMovedPieceDestinationSquare(blackLongCastle)).toBe('c8');

    expect(getSquareOverlayCoords(getMovedPieceDestinationSquare(whiteCastle), 'white')).toEqual({
      square: 'g1',
      col: 6,
      row: 7,
    });
    expect(getSquareOverlayCoords(getMovedPieceDestinationSquare(whiteCastle), 'black')).toEqual({
      square: 'g1',
      col: 1,
      row: 0,
    });

    expect(
      getSquareOverlayCoords(getMovedPieceDestinationSquare(blackLongCastle), 'white'),
    ).toEqual({
      square: 'c8',
      col: 2,
      row: 0,
    });
    expect(
      getSquareOverlayCoords(getMovedPieceDestinationSquare(blackLongCastle), 'black'),
    ).toEqual({
      square: 'c8',
      col: 5,
      row: 7,
    });
  });
});
