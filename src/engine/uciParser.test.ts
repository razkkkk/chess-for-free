import { describe, expect, it } from 'vitest';
import {
  clampEvalCp,
  formatEvalLabel,
  formatLineEvalLabel,
  normalizeEngineScore,
  parseBestMoveLine,
  parseUciInfoLine,
  toWhitePerspective,
} from './uciParser';

describe('uciParser', () => {
  it('caps centipawns at plus or minus 1000 and treats forced mate as the cap', () => {
    expect(clampEvalCp(2450)).toBe(1000);
    expect(clampEvalCp(-1900)).toBe(-1000);
    expect(clampEvalCp(134.6)).toBe(135);

    expect(normalizeEngineScore('mate', 4)).toEqual({ scoreCp: 1000, mateIn: 4 });
    expect(normalizeEngineScore('mate', -2)).toEqual({ scoreCp: -1000, mateIn: -2 });
    expect(normalizeEngineScore('mate', 0)).toEqual({ scoreCp: -1000, mateIn: 0 });
  });

  it('parses UCI info lines (including multipv) and bestmove lines cleanly', () => {
    const line =
      'info depth 14 seldepth 20 multipv 1 score cp 48 nodes 12345 pv e2e4 e7e5 g1f3';
    expect(parseUciInfoLine(line)).toEqual({
      depth: 14,
      multipv: 1,
      scoreType: 'cp',
      scoreValue: 48,
      bound: 'exact',
      pv: ['e2e4', 'e7e5', 'g1f3'],
    });

    const line2 =
      'info depth 14 seldepth 19 multipv 2 score cp -110 nodes 12345 pv d2d4 e7e5';
    expect(parseUciInfoLine(line2)).toEqual({
      depth: 14,
      multipv: 2,
      scoreType: 'cp',
      scoreValue: -110,
      bound: 'exact',
      pv: ['d2d4', 'e7e5'],
    });

    const boundLine = 'info depth 14 score cp 120 lowerbound pv d2d4';
    expect(parseUciInfoLine(boundLine)?.bound).toBe('lowerbound');
    expect(parseUciInfoLine(boundLine)?.multipv).toBe(1);

    expect(parseBestMoveLine('bestmove e2e4 ponder e7e5')).toEqual({
      bestMove: 'e2e4',
      ponder: 'e7e5',
    });
    expect(parseBestMoveLine('bestmove (none)')).toEqual({
      bestMove: '',
      ponder: undefined,
    });
  });

  it('converts black-to-move scores to White perspective and formats eval labels', () => {
    const blackToMoveWinningForBlack = {
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2',
      bestMoveUci: 'g8f6',
      bestScoreCp: 180,
      mateIn: null,
      pvUci: ['g8f6'],
      isCheckmate: false,
      isStalemate: false,
    };
    expect(toWhitePerspective(blackToMoveWinningForBlack)).toEqual({
      whiteCp: -180,
      whiteMateIn: null,
      sideToMove: 'b',
    });
    expect(formatEvalLabel(blackToMoveWinningForBlack)).toBe('-1.8');

    expect(
      formatEvalLabel({
        fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',
        bestMoveUci: '',
        bestScoreCp: -1000,
        mateIn: 0,
        pvUci: [],
        isCheckmate: true,
        isStalemate: false,
      }),
    ).toBe('1-0');

    expect(
      formatEvalLabel({
        fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',
        bestMoveUci: 'f7g7',
        bestScoreCp: 1000,
        mateIn: 1,
        pvUci: ['f7g7'],
        isCheckmate: false,
        isStalemate: false,
      }),
    ).toBe('M1');

    expect(
      formatLineEvalLabel('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', {
        scoreCp: 32,
        mateIn: null,
      }),
    ).toBe('+0.3');

    expect(
      formatLineEvalLabel('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2', {
        scoreCp: 180,
        mateIn: null,
      }),
    ).toBe('-1.8');

    expect(
      formatLineEvalLabel('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2', {
        scoreCp: 1000,
        mateIn: 3,
      }),
    ).toBe('-M3');
  });
});
