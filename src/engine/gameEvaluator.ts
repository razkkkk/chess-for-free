import { Chess } from 'chess.js';
import { APP_CONFIG } from '../config/appConfig';
import type {
  AnalysisProgress,
  ParsedGameTimeline,
  RawGameAnalysis,
  RawPositionEval,
} from '../types/chess';
import { AnalysisCancelledError, type PositionEvaluator } from './stockfishWorker';

export function isMobileAnalysisDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const narrowViewport = window.innerWidth > 0 && window.innerWidth <= 640;
  const coarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  return narrowViewport || coarsePointer;
}

export function getAdaptiveAnalysisDepth(): number {
  return isMobileAnalysisDevice()
    ? APP_CONFIG.analysis.mobileDepth
    : APP_CONFIG.analysis.desktopDepth;
}

export function checkTerminalPosition(fen: string): RawPositionEval | null {
  const chess = new Chess(fen);
  const cap = APP_CONFIG.analysis.evalCapCp;

  if (chess.isCheckmate()) {
    // Side to move is checkmated: -cap from side-to-move's perspective
    return {
      fen,
      bestMoveUci: '',
      bestScoreCp: -cap,
      mateIn: 0,
      pvUci: [],
      lines: [],
      isCheckmate: true,
      isStalemate: false,
    };
  }

  if (chess.isStalemate()) {
    return {
      fen,
      bestMoveUci: '',
      bestScoreCp: 0,
      mateIn: null,
      pvUci: [],
      lines: [],
      isCheckmate: false,
      isStalemate: true,
    };
  }

  return null;
}

export async function evaluateGamePositions(
  gameId: string,
  timeline: ParsedGameTimeline,
  evaluator: PositionEvaluator,
  options: {
    depth?: number;
    signal?: AbortSignal;
    waitUntilVisible?: (signal?: AbortSignal) => Promise<void>;
    onProgress?: (progress: AnalysisProgress, partialPositions: RawPositionEval[]) => void;
  } = {},
): Promise<RawGameAnalysis> {
  const depth = options.depth ?? getAdaptiveAnalysisDepth();
  const fens: string[] = [timeline.initialFen, ...timeline.plies.map((p) => p.afterFen)];
  const total = fens.length;
  const positions: RawPositionEval[] = [];

  await evaluator.init();
  await evaluator.newGame();

  for (let i = 0; i < total; i++) {
    if (options.signal?.aborted) {
      throw new AnalysisCancelledError();
    }
    if (options.waitUntilVisible) {
      await options.waitUntilVisible(options.signal);
    }
    if (options.signal?.aborted) {
      throw new AnalysisCancelledError();
    }

    const fen = fens[i];
    const terminal = checkTerminalPosition(fen);
    const posEval = terminal ?? (await evaluator.evaluatePosition(fen, depth, options.signal));
    positions.push(posEval);

    const completed = i + 1;
    options.onProgress?.(
      {
        gameId,
        completed,
        total,
        percent: Math.round((completed / total) * 100),
      },
      positions.slice(),
    );
  }

  return {
    gameId,
    engineVersion: APP_CONFIG.stockfish.engineId,
    depth,
    multiPv: APP_CONFIG.analysis.multiPv,
    cacheVersion: APP_CONFIG.analysis.cacheVersion,
    positions,
    analyzedAt: Date.now(),
  };
}
