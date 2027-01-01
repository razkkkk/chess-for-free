import { describe, expect, it } from 'vitest';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { fenToOpeningKey, isOpeningBookPosition, lookupOpeningName } from './openingBook';

describe('openingBook (CC0 lichess-org/chess-openings)', () => {
  it('recognizes standard mainlines and intermediate book positions while excluding non-book sidesteps', () => {
    const ruy = parseGameTimeline('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
    expect(isOpeningBookPosition(ruy.plies[0].afterFen)).toBe(true);
    expect(isOpeningBookPosition(ruy.plies[4].afterFen)).toBe(true);
    expect(lookupOpeningName(ruy.plies[5].afterFen)).toMatch(/Ruy Lopez/i);

    const catalanPrefix = parseGameTimeline('1. d4 Nf6 2. c4 e6');
    expect(isOpeningBookPosition(catalanPrefix.plies[3].afterFen)).toBe(true);

    const oddQueenBlunder = parseGameTimeline('1. e4 e5 2. Qh5 g6 3. Qxe5+');
    expect(isOpeningBookPosition(oddQueenBlunder.plies[4].afterFen)).toBe(false);
    expect(lookupOpeningName(oddQueenBlunder.plies[4].afterFen)).toBeUndefined();

    expect(fenToOpeningKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1')).toBe(
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3',
    );
  });
});
