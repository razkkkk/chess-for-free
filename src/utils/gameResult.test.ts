import { describe, expect, it } from 'vitest';
import type { GameSummary } from '../types/chess';
import {
  describePlayerResultFromCodes,
  findKingSquares,
  resolveGameResult,
} from './gameResult';

function makeResultGame(
  whiteCode: string,
  blackCode: string,
  playerColor: 'white' | 'black' = 'white',
): Pick<GameSummary, 'white' | 'black' | 'playerResult' | 'resultDetail'> {
  const playerCode = playerColor === 'white' ? whiteCode : blackCode;
  const playerResult =
    playerCode === 'win'
      ? 'win'
      : ['agreed', 'stalemate', 'repetition', 'insufficient', '50move', 'timevsinsufficient'].includes(
            playerCode,
          )
        ? 'draw'
        : 'loss';

  return {
    white: { username: 'Razkkkk', rating: 1550, resultCode: whiteCode },
    black: { username: 'OpponentBot', rating: 1520, resultCode: blackCode },
    playerResult,
    resultDetail: '',
  };
}

describe('gameResult helpers', () => {
  it('formats Chess.com win/loss banners for checkmate, resignation, timeout, and abandonment', () => {
    expect(resolveGameResult(makeResultGame('win', 'checkmated'))).toMatchObject({
      kind: 'white-win',
      winnerColor: 'w',
      loserColor: 'b',
      headline: 'Razkkkk won by checkmate',
    });

    expect(resolveGameResult(makeResultGame('resigned', 'win'))).toMatchObject({
      kind: 'black-win',
      winnerColor: 'b',
      loserColor: 'w',
      headline: 'OpponentBot won by resignation',
    });

    expect(resolveGameResult(makeResultGame('win', 'timeout'))).toMatchObject({
      kind: 'white-win',
      winnerColor: 'w',
      loserColor: 'b',
      headline: 'Razkkkk won on time',
    });

    expect(resolveGameResult(makeResultGame('abandoned', 'win'))).toMatchObject({
      kind: 'black-win',
      headline: 'OpponentBot won (opponent abandoned)',
    });
  });

  it('formats all Chess.com draw reasons cleanly', () => {
    expect(resolveGameResult(makeResultGame('stalemate', 'stalemate'))).toMatchObject({
      kind: 'draw',
      winnerColor: null,
      loserColor: null,
      headline: 'Draw by stalemate',
    });
    expect(resolveGameResult(makeResultGame('repetition', 'repetition')).headline).toBe(
      'Draw by repetition',
    );
    expect(resolveGameResult(makeResultGame('insufficient', 'insufficient')).headline).toBe(
      'Draw by insufficient material',
    );
    expect(resolveGameResult(makeResultGame('timevsinsufficient', 'timevsinsufficient')).headline).toBe(
      'Draw by timeout vs insufficient material',
    );
    expect(resolveGameResult(makeResultGame('50move', '50move')).headline).toBe(
      'Draw by 50-move rule',
    );
    expect(resolveGameResult(makeResultGame('agreed', 'agreed')).headline).toBe(
      'Draw by agreement',
    );
  });

  it('computes player-perspective summary labels for Games list', () => {
    expect(describePlayerResultFromCodes('win', 'checkmated', 'white')).toBe('Won by checkmate');
    expect(describePlayerResultFromCodes('win', 'resigned', 'black')).toBe('Lost by resignation');
    expect(describePlayerResultFromCodes('timeout', 'win', 'white')).toBe('Lost on time');
    expect(describePlayerResultFromCodes('win', 'timeout', 'white')).toBe('Won on time');
    expect(describePlayerResultFromCodes('stalemate', 'stalemate', 'black')).toBe(
      'Draw by stalemate',
    );
  });

  it('locates both white and black king squares from FEN after castling and king moves', () => {
    // 1. e4 e5 2. Nf3 Nc6 3. Be2 Nf6 4. O-O Qe7 5. d3 d6 6. Nc3 Bd7 7. Bg5 O-O-O
    const castledFen = '2kr1b1r/pppbqppp/2np1n2/4p1B1/4P3/2NP1N2/PPP1BPPP/R2Q1RK1 w - - 4 8';
    expect(findKingSquares(castledFen)).toEqual({
      whiteKingSquare: 'g1',
      blackKingSquare: 'c8',
    });
  });
});
