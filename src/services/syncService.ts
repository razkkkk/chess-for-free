import { APP_CONFIG } from '../config/appConfig';
import type { ArchiveMeta, GameSummary, PlayerProfile, UserSyncRecord } from '../types/chess';
import {
  isArchiveMonthEnded,
  normalizeRawGame,
  normalizeUsername,
  parseArchiveYearMonth,
  resolveDisplayUsername,
} from '../utils/chessComNormalize';
import { ChessComApiClient, ChessComApiError, defaultChessComClient } from './chessComApi';
import {
  getUserArchives,
  getUserGames,
  getUserSyncRecord,
  saveArchiveMeta,
  saveGames,
  saveUserSyncRecord,
} from './storage';

export interface SyncStatusCallback {
  onStatusMessage?: (message: string) => void;
  onRateLimitWait?: (info: { url: string; waitMs: number; attempt: number; maxAttempts: number }) => void;
}

export interface LoadUserGamesResult {
  username: string;
  displayUsername: string;
  profile?: PlayerProfile;
  games: GameSummary[];
  archiveUrls: string[];
  loadedArchiveUrls: string[];
  hasOlderArchives: boolean;
  excludedVariantCount: number;
  emptyArchives: boolean;
  lastSyncCheckedAt: number;
  lastManualRefreshAt: number;
  fromCacheOnly: boolean;
  syncNotice?: string;
}

export function getRefreshCooldownRemainingMs(
  lastManualRefreshAt: number,
  nowMs: number = Date.now(),
): number {
  if (!lastManualRefreshAt) return 0;
  const elapsed = nowMs - lastManualRefreshAt;
  const remaining = APP_CONFIG.chessComApi.refreshCooldownMs - elapsed;
  return remaining > 0 ? remaining : 0;
}

export function isSyncStale(lastSyncCheckedAt: number, nowMs: number = Date.now()): boolean {
  if (!lastSyncCheckedAt) return true;
  return nowMs - lastSyncCheckedAt > APP_CONFIG.chessComApi.syncStaleMs;
}

export async function loadCachedUserSnapshot(rawUsername: string): Promise<LoadUserGamesResult | null> {
  const clean = normalizeUsername(rawUsername);
  const syncRecord = await getUserSyncRecord(clean);
  if (!syncRecord) return null;
  const games = await getUserGames(clean);
  const loadedSet = new Set(syncRecord.loadedArchiveUrls);
  const hasOlderArchives = syncRecord.archiveUrls.some((u) => !loadedSet.has(u));
  const displayUsername = resolveDisplayUsername(
    rawUsername,
    syncRecord.profile,
    games,
    syncRecord.displayUsername,
  );

  return {
    username: clean,
    displayUsername,
    profile: syncRecord.profile,
    games,
    archiveUrls: syncRecord.archiveUrls,
    loadedArchiveUrls: syncRecord.loadedArchiveUrls,
    hasOlderArchives,
    excludedVariantCount: syncRecord.excludedVariantCount,
    emptyArchives: syncRecord.archiveUrls.length === 0,
    lastSyncCheckedAt: syncRecord.lastSyncCheckedAt,
    lastManualRefreshAt: syncRecord.lastManualRefreshAt,
    fromCacheOnly: true,
  };
}

export class SyncService {
  private readonly client: ChessComApiClient;
  private readonly nowFn: () => number;

  constructor(client: ChessComApiClient = defaultChessComClient, nowFn: () => number = () => Date.now()) {
    this.client = client;
    this.nowFn = nowFn;
  }

  private async fetchAndPersistArchive(
    username: string,
    archiveUrl: string,
    revalidateCache: boolean,
    callbacks: SyncStatusCallback,
    signal?: AbortSignal,
  ): Promise<{ newGamesCount: number; excludedVariants: number }> {
    const parsed = parseArchiveYearMonth(archiveUrl) ?? { year: 1970, month: 1 };
    const now = this.nowFn();
    const monthEnded = isArchiveMonthEnded(parsed.year, parsed.month, now);

    const rawGames = await this.client.fetchMonthlyArchive(archiveUrl, {
      revalidateCache,
      signal,
      onRateLimitWait: callbacks.onRateLimitWait,
    });

    const normalized: GameSummary[] = [];
    let excludedVariants = 0;

    for (const raw of rawGames) {
      const game = normalizeRawGame(raw, archiveUrl, username);
      if (game) {
        normalized.push(game);
      } else {
        excludedVariants += 1;
      }
    }

    await saveGames(normalized);
    const updatedMeta: ArchiveMeta = {
      url: archiveUrl,
      username,
      year: parsed.year,
      month: parsed.month,
      lastFetchedAt: now,
      finalizedAfterMonthEnd: monthEnded,
      gameIds: normalized.map((g) => g.id),
      excludedVariantCount: excludedVariants,
    };
    await saveArchiveMeta(updatedMeta);

    return {
      newGamesCount: normalized.length,
      excludedVariants,
    };
  }

  private async computeExcludedVariantTotal(username: string): Promise<number> {
    const archives = await getUserArchives(username);
    return archives.reduce((sum, item) => sum + (item.excludedVariantCount ?? 0), 0);
  }

  async syncUser(
    rawUsername: string,
    options: {
      mode: 'open' | 'manual';
      signal?: AbortSignal;
    } & SyncStatusCallback,
  ): Promise<LoadUserGamesResult> {
    const username = normalizeUsername(rawUsername);
    const now = this.nowFn();
    const existingSync = await getUserSyncRecord(username);

    if (options.mode === 'manual' && existingSync) {
      const remaining = getRefreshCooldownRemainingMs(existingSync.lastManualRefreshAt, now);
      if (remaining > 0) {
        const cached = await loadCachedUserSnapshot(rawUsername);
        const secs = Math.ceil(remaining / 1000);
        const mins = Math.floor(secs / 60);
        const remSecs = secs % 60;
        const waitText = mins > 0 ? `${mins}m ${remSecs}s` : `${remSecs}s`;
        if (cached) {
          return {
            ...cached,
            syncNotice: `Refresh is on cooldown. Please wait ${waitText} before checking Chess.com again.`,
          };
        }
      }
    }

    // On app open: if cached sync exists and was checked within the last hour, return cache directly.
    if (options.mode === 'open' && existingSync && !isSyncStale(existingSync.lastSyncCheckedAt, now)) {
      const cached = await loadCachedUserSnapshot(rawUsername);
      if (cached) {
        if (cached.displayUsername !== existingSync.displayUsername) {
          await saveUserSyncRecord({
            ...existingSync,
            displayUsername: cached.displayUsername,
          });
        }
        return cached;
      }
    }

    const revalidateCache = options.mode === 'manual' || Boolean(existingSync);
    const initialDisplay = rawUsername.trim() || username;

    options.onStatusMessage?.(`Checking Chess.com profile for ${initialDisplay}…`);
    const profile = await this.client.fetchPlayerProfile(username, {
      revalidateCache,
      signal: options.signal,
      onRateLimitWait: options.onRateLimitWait,
    });

    const profileDisplay = resolveDisplayUsername(
      rawUsername,
      profile,
      undefined,
      existingSync?.displayUsername,
    );

    options.onStatusMessage?.(`Fetching game archives for ${profileDisplay}…`);
    const archiveUrls = await this.client.fetchArchives(username, {
      revalidateCache,
      signal: options.signal,
      onRateLimitWait: options.onRateLimitWait,
    });

    const existingArchives = await getUserArchives(username);
    const loadedSet = new Set(existingSync?.loadedArchiveUrls ?? []);

    if (archiveUrls.length === 0) {
      const record: UserSyncRecord = {
        username,
        displayUsername: profileDisplay,
        profile,
        archiveUrls: [],
        loadedArchiveUrls: [],
        excludedVariantCount: 0,
        lastSyncCheckedAt: now,
        lastManualRefreshAt:
          options.mode === 'manual' ? now : (existingSync?.lastManualRefreshAt ?? 0),
      };
      await saveUserSyncRecord(record);
      return {
        username,
        displayUsername: profileDisplay,
        profile,
        games: [],
        archiveUrls: [],
        loadedArchiveUrls: [],
        hasOlderArchives: false,
        excludedVariantCount: 0,
        emptyArchives: true,
        lastSyncCheckedAt: record.lastSyncCheckedAt,
        lastManualRefreshAt: record.lastManualRefreshAt,
        fromCacheOnly: false,
      };
    }

    // Sequential sync:
    // 1. Any previously loaded archive whose month has now ended and wasn't finalized after month end (re-check once!)
    // 2. The newest archive month
    const newestUrl = archiveUrls[archiveUrls.length - 1];
    const urlsToSync: string[] = [];

    for (const meta of existingArchives) {
      if (
        meta.url !== newestUrl &&
        !meta.finalizedAfterMonthEnd &&
        isArchiveMonthEnded(meta.year, meta.month, now)
      ) {
        urlsToSync.push(meta.url);
      }
    }
    urlsToSync.push(newestUrl);

    for (const url of urlsToSync) {
      const parsed = parseArchiveYearMonth(url);
      const label = parsed ? `${parsed.year}/${String(parsed.month).padStart(2, '0')}` : url;
      options.onStatusMessage?.(`Syncing ${label} games…`);

      await this.fetchAndPersistArchive(
        username,
        url,
        revalidateCache,
        options,
        options.signal,
      );
      loadedSet.add(url);
    }

    let games = await getUserGames(username);
    if (games.length === 0 && archiveUrls.length > 1) {
      const prevUrl = archiveUrls[archiveUrls.length - 2];
      if (!loadedSet.has(prevUrl)) {
        const parsed = parseArchiveYearMonth(prevUrl);
        const label = parsed ? `${parsed.year}/${String(parsed.month).padStart(2, '0')}` : prevUrl;
        options.onStatusMessage?.(`Newest month is empty; checking ${label}…`);
        await this.fetchAndPersistArchive(
          username,
          prevUrl,
          false,
          options,
          options.signal,
        );
        loadedSet.add(prevUrl);
        games = await getUserGames(username);
      }
    }

    const displayUsername = resolveDisplayUsername(
      rawUsername,
      profile,
      games,
      existingSync?.displayUsername,
    );
    const excludedVariantCount = await this.computeExcludedVariantTotal(username);
    const loadedArchiveUrls = archiveUrls.filter((u) => loadedSet.has(u));
    const hasOlderArchives = archiveUrls.some((u) => !loadedSet.has(u));
    const nextManualRefreshAt =
      options.mode === 'manual' ? now : (existingSync?.lastManualRefreshAt ?? 0);

    const updatedSync: UserSyncRecord = {
      username,
      displayUsername,
      profile,
      archiveUrls,
      loadedArchiveUrls,
      excludedVariantCount,
      lastSyncCheckedAt: now,
      lastManualRefreshAt: nextManualRefreshAt,
    };
    await saveUserSyncRecord(updatedSync);

    return {
      username,
      displayUsername,
      profile,
      games,
      archiveUrls,
      loadedArchiveUrls,
      hasOlderArchives,
      excludedVariantCount,
      emptyArchives: false,
      lastSyncCheckedAt: now,
      lastManualRefreshAt: nextManualRefreshAt,
      fromCacheOnly: false,
    };
  }

  async loadOlderMonth(
    rawUsername: string,
    callbacks: SyncStatusCallback & { signal?: AbortSignal } = {},
  ): Promise<LoadUserGamesResult> {
    const username = normalizeUsername(rawUsername);
    const syncRecord = await getUserSyncRecord(username);
    if (!syncRecord) {
      throw new ChessComApiError('USER_NOT_FOUND', 'Load a player first before fetching older months.');
    }

    const loadedSet = new Set(syncRecord.loadedArchiveUrls);
    let nextOlderUrl: string | undefined;
    for (let i = syncRecord.archiveUrls.length - 1; i >= 0; i--) {
      if (!loadedSet.has(syncRecord.archiveUrls[i])) {
        nextOlderUrl = syncRecord.archiveUrls[i];
        break;
      }
    }

    if (!nextOlderUrl) {
      const cached = await loadCachedUserSnapshot(rawUsername);
      if (cached) return cached;
      throw new ChessComApiError('EMPTY_ARCHIVES', 'All available monthly archives have been loaded.');
    }

    const parsed = parseArchiveYearMonth(nextOlderUrl);
    const label = parsed ? `${parsed.year}/${String(parsed.month).padStart(2, '0')}` : nextOlderUrl;
    callbacks.onStatusMessage?.(`Loading ${label} games…`);

    await this.fetchAndPersistArchive(
      username,
      nextOlderUrl,
      false,
      callbacks,
      callbacks.signal,
    );

    loadedSet.add(nextOlderUrl);
    const loadedArchiveUrls = syncRecord.archiveUrls.filter((u) => loadedSet.has(u));
    const hasOlderArchives = syncRecord.archiveUrls.some((u) => !loadedSet.has(u));
    const excludedVariantCount = await this.computeExcludedVariantTotal(username);

    const games = await getUserGames(username);
    const displayUsername = resolveDisplayUsername(
      rawUsername,
      syncRecord.profile,
      games,
      syncRecord.displayUsername,
    );

    const updatedSync: UserSyncRecord = {
      ...syncRecord,
      displayUsername,
      loadedArchiveUrls,
      excludedVariantCount,
    };
    await saveUserSyncRecord(updatedSync);

    return {
      username,
      displayUsername,
      profile: updatedSync.profile,
      games,
      archiveUrls: updatedSync.archiveUrls,
      loadedArchiveUrls,
      hasOlderArchives,
      excludedVariantCount,
      emptyArchives: false,
      lastSyncCheckedAt: updatedSync.lastSyncCheckedAt,
      lastManualRefreshAt: updatedSync.lastManualRefreshAt,
      fromCacheOnly: false,
    };
  }
}

export const defaultSyncService = new SyncService();
