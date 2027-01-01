import { APP_CONFIG } from '../config/appConfig';
import type { RawEngineLine, RawPositionEval } from '../types/chess';
import {
  normalizeEngineScore,
  parseBestMoveLine,
  parseUciInfoLine,
  type ParsedUciInfo,
} from './uciParser';

export interface WorkerLike {
  postMessage: (message: string) => void;
  terminate: () => void;
  onMessage: (handler: (data: unknown) => void) => void;
}

function createBrowserStockfishWorker(): WorkerLike {
  const baseUrl = (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');
  const rawPath = APP_CONFIG.stockfish.workerScriptPath;
  const workerPath = rawPath.startsWith('/') ? `${baseUrl}${rawPath}` : rawPath;
  const native = new Worker(workerPath);
  return {
    postMessage: (message: string) => native.postMessage(message),
    terminate: () => native.terminate(),
    onMessage: (handler) => {
      native.onmessage = (event: MessageEvent<unknown>) => handler(event.data);
    },
  };
}

export class AnalysisCancelledError extends Error {
  constructor(message = 'Analysis cancelled.') {
    super(message);
    this.name = 'AnalysisCancelledError';
  }
}

export interface PositionEvaluator {
  init(): Promise<void>;
  newGame(): Promise<void>;
  evaluatePosition(fen: string, depth: number, signal?: AbortSignal): Promise<RawPositionEval>;
  dispose(): void;
}

export class StockfishWorkerClient implements PositionEvaluator {
  private worker: WorkerLike | null = null;
  private initialized = false;
  private readonly createWorker: () => WorkerLike;
  private readonly multiPv: number;
  private lineListeners = new Set<(line: string) => void>();
  private commandQueue: Promise<unknown> = Promise.resolve();

  constructor(
    createWorker?: () => WorkerLike,
    multiPv: number = APP_CONFIG.analysis.multiPv,
  ) {
    this.createWorker = createWorker ?? createBrowserStockfishWorker;
    this.multiPv = multiPv;
  }

  private ensureWorker(): WorkerLike {
    if (!this.worker) {
      this.worker = this.createWorker();
      this.worker.onMessage((data) => {
        const text = typeof data === 'string' ? data : String(data ?? '');
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed) {
            for (const listener of this.lineListeners) {
              listener(trimmed);
            }
          }
        }
      });
    }
    return this.worker;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.commandQueue.then(fn, fn);
    this.commandQueue = run.catch(() => undefined);
    return run;
  }

  private waitForLine(
    predicate: (line: string) => boolean,
    timeoutMs: number,
    signal?: AbortSignal,
    onLine?: (line: string) => void,
    onAbortSendStop = false,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new AnalysisCancelledError());
        return;
      }

      const worker = this.ensureWorker();
      let settled = false;

      const cleanup = () => {
        settled = true;
        clearTimeout(timer);
        this.lineListeners.delete(handler);
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (settled) return;
        cleanup();
        if (onAbortSendStop) {
          try {
            worker.postMessage('stop');
          } catch {
            // Ignore worker stop error
          }
        }
        reject(new AnalysisCancelledError());
      };

      const timer = setTimeout(() => {
        if (settled) return;
        cleanup();
        reject(new Error('Stockfish engine timed out waiting for response.'));
      }, timeoutMs);

      const handler = (line: string) => {
        if (settled) return;
        onLine?.(line);
        if (predicate(line)) {
          cleanup();
          resolve(line);
        }
      };

      this.lineListeners.add(handler);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async init(): Promise<void> {
    return this.enqueue(async () => {
      if (this.initialized) return;
      const worker = this.ensureWorker();
      const uciReady = this.waitForLine((l) => l === 'uciok', 15_000);
      worker.postMessage('uci');
      await uciReady;

      if (this.multiPv > 1) {
        worker.postMessage(`setoption name MultiPV value ${this.multiPv}`);
      }

      const isReady = this.waitForLine((l) => l === 'readyok', 15_000);
      worker.postMessage('isready');
      await isReady;
      this.initialized = true;
    });
  }

  async newGame(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.initialized) return;
      const worker = this.ensureWorker();
      worker.postMessage('ucinewgame');
      const ready = this.waitForLine((l) => l === 'readyok', 10_000);
      worker.postMessage('isready');
      await ready;
    });
  }

  async evaluatePosition(
    fen: string,
    depth: number,
    signal?: AbortSignal,
  ): Promise<RawPositionEval> {
    await this.init();
    return this.enqueue(async () => {
      if (signal?.aborted) {
        throw new AnalysisCancelledError();
      }
      const worker = this.ensureWorker();

      const infoByPv = new Map<number, { exact: ParsedUciInfo | null; any: ParsedUciInfo | null }>();

      const bestMovePromise = this.waitForLine(
        (l) => l.startsWith('bestmove '),
        45_000,
        signal,
        (line) => {
          const parsed = parseUciInfoLine(line);
          if (!parsed) return;
          const pvIndex = parsed.multipv || 1;
          const bucket = infoByPv.get(pvIndex) ?? { exact: null, any: null };
          if (!bucket.any || parsed.depth >= bucket.any.depth) {
            bucket.any = parsed;
          }
          if (parsed.bound === 'exact' && (!bucket.exact || parsed.depth >= bucket.exact.depth)) {
            bucket.exact = parsed;
          }
          infoByPv.set(pvIndex, bucket);
        },
        true,
      );

      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go depth ${depth}`);

      const bestLine = await bestMovePromise;
      const bestParsed = parseBestMoveLine(bestLine);

      const toEngineLine = (info: ParsedUciInfo | null, fallbackMove = ''): RawEngineLine | null => {
        if (!info && !fallbackMove) return null;
        const normalized = info
          ? normalizeEngineScore(info.scoreType, info.scoreValue)
          : { scoreCp: 0, mateIn: null };
        const pvUci =
          info && info.pv.length > 0
            ? info.pv
            : fallbackMove
              ? [fallbackMove]
              : [];
        return {
          moveUci: fallbackMove || pvUci[0] || '',
          scoreCp: normalized.scoreCp,
          mateIn: normalized.mateIn,
          pvUci,
        };
      };

      const pv1Bucket = infoByPv.get(1);
      const pv1Info = pv1Bucket?.exact ?? pv1Bucket?.any ?? null;
      const line1 = toEngineLine(pv1Info, bestParsed?.bestMove ?? '') ?? {
        moveUci: bestParsed?.bestMove ?? '',
        scoreCp: 0,
        mateIn: null,
        pvUci: bestParsed?.bestMove ? [bestParsed.bestMove] : [],
      };

      const pv2Bucket = infoByPv.get(2);
      const pv2Info = pv2Bucket?.exact ?? pv2Bucket?.any ?? null;
      const pv2IsFreshDepth = Boolean(pv2Info && (!pv1Info || pv2Info.depth >= pv1Info.depth));
      const candidateLine2 = pv2IsFreshDepth ? toEngineLine(pv2Info) : null;
      const line2 =
        candidateLine2 && candidateLine2.moveUci !== '' && candidateLine2.moveUci !== line1.moveUci
          ? candidateLine2
          : null;

      const lines: RawEngineLine[] = line2 ? [line1, line2] : [line1];

      return {
        fen,
        bestMoveUci: line1.moveUci,
        bestScoreCp: line1.scoreCp,
        mateIn: line1.mateIn,
        pvUci: line1.pvUci,
        secondBestMoveUci: line2?.moveUci,
        secondBestScoreCp: line2?.scoreCp,
        secondMateIn: line2?.mateIn,
        secondPvUci: line2?.pvUci,
        lines,
        isCheckmate: false,
        isStalemate: false,
      };
    });
  }

  dispose(): void {
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
      } catch {
        // Ignore quit errors
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.initialized = false;
    this.lineListeners.clear();
  }
}
