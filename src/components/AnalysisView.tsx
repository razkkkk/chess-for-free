import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard, type Arrow, type ChessboardOptions } from 'react-chessboard';
import { APP_CONFIG } from '../config/appConfig';
import { defaultAnalysisScheduler, type AnalysisScheduler } from '../engine/analysisScheduler';
import { getAdaptiveAnalysisDepth } from '../engine/gameEvaluator';
import { classifyGameFromRaw } from '../engine/moveClassifier';
import { AnalysisCancelledError } from '../engine/stockfishWorker';
import { getOrReclassifyGameAnalysis } from '../services/analysisService';
import {
  clampSpeechRate,
  DEFAULT_VOICE_PREFERENCES,
  getRawAnalysis,
  getStoredVoicePreferences,
  saveClassifiedAnalysis,
  saveRawAnalysis,
  setStoredVoicePreferences,
} from '../services/storage';
import {
  cancelSpeech,
  getAvailableVoiceOptions,
  isSpeechSynthesisSupported,
  type SpeechVoiceOption,
  speakCommentaryLine,
  subscribeVoicesChanged,
} from '../services/voiceCommentary';
import type {
  AnalysisProgress,
  ClassifiedGameAnalysis,
  GameSummary,
  RawGameAnalysis,
  RawPositionEval,
  TimelinePly,
  VoicePreferences,
} from '../types/chess';
import { getMovedPieceDestinationSquare, getSquareOverlayCoords } from '../utils/boardBadge';
import { formatGameDate } from '../utils/chessComNormalize';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { EvalBar } from './EvalBar';
import {
  BackIcon,
  FirstIcon,
  FlipIcon,
  LastIcon,
  NextIcon,
  PrevIcon,
  SettingsIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from './Icons';
import { MoveCounterPanel } from './MoveCounterPanel';
import { MoveLabelIcon } from './MoveLabelIcon';

interface AnalysisViewProps {
  game: GameSummary | null;
  scheduler?: AnalysisScheduler;
  autoStartAnalysis?: boolean;
  jokesEnabled?: boolean;
  onToggleJokes?: () => void;
  voicePrefs?: VoicePreferences;
  onVoicePrefsChange?: (next: VoicePreferences) => void;
  onAnalysisSaved?: (classified: ClassifiedGameAnalysis) => void;
  onBackToGames: () => void;
}

interface MovePairRow {
  moveNumber: number;
  white?: TimelinePly;
  black?: TimelinePly;
}

function groupMovePairs(plies: TimelinePly[]): MovePairRow[] {
  const rows: MovePairRow[] = [];
  for (let i = 0; i < plies.length; i++) {
    const ply = plies[i];
    if (ply.color === 'w') {
      rows.push({ moveNumber: ply.moveNumber, white: ply });
    } else {
      const last = rows[rows.length - 1];
      if (last && last.moveNumber === ply.moveNumber && !last.black) {
        last.black = ply;
      } else {
        rows.push({ moveNumber: ply.moveNumber, black: ply });
      }
    }
  }
  return rows;
}

function uciToArrow(uci: string, color: string): Arrow | null {
  if (!uci || uci.length < 4) return null;
  return {
    startSquare: uci.slice(0, 2),
    endSquare: uci.slice(2, 4),
    color,
  };
}

export function AnalysisView({
  game,
  scheduler = defaultAnalysisScheduler,
  autoStartAnalysis = true,
  jokesEnabled = true,
  onToggleJokes,
  voicePrefs: voicePrefsProp,
  onVoicePrefsChange,
  onAnalysisSaved,
  onBackToGames,
}: AnalysisViewProps) {
  const [activePly, setActivePly] = useState<number>(-1);
  const [orientation, setOrientation] = useState<'white' | 'black'>(
    game?.playerColor ?? 'white',
  );
  const [rawAnalysis, setRawAnalysis] = useState<RawGameAnalysis | null>(null);
  const [classifiedAnalysis, setClassifiedAnalysis] = useState<ClassifiedGameAnalysis | null>(null);
  const [partialPositions, setPartialPositions] = useState<RawPositionEval[]>([]);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const speechSupported = isSpeechSynthesisSupported();
  const [internalVoicePrefs, setInternalVoicePrefs] = useState<VoicePreferences>({
    ...DEFAULT_VOICE_PREFERENCES,
  });
  const [voiceOptions, setVoiceOptions] = useState<SpeechVoiceOption[]>(() =>
    speechSupported ? getAvailableVoiceOptions() : [],
  );

  const cancelFnRef = useRef<(() => void) | null>(null);
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);
  const moveListScrollRef = useRef<HTMLDivElement | null>(null);
  const userChangedVoicePrefsRef = useRef(false);
  const targetDepth = useMemo(() => getAdaptiveAnalysisDepth(), []);

  const effectiveVoicePrefs = voicePrefsProp ?? internalVoicePrefs;

  const updateVoicePrefs = useCallback(
    (next: VoicePreferences) => {
      userChangedVoicePrefsRef.current = true;
      if (onVoicePrefsChange) {
        onVoicePrefsChange(next);
      } else {
        setInternalVoicePrefs(next);
        void setStoredVoicePreferences(next);
      }
    },
    [onVoicePrefsChange],
  );

  useEffect(() => {
    if (voicePrefsProp !== undefined) return;
    let active = true;
    (async () => {
      const saved = await getStoredVoicePreferences();
      if (active && !userChangedVoicePrefsRef.current) {
        setInternalVoicePrefs(saved);
        if (saved.muted) {
          cancelSpeech();
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [voicePrefsProp]);

  useEffect(() => {
    if (!speechSupported) return;
    const refreshVoices = () => {
      setVoiceOptions(getAvailableVoiceOptions());
    };
    refreshVoices();
    return subscribeVoicesChanged(refreshVoices);
  }, [speechSupported]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        cancelSpeech();
      }
    };
    const handlePageHide = () => {
      cancelSpeech();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      cancelSpeech();
    };
  }, []);

  const timeline = useMemo(() => {
    if (!game) return null;
    return parseGameTimeline(game.pgn);
  }, [game]);

  const movePairs = useMemo(() => {
    return timeline ? groupMovePairs(timeline.plies) : [];
  }, [timeline]);

  const totalPlies = timeline?.plies.length ?? 0;

  const startEngineAnalysis = useCallback(() => {
    if (!game || !timeline || timeline.error || timeline.plies.length === 0) return;

    cancelFnRef.current?.();
    setAnalyzing(true);
    setCancelled(false);
    setAnalysisError(null);
    setPartialPositions([]);
    setProgress({
      gameId: game.id,
      completed: 0,
      total: timeline.plies.length + 1,
      percent: 0,
    });

    const handle = scheduler.scheduleGameAnalysis({
      gameId: game.id,
      timeline,
      priority: 'high',
      depth: targetDepth,
      onProgress: (prog, partials) => {
        setProgress(prog);
        setPartialPositions(partials);
      },
    });
    cancelFnRef.current = handle.cancel;

    void handle.promise
      .then(async (result) => {
        await saveRawAnalysis(result).catch(() => undefined);
        const classified = classifyGameFromRaw(game, timeline, result);
        await saveClassifiedAnalysis(classified).catch(() => undefined);

        setRawAnalysis(result);
        setClassifiedAnalysis(classified);
        setPartialPositions(result.positions);
        setAnalyzing(false);
        setProgress(null);
        cancelFnRef.current = null;
        onAnalysisSaved?.(classified);
      })
      .catch((err) => {
        setAnalyzing(false);
        setProgress(null);
        cancelFnRef.current = null;
        if (err instanceof AnalysisCancelledError) {
          setCancelled(true);
          return;
        }
        setAnalysisError(err instanceof Error ? err.message : 'Stockfish analysis failed.');
      });
  }, [game, onAnalysisSaved, scheduler, targetDepth, timeline]);

  // Check cached classified / raw engine analysis first (reclassifying without Stockfish if rulesVersion changed)
  useEffect(() => {
    if (!game || !timeline || timeline.error || timeline.plies.length === 0) return;
    let mounted = true;

    (async () => {
      const resolved = await getOrReclassifyGameAnalysis(game, timeline).catch(() => null);
      if (!mounted) return;
      if (resolved) {
        const cachedRaw = await getRawAnalysis(game.id).catch(() => undefined);
        if (!mounted) return;
        setClassifiedAnalysis(resolved);
        if (cachedRaw) {
          setRawAnalysis(cachedRaw);
          setPartialPositions(cachedRaw.positions);
        }
        onAnalysisSaved?.(resolved);
      } else if (autoStartAnalysis) {
        startEngineAnalysis();
      }
    })();

    return () => {
      mounted = false;
      cancelFnRef.current?.();
      cancelFnRef.current = null;
    };
  }, [autoStartAnalysis, game, onAnalysisSaved, startEngineAnalysis, timeline]);

  const handleCancelAnalysis = () => {
    cancelFnRef.current?.();
    cancelFnRef.current = null;
    setAnalyzing(false);
    setCancelled(true);
    setProgress(null);
  };

  const speakForPly = useCallback(
    (plyIndex: number, prefs: VoicePreferences) => {
      if (prefs.muted || plyIndex < 0 || !classifiedAnalysis) {
        cancelSpeech();
        return;
      }
      const item = classifiedAnalysis.plies[plyIndex];
      if (!item) {
        cancelSpeech();
        return;
      }
      const line = jokesEnabled ? item.commentary : item.factualSummary;
      if (!speakCommentaryLine(line, prefs)) {
        cancelSpeech();
      }
    },
    [classifiedAnalysis, jokesEnabled],
  );

  const navigateToPly = useCallback(
    (nextPly: number) => {
      setActivePly(nextPly);
      speakForPly(nextPly, effectiveVoicePrefs);
    },
    [effectiveVoicePrefs, speakForPly],
  );

  const goFirst = useCallback(() => {
    navigateToPly(-1);
  }, [navigateToPly]);

  const goPrev = useCallback(() => {
    if (activePly <= -1) return;
    navigateToPly(Math.max(-1, activePly - 1));
  }, [activePly, navigateToPly]);

  const goNext = useCallback(() => {
    if (activePly >= totalPlies - 1) return;
    navigateToPly(Math.min(totalPlies - 1, activePly + 1));
  }, [activePly, navigateToPly, totalPlies]);

  const goLast = useCallback(() => {
    if (totalPlies <= 0 || activePly >= totalPlies - 1) return;
    navigateToPly(totalPlies - 1);
  }, [activePly, navigateToPly, totalPlies]);

  const toggleFlip = useCallback(
    () => setOrientation((prev) => (prev === 'white' ? 'black' : 'white')),
    [],
  );

  const handleToggleVoiceMute = () => {
    const nextMuted = !effectiveVoicePrefs.muted;
    const nextPrefs: VoicePreferences = {
      ...effectiveVoicePrefs,
      muted: nextMuted,
    };
    updateVoicePrefs(nextPrefs);
    if (nextMuted) {
      cancelSpeech();
    } else {
      speakForPly(activePly, nextPrefs);
    }
  };

  const handleVoiceChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const nextPrefs: VoicePreferences = {
      ...effectiveVoicePrefs,
      voiceURI: e.target.value,
    };
    updateVoicePrefs(nextPrefs);
    speakForPly(activePly, nextPrefs);
  };

  const handleRateChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const nextPrefs: VoicePreferences = {
      ...effectiveVoicePrefs,
      rate: clampSpeechRate(Number(e.target.value)),
    };
    updateVoicePrefs(nextPrefs);
    speakForPly(activePly, nextPrefs);
  };

  const handleToggleJokesClick = () => {
    cancelSpeech();
    onToggleJokes?.();
  };

  useEffect(() => {
    if (!game) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'Home' || e.key === 'ArrowUp') {
        e.preventDefault();
        goFirst();
      } else if (e.key === 'End' || e.key === 'ArrowDown') {
        e.preventDefault();
        goLast();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFlip();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [game, goFirst, goLast, goNext, goPrev, toggleFlip]);

  useEffect(() => {
    const container = moveListScrollRef.current;
    if (!container) return;
    if (activePly < 0) {
      container.scrollTop = 0;
      return;
    }
    const el = activeMoveRef.current;
    if (!el) return;

    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    if (containerRect.height <= 0 || elRect.height <= 0) return;

    const offsetTopInContainer = elRect.top - containerRect.top + container.scrollTop;
    const offsetBottomInContainer = offsetTopInContainer + elRect.height;

    if (offsetTopInContainer < container.scrollTop) {
      container.scrollTop = offsetTopInContainer;
    } else if (offsetBottomInContainer > container.scrollTop + container.clientHeight) {
      container.scrollTop = offsetBottomInContainer - container.clientHeight;
    }
  }, [activePly]);

  const currentPly =
    timeline && activePly >= 0 && activePly < timeline.plies.length
      ? timeline.plies[activePly]
      : null;

  const currentClassified =
    classifiedAnalysis && activePly >= 0 ? classifiedAnalysis.plies[activePly] : null;

  const boardBadge = useMemo(() => {
    if (!currentPly || !currentClassified) return null;
    const targetSquare = getMovedPieceDestinationSquare(currentPly);
    const coords = getSquareOverlayCoords(targetSquare, orientation);
    if (!coords) return null;
    return {
      ...coords,
      label: currentClassified.label,
    };
  }, [currentClassified, currentPly, orientation]);

  const currentFen = currentPly
    ? currentPly.afterFen
    : (timeline?.initialFen ?? 'start');

  const positionEvalList = rawAnalysis?.positions ?? partialPositions;
  const currentPosEval = positionEvalList[activePly + 1];

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};
    if (currentPly) {
      styles[currentPly.from] = { backgroundColor: 'var(--board-highlight)' };
      styles[currentPly.to] = { backgroundColor: 'var(--board-highlight)' };
      if (currentPly.kingInCheckSquare) {
        styles[currentPly.kingInCheckSquare] = {
          backgroundColor: 'rgba(220, 38, 38, 0.45)',
        };
      }
    }
    return styles;
  }, [currentPly]);

  const arrows = useMemo(() => {
    if (!currentPosEval?.bestMoveUci) return [];
    const arrow = uciToArrow(currentPosEval.bestMoveUci, 'rgba(15, 92, 110, 0.72)');
    return arrow ? [arrow] : [];
  }, [currentPosEval]);

  const boardOptions = useMemo<ChessboardOptions>(
    () => ({
      id: 'analysis-chessboard',
      position: currentFen,
      boardOrientation: orientation,
      allowDragging: false,
      showAnimations: !prefersReducedMotion,
      animationDurationInMs: 180,
      arrows,
      lightSquareStyle: { backgroundColor: 'var(--board-light)' },
      darkSquareStyle: { backgroundColor: 'var(--board-dark)' },
      lightSquareNotationStyle: { color: 'var(--board-dark)' },
      darkSquareNotationStyle: { color: 'var(--board-light)' },
      squareStyles,
      boardStyle: {
        borderRadius: '10px',
        overflow: 'hidden',
        boxShadow: 'var(--shadow-md)',
      },
    }),
    [arrows, currentFen, orientation, prefersReducedMotion, squareStyles],
  );

  if (!game || !timeline) {
    return (
      <section className="card stack-sm" aria-label="Board analysis">
        <h1 className="page-title">Analysis</h1>
        <p className="muted-text">
          Choose any game from the Games tab to replay moves on the board and run Stockfish analysis.
        </p>
        <div>
          <button type="button" className="btn btn-primary" onClick={onBackToGames}>
            Go to Games
          </button>
        </div>
      </section>
    );
  }

  const topPlayer = orientation === 'white' ? game.black : game.white;
  const topColor = orientation === 'white' ? 'black' : 'white';
  const bottomPlayer = orientation === 'white' ? game.white : game.black;
  const bottomColor = orientation === 'white' ? 'white' : 'black';

  return (
    <section className="stack-sm analysis-screen" aria-label="Board analysis">
      <div className="analysis-toolbar">
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          onClick={onBackToGames}
          aria-label="All Games"
        >
          <BackIcon />
          <span>Games</span>
        </button>

        <div className="analysis-toolbar-actions">
          {speechSupported && (
            <button
              type="button"
              className={`toggle-btn voice-toggle-btn ${effectiveVoicePrefs.muted ? 'is-muted' : 'is-active'}`}
              aria-pressed={effectiveVoicePrefs.muted}
              title={
                effectiveVoicePrefs.muted
                  ? 'Voice commentary muted — tap to unmute'
                  : 'Mute voice commentary'
              }
              onClick={handleToggleVoiceMute}
              data-testid="voice-mute-btn"
            >
              {effectiveVoicePrefs.muted ? <VolumeOffIcon /> : <VolumeOnIcon />}
              <span>{effectiveVoicePrefs.muted ? 'Voice muted' : 'Mute voice'}</span>
            </button>
          )}
          <button
            type="button"
            className={`toggle-btn settings-toggle-btn ${settingsOpen ? 'is-open' : ''}`}
            aria-expanded={settingsOpen}
            aria-controls="analysis-settings-panel"
            onClick={() => setSettingsOpen((prev) => !prev)}
            data-testid="analysis-settings-btn"
          >
            <SettingsIcon />
            <span>Settings</span>
          </button>
        </div>
      </div>

      {settingsOpen && (
        <div
          id="analysis-settings-panel"
          className="card stack-sm analysis-settings-menu"
          data-testid="analysis-settings-menu"
        >
          <div className="analysis-settings-meta">
            <strong>
              {game.white.username} vs {game.black.username}
            </strong>
            <span className="muted-text" style={{ fontSize: '0.82rem' }}>
              {game.timeClass.charAt(0).toUpperCase() + game.timeClass.slice(1)} ·{' '}
              {game.timeControlFormatted} · {game.resultDetail} · {formatGameDate(game.endTime)}
            </span>
          </div>

          {speechSupported && (
            <div className="voice-settings-row" data-testid="voice-settings-row">
              <label className="voice-setting-field">
                <span className="voice-setting-label">Voice</span>
                <select
                  className="voice-select"
                  aria-label="Voice"
                  value={effectiveVoicePrefs.voiceURI}
                  onChange={handleVoiceChange}
                  data-testid="voice-select"
                >
                  <option value="">Default voice</option>
                  {effectiveVoicePrefs.voiceURI &&
                    !voiceOptions.some((opt) => opt.voiceURI === effectiveVoicePrefs.voiceURI) && (
                      <option value={effectiveVoicePrefs.voiceURI}>Saved voice</option>
                    )}
                  {voiceOptions.map((opt) => (
                    <option key={opt.voiceURI} value={opt.voiceURI}>
                      {opt.lang ? `${opt.name} (${opt.lang})` : opt.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="voice-setting-field voice-speed-field">
                <span className="voice-setting-label">Speed</span>
                <select
                  className="voice-select"
                  aria-label="Speech speed"
                  value={String(effectiveVoicePrefs.rate)}
                  onChange={handleRateChange}
                  data-testid="voice-speed-select"
                >
                  {APP_CONFIG.speech.speedOptions.map((opt) => (
                    <option key={opt.value} value={String(opt.value)}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div className="analysis-settings-footer">
            <span
              className="muted-text"
              style={{ fontSize: '0.84rem' }}
              data-testid="analysis-depth-info"
            >
              {analyzing && progress
                ? `Analyzing with Stockfish ${APP_CONFIG.stockfish.version} at depth ${targetDepth} (${progress.percent}%)…`
                : classifiedAnalysis
                  ? `Analyzed with Stockfish ${APP_CONFIG.stockfish.version} at depth ${classifiedAnalysis.depth}`
                  : `Stockfish ${APP_CONFIG.stockfish.version} · target depth ${targetDepth}`}
            </span>
            {onToggleJokes && (
              <button
                type="button"
                className="toggle-btn"
                aria-pressed={jokesEnabled}
                onClick={handleToggleJokesClick}
              >
                Jokes: {jokesEnabled ? 'On' : 'Off'}
              </button>
            )}
          </div>
        </div>
      )}

      {timeline.error && (
        <div className="banner banner-error" role="alert">
          {timeline.error}
        </div>
      )}

      {analysisError && (
        <div className="banner banner-error" role="alert">
          {analysisError}
        </div>
      )}

      {((analyzing && progress) || (!classifiedAnalysis && !analyzing)) && (
        <div
          className="card analysis-progress-card analysis-progress-compact"
          data-testid="analysis-status-card"
        >
          {analyzing && progress ? (
            <>
              <div className="progress-row">
                <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                  Stockfish depth {targetDepth}: {progress.completed} / {progress.total} (
                  {progress.percent}%)
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={handleCancelAnalysis}
                >
                  Cancel
                </button>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent}
                aria-label="Stockfish analysis progress"
              >
                <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
            </>
          ) : (
            <div className="progress-row">
              <span className="muted-text" style={{ fontSize: '0.85rem' }}>
                {cancelled
                  ? 'Analysis cancelled. Ready whenever you want to resume.'
                  : `Ready to analyze with Stockfish (depth ${targetDepth}).`}
              </span>
              <button
                type="button"
                className="btn btn-primary btn-compact"
                onClick={startEngineAnalysis}
                disabled={Boolean(timeline.error) || timeline.plies.length === 0}
              >
                Analyze Game
              </button>
            </div>
          )}
        </div>
      )}

      <div className="analysis-grid">
        <div className="board-column">
          <div className="board-stage">
            <div className="player-strip" data-testid="top-player-strip">
              <div className="player-strip-identity">
                <span className={`color-pip color-pip-${topColor}`} />
                <span>{topPlayer.username}</span>
              </div>
              <span className="mono muted-text">{topPlayer.rating}</span>
            </div>

            <div className="board-with-eval">
              <EvalBar evalPosition={currentPosEval} orientation={orientation} />
              <div className="board-frame" data-testid="chessboard-container">
                <Chessboard options={boardOptions} />
                {boardBadge && (
                  <div className="board-move-badge-layer" aria-hidden="true">
                    <div
                      className="board-move-badge"
                      data-testid="board-move-badge"
                      data-square={boardBadge.square}
                      data-orientation={orientation}
                      data-col={boardBadge.col}
                      data-row={boardBadge.row}
                      data-label={boardBadge.label}
                      style={{
                        left: `${boardBadge.col * 12.5}%`,
                        top: `${boardBadge.row * 12.5}%`,
                      }}
                    >
                      <span className="board-move-badge-pill">
                        <MoveLabelIcon label={boardBadge.label} size={18} />
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="player-strip" data-testid="bottom-player-strip">
              <div className="player-strip-identity">
                <span className={`color-pip color-pip-${bottomColor}`} />
                <span>{bottomPlayer.username}</span>
              </div>
              <span className="mono muted-text">{bottomPlayer.rating}</span>
            </div>

            <div className="replay-controls" role="group" aria-label="Move replay controls">
              <button
                type="button"
                className="replay-btn"
                onClick={goFirst}
                disabled={activePly <= -1}
                aria-label="First position"
                title="First position (Home)"
              >
                <FirstIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={goPrev}
                disabled={activePly <= -1}
                aria-label="Previous move"
                title="Previous move (Left Arrow)"
              >
                <PrevIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={goNext}
                disabled={activePly >= totalPlies - 1}
                aria-label="Next move"
                title="Next move (Right Arrow)"
              >
                <NextIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={goLast}
                disabled={activePly >= totalPlies - 1}
                aria-label="Last move"
                title="Last move (End)"
              >
                <LastIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={toggleFlip}
                aria-label="Flip board"
                title="Flip board (F)"
              >
                <FlipIcon />
                <span>Flip</span>
              </button>
            </div>

            {currentClassified && (
              <div
                key={`commentary-${currentClassified.plyIndex}-${currentClassified.label}`}
                className={`commentary-card ${
                  currentClassified.label === 'Genius'
                    ? 'is-genius'
                    : currentClassified.label === 'Sharp'
                      ? 'is-sharp'
                      : ''
                }`}
                data-testid="move-commentary-card"
              >
                <div className="commentary-top">
                  <span className="label-pill">
                    <MoveLabelIcon label={currentClassified.label} size={18} />
                    <span>
                      {currentClassified.moveNumber}.
                      {currentClassified.color === 'b' ? '.. ' : ' '}
                      {currentClassified.san} — {currentClassified.label}
                    </span>
                  </span>
                  {currentClassified.openingName ? (
                    <span className="muted-text" style={{ fontSize: '0.8rem' }}>
                      {currentClassified.openingName}
                    </span>
                  ) : (
                    currentClassified.bestMoveSan &&
                    currentClassified.bestMoveSan !== currentClassified.san && (
                      <span className="muted-text mono" style={{ fontSize: '0.8rem' }}>
                        Best: {currentClassified.bestMoveSan}
                      </span>
                    )
                  )}
                </div>

                <p style={{ margin: 0, fontSize: '0.94rem' }} data-testid="commentary-text">
                  {jokesEnabled ? currentClassified.commentary : currentClassified.factualSummary}
                </p>

                {currentClassified.tip && (
                  <div className="tip-box" data-testid="commentary-tip">
                    {currentClassified.tip}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <aside className="analysis-sidebar">
          {classifiedAnalysis && (
            <MoveCounterPanel
              whiteName={game.white.username}
              blackName={game.black.username}
              whiteAccuracy={classifiedAnalysis.accuracy.white}
              blackAccuracy={classifiedAnalysis.accuracy.black}
              whiteCounts={classifiedAnalysis.counts.white}
              blackCounts={classifiedAnalysis.counts.black}
              classifiedPlies={classifiedAnalysis.plies}
              activePly={activePly}
              onJumpToPly={navigateToPly}
            />
          )}

          <div className="card movelist-card">
            <div className="movelist-header">
              <strong>Moves</strong>
              <span
                className="muted-text mono"
                style={{ fontSize: '0.82rem' }}
                data-testid="ply-indicator"
              >
                {activePly < 0
                  ? `Start · 0 / ${totalPlies}`
                  : `${currentPly?.moveNumber}.${currentPly?.color === 'b' ? '..' : ''} ${currentPly?.san} (${activePly + 1}/${totalPlies})`}
              </span>
            </div>

            <div
              ref={moveListScrollRef}
              className="movelist-scroll"
              role="region"
              aria-label="Move list"
            >
              {movePairs.length === 0 ? (
                <p className="muted-text" style={{ padding: '0.75rem' }}>
                  No moves recorded in this game.
                </p>
              ) : (
                <div className="movelist-table">
                  {movePairs.map((row) => {
                    const whiteCls =
                      row.white && classifiedAnalysis
                        ? classifiedAnalysis.plies[row.white.plyIndex]
                        : undefined;
                    const blackCls =
                      row.black && classifiedAnalysis
                        ? classifiedAnalysis.plies[row.black.plyIndex]
                        : undefined;

                    return (
                      <div key={row.moveNumber} className="move-pair-row">
                        <div className="move-number-cell mono">{row.moveNumber}.</div>
                        {row.white ? (
                          <button
                            type="button"
                            ref={activePly === row.white.plyIndex ? activeMoveRef : undefined}
                            className="move-cell-btn"
                            aria-current={activePly === row.white.plyIndex ? 'step' : undefined}
                            onClick={() => navigateToPly(row.white!.plyIndex)}
                          >
                            <span className="move-cell-san mono">{row.white.san}</span>
                            {whiteCls && (
                              <>
                                {' '}
                                <span className="move-cell-badge">
                                  <MoveLabelIcon label={whiteCls.label} size={13} />
                                  <span className="move-cell-label">{whiteCls.label}</span>
                                </span>
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="move-cell-btn" />
                        )}
                        {row.black ? (
                          <button
                            type="button"
                            ref={activePly === row.black.plyIndex ? activeMoveRef : undefined}
                            className="move-cell-btn"
                            aria-current={activePly === row.black.plyIndex ? 'step' : undefined}
                            onClick={() => navigateToPly(row.black!.plyIndex)}
                          >
                            <span className="move-cell-san mono">{row.black.san}</span>
                            {blackCls && (
                              <>
                                {' '}
                                <span className="move-cell-badge">
                                  <MoveLabelIcon label={blackCls.label} size={13} />
                                  <span className="move-cell-label">{blackCls.label}</span>
                                </span>
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="move-cell-btn" />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
