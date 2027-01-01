import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import type { GameSummary, RawGameAnalysis } from '../types/chess';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { getOrReclassifyGameAnalysis } from './analysisService';
import {
  clearAllCachedData,
  getClassifiedAnalysis,
  resetDbConnectionForTests,
  saveClassifiedAnalysis,
  saveRawAnalysis,
} from './storage';

const midFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 6';

const sampleGame: GameSummary = {
  id: 'https://www.chess.com/game/live/reclass-1',
  archiveUrl: 'https://api.chess.com/pub/player/alice/games/2026/12',
  url: 'https://www.chess.com/game/live/reclass-1',
  pgn: `[SetUp "1"]\n[FEN "${midFen}"]\n\n6. Bg5 h6 1-0`,
  endTime: 1796000000,
  timeClass: 'blitz',
  timeControlRaw: '180+2',
  timeControlFormatted: '3+2',
  rated: true,
  rules: 'chess',
  white: { username: 'alice', rating: 1550, resultCode: 'win' },
  black: { username: 'bob', rating: 1540, resultCode: 'resigned' },
  searchedUsername: 'alice',
  playerColor: 'white',
  opponent: { username: 'bob', rating: 1540, resultCode: 'resigned' },
  playerRating: 1550,
  playerResult: 'win',
  resultDetail: 'Won by resignation',
};

describe('analysisService reclassification and cacheVersion checks', () => {
  beforeEach(async () => {
    resetDbConnectionForTests();
    await clearAllCachedData();
  });

  it('reclassifies from cached MultiPV-2 raw engine scores when rulesVersion changes without running Stockfish', async () => {
    const timeline = parseGameTimeline(sampleGame.pgn);
    const raw: RawGameAnalysis = {
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: APP_CONFIG.analysis.multiPv,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [
        {
          fen: timeline.initialFen,
          bestMoveUci: 'c1g5',
          bestScoreCp: 20,
          mateIn: null,
          pvUci: ['c1g5'],
          secondBestMoveUci: 'h2h3',
          secondBestScoreCp: 0,
          secondMateIn: null,
          secondPvUci: ['h2h3'],
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[0].afterFen,
          bestMoveUci: 'd7d6',
          bestScoreCp: -20,
          mateIn: null,
          pvUci: ['d7d6'],
          secondBestMoveUci: 'a7a6',
          secondBestScoreCp: -30,
          secondMateIn: null,
          secondPvUci: ['a7a6'],
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[1].afterFen,
          bestMoveUci: 'g5h4',
          bestScoreCp: 260, // Black h6 lost ~240 -> Blunder
          mateIn: null,
          pvUci: ['g5h4'],
          secondBestMoveUci: 'g5f6',
          secondBestScoreCp: 100,
          secondMateIn: null,
          secondPvUci: ['g5f6'],
          isCheckmate: false,
          isStalemate: false,
        },
      ],
    };

    await saveRawAnalysis(raw);
    // Simulate stale classified record from an older rulesVersion (0)
    await saveClassifiedAnalysis({
      gameId: sampleGame.id,
      searchedUsername: 'alice',
      playerColor: 'white',
      endTime: sampleGame.endTime,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      rulesVersion: 0,
      accuracy: { white: 0, black: 0 },
      playerAccuracy: 0,
      plies: [],
      counts: {
        white: {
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
        Best: 0,
        'Missed chance': 0,
        Superb: 0,
        Good: 0,
        Inaccuracy: 0,
        Mistake: 0,
        Blunder: 0,
      },
      classifiedAt: 500,
    });

    const workerMock = vi.fn();
    vi.stubGlobal('Worker', workerMock);
    const updated = await getOrReclassifyGameAnalysis(sampleGame, timeline);

    expect(workerMock).not.toHaveBeenCalled();
    expect(updated).not.toBeNull();
    expect(updated?.rulesVersion).toBe(APP_CONFIG.analysis.rulesVersion);
    expect(updated?.depth).toBe(14);
    expect(updated?.plies[0].label).toBe('Best');
    expect(updated?.plies[1].label).toBe('Blunder');

    const persisted = await getClassifiedAnalysis(sampleGame.id);
    expect(persisted?.rulesVersion).toBe(APP_CONFIG.analysis.rulesVersion);
    expect(persisted?.plies).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('rejects old cacheVersion 2 / MultiPV-2 raw records so MultiPV 3 re-analysis runs', async () => {
    const timeline = parseGameTimeline(sampleGame.pgn);
    await saveRawAnalysis({
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: 2,
      cacheVersion: 2,
      analyzedAt: 500,
      positions: [
        {
          fen: timeline.initialFen,
          bestMoveUci: 'c1g5',
          bestScoreCp: 20,
          mateIn: null,
          pvUci: ['c1g5'],
          secondBestMoveUci: 'h2h3',
          secondBestScoreCp: 0,
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[0].afterFen,
          bestMoveUci: 'd7d6',
          bestScoreCp: -20,
          mateIn: null,
          pvUci: ['d7d6'],
          secondBestMoveUci: 'a7a6',
          secondBestScoreCp: -30,
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[1].afterFen,
          bestMoveUci: 'g5h4',
          bestScoreCp: 20,
          mateIn: null,
          pvUci: ['g5h4'],
          secondBestMoveUci: 'g5f6',
          secondBestScoreCp: 0,
          isCheckmate: false,
          isStalemate: false,
        },
      ],
    });

    const resolved = await getOrReclassifyGameAnalysis(sampleGame, timeline);
    expect(resolved).toBeNull();
  });

  it('keeps cached MultiPV 3 games valid when some positions returned fewer than 3 lines', async () => {
    const timeline = parseGameTimeline(sampleGame.pgn);
    await saveRawAnalysis({
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: APP_CONFIG.analysis.multiPv,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [
        {
          fen: timeline.initialFen,
          bestMoveUci: 'c1g5',
          bestScoreCp: 35,
          mateIn: null,
          pvUci: ['c1g5'],
          lines: [{ moveUci: 'c1g5', scoreCp: 35, mateIn: null, pvUci: ['c1g5'] }],
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[0].afterFen,
          bestMoveUci: 'd7d6',
          bestScoreCp: -35,
          mateIn: null,
          pvUci: ['d7d6'],
          lines: [{ moveUci: 'd7d6', scoreCp: -35, mateIn: null, pvUci: ['d7d6'] }],
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[1].afterFen,
          bestMoveUci: 'g5h4',
          bestScoreCp: 45,
          mateIn: null,
          pvUci: ['g5h4'],
          lines: [{ moveUci: 'g5h4', scoreCp: 45, mateIn: null, pvUci: ['g5h4'] }],
          isCheckmate: false,
          isStalemate: false,
        },
      ],
    });

    const workerMock = vi.fn();
    vi.stubGlobal('Worker', workerMock);
    const resolved = await getOrReclassifyGameAnalysis(sampleGame, timeline);
    expect(workerMock).not.toHaveBeenCalled();
    expect(resolved).not.toBeNull();
    expect(resolved?.plies[0].label).toBe('Best');
    expect(resolved?.plies[1].label).toBe('Superb');
    vi.unstubAllGlobals();
  });
});
