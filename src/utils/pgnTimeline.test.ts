import { describe, expect, it } from 'vitest';
import { parseGameTimeline } from './pgnTimeline';

describe('parseGameTimeline', () => {
  it('parses Chess.com PGN with clock annotations, castling, check, and checkmate', () => {
    const pgn = `[Event "Live Chess"]
[White "alice"]
[Black "bob"]
[Result "1-0"]

1. e4 {[%clk 0:09:59.5]} e5 {[%clk 0:09:58.2]} 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;

    const result = parseGameTimeline(pgn);
    expect(result.error).toBeUndefined();
    expect(result.plies).toHaveLength(7);
    expect(result.plies[0]).toMatchObject({
      plyIndex: 0,
      moveNumber: 1,
      color: 'w',
      san: 'e4',
      uci: 'e2e4',
      piece: 'p',
      legalMoveCountBefore: 20,
    });
    expect(result.plies[6]).toMatchObject({
      plyIndex: 6,
      san: 'Qxf7#',
      isCapture: true,
      isCheck: true,
      isCheckmate: true,
      isStalemate: false,
      kingInCheckSquare: 'e8',
    });
  });

  it('tracks promotions, en passant, castling, and forced single-legal-move replies', () => {
    const pgn = `[Event "Test"]
1. e4 d5 2. e5 f5 3. exf6 Nxf6 4. Nf3 Nc6 5. Bb5 Bd7 6. O-O a6 7. Ba4 b5 8. Bb3 1-0`;
    const timeline = parseGameTimeline(pgn);
    expect(timeline.plies[4]).toMatchObject({
      san: 'exf6',
      isCapture: true,
      isEnPassant: true,
    });
    expect(timeline.plies[10]).toMatchObject({
      san: 'O-O',
      isKingsideCastle: true,
    });

    // White Qa6, Kc6; Black Ka8: Black has 1 legal move Kb8
    const forced2 = `[SetUp "1"]
[FEN "k7/4P3/Q1K5/8/8/8/8/8 b - - 0 1"]

1... Kb8 2. e8=Q#`;
    const parsedForced = parseGameTimeline(forced2);
    expect(parsedForced.plies[0].san).toBe('Kb8');
    expect(parsedForced.plies[0].legalMoveCountBefore).toBe(1);
    expect(parsedForced.plies[1]).toMatchObject({
      isPromotion: true,
      promotion: 'q',
      isCheckmate: true,
    });
  });

  it('detects stalemate without error', () => {
    const stalematePgn = `[SetUp "1"]
[FEN "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"]

1. Qg7#`;
    const notStale = parseGameTimeline(stalematePgn);
    expect(notStale.plies[0].isCheckmate).toBe(true);

    const actualStalemate = `[SetUp "1"]
[FEN "7k/8/6K1/8/8/8/8/5Q2 w - - 0 1"]

1. Qf7`;
    const parsedStalemate = parseGameTimeline(actualStalemate);
    expect(parsedStalemate.plies[0].isStalemate).toBe(true);
    expect(parsedStalemate.plies[0].isCheckmate).toBe(false);
  });

  it('returns clear error for empty or malformed PGN', () => {
    expect(parseGameTimeline('').error).toContain('does not contain');
    expect(parseGameTimeline('1. Zx99 invalidmove').error).toContain('Could not parse PGN');
  });
});
