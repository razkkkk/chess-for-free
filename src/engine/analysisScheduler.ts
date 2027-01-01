import type { AnalysisProgress, ParsedGameTimeline, RawGameAnalysis, RawPositionEval } from '../types/chess';
import {
  checkTerminalPosition,
  evaluateGamePositions,
  getAdaptiveAnalysisDepth,
} from './gameEvaluator';
import {
  AnalysisCancelledError,
  StockfishWorkerClient,
  type PositionEvaluator,
} from './stockfishWorker';

export type JobPriority = 'high' | 'low';

interface BaseQueuedJob {
  id: number;
  jobKey: string;
  priority: JobPriority;
  depth?: number;
  controller: AbortController;
  userCancelled: boolean;
  preempted: boolean;
}

interface GameQueuedJob extends BaseQueuedJob {
  kind: 'game';
  gameId: string;
  timeline: ParsedGameTimeline;
  onProgress?: (progress: AnalysisProgress, partialPositions: RawPositionEval[]) => void;
  resolve: (result: RawGameAnalysis) => void;
  reject: (reason: unknown) => void;
}

interface PositionQueuedJob extends BaseQueuedJob {
  kind: 'position';
  fen: string;
  resolve: (result: RawPositionEval) => void;
  reject: (reason: unknown) => void;
}

type QueuedJob = GameQueuedJob | PositionQueuedJob;

export class AnalysisScheduler {
  private readonly evaluator: PositionEvaluator;
  private readonly getVisibilityState: () => DocumentVisibilityState;
  private readonly subscribeVisibility: (cb: () => void) => () => void;

  private nextJobId = 1;
  private queue: QueuedJob[] = [];
  private activeJob: QueuedJob | null = null;
  private runningLoop = false;

  constructor(options: {
    evaluator?: PositionEvaluator;
    getVisibilityState?: () => DocumentVisibilityState;
    subscribeVisibility?: (cb: () => void) => () => void;
  } = {}) {
    this.evaluator = options.evaluator ?? new StockfishWorkerClient();
    this.getVisibilityState =
      options.getVisibilityState ??
      (() => (typeof document !== 'undefined' ? document.visibilityState : 'visible'));
    this.subscribeVisibility =
      options.subscribeVisibility ??
      ((cb) => {
        if (typeof document === 'undefined') return () => {};
        document.addEventListener('visibilitychange', cb);
        return () => document.removeEventListener('visibilitychange', cb);
      });
  }

  private waitUntilVisible = (signal?: AbortSignal): Promise<void> => {
    if (this.getVisibilityState() === 'visible') {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new AnalysisCancelledError());
        return;
      }

      const cleanup = () => {
        unsubscribe();
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        cleanup();
        reject(new AnalysisCancelledError());
      };

      const unsubscribe = this.subscribeVisibility(() => {
        if (this.getVisibilityState() === 'visible') {
          cleanup();
          resolve();
        }
      });

      signal?.addEventListener('abort', onAbort, { once: true });
    });
  };

  private enqueueHighPriorityJob(
    job: QueuedJob,
    chainDuplicate: (dup: QueuedJob) => boolean,
  ): void {
    if (this.activeJob && this.activeJob.priority === 'low') {
      this.activeJob.preempted = true;
      this.activeJob.controller.abort();
    } else if (
      this.activeJob &&
      this.activeJob.priority === 'high' &&
      this.activeJob.jobKey !== job.jobKey
    ) {
      this.activeJob.userCancelled = true;
      this.activeJob.controller.abort();
    }

    const dupIdx = this.queue.findIndex((q) => q.jobKey === job.jobKey);
    if (dupIdx !== -1) {
      const dup = this.queue[dupIdx];
      if (chainDuplicate(dup)) {
        this.queue.splice(dupIdx, 1);
      }
    }
    this.queue.unshift(job);
    void this.processQueue();
  }

  scheduleGameAnalysis(params: {
    gameId: string;
    timeline: ParsedGameTimeline;
    priority: JobPriority;
    depth?: number;
    onProgress?: (progress: AnalysisProgress, partialPositions: RawPositionEval[]) => void;
  }): { promise: Promise<RawGameAnalysis>; cancel: () => void } {
    const controller = new AbortController();

    let job!: GameQueuedJob;
    const promise = new Promise<RawGameAnalysis>((resolve, reject) => {
      job = {
        kind: 'game',
        id: this.nextJobId++,
        jobKey: `game:${params.gameId}`,
        gameId: params.gameId,
        timeline: params.timeline,
        priority: params.priority,
        depth: params.depth,
        controller,
        userCancelled: false,
        preempted: false,
        onProgress: params.onProgress,
        resolve,
        reject,
      };

      if (params.priority === 'high') {
        this.enqueueHighPriorityJob(job, (dup) => {
          if (dup.kind !== 'game') return false;
          const origResolve = job.resolve;
          const origReject = job.reject;
          job.resolve = (res) => {
            dup.resolve(res);
            origResolve(res);
          };
          job.reject = (err) => {
            dup.reject(err);
            origReject(err);
          };
          return true;
        });
      } else {
        const alreadyActive =
          this.activeJob?.kind === 'game' && this.activeJob.jobKey === job.jobKey
            ? this.activeJob
            : undefined;
        const alreadyQueued = this.queue.find(
          (q): q is GameQueuedJob => q.kind === 'game' && q.jobKey === job.jobKey,
        );
        if (alreadyActive) {
          const origResolve = alreadyActive.resolve;
          const origReject = alreadyActive.reject;
          alreadyActive.resolve = (res) => {
            origResolve(res);
            resolve(res);
          };
          alreadyActive.reject = (err) => {
            origReject(err);
            reject(err);
          };
          return;
        }
        if (alreadyQueued) {
          const origResolve = alreadyQueued.resolve;
          const origReject = alreadyQueued.reject;
          alreadyQueued.resolve = (res) => {
            origResolve(res);
            resolve(res);
          };
          alreadyQueued.reject = (err) => {
            origReject(err);
            reject(err);
          };
          return;
        }
        this.queue.push(job);
        void this.processQueue();
      }
    });

    const cancel = () => {
      job.userCancelled = true;
      job.controller.abort();
      const idx = this.queue.indexOf(job);
      if (idx !== -1) {
        this.queue.splice(idx, 1);
        job.reject(new AnalysisCancelledError());
      }
    };

    return { promise, cancel };
  }

  schedulePositionAnalysis(params: {
    positionId: string;
    fen: string;
    priority?: JobPriority;
    depth?: number;
  }): { promise: Promise<RawPositionEval>; cancel: () => void } {
    const controller = new AbortController();
    const priority = params.priority ?? 'high';
    let job!: PositionQueuedJob;

    const promise = new Promise<RawPositionEval>((resolve, reject) => {
      job = {
        kind: 'position',
        id: this.nextJobId++,
        jobKey: `pos:${params.positionId}`,
        fen: params.fen,
        priority,
        depth: params.depth,
        controller,
        userCancelled: false,
        preempted: false,
        resolve,
        reject,
      };

      if (priority === 'high') {
        this.enqueueHighPriorityJob(job, (dup) => {
          if (dup.kind !== 'position') return false;
          const origResolve = job.resolve;
          const origReject = job.reject;
          job.resolve = (res) => {
            dup.resolve(res);
            origResolve(res);
          };
          job.reject = (err) => {
            dup.reject(err);
            origReject(err);
          };
          return true;
        });
      } else {
        this.queue.push(job);
        void this.processQueue();
      }
    });

    const cancel = () => {
      job.userCancelled = true;
      job.controller.abort();
      const idx = this.queue.indexOf(job);
      if (idx !== -1) {
        this.queue.splice(idx, 1);
        job.reject(new AnalysisCancelledError());
      }
    };

    return { promise, cancel };
  }

  cancelAllLowPriority(): void {
    const remaining: QueuedJob[] = [];
    for (const q of this.queue) {
      if (q.priority === 'low') {
        q.userCancelled = true;
        q.reject(new AnalysisCancelledError());
      } else {
        remaining.push(q);
      }
    }
    this.queue = remaining;
    if (this.activeJob && this.activeJob.priority === 'low') {
      this.activeJob.userCancelled = true;
      this.activeJob.controller.abort();
    }
  }

  private pickNextJob(): QueuedJob | undefined {
    const highIdx = this.queue.findIndex((j) => j.priority === 'high');
    if (highIdx !== -1) {
      return this.queue.splice(highIdx, 1)[0];
    }
    return this.queue.shift();
  }

  private async processQueue(): Promise<void> {
    if (this.runningLoop) return;
    this.runningLoop = true;

    try {
      while (this.queue.length > 0) {
        const job = this.pickNextJob();
        if (!job) break;
        if (job.userCancelled) {
          job.reject(new AnalysisCancelledError());
          continue;
        }

        this.activeJob = job;
        const depth = job.depth ?? getAdaptiveAnalysisDepth();

        try {
          if (job.kind === 'game') {
            const result = await evaluateGamePositions(job.gameId, job.timeline, this.evaluator, {
              depth,
              signal: job.controller.signal,
              // Background work pauses when the tab is hidden
              waitUntilVisible: job.priority === 'low' ? this.waitUntilVisible : undefined,
              onProgress: job.onProgress,
            });
            job.resolve(result);
          } else {
            if (job.controller.signal.aborted) {
              throw new AnalysisCancelledError();
            }
            const terminal = checkTerminalPosition(job.fen);
            if (terminal) {
              job.resolve(terminal);
            } else {
              await this.evaluator.init();
              if (job.controller.signal.aborted) {
                throw new AnalysisCancelledError();
              }
              const posEval = await this.evaluator.evaluatePosition(
                job.fen,
                depth,
                job.controller.signal,
              );
              job.resolve(posEval);
            }
          }
        } catch (err) {
          if (job.preempted && !job.userCancelled) {
            // Re-queue preempted low-priority job with a fresh AbortController so it resumes after high-priority work
            job.preempted = false;
            job.controller = new AbortController();
            this.queue.push(job);
          } else {
            job.reject(err);
          }
        } finally {
          if (this.activeJob?.id === job.id) {
            this.activeJob = null;
          }
        }
      }
    } finally {
      this.runningLoop = false;
    }
  }

  dispose(): void {
    this.cancelAllLowPriority();
    if (this.activeJob) {
      this.activeJob.userCancelled = true;
      this.activeJob.controller.abort();
    }
    this.evaluator.dispose();
  }
}

export const defaultAnalysisScheduler = new AnalysisScheduler();
