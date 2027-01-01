import { Chess } from 'chess.js';
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Chessboard,
  defaultPieces,
  type ChessboardOptions,
  type PieceDropHandlerArgs,
  type PieceHandlerArgs,
  type PieceRenderObject,
  type SquareHandlerArgs,
} from 'react-chessboard';
import { APP_CONFIG } from '../config/appConfig';
import { defaultAnalysisScheduler, type AnalysisScheduler } from '../engine/analysisScheduler';
import { checkTerminalPosition, getAdaptiveAnalysisDepth } from '../engine/gameEvaluator';
import { classifyGameFromRaw } from '../engine/moveClassifier';
import { AnalysisCancelledError } from '../engine/stockfishWorker';
import { formatEvalLabel } from '../engine/uciParser';
import { getOrReclassifyGameAnalysis } from '../services/analysisService';
import { playWinnerFanfare, stopFanfare } from '../services/fanfareAudio';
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
  ChessPieceSymbol,
  ClassifiedGameAnalysis,
  GameSummary,
  RawGameAnalysis,
  RawPositionEval,
  TimelinePly,
  VoicePreferences,
} from '../types/chess';
import { getMovedPieceDestinationSquare, getSquareOverlayCoords } from '../utils/boardBadge';
import { formatGameDate } from '../utils/chessComNormalize';
import { findKingSquares, resolveGameResult } from '../utils/gameResult';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { buildNumberedArrows, extractTopMovesForPosition } from '../utils/topMoves';
import { EvalBar } from './EvalBar';
import {
  ArrowsToggleIcon,
  BackIcon,
  DefeatIcon,
  FirstIcon,
  FlipIcon,
  HandshakeIcon,
  LastIcon,
  NextIcon,
  PrevIcon,
  ReplayIcon,
  ResetIcon,
  SettingsIcon,
  TrumpetIcon,
  UndoIcon,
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

interface TryMoveStep {
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  from: string;
  to: string;
  beforeFen: string;
  afterFen: string;
  kingInCheckSquare?: string;
}

interface TryMovesState {
  anchorPly: number;
  anchorFen: string;
  moves: TryMoveStep[];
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

const PROMOTION_OPTIONS: ReadonlyArray<{ piece: Exclude<ChessPieceSymbol, 'p' | 'k'>; label: string }> = [
  { piece: 'q', label: 'Queen' },
  { piece: 'r', label: 'Rook' },
  { piece: 'b', label: 'Bishop' },
  { piece: 'n', label: 'Knight' },
];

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
  const [showTopArrows, setShowTopArrows] = useState(true);
  const [outcomeReplayKey, setOutcomeReplayKey] = useState(0);

  // Interactive "Try moves" variation state (strictly local, never persists or mutates saved metrics)
  const [tryState, setTryState] = useState<TryMovesState | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(
    null,
  );
  const [tryEvalByFen, setTryEvalByFen] = useState<Record<string, RawPositionEval>>({});
  const [tryAnalyzing, setTryAnalyzing] = useState(false);
  const [tryError, setTryError] = useState<string | null>(null);

  const speechSupported = isSpeechSynthesisSupported();
  const [internalVoicePrefs, setInternalVoicePrefs] = useState<VoicePreferences>({
    ...DEFAULT_VOICE_PREFERENCES,
  });
  const [voiceOptions, setVoiceOptions] = useState<SpeechVoiceOption[]>(() =>
    speechSupported ? getAvailableVoiceOptions() : [],
  );

  const cancelFnRef = useRef<(() => void) | null>(null);
  const tryCancelRef = useRef<(() => void) | null>(null);
  const tryEvalCacheRef = useRef<Map<string, RawPositionEval>>(new Map());
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);
  const moveListScrollRef = useRef<HTMLDivElement | null>(null);
  const userChangedVoicePrefsRef = useRef(false);
  const lastAudioTriggerPlyRef = useRef<number>(-1);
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
          stopFanfare();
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
        stopFanfare();
      }
    };
    const handlePageHide = () => {
      cancelSpeech();
      stopFanfare();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      cancelSpeech();
      stopFanfare();
      tryCancelRef.current?.();
      tryCancelRef.current = null;
    };
  }, []);

  const timeline = useMemo(() => {
    if (!game) return null;
    return parseGameTimeline(game.pgn);
  }, [game]);

  const resolvedGameResult = useMemo(() => {
    if (!game) return null;
    return resolveGameResult(game);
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

  const cancelTryEvaluation = useCallback(() => {
    tryCancelRef.current?.();
    tryCancelRef.current = null;
    setTryAnalyzing(false);
  }, []);

  const navigateToPly = useCallback(
    (nextPly: number) => {
      const leavingFinalOrReEntering = lastAudioTriggerPlyRef.current !== nextPly;
      cancelTryEvaluation();
      setTryState(null);
      setSelectedSquare(null);
      setPendingPromotion(null);
      setTryError(null);
      setActivePly(nextPly);

      const reachedFinal = totalPlies > 0 && nextPly === totalPlies - 1;
      if (reachedFinal && leavingFinalOrReEntering) {
        lastAudioTriggerPlyRef.current = nextPly;
        setOutcomeReplayKey((prev) => prev + 1);
        if (!effectiveVoicePrefs.muted && resolvedGameResult && resolvedGameResult.kind !== 'draw') {
          playWinnerFanfare();
        } else {
          stopFanfare();
        }
      } else if (!reachedFinal) {
        lastAudioTriggerPlyRef.current = nextPly;
        stopFanfare();
      }

      speakForPly(nextPly, effectiveVoicePrefs);
    },
    [cancelTryEvaluation, effectiveVoicePrefs, resolvedGameResult, speakForPly, totalPlies],
  );

  const handleReplayOutcome = useCallback(() => {
    if (tryState !== null || totalPlies <= 0 || activePly !== totalPlies - 1) return;
    setOutcomeReplayKey((prev) => prev + 1);
    if (!effectiveVoicePrefs.muted && resolvedGameResult && resolvedGameResult.kind !== 'draw') {
      playWinnerFanfare();
    } else {
      stopFanfare();
    }
  }, [activePly, effectiveVoicePrefs.muted, resolvedGameResult, totalPlies, tryState]);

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
      stopFanfare();
    } else if (tryState === null) {
      speakForPly(activePly, nextPrefs);
    }
  };

  const handleVoiceChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const nextPrefs: VoicePreferences = {
      ...effectiveVoicePrefs,
      voiceURI: e.target.value,
    };
    updateVoicePrefs(nextPrefs);
    if (tryState === null) {
      speakForPly(activePly, nextPrefs);
    }
  };

  const handleRateChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const nextPrefs: VoicePreferences = {
      ...effectiveVoicePrefs,
      rate: clampSpeechRate(Number(e.target.value)),
    };
    updateVoicePrefs(nextPrefs);
    if (tryState === null) {
      speakForPly(activePly, nextPrefs);
    }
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

  const mainlineFen = currentPly ? currentPly.afterFen : (timeline?.initialFen ?? 'start');
  const isTryingMoves = tryState !== null;
  const activeTryStep =
    tryState && tryState.moves.length > 0 ? tryState.moves[tryState.moves.length - 1] : null;

  const displayedFen = tryState ? (activeTryStep ? activeTryStep.afterFen : tryState.anchorFen) : mainlineFen;

  const positionEvalList = rawAnalysis?.positions ?? partialPositions;
  const mainlinePosEval = positionEvalList[activePly + 1];

  const displayedPosEval = useMemo(() => {
    if (!tryState) return mainlinePosEval;
    if (tryState.moves.length === 0) {
      return positionEvalList[tryState.anchorPly + 1] ?? tryEvalByFen[displayedFen];
    }
    return tryEvalByFen[displayedFen];
  }, [displayedFen, mainlinePosEval, positionEvalList, tryEvalByFen, tryState]);

  const isAtFinalOutcome = Boolean(!isTryingMoves && totalPlies > 0 && activePly === totalPlies - 1);

  const kingSquares = useMemo(() => {
    if (!isAtFinalOutcome || displayedFen === 'start') {
      return { whiteKingSquare: null, blackKingSquare: null };
    }
    return findKingSquares(displayedFen);
  }, [displayedFen, isAtFinalOutcome]);

  const displayedChess = useMemo(() => {
    if (!timeline || timeline.error) return null;
    try {
      return displayedFen === 'start' ? new Chess() : new Chess(displayedFen);
    } catch {
      return null;
    }
  }, [displayedFen, timeline]);

  const requestTryPositionEvaluation = useCallback(
    (targetFen: string) => {
      cancelTryEvaluation();
      setTryError(null);

      if (tryEvalCacheRef.current.has(targetFen)) {
        const cached = tryEvalCacheRef.current.get(targetFen)!;
        setTryEvalByFen((prev) => (prev[targetFen] ? prev : { ...prev, [targetFen]: cached }));
        return;
      }

      const terminal = checkTerminalPosition(targetFen);
      if (terminal) {
        tryEvalCacheRef.current.set(targetFen, terminal);
        setTryEvalByFen((prev) => ({ ...prev, [targetFen]: terminal }));
        return;
      }

      setTryAnalyzing(true);
      const handle = scheduler.schedulePositionAnalysis({
        positionId: `try:${targetFen}`,
        fen: targetFen,
        priority: 'high',
        depth: targetDepth,
      });
      tryCancelRef.current = handle.cancel;

      void handle.promise
        .then((posEval) => {
          tryCancelRef.current = null;
          setTryAnalyzing(false);
          tryEvalCacheRef.current.set(targetFen, posEval);
          setTryEvalByFen((prev) => ({ ...prev, [targetFen]: posEval }));
        })
        .catch((err) => {
          tryCancelRef.current = null;
          setTryAnalyzing(false);
          if (err instanceof AnalysisCancelledError) return;
          setTryError(err instanceof Error ? err.message : 'Position analysis failed.');
        });
    },
    [cancelTryEvaluation, scheduler, targetDepth],
  );

  const executeTryMove = useCallback(
    (from: string, to: string, promotion?: string): boolean => {
      if (!displayedChess) return false;
      try {
        const sim = new Chess(displayedChess.fen());
        const played = sim.move({ from, to, promotion });
        const afterFen = sim.fen();
        let kingInCheckSquare: string | undefined;
        if (sim.isCheck()) {
          const checkedSide = sim.turn();
          kingInCheckSquare = sim.findPiece({ type: 'k', color: checkedSide })[0];
        }

        const anchorPly = tryState ? tryState.anchorPly : activePly;
        const anchorFen = tryState ? tryState.anchorFen : mainlineFen;
        const baseStepCount = anchorPly >= 0 ? anchorPly + 1 : 0;
        const totalHalfMoves = baseStepCount + (tryState ? tryState.moves.length : 0);

        const nextStep: TryMoveStep = {
          moveNumber: Math.floor(totalHalfMoves / 2) + 1,
          color: played.color,
          san: played.san,
          uci: played.lan,
          from: played.from,
          to: played.to,
          beforeFen: displayedChess.fen(),
          afterFen,
          kingInCheckSquare,
        };

        cancelSpeech();
        stopFanfare();
        setSelectedSquare(null);
        setPendingPromotion(null);
        setTryState((prev) =>
          prev
            ? { ...prev, moves: [...prev.moves, nextStep] }
            : { anchorPly, anchorFen, moves: [nextStep] },
        );

        requestTryPositionEvaluation(afterFen);
        return true;
      } catch {
        return false;
      }
    },
    [activePly, displayedChess, mainlineFen, requestTryPositionEvaluation, tryState],
  );

  const handleBoardPieceDrop = useCallback(
    ({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean => {
      if (!displayedChess || !targetSquare || sourceSquare === targetSquare) {
        setSelectedSquare(null);
        return false;
      }
      const candidates = displayedChess
        .moves({ square: sourceSquare as never, verbose: true })
        .filter((m) => m.to === targetSquare);
      if (candidates.length === 0) {
        setSelectedSquare(null);
        return false;
      }
      if (candidates.some((m) => m.isPromotion())) {
        setPendingPromotion({ from: sourceSquare, to: targetSquare });
        setSelectedSquare(null);
        return false;
      }
      return executeTryMove(candidates[0].from, candidates[0].to, candidates[0].promotion);
    },
    [displayedChess, executeTryMove],
  );

  const handleBoardSquareClick = useCallback(
    ({ square }: SquareHandlerArgs) => {
      if (!displayedChess || displayedChess.isGameOver()) {
        setSelectedSquare(null);
        return;
      }
      setPendingPromotion(null);

      if (selectedSquare) {
        if (selectedSquare === square) {
          setSelectedSquare(null);
          return;
        }
        const candidates = displayedChess
          .moves({ square: selectedSquare as never, verbose: true })
          .filter((m) => m.to === square);
        if (candidates.length > 0) {
          if (candidates.some((m) => m.isPromotion())) {
            setPendingPromotion({ from: selectedSquare, to: square });
            setSelectedSquare(null);
            return;
          }
          executeTryMove(candidates[0].from, candidates[0].to, candidates[0].promotion);
          return;
        }
      }

      const pieceOnSq = displayedChess.get(square as never);
      if (
        pieceOnSq &&
        pieceOnSq.color === displayedChess.turn() &&
        displayedChess.moves({ square: square as never }).length > 0
      ) {
        setSelectedSquare(square);
      } else {
        setSelectedSquare(null);
      }
    },
    [displayedChess, executeTryMove, selectedSquare],
  );

  const canDragPiece = useCallback(
    ({ isSparePiece, piece }: PieceHandlerArgs): boolean => {
      if (isSparePiece || !displayedChess || displayedChess.isGameOver()) return false;
      return piece.pieceType[0] === displayedChess.turn();
    },
    [displayedChess],
  );

  const handlePieceDrag = useCallback(({ square }: PieceHandlerArgs) => {
    if (square) {
      setPendingPromotion(null);
      setSelectedSquare(square);
    }
  }, []);

  const handlePieceDragCancel = useCallback(() => {
    setSelectedSquare(null);
  }, []);

  const handleTryUndo = useCallback(() => {
    if (!tryState || tryState.moves.length === 0) return;
    cancelTryEvaluation();
    setSelectedSquare(null);
    setPendingPromotion(null);
    setTryError(null);
    const remaining = tryState.moves.slice(0, -1);
    setTryState({ ...tryState, moves: remaining });
    if (remaining.length > 0) {
      const targetFen = remaining[remaining.length - 1].afterFen;
      if (!tryEvalCacheRef.current.has(targetFen)) {
        requestTryPositionEvaluation(targetFen);
      }
    }
  }, [cancelTryEvaluation, requestTryPositionEvaluation, tryState]);

  const handleTryReset = useCallback(() => {
    if (!tryState || tryState.moves.length === 0) return;
    cancelTryEvaluation();
    setSelectedSquare(null);
    setPendingPromotion(null);
    setTryError(null);
    setTryState({ ...tryState, moves: [] });
  }, [cancelTryEvaluation, tryState]);

  const handleBackToGame = useCallback(() => {
    if (!tryState) return;
    cancelTryEvaluation();
    stopFanfare();
    setSelectedSquare(null);
    setPendingPromotion(null);
    setTryError(null);
    const restorePly = tryState.anchorPly;
    lastAudioTriggerPlyRef.current = restorePly;
    setTryState(null);
    setActivePly(restorePly);
  }, [cancelTryEvaluation, tryState]);

  const boardBadge = useMemo(() => {
    if (isTryingMoves || !currentPly || !currentClassified) return null;
    const targetSquare = getMovedPieceDestinationSquare(currentPly);
    const coords = getSquareOverlayCoords(targetSquare, orientation);
    if (!coords) return null;
    return {
      ...coords,
      label: currentClassified.label,
    };
  }, [currentClassified, currentPly, isTryingMoves, orientation]);

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const legalTargetsForSelected = useMemo(() => {
    if (!selectedSquare || !displayedChess) return [];
    return displayedChess.moves({ square: selectedSquare as never, verbose: true });
  }, [displayedChess, selectedSquare]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};
    if (isTryingMoves) {
      if (activeTryStep) {
        styles[activeTryStep.from] = { backgroundColor: 'var(--board-highlight)' };
        styles[activeTryStep.to] = { backgroundColor: 'var(--board-highlight)' };
        if (activeTryStep.kingInCheckSquare) {
          styles[activeTryStep.kingInCheckSquare] = {
            backgroundColor: 'rgba(220, 38, 38, 0.45)',
          };
        }
      } else if (currentPly) {
        styles[currentPly.from] = { backgroundColor: 'var(--board-highlight)' };
        styles[currentPly.to] = { backgroundColor: 'var(--board-highlight)' };
      }
    } else if (currentPly) {
      styles[currentPly.from] = { backgroundColor: 'var(--board-highlight)' };
      styles[currentPly.to] = { backgroundColor: 'var(--board-highlight)' };
      if (currentPly.kingInCheckSquare) {
        styles[currentPly.kingInCheckSquare] = {
          backgroundColor: 'rgba(220, 38, 38, 0.45)',
        };
      }
    }

    if (isAtFinalOutcome && resolvedGameResult) {
      if (resolvedGameResult.winnerColor === 'w' && kingSquares.whiteKingSquare) {
        styles[kingSquares.whiteKingSquare] = {
          ...styles[kingSquares.whiteKingSquare],
          backgroundColor: 'rgba(234, 179, 8, 0.34)',
          boxShadow: 'inset 0 0 12px rgba(234, 179, 8, 0.65)',
        };
      } else if (resolvedGameResult.winnerColor === 'b' && kingSquares.blackKingSquare) {
        styles[kingSquares.blackKingSquare] = {
          ...styles[kingSquares.blackKingSquare],
          backgroundColor: 'rgba(234, 179, 8, 0.34)',
          boxShadow: 'inset 0 0 12px rgba(234, 179, 8, 0.65)',
        };
      } else if (resolvedGameResult.kind === 'draw') {
        if (kingSquares.whiteKingSquare) {
          styles[kingSquares.whiteKingSquare] = {
            ...styles[kingSquares.whiteKingSquare],
            backgroundColor: 'rgba(15, 118, 110, 0.24)',
          };
        }
        if (kingSquares.blackKingSquare) {
          styles[kingSquares.blackKingSquare] = {
            ...styles[kingSquares.blackKingSquare],
            backgroundColor: 'rgba(15, 118, 110, 0.24)',
          };
        }
      }
    }

    if (selectedSquare) {
      styles[selectedSquare] = {
        ...styles[selectedSquare],
        backgroundColor: 'rgba(234, 179, 8, 0.36)',
      };
      for (const m of legalTargetsForSelected) {
        const isCap = Boolean(m.captured);
        styles[m.to] = {
          ...styles[m.to],
          backgroundImage: isCap
            ? 'radial-gradient(circle, transparent 56%, rgba(15, 92, 110, 0.56) 59%, rgba(15, 92, 110, 0.56) 72%, transparent 75%)'
            : 'radial-gradient(circle, rgba(15, 92, 110, 0.5) 22%, transparent 25%)',
        };
      }
    }

    return styles;
  }, [
    activeTryStep,
    currentPly,
    isAtFinalOutcome,
    isTryingMoves,
    kingSquares.blackKingSquare,
    kingSquares.whiteKingSquare,
    legalTargetsForSelected,
    resolvedGameResult,
    selectedSquare,
  ]);

  const customPieces = useMemo<PieceRenderObject>(() => {
    if (!isAtFinalOutcome || !resolvedGameResult) {
      return defaultPieces;
    }

    const whiteOutcome: 'winner' | 'loser' | 'draw' =
      resolvedGameResult.kind === 'white-win'
        ? 'winner'
        : resolvedGameResult.kind === 'black-win'
          ? 'loser'
          : 'draw';

    const blackOutcome: 'winner' | 'loser' | 'draw' =
      resolvedGameResult.kind === 'black-win'
        ? 'winner'
        : resolvedGameResult.kind === 'white-win'
          ? 'loser'
          : 'draw';

    return {
      ...defaultPieces,
      wK: (props) => (
        <div
          key={`wK-${whiteOutcome}-${outcomeReplayKey}`}
          className={`king-piece-wrap king-piece-${whiteOutcome}${prefersReducedMotion ? ' is-reduced-motion' : ''}`}
          data-testid={`king-anim-${whiteOutcome === 'draw' ? 'draw-w' : whiteOutcome}`}
          data-king-color="w"
          data-king-outcome={whiteOutcome}
        >
          {defaultPieces.wK(props)}
        </div>
      ),
      bK: (props) => (
        <div
          key={`bK-${blackOutcome}-${outcomeReplayKey}`}
          className={`king-piece-wrap king-piece-${blackOutcome}${prefersReducedMotion ? ' is-reduced-motion' : ''}`}
          data-testid={`king-anim-${blackOutcome === 'draw' ? 'draw-b' : blackOutcome}`}
          data-king-color="b"
          data-king-outcome={blackOutcome}
        >
          {defaultPieces.bK(props)}
        </div>
      ),
    };
  }, [isAtFinalOutcome, outcomeReplayKey, prefersReducedMotion, resolvedGameResult]);

  const topMovesResult = useMemo(() => {
    if (!displayedFen || displayedFen === 'start') {
      return extractTopMovesForPosition(
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        displayedPosEval,
        3,
      );
    }
    return extractTopMovesForPosition(displayedFen, displayedPosEval, 3);
  }, [displayedFen, displayedPosEval]);

  const topMoveArrows = useMemo(() => {
    if (!showTopArrows || topMovesResult.choices.length === 0) return [];
    return buildNumberedArrows(topMovesResult.choices, orientation);
  }, [orientation, showTopArrows, topMovesResult.choices]);

  const boardOptions = useMemo<ChessboardOptions>(
    () => ({
      id: 'analysis-chessboard',
      position: displayedFen,
      boardOrientation: orientation,
      pieces: customPieces,
      allowDragging: Boolean(timeline && !timeline.error),
      dragActivationDistance: 6,
      allowDragOffBoard: false,
      canDragPiece,
      onPieceDrop: handleBoardPieceDrop,
      onPieceDrag: handlePieceDrag,
      onPieceDragCancel: handlePieceDragCancel,
      onSquareClick: handleBoardSquareClick,
      showAnimations: !prefersReducedMotion,
      animationDurationInMs: 180,
      arrows: [],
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
    [
      canDragPiece,
      customPieces,
      displayedFen,
      handleBoardPieceDrop,
      handleBoardSquareClick,
      handlePieceDrag,
      handlePieceDragCancel,
      orientation,
      prefersReducedMotion,
      squareStyles,
      timeline,
    ],
  );

  const outcomeOverlayItems = useMemo(() => {
    if (!isAtFinalOutcome || !resolvedGameResult) return [];
    const items: Array<{
      role: 'trumpet' | 'defeat' | 'handshake-w' | 'handshake-b';
      col: number;
      row: number;
      square: string;
    }> = [];

    if (resolvedGameResult.winnerColor === 'w' && kingSquares.whiteKingSquare) {
      const c = getSquareOverlayCoords(kingSquares.whiteKingSquare, orientation);
      if (c) items.push({ role: 'trumpet', ...c });
    } else if (resolvedGameResult.winnerColor === 'b' && kingSquares.blackKingSquare) {
      const c = getSquareOverlayCoords(kingSquares.blackKingSquare, orientation);
      if (c) items.push({ role: 'trumpet', ...c });
    }

    if (resolvedGameResult.loserColor === 'w' && kingSquares.whiteKingSquare) {
      const c = getSquareOverlayCoords(kingSquares.whiteKingSquare, orientation);
      if (c) items.push({ role: 'defeat', ...c });
    } else if (resolvedGameResult.loserColor === 'b' && kingSquares.blackKingSquare) {
      const c = getSquareOverlayCoords(kingSquares.blackKingSquare, orientation);
      if (c) items.push({ role: 'defeat', ...c });
    }

    if (resolvedGameResult.kind === 'draw') {
      if (kingSquares.whiteKingSquare) {
        const c = getSquareOverlayCoords(kingSquares.whiteKingSquare, orientation);
        if (c) items.push({ role: 'handshake-w', ...c });
      }
      if (kingSquares.blackKingSquare) {
        const c = getSquareOverlayCoords(kingSquares.blackKingSquare, orientation);
        if (c) items.push({ role: 'handshake-b', ...c });
      }
    }

    return items;
  }, [
    isAtFinalOutcome,
    kingSquares.blackKingSquare,
    kingSquares.whiteKingSquare,
    orientation,
    resolvedGameResult,
  ]);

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
                  ? 'Audio muted — tap to unmute voice & fanfare'
                  : 'Mute voice commentary & fanfare'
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
              {game.timeControlFormatted} · {resolvedGameResult?.headline ?? game.resultDetail} ·{' '}
              {formatGameDate(game.endTime)}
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
              <EvalBar evalPosition={displayedPosEval} orientation={orientation} />
              <div className="board-frame" data-testid="chessboard-container">
                <Chessboard options={boardOptions} />

                {topMoveArrows.length > 0 && (
                  <div className="board-arrows-layer" aria-hidden="true" data-testid="top-moves-arrows-layer">
                    <svg
                      className="board-arrows-svg"
                      viewBox="0 0 800 800"
                      data-testid="top-moves-arrows-svg"
                      data-orientation={orientation}
                    >
                      {topMoveArrows
                        .slice()
                        .reverse()
                        .map((arrow) => (
                        <g
                          key={`arrow-${arrow.rank}-${arrow.uci}`}
                          data-testid={`top-move-arrow-${arrow.rank}`}
                          data-rank={arrow.rank}
                          data-uci={arrow.uci}
                          data-from={arrow.from}
                          data-to={arrow.to}
                        >
                          <path
                            d={arrow.pathD}
                            stroke={arrow.color}
                            strokeWidth={arrow.rank === 1 ? 14 : arrow.rank === 2 ? 11 : 9}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            fill="none"
                            opacity={arrow.rank === 1 ? 0.88 : 0.78}
                          />
                          <polygon
                            points={arrow.arrowHeadPoints}
                            fill={arrow.color}
                            opacity={arrow.rank === 1 ? 0.94 : 0.84}
                          />
                          <circle
                            cx={arrow.badgeX}
                            cy={arrow.badgeY}
                            r="17"
                            fill={arrow.color}
                            stroke="#ffffff"
                            strokeWidth="3"
                          />
                          <text
                            x={arrow.badgeX}
                            y={arrow.badgeY + 1}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#ffffff"
                            fontSize="19"
                            fontWeight="800"
                          >
                            {arrow.rank}
                          </text>
                        </g>
                      ))}
                    </svg>
                  </div>
                )}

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

                {outcomeOverlayItems.length > 0 && (
                  <div
                    className="board-outcome-layer"
                    aria-hidden="true"
                    data-testid="board-outcome-layer"
                  >
                    {outcomeOverlayItems.map((item) => (
                      <div
                        key={`outcome-slot-${item.role}-${outcomeReplayKey}`}
                        className="king-outcome-slot"
                        data-testid={`king-outcome-${item.role}`}
                        data-square={item.square}
                        data-orientation={orientation}
                        data-col={item.col}
                        data-row={item.row}
                        style={{
                          left: `${item.col * 12.5}%`,
                          top: `${item.row * 12.5}%`,
                        }}
                      >
                        <span
                          className={`king-outcome-pill is-${item.role}${prefersReducedMotion ? ' is-reduced-motion' : ''}`}
                        >
                          {item.role === 'trumpet' && <TrumpetIcon size={20} />}
                          {item.role === 'defeat' && <DefeatIcon size={20} />}
                          {(item.role === 'handshake-w' || item.role === 'handshake-b') && (
                            <HandshakeIcon size={20} />
                          )}
                        </span>
                      </div>
                    ))}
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
                disabled={activePly <= -1 && !isTryingMoves}
                aria-label="First position"
                title="First position (Home)"
              >
                <FirstIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={goPrev}
                disabled={activePly <= -1 && !isTryingMoves}
                aria-label="Previous move"
                title="Previous move (Left Arrow)"
              >
                <PrevIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={goNext}
                disabled={activePly >= totalPlies - 1 && !isTryingMoves}
                aria-label="Next move"
                title="Next move (Right Arrow)"
              >
                <NextIcon />
              </button>
              <button
                type="button"
                className="replay-btn"
                onClick={goLast}
                disabled={activePly >= totalPlies - 1 && !isTryingMoves}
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

            {pendingPromotion && (
              <div className="card promotion-picker-bar" data-testid="promotion-picker">
                <span style={{ fontWeight: 600, fontSize: '0.84rem' }}>Promote to:</span>
                <div className="promotion-picker-actions">
                  {PROMOTION_OPTIONS.map((opt) => (
                    <button
                      key={opt.piece}
                      type="button"
                      className="btn btn-secondary btn-compact"
                      onClick={() =>
                        executeTryMove(pendingPromotion.from, pendingPromotion.to, opt.piece)
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={() => setPendingPromotion(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {isTryingMoves && (
              <div className="card try-moves-card" data-testid="try-moves-card">
                <div className="try-moves-header">
                  <span className="try-moves-pill">Try moves</span>
                  <span className="muted-text mono" style={{ fontSize: '0.82rem' }} data-testid="try-moves-summary">
                    {tryError
                      ? tryError
                      : tryAnalyzing
                        ? 'Analyzing new position…'
                        : activeTryStep
                          ? `${activeTryStep.moveNumber}.${activeTryStep.color === 'b' ? '.. ' : ' '}${activeTryStep.san}${
                              displayedPosEval ? ` (${formatEvalLabel(displayedPosEval)})` : ''
                            }`
                          : 'Tap or drag a piece'}
                  </span>
                </div>
                {tryState.moves.length > 0 && (
                  <p className="muted-text mono try-moves-line" data-testid="try-moves-line">
                    {tryState.moves
                      .map((m) =>
                        m.color === 'w' ? `${m.moveNumber}. ${m.san}` : `${m.moveNumber}... ${m.san}`,
                      )
                      .join(' ')}
                  </p>
                )}
                <div className="try-moves-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={handleTryUndo}
                    disabled={tryState.moves.length === 0}
                    data-testid="try-undo-btn"
                  >
                    <UndoIcon />
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={handleTryReset}
                    disabled={tryState.moves.length === 0}
                    data-testid="try-reset-btn"
                  >
                    <ResetIcon />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-compact"
                    onClick={handleBackToGame}
                    data-testid="try-back-btn"
                  >
                    <BackIcon />
                    <span>Back to game</span>
                  </button>
                </div>
              </div>
            )}

            {isAtFinalOutcome && resolvedGameResult && (
              <div
                className={`card game-result-banner is-${resolvedGameResult.kind}`}
                data-testid="game-result-banner"
                role="status"
              >
                <div className="game-result-main">
                  <span className="game-result-icon" aria-hidden="true">
                    {resolvedGameResult.kind === 'draw' ? (
                      <HandshakeIcon size={22} />
                    ) : (
                      <TrumpetIcon size={22} />
                    )}
                  </span>
                  <span className="game-result-headline">{resolvedGameResult.headline}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={handleReplayOutcome}
                  data-testid="replay-outcome-btn"
                >
                  <ReplayIcon />
                  <span>Replay</span>
                </button>
              </div>
            )}

            <div className="card top-moves-card" data-testid="top-moves-panel">
              <div className="top-moves-header">
                <div className="top-moves-title-row">
                  <strong style={{ fontSize: '0.86rem' }}>Top 3 moves</strong>
                  {topMovesResult.legalMoveCount > 0 && topMovesResult.legalMoveCount < 3 && (
                    <span className="muted-text" style={{ fontSize: '0.76rem' }}>
                      ({topMovesResult.legalMoveCount}{' '}
                      {topMovesResult.legalMoveCount === 1 ? 'legal move' : 'legal moves'})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className={`toggle-btn top-arrows-toggle ${showTopArrows ? 'is-active' : ''}`}
                  aria-pressed={showTopArrows}
                  onClick={() => setShowTopArrows((prev) => !prev)}
                  data-testid="toggle-arrows-btn"
                >
                  <ArrowsToggleIcon />
                  <span>{showTopArrows ? 'Hide arrows' : 'Show arrows'}</span>
                </button>
              </div>

              <div className="top-moves-list" data-testid="top-moves-list">
                {(analyzing || tryAnalyzing) && !displayedPosEval ? (
                  <span className="muted-text" style={{ fontSize: '0.82rem' }}>
                    Evaluating top 3 candidates…
                  </span>
                ) : topMovesResult.legalMoveCount === 0 ? (
                  <span className="muted-text" style={{ fontSize: '0.82rem' }}>
                    No legal moves in this position.
                  </span>
                ) : topMovesResult.choices.length === 0 ? (
                  <span className="muted-text" style={{ fontSize: '0.82rem' }}>
                    Engine choices appear once this position is analyzed.
                  </span>
                ) : (
                  topMovesResult.choices.map((choice) => (
                    <span
                      key={`top-${choice.rank}-${choice.uci}`}
                      className="top-move-chip"
                      data-testid={`top-move-choice-${choice.rank}`}
                      data-uci={choice.uci}
                    >
                      <span
                        className="top-move-rank-dot"
                        style={{ backgroundColor: choice.color }}
                      >
                        {choice.rank}
                      </span>
                      <span className="mono top-move-san">{choice.san}</span>
                      <span className="mono muted-text top-move-score">{choice.scoreLabel}</span>
                    </span>
                  ))
                )}
              </div>
            </div>

            {!isTryingMoves && currentClassified && (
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
              activePly={isTryingMoves ? -1 : activePly}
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
                      <div
                        key={`${row.moveNumber}-${row.white?.plyIndex ?? 'x'}-${row.black?.plyIndex ?? 'x'}`}
                        className="move-pair-row"
                      >
                        <div className="move-number-cell mono">{row.moveNumber}.</div>
                        {row.white ? (
                          <button
                            type="button"
                            ref={activePly === row.white.plyIndex ? activeMoveRef : undefined}
                            className="move-cell-btn"
                            aria-current={
                              !isTryingMoves && activePly === row.white.plyIndex ? 'step' : undefined
                            }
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
                            aria-current={
                              !isTryingMoves && activePly === row.black.plyIndex ? 'step' : undefined
                            }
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

