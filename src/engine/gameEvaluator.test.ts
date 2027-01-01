import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RawPositionEval } from '../types/chess';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { AnalysisScheduler } from './analysisScheduler';
import {
  checkTerminalPosition,
  evaluateGamePositions,
  getAdaptiveAnalysisDepth,
} from './gameEvaluator';
import {
  AnalysisCancelledError,
  StockfishWorkerClient,
  type PositionEvaluator,
  type WorkerLike,
} from './stockfishWorker';

class FakeStockfishWorker implements WorkerLike {
  private handler: ((data: unknown) => void) | null = null;
  sentCommands: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  delayMs = 5;

  onMessage(handler: (data: unknown) => void): void {
    this.handler = handler;
  }

  postMessage(cmd: string): void {
    this.sentCommands.push(cmd);
    if (cmd === 'uci') {
      setTimeout(() => this.emit('uciok'), 1);
    } else if (cmd === 'isready') {
      setTimeout(() => this.emit('readyok'), 1);
    } else if (cmd.startsWith('go ')) {
      this.timer = setTimeout(() => {
        this.emit('info depth 14 multipv 1 score cp 25 pv e2e4 e7e5');
        this.emit('info depth 14 multipv 2 score cp -160 pv d2d4 d7d5');
        this.emit('info depth 14 multipv 3 score cp -210 pv g1f3 g8f6');
        this.emit('bestmove e2e4 ponder e7e5');
      }, this.delayMs);
    } else if (cmd === 'stop') {
      if (this.timer) clearTimeout(this.timer);
      this.emit('bestmove e2e4');
    }
  }

  private emit(line: string): void {
    this.handler?.(line);
  }

  terminate(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}

describe('StockfishWorkerClient, gameEvaluator, and AnalysisScheduler', () => {
  const originalInnerWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
  });

  it('chooses depth 10-12 on phones and 14 on desktop', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 375 });
    const phoneDepth = getAdaptiveAnalysisDepth();
    expect(phoneDepth).toBeGreaterThanOrEqual(10);
    expect(phoneDepth).toBeLessThanOrEqual(12);

    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 });
    expect(getAdaptiveAnalysisDepth()).toBe(14);
  });

  it('configures MultiPV 3 on init and captures top 3 engine lines', async () => {
    const fakeWorker = new FakeStockfishWorker();
    const client = new StockfishWorkerClient(() => fakeWorker);

    const pos = await client.evaluatePosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      14,
    );

    expect(fakeWorker.sentCommands).toContain('setoption name MultiPV value 3');
    expect(pos.bestMoveUci).toBe('e2e4');
    expect(pos.bestScoreCp).toBe(25);
    expect(pos.secondBestMoveUci).toBe('d2d4');
    expect(pos.secondBestScoreCp).toBe(-160);
    expect(pos.secondPvUci).toEqual(['d2d4', 'd7d5']);
    expect(pos.thirdBestMoveUci).toBe('g1f3');
    expect(pos.thirdBestScoreCp).toBe(-210);
    expect(pos.thirdPvUci).toEqual(['g1f3', 'g8f6']);
    expect(pos.lines).toHaveLength(3);
    expect(pos.lines?.[1]).toEqual({
      moveUci: 'd2d4',
      scoreCp: -160,
      mateIn: null,
      pvUci: ['d2d4', 'd7d5'],
    });
    expect(pos.lines?.[2]).toEqual({
      moveUci: 'g1f3',
      scoreCp: -210,
      mateIn: null,
      pvUci: ['g1f3', 'g8f6'],
    });
    client.dispose();
  });

  it('handles positions where MultiPV returns fewer than 3 lines or fewer than 3 legal moves exist', async () => {
    let scenario: 'single' | 'two-legal' | 'stale-depth' | 'empty-pv2' = 'single';
    let handler: ((data: unknown) => void) | null = null;
    const worker: WorkerLike = {
      onMessage(cb) {
        handler = cb;
      },
      postMessage(cmd) {
        if (cmd === 'uci') {
          setTimeout(() => handler?.('uciok'), 1);
        } else if (cmd === 'isready') {
          setTimeout(() => handler?.('readyok'), 1);
        } else if (cmd.startsWith('go ')) {
          setTimeout(() => {
            if (scenario === 'single') {
              handler?.('info depth 14 multipv 1 score cp -420 pv a8b8');
              handler?.('bestmove a8b8');
            } else if (scenario === 'two-legal') {
              handler?.('info depth 14 multipv 1 score cp -300 pv a8b8');
              handler?.('info depth 14 multipv 2 score cp -450 pv a8a7');
              handler?.('info depth 14 multipv 3 score cp -500 pv a8b7');
              handler?.('bestmove a8b8');
            } else if (scenario === 'stale-depth') {
              handler?.('info depth 3 multipv 1 score mate 2 pv f7g7');
              handler?.('info depth 3 multipv 2 score cp 100 pv f7f8');
              handler?.('info depth 14 multipv 1 score mate 1 pv f7g7');
              handler?.('bestmove f7g7');
            } else {
              handler?.('info depth 14 multipv 1 score cp 50 pv e2e4');
              handler?.('info depth 14 multipv 2 score cp 0');
              handler?.('bestmove e2e4');
            }
          }, 2);
        }
      },
      terminate() {},
    };

    const client = new StockfishWorkerClient(() => worker);

    const singleRes = await client.evaluatePosition('k7/8/Q1K5/8/8/8/8/8 b - - 0 1', 14);
    expect(singleRes.bestMoveUci).toBe('a8b8');
    expect(singleRes.bestScoreCp).toBe(-420);
    expect(singleRes.lines).toHaveLength(1);
    expect(singleRes.secondBestMoveUci).toBeUndefined();
    expect(singleRes.thirdBestMoveUci).toBeUndefined();

    scenario = 'two-legal';
    // Black King on a8, White King on c6 -> only a8b8 and a8a7 are legal (2 legal moves)
    const twoLegalRes = await client.evaluatePosition('k7/8/2K5/8/8/8/8/8 b - - 0 1', 14);
    expect(twoLegalRes.lines).toHaveLength(2);
    expect(twoLegalRes.bestMoveUci).toBe('a8b8');
    expect(twoLegalRes.secondBestMoveUci).toBe('a8a7');
    expect(twoLegalRes.thirdBestMoveUci).toBeUndefined();

    scenario = 'stale-depth';
    const staleRes = await client.evaluatePosition('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', 14);
    expect(staleRes.bestMoveUci).toBe('f7g7');
    expect(staleRes.mateIn).toBe(1);
    expect(staleRes.lines).toHaveLength(1);
    expect(staleRes.secondBestMoveUci).toBeUndefined();
    expect(staleRes.thirdBestMoveUci).toBeUndefined();

    scenario = 'empty-pv2';
    const emptyPv2Res = await client.evaluatePosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      14,
    );
    expect(emptyPv2Res.bestMoveUci).toBe('e2e4');
    expect(emptyPv2Res.lines).toHaveLength(1);
    expect(emptyPv2Res.secondBestScoreCp).toBeUndefined();
    expect(emptyPv2Res.thirdBestMoveUci).toBeUndefined();

    client.dispose();
  });

  it('bypasses Stockfish engine on checkmate and stalemate positions and sets multiPv + cacheVersion', async () => {
    const mateTimeline = parseGameTimeline('1. f3 e5 2. g4 Qh4#');
    const calls: string[] = [];

    const mockEval: PositionEvaluator = {
      init: async () => {},
      newGame: async () => {},
      evaluatePosition: async (fen) => {
        calls.push(fen);
        return {
          fen,
          bestMoveUci: 'e2e4',
          bestScoreCp: 15,
          mateIn: null,
          pvUci: ['e2e4'],
          secondBestMoveUci: 'd2d4',
          secondBestScoreCp: 5,
          secondMateIn: null,
          secondPvUci: ['d2d4'],
          thirdBestMoveUci: 'g1f3',
          thirdBestScoreCp: 0,
          thirdMateIn: null,
          thirdPvUci: ['g1f3'],
          isCheckmate: false,
          isStalemate: false,
        };
      },
      dispose: () => {},
    };

    const raw = await evaluateGamePositions('mate-game', mateTimeline, mockEval, { depth: 14 });
    expect(raw.multiPv).toBe(3);
    expect(raw.cacheVersion).toBe(3);
    // 5 positions total (initial + 4 moves); position 4 is checkmate and must NOT call engine
    expect(raw.positions).toHaveLength(5);
    expect(calls).toHaveLength(4);
    expect(raw.positions[4]).toMatchObject({
      isCheckmate: true,
      isStalemate: false,
      bestScoreCp: -1000,
    });

    const stale = checkTerminalPosition('7k/5Q2/8/8/8/8/8/6K1 b - - 0 1');
    expect(stale).toMatchObject({
      isStalemate: true,
      isCheckmate: false,
      bestScoreCp: 0,
    });
  });

  it('sends stop to worker and rejects cleanly on cancel', async () => {
    const fakeWorker = new FakeStockfishWorker();
    fakeWorker.delayMs = 50;
    const client = new StockfishWorkerClient(() => fakeWorker);
    const controller = new AbortController();

    await client.init();
    const pending = client.evaluatePosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      14,
      controller.signal,
    );
    setTimeout(() => controller.abort(), 10);

    await expect(pending).rejects.toBeInstanceOf(AnalysisCancelledError);
    expect(fakeWorker.sentCommands).toContain('stop');
    client.dispose();
  });

  it('fails fast on worker load/runtime error and recovers on a fresh worker', async () => {
    let workerCount = 0;
    const errorListeners: Array<(err: Error) => void> = [];
    const client = new StockfishWorkerClient(() => {
      workerCount += 1;
      const current = workerCount;
      let msgHandler: ((data: unknown) => void) | null = null;
      return {
        postMessage(msg: string) {
          if (current === 1 && msg === 'uci') {
            setTimeout(() => {
              for (const fn of errorListeners) {
                fn(new Error('Worker script failed to load'));
              }
            }, 5);
            return;
          }
          if (msg === 'uci') {
            setTimeout(() => msgHandler?.('uciok'), 1);
          } else if (msg === 'isready') {
            setTimeout(() => msgHandler?.('readyok'), 1);
          } else if (msg.startsWith('go depth')) {
            setTimeout(() => {
              msgHandler?.('info depth 14 multipv 1 score cp 20 pv e2e4');
              msgHandler?.('bestmove e2e4');
            }, 1);
          }
        },
        terminate() {},
        onMessage(handler) {
          msgHandler = handler;
        },
        onError(handler) {
          errorListeners.push(handler);
        },
      };
    });

    await expect(client.init()).rejects.toThrow('Worker script failed to load');

    const res = await client.evaluatePosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      14,
    );
    expect(workerCount).toBe(2);
    expect(res.bestMoveUci).toBe('e2e4');
    client.dispose();
  });

  it('drains delayed bestmove via isready sync fence after aborting an in-flight search', async () => {
    let msgHandler: ((data: unknown) => void) | null = null;
    const sent: string[] = [];
    let goCount = 0;
    const client = new StockfishWorkerClient(() => ({
      postMessage(msg: string) {
        sent.push(msg);
        if (msg === 'uci') {
          setTimeout(() => msgHandler?.('uciok'), 1);
        } else if (msg === 'isready') {
          setTimeout(() => msgHandler?.('readyok'), 15);
        } else if (msg === 'stop') {
          // Simulate Stockfish emitting the aborted search's bestmove slightly before readyok
          setTimeout(() => msgHandler?.('bestmove a2a3'), 5);
        } else if (msg.startsWith('go depth')) {
          goCount += 1;
          if (goCount === 2) {
            setTimeout(() => {
              msgHandler?.('info depth 11 multipv 1 score cp 35 pv d2d4');
              msgHandler?.('bestmove d2d4');
            }, 5);
          }
        }
      },
      terminate() {},
      onMessage(handler) {
        msgHandler = handler;
      },
    }));

    const controller = new AbortController();
    const abortedRun = client.evaluatePosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      11,
      controller.signal,
    );
    setTimeout(() => controller.abort(), 25);
    await expect(abortedRun).rejects.toBeInstanceOf(AnalysisCancelledError);

    const nextRun = await client.evaluatePosition(
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      11,
    );
    expect(nextRun.bestMoveUci).toBe('d2d4');
    expect(sent.filter((cmd) => cmd === 'isready').length).toBeGreaterThanOrEqual(2);
    client.dispose();
  });

  it('preempts background low-priority work when an opened game requests high priority', async () => {
    const completionOrder: string[] = [];
    const evalDelay: PositionEvaluator = {
      init: async () => {},
      newGame: async () => {},
      evaluatePosition: async (fen, _depth, signal): Promise<RawPositionEval> => {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, 12);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              reject(new AnalysisCancelledError());
            },
            { once: true },
          );
        });
        return {
          fen,
          bestMoveUci: 'e2e4',
          bestScoreCp: 20,
          mateIn: null,
          pvUci: ['e2e4'],
          isCheckmate: false,
          isStalemate: false,
        };
      },
      dispose: () => {},
    };

    const scheduler = new AnalysisScheduler({ evaluator: evalDelay });
    const tLow = parseGameTimeline('1. e4 e5 2. Nf3 Nc6');
    const tHigh = parseGameTimeline('1. d4 d5');

    const lowJob = scheduler.scheduleGameAnalysis({
      gameId: 'bg-game',
      timeline: tLow,
      priority: 'low',
      depth: 11,
    });
    const highJob = scheduler.scheduleGameAnalysis({
      gameId: 'opened-game',
      timeline: tHigh,
      priority: 'high',
      depth: 14,
    });

    await Promise.all([
      lowJob.promise.then(() => completionOrder.push('bg-game')),
      highJob.promise.then(() => completionOrder.push('opened-game')),
    ]);

    expect(completionOrder).toEqual(['opened-game', 'bg-game']);
    scheduler.dispose();
  });

  it('pauses low-priority background work when tab is hidden and resumes when visible', async () => {
    let visibility: DocumentVisibilityState = 'hidden';
    const listeners = new Set<() => void>();
    const evaluatedFens: string[] = [];

    const mockEval: PositionEvaluator = {
      init: async () => {},
      newGame: async () => {},
      evaluatePosition: async (fen) => {
        evaluatedFens.push(fen);
        return {
          fen,
          bestMoveUci: 'e2e4',
          bestScoreCp: 10,
          mateIn: null,
          pvUci: ['e2e4'],
          isCheckmate: false,
          isStalemate: false,
        };
      },
      dispose: () => {},
    };

    const scheduler = new AnalysisScheduler({
      evaluator: mockEval,
      getVisibilityState: () => visibility,
      subscribeVisibility: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    });

    const timeline = parseGameTimeline('1. e4');
    const job = scheduler.scheduleGameAnalysis({
      gameId: 'bg-hidden',
      timeline,
      priority: 'low',
      depth: 11,
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(evaluatedFens).toHaveLength(0);

    // Tab becomes visible -> resumes and completes
    visibility = 'visible';
    listeners.forEach((fn) => fn());

    const result = await job.promise;
    expect(result.positions).toHaveLength(2);
    expect(evaluatedFens).toHaveLength(2);
    vi.restoreAllMocks();
    scheduler.dispose();
  });

  it('schedules single-position analysis for Try moves and handles terminal positions cleanly', async () => {
    const fakeWorker = new FakeStockfishWorker();
    const client = new StockfishWorkerClient(() => fakeWorker);
    const scheduler = new AnalysisScheduler({ evaluator: client });

    const normalFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const job = scheduler.schedulePositionAnalysis({
      positionId: `try:${normalFen}`,
      fen: normalFen,
      depth: 12,
    });
    const evalPos = await job.promise;
    expect(evalPos.bestMoveUci).toBe('e2e4');
    expect(evalPos.lines).toHaveLength(3);

    // Terminal checkmate resolves without invoking engine commands
    const sentBefore = fakeWorker.sentCommands.length;
    const mateJob = scheduler.schedulePositionAnalysis({
      positionId: 'try:mate',
      fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
      depth: 12,
    });
    const mateEval = await mateJob.promise;
    expect(mateEval.isCheckmate).toBe(true);
    expect(mateEval.lines).toEqual([]);
    expect(fakeWorker.sentCommands.length).toBe(sentBefore);

    scheduler.dispose();
  });
});
