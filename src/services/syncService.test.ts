import { beforeEach, describe, expect, it } from 'vitest';
import type { ChessComRawGame } from '../types/chess';
import { ChessComApiClient } from './chessComApi';
import { clearAllCachedData, resetDbConnectionForTests } from './storage';
import { SyncService } from './syncService';

function makeRawGame(overrides: Partial<ChessComRawGame> = {}): ChessComRawGame {
  return {
    url: 'https://www.chess.com/game/live/1001',
    pgn: '[Event "Live Chess"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
    time_control: '600',
    end_time: 1796000000,
    rated: true,
    time_class: 'rapid',
    rules: 'chess',
    white: { username: 'alice', rating: 1500, result: 'win' },
    black: { username: 'bob', rating: 1490, result: 'resigned' },
    ...overrides,
  };
}

function jsonResp(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('SyncService', () => {
  beforeEach(async () => {
    resetDbConnectionForTests();
    await clearAllCachedData();
  });

  it('loads newest month first, excludes variants, and handles empty archives', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/player/emptyuser')) {
        return jsonResp({ username: 'emptyuser' });
      }
      if (url.endsWith('/player/emptyuser/games/archives')) {
        return jsonResp({ archives: [] });
      }
      if (url.endsWith('/player/alice')) {
        return jsonResp({ username: 'alice' });
      }
      if (url.endsWith('/player/alice/games/archives')) {
        return jsonResp({
          archives: [
            'https://api.chess.com/pub/player/alice/games/2026/10',
            'https://api.chess.com/pub/player/alice/games/2026/11',
          ],
        });
      }
      if (url.endsWith('/2026/11')) {
        return jsonResp({
          games: [
            makeRawGame({ url: 'https://www.chess.com/game/live/2', end_time: 200 }),
            makeRawGame({
              url: 'https://www.chess.com/game/live/variant1',
              rules: 'chess960',
              end_time: 250,
            }),
          ],
        });
      }
      if (url.endsWith('/2026/10')) {
        return jsonResp({
          games: [makeRawGame({ url: 'https://www.chess.com/game/live/1', end_time: 100 })],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const sync = new SyncService(
      new ChessComApiClient({ fetchFn }),
      () => Date.UTC(2026, 10, 15),
    );

    const emptyRes = await sync.syncUser('emptyuser', { mode: 'open' });
    expect(emptyRes.emptyArchives).toBe(true);
    expect(emptyRes.games).toEqual([]);

    const res = await sync.syncUser('alice', { mode: 'open' });
    expect(res.games).toHaveLength(1);
    expect(res.games[0].id).toBe('https://www.chess.com/game/live/2');
    expect(res.excludedVariantCount).toBe(1);
    expect(res.hasOlderArchives).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('/2026/10'))).toBe(false);

    const olderRes = await sync.loadOlderMonth('alice');
    expect(olderRes.games).toHaveLength(2);
    expect(olderRes.games[0].id).toBe('https://www.chess.com/game/live/2');
    expect(olderRes.games[1].id).toBe('https://www.chess.com/game/live/1');
    expect(olderRes.hasOlderArchives).toBe(false);
  });

  it('skips network within 1h on open, enforces 5-minute refresh cooldown, and re-checks ended month once', async () => {
    let nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);
    const fetchedUrls: string[] = [];

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.endsWith('/player/alice')) return jsonResp({ username: 'alice' });
      if (url.endsWith('/player/alice/games/archives')) {
        const list =
          nowMs >= Date.UTC(2026, 11, 1)
            ? [
                'https://api.chess.com/pub/player/alice/games/2026/11',
                'https://api.chess.com/pub/player/alice/games/2026/12',
              ]
            : ['https://api.chess.com/pub/player/alice/games/2026/11'];
        return jsonResp({ archives: list });
      }
      if (url.endsWith('/2026/11')) {
        if (nowMs >= Date.UTC(2026, 11, 1)) {
          return jsonResp({
            games: [
              makeRawGame({ url: 'https://www.chess.com/game/live/nov1', end_time: 100 }),
              makeRawGame({ url: 'https://www.chess.com/game/live/nov_late', end_time: 199 }),
            ],
          });
        }
        return jsonResp({
          games: [makeRawGame({ url: 'https://www.chess.com/game/live/nov1', end_time: 100 })],
        });
      }
      if (url.endsWith('/2026/12')) {
        return jsonResp({
          games: [makeRawGame({ url: 'https://www.chess.com/game/live/dec1', end_time: 300 })],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const sync = new SyncService(new ChessComApiClient({ fetchFn }), () => nowMs);

    const first = await sync.syncUser('alice', { mode: 'open' });
    expect(first.games).toHaveLength(1);
    const countAfterFirst = fetchedUrls.length;

    nowMs += 30 * 60 * 1000;
    const second = await sync.syncUser('alice', { mode: 'open' });
    expect(second.fromCacheOnly).toBe(true);
    expect(fetchedUrls.length).toBe(countAfterFirst);

    const manual1 = await sync.syncUser('alice', { mode: 'manual' });
    expect(manual1.fromCacheOnly).toBe(false);

    const countAfterManual1 = fetchedUrls.length;
    nowMs += 2 * 60 * 1000;
    const manualCooldown = await sync.syncUser('alice', { mode: 'manual' });
    expect(manualCooldown.syncNotice).toContain('cooldown');
    expect(fetchedUrls.length).toBe(countAfterManual1);

    nowMs = Date.UTC(2026, 11, 2, 10, 0, 0);
    fetchedUrls.length = 0;
    const rollover = await sync.syncUser('alice', { mode: 'open' });
    expect(fetchedUrls).toContain('https://api.chess.com/pub/player/alice/games/2026/11');
    expect(fetchedUrls).toContain('https://api.chess.com/pub/player/alice/games/2026/12');
    expect(rollover.games.map((g) => g.id)).toEqual([
      'https://www.chess.com/game/live/dec1',
      'https://www.chess.com/game/live/nov_late',
      'https://www.chess.com/game/live/nov1',
    ]);

    nowMs = Date.UTC(2026, 11, 3, 10, 0, 0);
    fetchedUrls.length = 0;
    await sync.syncUser('alice', { mode: 'open' });
    expect(fetchedUrls).not.toContain('https://api.chess.com/pub/player/alice/games/2026/11');
    expect(fetchedUrls).toContain('https://api.chess.com/pub/player/alice/games/2026/12');
  });

  it('uses lowercase API URLs while preserving Razkkkk displayUsername and sharing IndexedDB cache', async () => {
    const requestedUrls: string[] = [];
    const nowMs = Date.UTC(2026, 11, 31, 12, 0, 0);

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      // Reject any URL containing uppercase characters
      if (url !== url.toLowerCase()) {
        return new Response('Uppercase URL rejected', { status: 404 });
      }
      if (url.endsWith('/player/razkkkk')) {
        return jsonResp({
          username: 'razkkkk',
          url: 'https://www.chess.com/member/Razkkkk',
        });
      }
      if (url.endsWith('/player/razkkkk/games/archives')) {
        return jsonResp({
          archives: ['https://api.chess.com/pub/player/razkkkk/games/2026/12'],
        });
      }
      if (url.endsWith('/2026/12')) {
        return jsonResp({
          games: [
            makeRawGame({
              url: 'https://www.chess.com/game/live/999',
              end_time: 1798710000,
              white: { username: 'Razkkkk', rating: 1300, result: 'win' },
              black: { username: 'Opponent1', rating: 1290, result: 'resigned' },
            }),
          ],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const sync = new SyncService(new ChessComApiClient({ fetchFn }), () => nowMs);

    const first = await sync.syncUser('RAZKKKK', { mode: 'open' });
    expect(requestedUrls).toEqual([
      'https://api.chess.com/pub/player/razkkkk',
      'https://api.chess.com/pub/player/razkkkk/games/archives',
      'https://api.chess.com/pub/player/razkkkk/games/2026/12',
    ]);
    expect(first.username).toBe('razkkkk');
    expect(first.displayUsername).toBe('Razkkkk');
    expect(first.games).toHaveLength(1);

    // Re-querying as lowercase or mixed case within 1 hour hits the exact same cache
    requestedUrls.length = 0;
    const second = await sync.syncUser('razkkkk', { mode: 'open' });
    expect(second.fromCacheOnly).toBe(true);
    expect(requestedUrls).toEqual([]);
    expect(second.username).toBe('razkkkk');
    expect(second.displayUsername).toBe('Razkkkk');
    expect(second.games).toHaveLength(1);
  });

  it('displays canonical username as Chess.com shows it and falls back when profile URL is absent', async () => {
    const nowMs = Date.UTC(2026, 11, 31, 12, 0, 0);
    const requestedUrls: string[] = [];

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/player/alice')) {
        // Chess.com shows lowercase 'alice' on its profile URL
        return jsonResp({ username: 'alice', url: 'https://www.chess.com/member/alice' });
      }
      if (url.endsWith('/player/alice/games/archives')) {
        return jsonResp({ archives: ['https://api.chess.com/pub/player/alice/games/2026/12'] });
      }
      if (url.endsWith('/player/bobcase')) {
        // Minimal payload without profile.url falls back to user-typed casing
        return jsonResp({ username: 'bobcase' });
      }
      if (url.endsWith('/player/bobcase/games/archives')) {
        return jsonResp({ archives: ['https://api.chess.com/pub/player/bobcase/games/2026/12'] });
      }
      if (url.endsWith('/2026/12')) {
        return jsonResp({
          games: [
            makeRawGame({
              url: `https://www.chess.com/game/live/${url.includes('alice') ? 2001 : 2002}`,
              white: { username: url.includes('alice') ? 'alice' : 'bobcase', rating: 1300, result: 'win' },
              black: { username: 'Opponent2', rating: 1290, result: 'resigned' },
            }),
          ],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const sync = new SyncService(new ChessComApiClient({ fetchFn }), () => nowMs);

    // Searching ALICE still queries /player/alice and displays Chess.com's lowercase 'alice'
    const aliceRes = await sync.syncUser('ALICE', { mode: 'open' });
    expect(aliceRes.username).toBe('alice');
    expect(aliceRes.displayUsername).toBe('alice');

    // When profile.url is omitted, user-typed casing fallback is preserved across cache hits
    const bobFirst = await sync.syncUser('BobCase', { mode: 'open' });
    expect(bobFirst.displayUsername).toBe('BobCase');
    const bobSecond = await sync.syncUser('bobcase', { mode: 'open' });
    expect(bobSecond.fromCacheOnly).toBe(true);
    expect(bobSecond.displayUsername).toBe('BobCase');
    expect(requestedUrls.every((u) => u === u.toLowerCase())).toBe(true);
  });
});
