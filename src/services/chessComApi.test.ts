import { describe, expect, it } from 'vitest';
import { ChessComApiClient, ChessComApiError, parseRetryAfterMs } from './chessComApi';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('ChessComApiClient', () => {
  it('enforces serial requests one at a time', async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    const fetchFn: typeof fetch = async (input) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      const url = String(input);
      if (url.endsWith('/games/archives')) {
        return jsonResponse({ archives: [] });
      }
      return jsonResponse({ username: 'hikaru' });
    };

    const client = new ChessComApiClient({ fetchFn });
    await Promise.all([
      client.fetchPlayerProfile('hikaru'),
      client.fetchArchives('hikaru'),
      client.fetchPlayerProfile('magnuscarlsen'),
    ]);

    expect(maxInFlight).toBe(1);
  });

  it('throws USER_NOT_FOUND with a clear message on HTTP 404', async () => {
    const fetchFn: typeof fetch = async () => new Response('Not Found', { status: 404 });
    const client = new ChessComApiClient({ fetchFn });

    await expect(client.fetchPlayerProfile('nobody_here_12345')).rejects.toMatchObject({
      name: 'ChessComApiError',
      code: 'USER_NOT_FOUND',
    } satisfies Partial<ChessComApiError>);
  });

  it('retries HTTP 429 using Retry-After and invokes onRateLimitWait', async () => {
    let calls = 0;
    const sleepCalls: number[] = [];
    const waitEvents: number[] = [];

    const fetchFn: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '2' },
        });
      }
      return jsonResponse({ archives: ['https://api.chess.com/pub/player/hikaru/games/2026/12'] });
    };

    const client = new ChessComApiClient({
      fetchFn,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      maxRetries429: 2,
    });

    const archives = await client.fetchArchives('hikaru', {
      onRateLimitWait: ({ waitMs }) => waitEvents.push(waitMs),
    });

    expect(calls).toBe(2);
    expect(sleepCalls).toEqual([2000]);
    expect(waitEvents).toEqual([2000]);
    expect(archives).toEqual(['https://api.chess.com/pub/player/hikaru/games/2026/12']);
  });

  it('uses normal fetch without custom If-None-Match header', async () => {
    const seenInits: Array<RequestInit | undefined> = [];
    const fetchFn: typeof fetch = async (_input, init) => {
      seenInits.push(init);
      return jsonResponse({ games: [] }, 200);
    };

    const client = new ChessComApiClient({ fetchFn });
    await client.fetchMonthlyArchive('https://api.chess.com/pub/player/hikaru/games/2026/12');
    await client.fetchMonthlyArchive('https://api.chess.com/pub/player/hikaru/games/2026/12', {
      revalidateCache: true,
    });

    expect(seenInits[0]?.headers).toBeUndefined();
    expect(seenInits[0]?.method).toBe('GET');
    expect(seenInits[1]?.headers).toBeUndefined();
    expect(seenInits[1]?.method).toBe('GET');
  });

  it('parses Retry-After integer seconds and falls back cleanly', () => {
    expect(parseRetryAfterMs('5', 15000)).toBe(5000);
    expect(parseRetryAfterMs(null, 15000)).toBe(15000);
    expect(parseRetryAfterMs('invalid', 15000)).toBe(15000);
  });
});
