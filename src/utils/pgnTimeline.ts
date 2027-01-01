import { Chess, DEFAULT_POSITION } from 'chess.js';
import type { ParsedGameTimeline, TimelinePly } from '../types/chess';

export function parseGameTimeline(pgn: string): ParsedGameTimeline {
  if (!pgn || !pgn.trim()) {
    return {
      initialFen: DEFAULT_POSITION,
      plies: [],
      headers: {},
      error: 'This game does not contain a PGN move record.',
    };
  }

  const reader = new Chess();
  try {
    reader.loadPgn(pgn);
  } catch (err) {
    return {
      initialFen: DEFAULT_POSITION,
      plies: [],
      headers: {},
      error: err instanceof Error ? `Could not parse PGN: ${err.message}` : 'Could not parse PGN.',
    };
  }

  const headers = reader.getHeaders();
  const verboseMoves = reader.history({ verbose: true });
  const initialFen = verboseMoves.length > 0 ? verboseMoves[0].before : DEFAULT_POSITION;

  const replayer = new Chess(initialFen);
  const plies: TimelinePly[] = [];

  for (let i = 0; i < verboseMoves.length; i++) {
    const move = verboseMoves[i];
    const beforeFen = replayer.fen();
    const legalMoveCountBefore = replayer.moves().length;

    const played = replayer.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    });

    const afterFen = replayer.fen();
    const isCheck = replayer.isCheck();
    const isCheckmate = replayer.isCheckmate();
    const isStalemate = replayer.isStalemate();
    let kingInCheckSquare: string | undefined;
    if (isCheck) {
      const checkedSide = replayer.turn();
      const kingSquares = replayer.findPiece({ type: 'k', color: checkedSide });
      kingInCheckSquare = kingSquares[0];
    }

    plies.push({
      plyIndex: i,
      moveNumber: Math.floor(i / 2) + 1,
      color: played.color,
      san: played.san,
      uci: played.lan,
      from: played.from,
      to: played.to,
      piece: played.piece,
      captured: played.captured,
      promotion: played.promotion,
      isCapture: played.isCapture() || played.isEnPassant(),
      isEnPassant: played.isEnPassant(),
      isKingsideCastle: played.isKingsideCastle(),
      isQueensideCastle: played.isQueensideCastle(),
      isPromotion: played.isPromotion(),
      isCheck,
      isCheckmate,
      isStalemate,
      legalMoveCountBefore,
      beforeFen,
      afterFen,
      kingInCheckSquare,
    });
  }

  return {
    initialFen,
    plies,
    headers,
  };
}
