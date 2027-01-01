import { describe, expect, it } from 'vitest';
import type { ClassifiedGameAnalysis, GameSummary } from '../types/chess';
import { computeHomeStats } from './homeStats';

function makeGame(id: string, endTime: number): GameSummary {
  return {
    id,
    archiveUrl: 'https://api.chess.com/pub/player/alice/games/2026/12',
    url: id,
    pgn: '1. e4 e5 1-0',
    endTime,
    timeClass: 'blitz',
    timeControlRaw: '180',
    timeControlFormatted: '3 min',
    rated: true,
    rules: 'chess',
    white: { username: 'alice', rating: 1500, resultCode: 'win' },
    black: { username: 'bob', rating: 1500, resultCode: 'resigned' },
    searchedUsername: 'alice',
    playerColor: 'white',
    opponent: { username: 'bob', rating: 1500, resultCode: 'resigned' },
    playerRating: 1500,
    playerResult: 'win',
    resultDetail: 'Won by resignation',
  };
}

function makeClassified(
  gameId: string,
  endTime: number,
  playerBest: number,
  playerGenius: number,
  playerBlunder: number,
  opponentBlunder: number,
  playerAccuracy = 86,
): ClassifiedGameAnalysis {
  return {
    gameId,
    searchedUsername: 'alice',
    playerColor: 'white',
    endTime,
    engineVersion: 'stockfish-19.0.2-lite-single',
    depth: 14,
    cacheVersion: 2,
    rulesVersion: 2,
    accuracy: { white: playerAccuracy, black: 72 },
    playerAccuracy,
    plies: [],
    counts: {
      white: {
        Opening: 2,
        Forced: 0,
        Genius: playerGenius,
        Sharp: 0,
        Best: playerBest,
        'Missed chance': 0,
        Superb: 1,
        Good: 5,
        Inaccuracy: 1,
        Mistake: 0,
        Blunder: playerBlunder,
      },
      black: {
        Opening: 2,
        Forced: 0,
        Genius: 99, // opponent moves must NEVER enter player totals!
        Sharp: 99,
        Best: 99,
        'Missed chance': 0,
        Superb: 0,
        Good: 0,
        Inaccuracy: 0,
        Mistake: 0,
        Blunder: opponentBlunder,
      },
    },
    playerCounts: {
      Opening: 2,
      Forced: 0,
      Genius: playerGenius,
      Sharp: 0,
      Best: playerBest,
      'Missed chance': 0,
      Superb: 1,
      Good: 5,
      Inaccuracy: 1,
      Mistake: 0,
      Blunder: playerBlunder,
    },
    classifiedAt: endTime * 1000,
  };
}

describe('computeHomeStats', () => {
  it('sums only player moves, tracks streaks, badges, and since-last-week comparison', () => {
    const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
    const daySec = 86400;
    const nowSec = Math.floor(nowMs / 1000);

    // Games across today, yesterday, and 2 days ago -> 3 day play streak!
    const gToday = makeGame('g1', nowSec - 3600);
    const gYest = makeGame('g2', nowSec - daySec - 100);
    const gTwoDays = makeGame('g3', nowSec - 2 * daySec - 100);
    const gLastWeek = makeGame('g4', nowSec - 9 * daySec);

    const c1 = makeClassified('g1', gToday.endTime, 8, 1, 0, 5);
    const c2 = makeClassified('g2', gYest.endTime, 6, 0, 0, 4);
    const c3 = makeClassified('g3', gTwoDays.endTime, 7, 0, 0, 2);
    const c4 = makeClassified('g4', gLastWeek.endTime, 2, 0, 2, 0);

    const stats = computeHomeStats(
      [gToday, gYest, gTwoDays, gLastWeek],
      [c1, c2, c3, c4],
      nowMs,
    );

    expect(stats.analyzedGameCount).toBe(4);
    // Only player moves counted (opponent's 99 Genius / 99 Best / 11 Blunders ignored!)
    expect(stats.playerCounts.Genius).toBe(1);
    expect(stats.playerCounts.Best).toBe(23);
    expect(stats.playerCounts.Blunder).toBe(2);

    expect(stats.playDayStreak).toBe(3);
    expect(stats.cleanGameStreak).toBe(3);

    expect(stats.weeklyComparison.comparisonBasis).toBe('prior_week');
    expect(stats.weeklyComparison.recentGames).toBe(3);
    expect(stats.weeklyComparison.priorGames).toBe(1);
    expect(stats.weeklyComparison.precisionDeltaPct).toBeGreaterThan(0);
    expect(stats.weeklyComparison.blundersDeltaPerGame).toBeLessThan(0);

    const earnedIds = stats.badges.filter((b) => b.earned).map((b) => b.id);
    expect(earnedIds).toContain('first-analysis');
    expect(earnedIds).toContain('genius-spotter');
    expect(earnedIds).toContain('clean-sheet');
    expect(earnedIds).toContain('streak-three');
  });
});
