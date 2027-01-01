import { describe, expect, it } from 'vitest';
import {
  formatTimeControl,
  isArchiveMonthEnded,
  normalizeRawGame,
  resolveDisplayUsername,
} from './chessComNormalize';
import { filterAndSortGames } from './gameFilters';

describe('chessComNormalize and gameFilters', () => {
  it('detects month end accurately across year boundary', () => {
    expect(isArchiveMonthEnded(2026, 12, Date.UTC(2026, 11, 31, 23, 59, 59))).toBe(false);
    expect(isArchiveMonthEnded(2026, 12, Date.UTC(2027, 0, 1, 0, 0, 0))).toBe(true);
    expect(isArchiveMonthEnded(2026, 11, Date.UTC(2026, 11, 1, 0, 0, 0))).toBe(true);
  });

  it('excludes non-standard chess variants', () => {
    const variantGame = normalizeRawGame(
      {
        url: 'https://www.chess.com/game/live/99',
        pgn: '1. e4 e5',
        time_control: '180+2',
        end_time: 1000,
        rated: true,
        time_class: 'blitz',
        rules: 'chess960',
        white: { username: 'Alice', rating: 1500, result: 'win' },
        black: { username: 'Bob', rating: 1500, result: 'resigned' },
      },
      'https://api.chess.com/pub/player/alice/games/2026/12',
      'alice',
    );
    expect(variantGame).toBeNull();
  });

  it('formats time controls cleanly', () => {
    expect(formatTimeControl('180+2', 'blitz')).toBe('3+2');
    expect(formatTimeControl('600', 'rapid')).toBe('10 min');
    expect(formatTimeControl('1/259200', 'daily')).toBe('3 days');
  });

  it('sorts newest first and filters by timeClass and result', () => {
    const archive = 'https://api.chess.com/pub/player/alice/games/2026/12';
    const g1 = normalizeRawGame(
      {
        url: 'https://www.chess.com/game/live/1',
        pgn: '1. e4 e5',
        time_control: '180',
        end_time: 100,
        rated: true,
        time_class: 'blitz',
        rules: 'chess',
        white: { username: 'Alice', rating: 1500, result: 'win' },
        black: { username: 'Bob', rating: 1480, result: 'checkmated' },
      },
      archive,
      'alice',
    )!;
    const g2 = normalizeRawGame(
      {
        url: 'https://www.chess.com/game/live/2',
        pgn: '1. d4 d5',
        time_control: '600',
        end_time: 300,
        rated: true,
        time_class: 'rapid',
        rules: 'chess',
        white: { username: 'Charlie', rating: 1620, result: 'win' },
        black: { username: 'Alice', rating: 1600, result: 'resigned' },
      },
      archive,
      'alice',
    )!;

    const allSorted = filterAndSortGames([g1, g2], { timeClass: 'all', result: 'all' });
    expect(allSorted.map((g) => g.id)).toEqual([g2.id, g1.id]);

    const rapidWins = filterAndSortGames([g1, g2], { timeClass: 'rapid', result: 'win' });
    expect(rapidWins).toHaveLength(0);

    const blitzWins = filterAndSortGames([g1, g2], { timeClass: 'blitz', result: 'win' });
    expect(blitzWins.map((g) => g.id)).toEqual([g1.id]);
  });

  it('resolves display username as Chess.com shows it or falls back to input when profile URL is absent', () => {
    expect(
      resolveDisplayUsername('RAZKKKK', {
        username: 'razkkkk',
        url: 'https://www.chess.com/member/Razkkkk',
      }),
    ).toBe('Razkkkk');

    expect(
      resolveDisplayUsername('ALICE', {
        username: 'alice',
        url: 'https://www.chess.com/member/alice',
      }),
    ).toBe('alice');

    expect(resolveDisplayUsername('Razkkkk', { username: 'razkkkk' })).toBe('Razkkkk');

    expect(
      resolveDisplayUsername('razkkkk', { username: 'razkkkk' }, undefined, 'Razkkkk'),
    ).toBe('Razkkkk');
  });
});
