import { describe, expect, it } from 'vitest';
import type { RawPositionEval } from '../types/chess';
import { buildNumberedArrows, extractTopMovesForPosition } from './topMoves';

describe('topMoves utilities', () => {
  it('extracts up to 3 top moves with SAN and White-perspective scores', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const evalPos: RawPositionEval = {
      fen: startFen,
      bestMoveUci: 'e2e4',
      bestScoreCp: 32,
      mateIn: null,
      pvUci: ['e2e4'],
      lines: [
        { moveUci: 'e2e4', scoreCp: 32, mateIn: null, pvUci: ['e2e4'] },
        { moveUci: 'd2d4', scoreCp: 24, mateIn: null, pvUci: ['d2d4'] },
        { moveUci: 'g1f3', scoreCp: 18, mateIn: null, pvUci: ['g1f3'] },
      ],
      isCheckmate: false,
      isStalemate: false,
    };

    const res = extractTopMovesForPosition(startFen, evalPos);
    expect(res.legalMoveCount).toBe(20);
    expect(res.choices.map((c) => ({ rank: c.rank, san: c.san, score: c.scoreLabel }))).toEqual([
      { rank: 1, san: 'e4', score: '+0.3' },
      { rank: 2, san: 'd4', score: '+0.2' },
      { rank: 3, san: 'Nf3', score: '+0.2' },
    ]);
  });

  it('respects positions with fewer than 3 legal moves (0, 1, or 2 legal moves)', () => {
    // 2 legal moves: Black King a8, White King c6 -> only Kb8 and Ka7 are legal
    const twoLegalFen = 'k7/8/2K5/8/8/8/8/8 b - - 0 1';
    const evalTwo: RawPositionEval = {
      fen: twoLegalFen,
      bestMoveUci: 'a8b8',
      bestScoreCp: -300,
      mateIn: null,
      pvUci: ['a8b8'],
      lines: [
        { moveUci: 'a8b8', scoreCp: -300, mateIn: null, pvUci: ['a8b8'] },
        { moveUci: 'a8a7', scoreCp: -420, mateIn: null, pvUci: ['a8a7'] },
        { moveUci: 'a8b7', scoreCp: -900, mateIn: null, pvUci: ['a8b7'] }, // illegal in this FEN
      ],
      isCheckmate: false,
      isStalemate: false,
    };
    const resTwo = extractTopMovesForPosition(twoLegalFen, evalTwo);
    expect(resTwo.legalMoveCount).toBe(2);
    expect(resTwo.choices).toHaveLength(2);
    expect(resTwo.choices.map((c) => c.san)).toEqual(['Kb8', 'Ka7']);

    // Checkmate -> 0 legal moves -> 0 choices
    const mateFen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    const resMate = extractTopMovesForPosition(mateFen, {
      fen: mateFen,
      bestMoveUci: '',
      bestScoreCp: -1000,
      mateIn: 0,
      pvUci: [],
      lines: [],
      isCheckmate: true,
      isStalemate: false,
    });
    expect(resMate.legalMoveCount).toBe(0);
    expect(resMate.choices).toEqual([]);
  });

  it('builds distinct numbered arrow coordinates in both white and flipped black orientations', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const { choices } = extractTopMovesForPosition(startFen, {
      fen: startFen,
      bestMoveUci: 'e2e4',
      bestScoreCp: 30,
      mateIn: null,
      pvUci: ['e2e4'],
      lines: [
        { moveUci: 'e2e4', scoreCp: 30, mateIn: null, pvUci: ['e2e4'] },
        { moveUci: 'd2d4', scoreCp: 20, mateIn: null, pvUci: ['d2d4'] },
        { moveUci: 'g1f3', scoreCp: 15, mateIn: null, pvUci: ['g1f3'] }, // Knight L-bend arrow
      ],
      isCheckmate: false,
      isStalemate: false,
    });

    const whiteArrows = buildNumberedArrows(choices, 'white');
    const blackArrows = buildNumberedArrows(choices, 'black');

    expect(whiteArrows).toHaveLength(3);
    expect(whiteArrows[0].badgeX).toBeCloseTo(450, 0); // e file in white view = col 4 -> x 450
    expect(blackArrows[0].badgeX).toBeCloseTo(350, 0); // e file in black view = col 3 -> x 350
    expect(whiteArrows[2].pathD).toContain('L'); // Knight L-bend has 2 line segments
  });
});
