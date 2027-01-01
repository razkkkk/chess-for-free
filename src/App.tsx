import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutView } from './components/AboutView';
import { AnalysisView } from './components/AnalysisView';
import { GamesView } from './components/GamesView';
import { HomeView } from './components/HomeView';
import {
  BoardIcon,
  HomeIcon,
  InfoIcon,
  ListIcon,
  MoonIcon,
  SunIcon,
} from './components/Icons';
import { APP_CONFIG } from './config/appConfig';
import { defaultAnalysisScheduler } from './engine/analysisScheduler';
import { getAdaptiveAnalysisDepth } from './engine/gameEvaluator';
import { classifyGameFromRaw } from './engine/moveClassifier';
import { AnalysisCancelledError } from './engine/stockfishWorker';
import {
  getOrReclassifyGameAnalysis,
  loadAndReclassifyUserAnalyses,
} from './services/analysisService';
import { ChessComApiError } from './services/chessComApi';
import {
  clearAllCachedData,
  DEFAULT_VOICE_PREFERENCES,
  getPreference,
  getStoredTheme,
  getStoredVoicePreferences,
  saveClassifiedAnalysis,
  saveRawAnalysis,
  setPreference,
  setStoredTheme,
  setStoredVoicePreferences,
} from './services/storage';
import { defaultSyncService, loadCachedUserSnapshot } from './services/syncService';
import { cancelSpeech } from './services/voiceCommentary';
import type {
  AppScreen,
  ClassifiedGameAnalysis,
  GameFilterState,
  GameSummary,
  PlayerProfile,
  ThemeMode,
  VoicePreferences,
} from './types/chess';
import { isValidUsername } from './utils/chessComNormalize';
import { parseGameTimeline } from './utils/pgnTimeline';

function getInitialSystemTheme(): ThemeMode {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function App() {
  const [screen, setScreen] = useState<AppScreen>('home');
  const [theme, setTheme] = useState<ThemeMode>(getInitialSystemTheme);
  const [jokesEnabled, setJokesEnabled] = useState<boolean>(true);
  const [voicePrefs, setVoicePrefs] = useState<VoicePreferences>({ ...DEFAULT_VOICE_PREFERENCES });
  const [activeUsername, setActiveUsername] = useState('');
  const [displayUsername, setDisplayUsername] = useState('');
  const [profile, setProfile] = useState<PlayerProfile | undefined>(undefined);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [classifiedAnalyses, setClassifiedAnalyses] = useState<ClassifiedGameAnalysis[]>([]);
  const [loadedArchiveUrls, setLoadedArchiveUrls] = useState<string[]>([]);
  const [hasOlderArchives, setHasOlderArchives] = useState(false);
  const [excludedVariantCount, setExcludedVariantCount] = useState(0);
  const [emptyArchives, setEmptyArchives] = useState(false);
  const [lastManualRefreshAt, setLastManualRefreshAt] = useState(0);
  const [filters, setFilters] = useState<GameFilterState>({
    timeClass: 'all',
    result: 'all',
  });
  const [selectedGame, setSelectedGame] = useState<GameSummary | null>(null);
  const [cacheGeneration, setCacheGeneration] = useState(0);
  const [syncGeneration, setSyncGeneration] = useState(0);

  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [rateLimitNotice, setRateLimitNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [bgStatus, setBgStatus] = useState<{
    running: boolean;
    completedInBatch: number;
    totalInBatch: number;
    currentGameLabel?: string;
    pausedReason?: 'hidden' | 'priority' | null;
  }>({
    running: false,
    completedInBatch: 0,
    totalInBatch: 0,
    pausedReason: null,
  });

  const abortRef = useRef<AbortController | null>(null);
  const bgRunTokenRef = useRef(0);
  const bgCancelCurrentRef = useRef<(() => void) | null>(null);
  const activeUsernameRef = useRef('');
  const hasExplicitThemeRef = useRef(false);
  const hasChangedVoicePrefsRef = useRef(false);

  useEffect(() => {
    activeUsernameRef.current = activeUsername;
  }, [activeUsername]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      if (!hasExplicitThemeRef.current) {
        setTheme(e.matches ? 'dark' : 'light');
      }
    };
    media.addEventListener?.('change', handleSystemThemeChange);
    return () => {
      media.removeEventListener?.('change', handleSystemThemeChange);
    };
  }, []);

  useEffect(() => {
    document.title = APP_CONFIG.appName;
  }, []);

  useEffect(() => {
    const updateVis = () => {
      setBgStatus((prev) => {
        if (!prev.running) return prev;
        if (document.visibilityState === 'hidden') {
          return { ...prev, pausedReason: 'hidden' };
        }
        return { ...prev, pausedReason: screen === 'analysis' ? 'priority' : null };
      });
    };
    document.addEventListener('visibilitychange', updateVis);
    return () => document.removeEventListener('visibilitychange', updateVis);
  }, [screen]);

  const upsertClassifiedAnalysis = useCallback((item: ClassifiedGameAnalysis) => {
    setClassifiedAnalyses((prev) => {
      const filtered = prev.filter((x) => x.gameId !== item.gameId);
      return [item, ...filtered].sort((a, b) => b.endTime - a.endTime);
    });
  }, []);

  const analyzedGameIds = useMemo(
    () => new Set(classifiedAnalyses.map((c) => c.gameId)),
    [classifiedAnalyses],
  );

  const stopBackgroundQueue = useCallback(() => {
    bgRunTokenRef.current += 1;
    bgCancelCurrentRef.current?.();
    bgCancelCurrentRef.current = null;
    defaultAnalysisScheduler.cancelAllLowPriority();
    setBgStatus({
      running: false,
      completedInBatch: 0,
      totalInBatch: 0,
      pausedReason: null,
    });
  }, []);

  const runBackgroundBatch = useCallback(
    async (username: string, candidateGames: GameSummary[], maxCount: number) => {
      const token = ++bgRunTokenRef.current;
      const sorted = candidateGames.slice().sort((a, b) => b.endTime - a.endTime);
      const pendingGames: GameSummary[] = [];

      for (const game of sorted) {
        if (pendingGames.length >= maxCount) break;
        const already = await getOrReclassifyGameAnalysis(game).catch(() => null);
        if (token !== bgRunTokenRef.current || activeUsernameRef.current !== username) return;
        if (already) {
          upsertClassifiedAnalysis(already);
          continue;
        }
        const timeline = parseGameTimeline(game.pgn);
        if (!timeline.error && timeline.plies.length > 0) {
          pendingGames.push(game);
        }
      }

      if (pendingGames.length === 0) {
        setBgStatus({
          running: false,
          completedInBatch: 0,
          totalInBatch: 0,
          pausedReason: null,
        });
        return;
      }

      const depth = getAdaptiveAnalysisDepth();
      setBgStatus({
        running: true,
        completedInBatch: 0,
        totalInBatch: pendingGames.length,
        currentGameLabel: `vs ${pendingGames[0].opponent.username}`,
        pausedReason:
          typeof document !== 'undefined' && document.visibilityState === 'hidden'
            ? 'hidden'
            : null,
      });

      let completed = 0;

      for (const game of pendingGames) {
        if (token !== bgRunTokenRef.current || activeUsernameRef.current !== username) {
          return;
        }

        // Re-check right before scheduling in case user already analyzed it by opening Analysis
        const existing = await getOrReclassifyGameAnalysis(game).catch(() => null);
        if (existing) {
          upsertClassifiedAnalysis(existing);
          completed += 1;
          setBgStatus((prev) => ({ ...prev, completedInBatch: completed }));
          continue;
        }

        const timeline = parseGameTimeline(game.pgn);
        if (timeline.error || timeline.plies.length === 0) {
          completed += 1;
          continue;
        }

        setBgStatus((prev) => ({
          ...prev,
          currentGameLabel: `vs ${game.opponent.username}`,
        }));

        const handle = defaultAnalysisScheduler.scheduleGameAnalysis({
          gameId: game.id,
          timeline,
          priority: 'low',
          depth,
        });
        bgCancelCurrentRef.current = handle.cancel;

        try {
          const raw = await handle.promise;
          if (token !== bgRunTokenRef.current || activeUsernameRef.current !== username) {
            return;
          }
          await saveRawAnalysis(raw).catch(() => undefined);
          const classified = classifyGameFromRaw(game, timeline, raw);
          await saveClassifiedAnalysis(classified).catch(() => undefined);
          upsertClassifiedAnalysis(classified);
          completed += 1;
          setBgStatus((prev) => ({
            ...prev,
            completedInBatch: completed,
          }));
        } catch (err) {
          if (err instanceof AnalysisCancelledError) {
            return;
          }
          completed += 1;
        } finally {
          bgCancelCurrentRef.current = null;
        }
      }

      if (token === bgRunTokenRef.current) {
        setBgStatus({
          running: false,
          completedInBatch: completed,
          totalInBatch: pendingGames.length,
          pausedReason: null,
        });
      }
    },
    [upsertClassifiedAnalysis],
  );

  const applySnapshot = useCallback(
    async (snap: {
      username: string;
      displayUsername: string;
      profile?: PlayerProfile;
      games: GameSummary[];
      loadedArchiveUrls: string[];
      hasOlderArchives: boolean;
      excludedVariantCount: number;
      emptyArchives: boolean;
      lastManualRefreshAt: number;
      syncNotice?: string;
    }) => {
      setActiveUsername(snap.username);
      setDisplayUsername(snap.displayUsername);
      setProfile(snap.profile);
      setGames(snap.games);
      setLoadedArchiveUrls(snap.loadedArchiveUrls);
      setHasOlderArchives(snap.hasOlderArchives);
      setExcludedVariantCount(snap.excludedVariantCount);
      setEmptyArchives(snap.emptyArchives);
      setLastManualRefreshAt(snap.lastManualRefreshAt);
      setSyncNotice(snap.syncNotice ?? null);

      const cachedClassified = await loadAndReclassifyUserAnalyses(
        snap.username,
        snap.games,
      ).catch(() => []);
      setClassifiedAnalyses(cachedClassified);
      return cachedClassified;
    },
    [],
  );

  const runSync = useCallback(
    async (rawName: string, mode: 'open' | 'manual') => {
      if (!isValidUsername(rawName)) {
        setErrorMessage(
          'Please enter a valid Chess.com username (letters, numbers, underscores, or hyphens).',
        );
        return;
      }

      stopBackgroundQueue();
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setErrorMessage(null);
      setSyncNotice(null);
      setRateLimitNotice(null);

      // Immediately render cached games + cached player totals if available
      const cached = await loadCachedUserSnapshot(rawName);
      if (cached) {
        await applySnapshot(cached);
      } else {
        setActiveUsername('');
        setDisplayUsername('');
        setProfile(undefined);
        setGames([]);
        setClassifiedAnalyses([]);
        setLoadedArchiveUrls([]);
        setHasOlderArchives(false);
        setExcludedVariantCount(0);
        setEmptyArchives(false);
      }

      setLoading(true);
      setStatusMessage(mode === 'manual' ? 'Refreshing games from Chess.com…' : null);

      try {
        const result = await defaultSyncService.syncUser(rawName, {
          mode,
          signal: controller.signal,
          onStatusMessage: (msg) => setStatusMessage(msg),
          onRateLimitWait: ({ waitMs, attempt, maxAttempts }) => {
            const secs = Math.max(1, Math.ceil(waitMs / 1000));
            setRateLimitNotice(
              `Chess.com asked us to slow down (HTTP 429). Retrying in ${secs}s (attempt ${attempt}/${maxAttempts})…`,
            );
          },
        });
        if (!controller.signal.aborted) {
          await setPreference('lastUsername', result.displayUsername).catch(() => undefined);
          await applySnapshot(result);
          setSyncGeneration((g) => g + 1);
          setRateLimitNotice(null);
          setStatusMessage(null);
          if (result.games.length > 0) {
            void runBackgroundBatch(
              result.username,
              result.games,
              APP_CONFIG.home.initialBackgroundAnalyzeCount,
            );
          }
        }
      } catch (err) {
        if (err instanceof ChessComApiError && err.code === 'ABORTED') {
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Unable to fetch games from Chess.com right now.';
        setErrorMessage(msg);
        setRateLimitNotice(null);
        setStatusMessage(null);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [applySnapshot, runBackgroundBatch, stopBackgroundQueue],
  );

  // Restore theme, jokes preference, voice preferences, and last username on startup
  useEffect(() => {
    let active = true;
    (async () => {
      const savedTheme = await getStoredTheme();
      if (active && savedTheme && !hasExplicitThemeRef.current) {
        hasExplicitThemeRef.current = true;
        setTheme(savedTheme);
      }
      const savedJokes = await getPreference<boolean>('jokesEnabled').catch(() => undefined);
      if (active && typeof savedJokes === 'boolean') {
        setJokesEnabled(savedJokes);
      }
      const savedVoicePrefs = await getStoredVoicePreferences();
      if (active && !hasChangedVoicePrefsRef.current) {
        setVoicePrefs(savedVoicePrefs);
        if (savedVoicePrefs.muted) {
          cancelSpeech();
        }
      }
      const savedUser = await getPreference<string>('lastUsername').catch(() => undefined);
      if (active && savedUser) {
        await runSync(savedUser, 'open');
      }
    })();
    return () => {
      active = false;
      abortRef.current?.abort();
      stopBackgroundQueue();
      cancelSpeech();
    };
  }, [runSync, stopBackgroundQueue]);

  const handleToggleTheme = () => {
    hasExplicitThemeRef.current = true;
    const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    void setStoredTheme(next);
  };

  const handleToggleJokes = () => {
    const next = !jokesEnabled;
    setJokesEnabled(next);
    void setPreference('jokesEnabled', next).catch(() => undefined);
  };

  const handleVoicePrefsChange = useCallback((next: VoicePreferences) => {
    hasChangedVoicePrefsRef.current = true;
    setVoicePrefs(next);
    void setStoredVoicePreferences(next);
  }, []);

  const handleLoadOlderMonth = async () => {
    if (!activeUsername) return;
    setErrorMessage(null);
    setRateLimitNotice(null);
    setLoadingOlder(true);
    try {
      const res = await defaultSyncService.loadOlderMonth(displayUsername || activeUsername, {
        onStatusMessage: (msg) => setStatusMessage(msg),
        onRateLimitWait: ({ waitMs, attempt, maxAttempts }) => {
          const secs = Math.max(1, Math.ceil(waitMs / 1000));
          setRateLimitNotice(
            `Chess.com rate limit (HTTP 429). Retrying in ${secs}s (attempt ${attempt}/${maxAttempts})…`,
          );
        },
      });
      await applySnapshot(res);
      setStatusMessage(null);
      setRateLimitNotice(null);
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load older games.';
      setErrorMessage(msg);
      return null;
    } finally {
      setLoadingOlder(false);
      setStatusMessage(null);
    }
  };

  const handleAnalyzeMore = async () => {
    if (!activeUsername || bgStatus.running) return;
    let candidateGames = games;
    const hasUnanalyzed = candidateGames.some((g) => !analyzedGameIds.has(g.id));
    if (!hasUnanalyzed && hasOlderArchives) {
      const olderRes = await handleLoadOlderMonth();
      if (olderRes) {
        candidateGames = olderRes.games;
      }
    }
    void runBackgroundBatch(
      activeUsername,
      candidateGames,
      APP_CONFIG.home.analyzeMoreBatchCount,
    );
  };

  const handleClearCache = async () => {
    stopBackgroundQueue();
    abortRef.current?.abort();
    await clearAllCachedData();
    await setPreference('lastUsername', '').catch(() => undefined);
    setActiveUsername('');
    setDisplayUsername('');
    setProfile(undefined);
    setGames([]);
    setClassifiedAnalyses([]);
    setLoadedArchiveUrls([]);
    setHasOlderArchives(false);
    setExcludedVariantCount(0);
    setEmptyArchives(false);
    setLastManualRefreshAt(0);
    setSelectedGame(null);
    setErrorMessage(null);
    setSyncNotice(null);
    setStatusMessage(null);
    setRateLimitNotice(null);
    setCacheGeneration((g) => g + 1);
  };

  const scrollTopOnScreenChange = () => {
    if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && !/jsdom/i.test(navigator.userAgent)) {
      window.scrollTo?.({ top: 0 });
    }
  };

  const handleSelectGame = (game: GameSummary) => {
    setSelectedGame(game);
    setScreen('analysis');
    scrollTopOnScreenChange();
    if (bgStatus.running) {
      setBgStatus((prev) => ({ ...prev, pausedReason: 'priority' }));
    }
  };

  const handleNavigate = (nextScreen: AppScreen) => {
    if (nextScreen !== 'analysis') {
      cancelSpeech();
    }
    setScreen(nextScreen);
    if (nextScreen === 'analysis') {
      scrollTopOnScreenChange();
    }
    if (bgStatus.running) {
      setBgStatus((prev) => ({
        ...prev,
        pausedReason:
          document.visibilityState === 'hidden'
            ? 'hidden'
            : nextScreen === 'analysis'
              ? 'priority'
              : null,
      }));
    }
  };

  const logoSrc = `${(import.meta.env.BASE_URL ?? '/').replace(/\/$/, '')}/logo-transparent.png`;
  const appWords = APP_CONFIG.appName.trim().split(/\s+/);
  const brandLastWord = appWords.length > 1 ? appWords.pop() : undefined;
  const brandLeadingWords = appWords.join(' ');

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="header-inner">
          <button type="button" className="brand-button" onClick={() => handleNavigate('home')}>
            <img
              src={logoSrc}
              alt=""
              width={32}
              height={32}
              className="brand-logo-img"
            />
            <span className="brand-wordmark">
              {brandLeadingWords ? (
                <>
                  <span className="brand-wordmark-main">{brandLeadingWords}</span>{' '}
                  <span className="brand-wordmark-green">{brandLastWord}</span>
                </>
              ) : (
                <span className="brand-wordmark-main">{APP_CONFIG.appName}</span>
              )}
            </span>
          </button>

          <nav className="header-nav" aria-label="Main navigation">
            <button
              type="button"
              className="nav-tab"
              aria-current={screen === 'home' ? 'page' : undefined}
              onClick={() => handleNavigate('home')}
            >
              Home
            </button>
            <button
              type="button"
              className="nav-tab"
              aria-current={screen === 'games' ? 'page' : undefined}
              onClick={() => handleNavigate('games')}
            >
              Games{games.length > 0 ? ` (${games.length})` : ''}
            </button>
            <button
              type="button"
              className="nav-tab"
              aria-current={screen === 'analysis' ? 'page' : undefined}
              onClick={() => handleNavigate('analysis')}
            >
              Analysis
            </button>
            <button
              type="button"
              className="nav-tab"
              aria-current={screen === 'about' ? 'page' : undefined}
              onClick={() => handleNavigate('about')}
            >
              About
            </button>
          </nav>

          <div className="header-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={handleToggleTheme}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            >
              {theme === 'light' ? <MoonIcon /> : <SunIcon />}
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>

        <nav className="mobile-nav" aria-label="Mobile navigation">
          <button
            type="button"
            className="mobile-nav-btn"
            aria-current={screen === 'home' ? 'page' : undefined}
            onClick={() => handleNavigate('home')}
          >
            <HomeIcon />
            <span>Home</span>
          </button>
          <button
            type="button"
            className="mobile-nav-btn"
            aria-current={screen === 'games' ? 'page' : undefined}
            onClick={() => handleNavigate('games')}
          >
            <ListIcon />
            <span>Games</span>
          </button>
          <button
            type="button"
            className="mobile-nav-btn"
            aria-current={screen === 'analysis' ? 'page' : undefined}
            onClick={() => handleNavigate('analysis')}
          >
            <BoardIcon />
            <span>Analysis</span>
          </button>
          <button
            type="button"
            className="mobile-nav-btn"
            aria-current={screen === 'about' ? 'page' : undefined}
            onClick={() => handleNavigate('about')}
          >
            <InfoIcon />
            <span>About</span>
          </button>
        </nav>
      </header>

      <main className="main-content stack-md">
        {statusMessage && (
          <div className="banner banner-info" role="status">
            {statusMessage}
          </div>
        )}
        {rateLimitNotice && (
          <div className="banner banner-warn" role="status">
            {rateLimitNotice}
          </div>
        )}
        {syncNotice && (
          <div className="banner banner-warn" role="status">
            {syncNotice}
          </div>
        )}
        {errorMessage && (
          <div className="banner banner-error" role="alert">
            {errorMessage}
          </div>
        )}

        {screen === 'home' && (
          <HomeView
            key={cacheGeneration}
            formResetKey={`${cacheGeneration}-${syncGeneration}`}
            activeUsername={displayUsername || activeUsername}
            profile={profile}
            games={games}
            classifiedAnalyses={classifiedAnalyses}
            lastManualRefreshAt={lastManualRefreshAt}
            loading={loading}
            backgroundStatus={bgStatus}
            hasOlderArchives={hasOlderArchives}
            excludedVariantCount={excludedVariantCount}
            jokesEnabled={jokesEnabled}
            onToggleJokes={handleToggleJokes}
            onLoadUsername={(name) => {
              void runSync(name, 'open');
            }}
            onRefresh={() => {
              if (activeUsername) {
                void runSync(displayUsername || activeUsername, 'manual');
              }
            }}
            onAnalyzeMore={() => {
              void handleAnalyzeMore();
            }}
            onBrowseGames={() => handleNavigate('games')}
          />
        )}

        {screen === 'games' && (
          <GamesView
            activeUsername={displayUsername || activeUsername}
            games={games}
            analyzedGameIds={analyzedGameIds}
            loadedArchiveUrls={loadedArchiveUrls}
            hasOlderArchives={hasOlderArchives}
            excludedVariantCount={excludedVariantCount}
            emptyArchives={emptyArchives}
            loading={loading}
            loadingOlder={loadingOlder}
            filters={filters}
            onFiltersChange={setFilters}
            onLoadOlderMonth={() => {
              void handleLoadOlderMonth();
            }}
            onSelectGame={handleSelectGame}
          />
        )}

        {screen === 'analysis' && (
          <AnalysisView
            key={selectedGame?.id ?? 'none'}
            game={selectedGame}
            jokesEnabled={jokesEnabled}
            onToggleJokes={handleToggleJokes}
            voicePrefs={voicePrefs}
            onVoicePrefsChange={handleVoicePrefsChange}
            onAnalysisSaved={upsertClassifiedAnalysis}
            onBackToGames={() => handleNavigate('games')}
          />
        )}

        {screen === 'about' && (
          <AboutView
            cachedGamesCount={games.length}
            cachedAnalysesCount={classifiedAnalyses.length}
            onClearCache={handleClearCache}
          />
        )}
      </main>

      <footer className="site-footer">
        <div className="footer-inner">
          <span>
            {APP_CONFIG.appName} · {APP_CONFIG.licenseName} · Not affiliated with Chess.com
          </span>
          {APP_CONFIG.donationUrl && (
            <a href={APP_CONFIG.donationUrl} target="_blank" rel="noopener noreferrer">
              {APP_CONFIG.donationLabel}
            </a>
          )}
        </div>
      </footer>
    </div>
  );
}

export default App;
