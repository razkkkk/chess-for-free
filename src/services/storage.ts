import { APP_CONFIG } from '../config/appConfig';
import type {
  ArchiveMeta,
  ClassifiedGameAnalysis,
  GameSummary,
  RawGameAnalysis,
  ThemeMode,
  UserSyncRecord,
  VoicePreferences,
} from '../types/chess';
import { normalizeUsername } from '../utils/chessComNormalize';

const DB_NAME = 'chess-for-free-db';
const DB_VERSION = 2;

const STORE_GAMES = 'games';
const STORE_ARCHIVES = 'archives';
const STORE_SYNC_META = 'syncMeta';
const STORE_PREFERENCES = 'preferences';
const STORE_RAW_ANALYSES = 'rawAnalyses';
const STORE_CLASSIFIED_ANALYSES = 'classifiedAnalyses';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const upgradeTx = req.transaction;
      const oldVersion = event.oldVersion ?? 0;
      if (!db.objectStoreNames.contains(STORE_GAMES)) {
        const gamesStore = db.createObjectStore(STORE_GAMES, { keyPath: 'id' });
        gamesStore.createIndex('byUser', 'searchedUsername', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ARCHIVES)) {
        const archivesStore = db.createObjectStore(STORE_ARCHIVES, { keyPath: 'url' });
        archivesStore.createIndex('byUser', 'username', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_META)) {
        db.createObjectStore(STORE_SYNC_META, { keyPath: 'username' });
      }
      if (!db.objectStoreNames.contains(STORE_PREFERENCES)) {
        db.createObjectStore(STORE_PREFERENCES, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_RAW_ANALYSES)) {
        db.createObjectStore(STORE_RAW_ANALYSES, { keyPath: 'gameId' });
      } else if (oldVersion < 2 && upgradeTx) {
        upgradeTx.objectStore(STORE_RAW_ANALYSES).clear();
      }
      if (!db.objectStoreNames.contains(STORE_CLASSIFIED_ANALYSES)) {
        const clsStore = db.createObjectStore(STORE_CLASSIFIED_ANALYSES, { keyPath: 'gameId' });
        clsStore.createIndex('byUser', 'searchedUsername', { unique: false });
      } else if (oldVersion < 2 && upgradeTx) {
        upgradeTx.objectStore(STORE_CLASSIFIED_ANALYSES).clear();
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
  return dbPromise;
}

export function resetDbConnectionForTests(): void {
  dbPromise = null;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

export async function getUserSyncRecord(username: string): Promise<UserSyncRecord | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_SYNC_META, 'readonly');
  return requestToPromise<UserSyncRecord | undefined>(
    tx.objectStore(STORE_SYNC_META).get(normalizeUsername(username)),
  );
}

export async function saveUserSyncRecord(record: UserSyncRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_SYNC_META, 'readwrite');
  tx.objectStore(STORE_SYNC_META).put({
    ...record,
    username: normalizeUsername(record.username),
  });
  await txDone(tx);
}

export async function getUserArchives(username: string): Promise<ArchiveMeta[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_ARCHIVES, 'readonly');
  const index = tx.objectStore(STORE_ARCHIVES).index('byUser');
  return requestToPromise<ArchiveMeta[]>(index.getAll(normalizeUsername(username)));
}

export async function saveArchiveMeta(meta: ArchiveMeta): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_ARCHIVES, 'readwrite');
  tx.objectStore(STORE_ARCHIVES).put({
    ...meta,
    username: normalizeUsername(meta.username),
  });
  await txDone(tx);
}

export async function getUserGames(username: string): Promise<GameSummary[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_GAMES, 'readonly');
  const index = tx.objectStore(STORE_GAMES).index('byUser');
  const list = await requestToPromise<GameSummary[]>(index.getAll(normalizeUsername(username)));
  return list.sort((a, b) => b.endTime - a.endTime);
}

export async function saveGames(games: GameSummary[]): Promise<void> {
  if (games.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE_GAMES, 'readwrite');
  const store = tx.objectStore(STORE_GAMES);
  for (const game of games) {
    store.put(game);
  }
  await txDone(tx);
}

export async function getPreference<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_PREFERENCES, 'readonly');
  const row = await requestToPromise<{ key: string; value: T } | undefined>(
    tx.objectStore(STORE_PREFERENCES).get(key),
  );
  return row?.value;
}

export async function setPreference<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_PREFERENCES, 'readwrite');
  tx.objectStore(STORE_PREFERENCES).put({ key, value });
  await txDone(tx);
}

export async function getStoredTheme(): Promise<ThemeMode | undefined> {
  try {
    return await getPreference<ThemeMode>('theme');
  } catch {
    return undefined;
  }
}

export async function setStoredTheme(theme: ThemeMode): Promise<void> {
  try {
    await setPreference('theme', theme);
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = {
  muted: !APP_CONFIG.speech.defaultEnabled,
  voiceURI: '',
  rate: APP_CONFIG.speech.defaultRate,
};

export function clampSpeechRate(rate: number): number {
  if (!Number.isFinite(rate)) return APP_CONFIG.speech.defaultRate;
  return Math.min(APP_CONFIG.speech.maxRate, Math.max(APP_CONFIG.speech.minRate, rate));
}

export async function getStoredVoicePreferences(): Promise<VoicePreferences> {
  try {
    const saved = await getPreference<Partial<VoicePreferences>>('voicePreferences');
    if (!saved || typeof saved !== 'object') {
      return { ...DEFAULT_VOICE_PREFERENCES };
    }
    return {
      muted:
        typeof saved.muted === 'boolean' ? saved.muted : DEFAULT_VOICE_PREFERENCES.muted,
      voiceURI: typeof saved.voiceURI === 'string' ? saved.voiceURI : '',
      rate:
        typeof saved.rate === 'number'
          ? clampSpeechRate(saved.rate)
          : APP_CONFIG.speech.defaultRate,
    };
  } catch {
    return { ...DEFAULT_VOICE_PREFERENCES };
  }
}

export async function setStoredVoicePreferences(prefs: VoicePreferences): Promise<void> {
  try {
    await setPreference<VoicePreferences>('voicePreferences', {
      muted: Boolean(prefs.muted),
      voiceURI: prefs.voiceURI,
      rate: clampSpeechRate(prefs.rate),
    });
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

export async function getRawAnalysis(gameId: string): Promise<RawGameAnalysis | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_RAW_ANALYSES, 'readonly');
  return requestToPromise<RawGameAnalysis | undefined>(tx.objectStore(STORE_RAW_ANALYSES).get(gameId));
}

export async function saveRawAnalysis(analysis: RawGameAnalysis): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_RAW_ANALYSES, 'readwrite');
  tx.objectStore(STORE_RAW_ANALYSES).put(analysis);
  await txDone(tx);
}

export async function getClassifiedAnalysis(
  gameId: string,
): Promise<ClassifiedGameAnalysis | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_CLASSIFIED_ANALYSES, 'readonly');
  return requestToPromise<ClassifiedGameAnalysis | undefined>(
    tx.objectStore(STORE_CLASSIFIED_ANALYSES).get(gameId),
  );
}

export async function saveClassifiedAnalysis(analysis: ClassifiedGameAnalysis): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_CLASSIFIED_ANALYSES, 'readwrite');
  tx.objectStore(STORE_CLASSIFIED_ANALYSES).put(analysis);
  await txDone(tx);
}

export async function getUserClassifiedAnalyses(
  username: string,
): Promise<ClassifiedGameAnalysis[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_CLASSIFIED_ANALYSES, 'readonly');
  const index = tx.objectStore(STORE_CLASSIFIED_ANALYSES).index('byUser');
  const list = await requestToPromise<ClassifiedGameAnalysis[]>(
    index.getAll(normalizeUsername(username)),
  );
  return list.sort((a, b) => b.endTime - a.endTime);
}

export async function clearAllCachedData(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(
    [
      STORE_GAMES,
      STORE_ARCHIVES,
      STORE_SYNC_META,
      STORE_RAW_ANALYSES,
      STORE_CLASSIFIED_ANALYSES,
    ],
    'readwrite',
  );
  tx.objectStore(STORE_GAMES).clear();
  tx.objectStore(STORE_ARCHIVES).clear();
  tx.objectStore(STORE_SYNC_META).clear();
  tx.objectStore(STORE_RAW_ANALYSES).clear();
  tx.objectStore(STORE_CLASSIFIED_ANALYSES).clear();
  await txDone(tx);
}
