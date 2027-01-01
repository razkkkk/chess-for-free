import { beforeEach, describe, expect, it } from 'vitest';
import type { ClassifiedGameAnalysis, GameSummary, RawGameAnalysis } from '../types/chess';
import {
  clearAllCachedData,
  getClassifiedAnalysis,
  getPreference,
  getRawAnalysis,
  getUserClassifiedAnalyses,
  getUserGames,
  resetDbConnectionForTests,
  saveClassifiedAnalysis,
  saveGames,
  saveRawAnalysis,
  setPreference,
} from './storage';

const sampleGame: GameSummary = {
  id: 'https://www.chess.com/game/live/idb-1',
  archiveUrl: 'https://api.chess.com/pub/player/alice/games/2026/12',
  url: 'https://www.chess.com/game/live/idb-1',
  pgn: '1. e4 e5 1-0',
  endTime: 1796000500,
  timeClass: 'blitz',
  timeControlRaw: '180+2',
  timeControlFormatted: '3+2',
  rated: true,
  rules: 'chess',
  white: { username: 'alice', rating: 1520, resultCode: 'win' },
  black: { username: 'bob', rating: 1510, resultCode: 'resigned' },
  searchedUsername: 'alice',
  playerColor: 'white',
  opponent: { username: 'bob', rating: 1510, resultCode: 'resigned' },
  playerRating: 1520,
  playerResult: 'win',
  resultDetail: 'Won by resignation',
};

describe('IndexedDB storage persistence', () => {
  beforeEach(async () => {
    resetDbConnectionForTests();
    await clearAllCachedData();
  });

  it('persists games, raw analyses, classified analyses, and preferences across DB reopen and clears cleanly', async () => {
    await saveGames([sampleGame]);

    const raw: RawGameAnalysis = {
      gameId: sampleGame.id,
      engineVersion: 'stockfish-19.0.2-lite-single',
      depth: 14,
      multiPv: 2,
      cacheVersion: 2,
      analyzedAt: 12345,
      positions: [
        {
          fen: 'start',
          bestMoveUci: 'e2e4',
          bestScoreCp: 25,
          mateIn: null,
          pvUci: ['e2e4'],
          secondBestMoveUci: 'd2d4',
          secondBestScoreCp: 20,
          secondMateIn: null,
          secondPvUci: ['d2d4'],
          lines: [
            { moveUci: 'e2e4', scoreCp: 25, mateIn: null, pvUci: ['e2e4'] },
            { moveUci: 'd2d4', scoreCp: 20, mateIn: null, pvUci: ['d2d4'] },
          ],
          isCheckmate: false,
          isStalemate: false,
        },
      ],
    };
    await saveRawAnalysis(raw);

    const classified: ClassifiedGameAnalysis = {
      gameId: sampleGame.id,
      searchedUsername: 'alice',
      playerColor: 'white',
      endTime: sampleGame.endTime,
      engineVersion: 'stockfish-19.0.2-lite-single',
      depth: 14,
      cacheVersion: 2,
      rulesVersion: 2,
      accuracy: { white: 99.5, black: 82.0 },
      playerAccuracy: 99.5,
      plies: [],
      counts: {
        white: {
          Opening: 0,
          Forced: 0,
          Genius: 0,
          Sharp: 0,
          Best: 1,
          'Missed chance': 0,
          Superb: 0,
          Good: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 0,
        },
        black: {
          Opening: 0,
          Forced: 0,
          Genius: 0,
          Sharp: 0,
          Best: 0,
          'Missed chance': 0,
          Superb: 0,
          Good: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 0,
        },
      },
      playerCounts: {
        Opening: 0,
        Forced: 0,
        Genius: 0,
        Sharp: 0,
        Best: 1,
        'Missed chance': 0,
        Superb: 0,
        Good: 0,
        Inaccuracy: 0,
        Mistake: 0,
        Blunder: 0,
      },
      classifiedAt: 12346,
    };
    await saveClassifiedAnalysis(classified);
    await setPreference('jokesEnabled', false);

    // Simulate reload by dropping the cached IDB connection
    resetDbConnectionForTests();

    const loadedGames = await getUserGames('alice');
    expect(loadedGames).toHaveLength(1);
    expect(loadedGames[0].id).toBe(sampleGame.id);

    const loadedRaw = await getRawAnalysis(sampleGame.id);
    expect(loadedRaw?.engineVersion).toBe('stockfish-19.0.2-lite-single');
    expect(loadedRaw?.depth).toBe(14);
    expect(loadedRaw?.multiPv).toBe(2);
    expect(loadedRaw?.cacheVersion).toBe(2);
    expect(loadedRaw?.positions[0]?.lines?.[1]).toMatchObject({
      moveUci: 'd2d4',
      scoreCp: 20,
    });

    const loadedCls = await getClassifiedAnalysis(sampleGame.id);
    expect(loadedCls?.rulesVersion).toBe(2);
    expect(loadedCls?.accuracy.white).toBe(99.5);

    const userClsList = await getUserClassifiedAnalyses('alice');
    expect(userClsList).toHaveLength(1);

    expect(await getPreference<boolean>('jokesEnabled')).toBe(false);

    await clearAllCachedData();
    expect(await getUserGames('alice')).toHaveLength(0);
    expect(await getRawAnalysis(sampleGame.id)).toBeUndefined();
    expect(await getUserClassifiedAnalyses('alice')).toHaveLength(0);
  });
});
