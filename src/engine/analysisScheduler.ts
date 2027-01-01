import type { AnalysisProgress, ParsedGameTimeline, RawGameAnalysis, RawPositionEval } from '../types/chess';
import { evaluateGamePositions, getAdaptiveAnalysisDepth } from './gameEvaluator';
import {
  AnalysisCancelledError,
  StockfishWorkerClient,
  type PositionEvaluator,
} from './stockfishWorker';

export type JobPriority = 'high' | 'low';

interface QueuedJob {
  id: number;
  gameId: string;
  timeline: ParsedGameTimeline;
  priority: JobPriority;
  depth?: number;
  controller: AbortController;
  userCancelled: boolean;
  preempted: boolean;
  onProgress?: (progress: AnalysisProgress, partialPositions: RawPositionEval[]) => void;
  resolve: (result: RawGameAnalysis) => void;
  reject: (reason: unknown) => void;
}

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

  scheduleGameAnalysis(params: {
    gameId: string;
    timeline: ParsedGameTimeline;
    priority: JobPriority;
    depth?: number;
    onProgress?: (progress: AnalysisProgress, partialPositions: RawPositionEval[]) => void;
  }): { promise: Promise<RawGameAnalysis>; cancel: () => void } {
    const controller = new AbortController();

    let job!: QueuedJob;
    const promise = new Promise<RawGameAnalysis>((resolve, reject) => {
      job = {
        id: this.nextJobId++,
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
        // Preempt any active low-priority background job or older high-priority job
        if (this.activeJob && this.activeJob.priority === 'low') {
          this.activeJob.preempted = true;
          this.activeJob.controller.abort();
        } else if (
          this.activeJob &&
          this.activeJob.priority === 'high' &&
          this.activeJob.gameId !== params.gameId
        ) {
          this.activeJob.userCancelled = true;
          this.activeJob.controller.abort();
        }

        // Remove any queued duplicate for the same gameId and chain its promise
        const dupIdx = this.queue.findIndex((q) => q.gameId === params.gameId);
        if (dupIdx !== -1) {
          const dup = this.queue.splice(dupIdx, 1)[0];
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
        }
        this.queue.unshift(job);
      } else {
        const alreadyActive = this.activeJob?.gameId === params.gameId;
        const alreadyQueued = this.queue.find((q) => q.gameId === params.gameId);
        if (alreadyActive) {
          const active = this.activeJob!;
          const origResolve = active.resolve;
          const origReject = active.reject;
          active.resolve = (res) => {
            origResolve(res);
            resolve(res);
          };
          active.reject = (err) => {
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
      }

      void this.processQueue();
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
          const result = await evaluateGamePositions(job.gameId, job.timeline, this.evaluator, {
            depth,
            signal: job.controller.signal,
            // Background work pauses when the tab is hidden
            waitUntilVisible: job.priority === 'low' ? this.waitUntilVisible : undefined,
            onProgress: job.onProgress,
          });
          job.resolve(result);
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
