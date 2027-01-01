import openingsBookJson from '../data/openingsBook.json';

const OPENING_MAP = openingsBookJson as Record<string, string>;

/**
 * Normalizes a full FEN to its 4-field EPD position key
 * (piece placement, active color, castling availability, en passant square)
 * matching positions derived from the CC0 lichess-org/chess-openings dataset.
 */
export function fenToOpeningKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

export function lookupOpeningName(fen: string): string | undefined {
  return OPENING_MAP[fenToOpeningKey(fen)];
}

export function isOpeningBookPosition(fen: string): boolean {
  return Object.prototype.hasOwnProperty.call(OPENING_MAP, fenToOpeningKey(fen));
}
