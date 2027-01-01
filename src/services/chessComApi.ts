import { APP_CONFIG } from '../config/appConfig';
import type { ChessComRawGame, PlayerProfile } from '../types/chess';
import { normalizeUsername } from '../utils/chessComNormalize';

export type ApiErrorCode =
  | 'INVALID_USERNAME'
  | 'USER_NOT_FOUND'
  | 'EMPTY_ARCHIVES'
  | 'RATE_LIMITED'
  | 'ABORTED'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR';

export class ChessComApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(code: ApiErrorCode, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = 'ChessComApiError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface ApiFetchOptions {
  revalidateCache?: boolean;
  signal?: AbortSignal;
  onRateLimitWait?: (info: { url: string; waitMs: number; attempt: number; maxAttempts: number }) => void;
}

export interface ChessComClientDeps {
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  defaultRetryAfterMs?: number;
  maxRetries429?: number;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ChessComApiError('ABORTED', 'Request cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ChessComApiError('ABORTED', 'Request cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseRetryAfterMs(headerValue: string | null, fallbackMs: number): number {
  if (!headerValue) return fallbackMs;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return diff;
  }
  return fallbackMs;
}

export class ChessComApiClient {
  private queueTail: Promise<unknown> = Promise.resolve();
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly defaultRetryAfterMs: number;
  private readonly maxRetries429: number;

  constructor(deps: ChessComClientDeps = {}) {
    this.fetchFn = deps.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.sleepFn = deps.sleepFn ?? defaultSleep;
    this.defaultRetryAfterMs =
      deps.defaultRetryAfterMs ?? APP_CONFIG.chessComApi.defaultRetryAfterMs;
    this.maxRetries429 = deps.maxRetries429 ?? APP_CONFIG.chessComApi.maxRetries429;
  }

  private enqueueSerial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queueTail.then(task, task);
    this.queueTail = run.catch(() => undefined);
    return run;
  }

  private async requestJson<T>(
    url: string,
    options: ApiFetchOptions = {},
    context: 'player' | 'archives' | 'monthly',
    usernameForMessages?: string,
  ): Promise<T> {
    return this.enqueueSerial(async () => {
      for (let attempt = 0; attempt <= this.maxRetries429; attempt++) {
        if (options.signal?.aborted) {
          throw new ChessComApiError('ABORTED', 'Request cancelled.');
        }

        let response: Response;

        try {
          // Use a normal fetch without manual If-None-Match (which Chess.com's
          // Access-Control-Allow-Headers: Origin rejects in CORS preflight) so the
          // browser HTTP cache handles ETags and conditional revalidation natively.
          response = await this.fetchFn(url, {
            method: 'GET',
            signal: options.signal,
          });
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || options.signal?.aborted) {
            throw new ChessComApiError('ABORTED', 'Request cancelled.');
          }
          throw new ChessComApiError(
            'NETWORK_ERROR',
            'Could not reach Chess.com API. Please check your connection and try again.',
          );
        }

        if (response.status === 404 || response.status === 410) {
          const label = usernameForMessages ? `"${usernameForMessages}"` : 'that player';
          if (context === 'player' || context === 'archives') {
            throw new ChessComApiError(
              'USER_NOT_FOUND',
              `Chess.com player ${label} was not found.`,
              response.status,
            );
          }
          throw new ChessComApiError(
            'HTTP_ERROR',
            `Monthly archive was not found (${response.status}).`,
            response.status,
          );
        }

        if (response.status === 429) {
          const waitMs = parseRetryAfterMs(
            response.headers.get('retry-after'),
            this.defaultRetryAfterMs * (attempt + 1),
          );
          if (attempt < this.maxRetries429) {
            options.onRateLimitWait?.({
              url,
              waitMs,
              attempt: attempt + 1,
              maxAttempts: this.maxRetries429,
            });
            await this.sleepFn(waitMs, options.signal);
            continue;
          }
          throw new ChessComApiError(
            'RATE_LIMITED',
            'Chess.com rate limit reached (HTTP 429). Please wait a moment and try again.',
            429,
            waitMs,
          );
        }

        if (!response.ok) {
          throw new ChessComApiError(
            'HTTP_ERROR',
            `Chess.com API returned HTTP ${response.status}.`,
            response.status,
          );
        }

        return (await response.json()) as T;
      }

      throw new ChessComApiError(
        'RATE_LIMITED',
        'Chess.com rate limit reached (HTTP 429). Please try again shortly.',
        429,
      );
    });
  }

  async fetchPlayerProfile(
    username: string,
    options: ApiFetchOptions = {},
  ): Promise<PlayerProfile> {
    const clean = normalizeUsername(username);
    const url = `${APP_CONFIG.chessComApi.baseUrl}/player/${encodeURIComponent(clean)}`;
    const payload = await this.requestJson<{
      username?: string;
      name?: string;
      avatar?: string;
      title?: string;
      country?: string;
      status?: string;
      url?: string;
    }>(url, options, 'player', clean);

    return {
      username: payload.username ?? clean,
      displayName: payload.name,
      avatar: payload.avatar,
      title: payload.title,
      countryUrl: payload.country,
      status: payload.status,
      url: payload.url,
    };
  }

  async fetchArchives(username: string, options: ApiFetchOptions = {}): Promise<string[]> {
    const clean = normalizeUsername(username);
    const url = `${APP_CONFIG.chessComApi.baseUrl}/player/${encodeURIComponent(clean)}/games/archives`;
    const payload = await this.requestJson<{ archives?: string[] }>(url, options, 'archives', clean);
    return Array.isArray(payload?.archives) ? payload.archives : [];
  }

  async fetchMonthlyArchive(
    archiveUrl: string,
    options: ApiFetchOptions = {},
  ): Promise<ChessComRawGame[]> {
    const expectedPrefix = `${APP_CONFIG.chessComApi.baseUrl}/player/`;
    if (!archiveUrl.startsWith(expectedPrefix)) {
      throw new ChessComApiError('HTTP_ERROR', 'Invalid Chess.com archive URL.');
    }

    const payload = await this.requestJson<{ games?: ChessComRawGame[] }>(
      archiveUrl,
      options,
      'monthly',
    );
    return Array.isArray(payload?.games) ? payload.games : [];
  }
}

export const defaultChessComClient = new ChessComApiClient();
