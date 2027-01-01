import { Chess } from 'chess.js';
import type { GameSummary } from '../types/chess';

const DRAW_RESULT_CODES = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

export type ResolvedOutcomeKind = 'white-win' | 'black-win' | 'draw';

export interface ResolvedGameResult {
  kind: ResolvedOutcomeKind;
  winnerColor: 'w' | 'b' | null;
  loserColor: 'w' | 'b' | null;
  winnerUsername: string | null;
  loserUsername: string | null;
  reasonCode: string;
  headline: string;
}

export function formatDrawReasonPhrase(codeA: string, codeB: string): string {
  const c1 = codeA.toLowerCase();
  const c2 = codeB.toLowerCase();
  if (c1 === 'stalemate' || c2 === 'stalemate') return 'Draw by stalemate';
  if (c1 === 'repetition' || c2 === 'repetition') return 'Draw by repetition';
  if (c1 === 'insufficient' || c2 === 'insufficient') return 'Draw by insufficient material';
  if (c1 === 'timevsinsufficient' || c2 === 'timevsinsufficient') {
    return 'Draw by timeout vs insufficient material';
  }
  if (c1 === '50move' || c2 === '50move') return 'Draw by 50-move rule';
  if (c1 === 'agreed' || c2 === 'agreed') return 'Draw by agreement';
  return 'Draw';
}

export function describePlayerResultFromCodes(
  whiteResultCode: string,
  blackResultCode: string,
  playerColor: 'white' | 'black',
): string {
  const wCode = (whiteResultCode || '').toLowerCase();
  const bCode = (blackResultCode || '').toLowerCase();

  if (wCode === 'win' || bCode === 'win') {
    const winnerIsWhite = wCode === 'win';
    const loserCode = winnerIsWhite ? bCode : wCode;
    const playerWon =
      (playerColor === 'white' && winnerIsWhite) || (playerColor === 'black' && !winnerIsWhite);

    if (playerWon) {
      if (loserCode === 'checkmated') return 'Won by checkmate';
      if (loserCode === 'resigned') return 'Won by resignation';
      if (loserCode === 'timeout') return 'Won on time';
      if (loserCode === 'abandoned') return 'Won (abandoned)';
      return 'Won';
    }

    if (loserCode === 'checkmated') return 'Lost by checkmate';
    if (loserCode === 'resigned') return 'Lost by resignation';
    if (loserCode === 'timeout') return 'Lost on time';
    if (loserCode === 'abandoned') return 'Lost (abandoned)';
    return 'Lost';
  }

  return formatDrawReasonPhrase(wCode, bCode);
}

export function resolveGameResult(
  game: Pick<GameSummary, 'white' | 'black' | 'playerResult' | 'resultDetail'>,
): ResolvedGameResult {
  const wCode = (game.white.resultCode || '').toLowerCase();
  const bCode = (game.black.resultCode || '').toLowerCase();

  if (wCode === 'win' || bCode === 'win') {
    const whiteWon = wCode === 'win';
    const winnerSide = whiteWon ? game.white : game.black;
    const loserSide = whiteWon ? game.black : game.white;
    const loserCode = (loserSide.resultCode || '').toLowerCase();

    let suffix = '';
    if (loserCode === 'checkmated') suffix = ' by checkmate';
    else if (loserCode === 'resigned') suffix = ' by resignation';
    else if (loserCode === 'timeout') suffix = ' on time';
    else if (loserCode === 'abandoned') suffix = ' (opponent abandoned)';

    return {
      kind: whiteWon ? 'white-win' : 'black-win',
      winnerColor: whiteWon ? 'w' : 'b',
      loserColor: whiteWon ? 'b' : 'w',
      winnerUsername: winnerSide.username,
      loserUsername: loserSide.username,
      reasonCode: loserCode || 'win',
      headline: `${winnerSide.username} won${suffix}`,
    };
  }

  if (DRAW_RESULT_CODES.has(wCode) || DRAW_RESULT_CODES.has(bCode) || game.playerResult === 'draw') {
    const reasonCode = DRAW_RESULT_CODES.has(wCode)
      ? wCode
      : DRAW_RESULT_CODES.has(bCode)
        ? bCode
        : 'agreed';
    return {
      kind: 'draw',
      winnerColor: null,
      loserColor: null,
      winnerUsername: null,
      loserUsername: null,
      reasonCode,
      headline: formatDrawReasonPhrase(wCode, bCode),
    };
  }

  return {
    kind: 'draw',
    winnerColor: null,
    loserColor: null,
    winnerUsername: null,
    loserUsername: null,
    reasonCode: wCode || bCode || 'draw',
    headline: game.resultDetail || 'Game finished',
  };
}

export function findKingSquares(fen: string): {
  whiteKingSquare: string | null;
  blackKingSquare: string | null;
} {
  try {
    const chess = new Chess(fen);
    const whiteKings = chess.findPiece({ type: 'k', color: 'w' });
    const blackKings = chess.findPiece({ type: 'k', color: 'b' });
    return {
      whiteKingSquare: whiteKings[0] ?? null,
      blackKingSquare: blackKings[0] ?? null,
    };
  } catch {
    return {
      whiteKingSquare: null,
      blackKingSquare: null,
    };
  }
}
