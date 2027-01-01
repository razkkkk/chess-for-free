export interface ClassificationThresholds {
  readonly geniusMaxLoss: number;
  readonly geniusMaxBeforeAdvantage: number;
  readonly geniusMinAfterEval: number;
  readonly geniusMinSacrificeCp: number;
  readonly geniusLookaheadPlies: number;
  readonly sharpMinGapLoss: number;
  readonly missedChanceOppMinLoss: number;
  readonly missedChanceMoverMinLoss: number;
  readonly superbMaxLoss: number;
  readonly goodMaxLoss: number;
  readonly inaccuracyMinLoss: number;
  readonly mistakeMinLoss: number;
  readonly blunderMinLoss: number;
}

export const APP_CONFIG = {
  appName: 'Chess For Free',
  tagline: 'Free, private, in-browser chess analysis powered by Stockfish.',
  donationUrl: '',
  donationLabel: 'Support this free project',
  licenseName: 'GPL-3.0',
  stockfish: {
    version: '19.0.2',
    engineId: 'stockfish-19.0.2-lite-single',
    workerScriptPath: '/stockfish/stockfish-19-lite-single.js',
    licenseName: 'GPL-3.0',
    licenseUrl: 'https://github.com/nmrugg/stockfish.js/blob/v19.0.2/Copying.txt',
    sourceUrl: 'https://github.com/nmrugg/stockfish.js/tree/v19.0.2',
    npmUrl: 'https://www.npmjs.com/package/stockfish/v/19.0.2',
    upstreamSourceUrl: 'https://github.com/official-stockfish/Stockfish',
  },
  piecesAttribution: {
    author: 'Colin M. L. Burnett (Cburnett)',
    licenseName: 'CC BY-SA 3.0 / GPL-2.0+',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    sourceNote: 'Open-source Cburnett SVG chess pieces bundled via react-chessboard.',
  },
  openingsAttribution: {
    name: 'Lichess Chess Openings',
    repoName: 'lichess-org/chess-openings',
    licenseName: 'CC0-1.0',
    licenseUrl: 'https://github.com/lichess-org/chess-openings/blob/master/LICENSE',
    sourceUrl: 'https://github.com/lichess-org/chess-openings',
  },
  analysis: {
    rulesVersion: 2,
    cacheVersion: 3,
    multiPv: 3,
    desktopDepth: 14,
    mobileDepth: 11,
    evalCapCp: 1000,
    winProbK: 0.00368208,
    accuracyFormula: {
      scale: 103.1668,
      decay: 0.04354,
      offset: 3.1669,
      min: 0,
      max: 100,
    },
    thresholds: {
      geniusMaxLoss: 20,
      geniusMaxBeforeAdvantage: 500,
      geniusMinAfterEval: 0,
      geniusMinSacrificeCp: 200,
      geniusLookaheadPlies: 6,
      sharpMinGapLoss: 150,
      missedChanceOppMinLoss: 100,
      missedChanceMoverMinLoss: 100,
      superbMaxLoss: 20,
      goodMaxLoss: 50,
      inaccuracyMinLoss: 50,
      mistakeMinLoss: 100,
      blunderMinLoss: 200,
    } satisfies ClassificationThresholds,
  },
  chessComApi: {
    baseUrl: 'https://api.chess.com/pub',
    syncStaleMs: 60 * 60 * 1000, // 1 hour
    refreshCooldownMs: 5 * 60 * 1000, // 5 minutes
    defaultRetryAfterMs: 15_000,
    maxRetries429: 3,
    playNextGameUrl: 'https://www.chess.com/play/online',
  },
  home: {
    initialBackgroundAnalyzeCount: 10,
    analyzeMoreBatchCount: 10,
  },
  speech: {
    defaultEnabled: true,
    defaultRate: 1,
    minRate: 0.5,
    maxRate: 2,
    speedOptions: [
      { value: 0.75, label: '0.75x (Slow)' },
      { value: 0.9, label: '0.9x' },
      { value: 1, label: '1x (Normal)' },
      { value: 1.15, label: '1.15x' },
      { value: 1.25, label: '1.25x' },
      { value: 1.5, label: '1.5x (Fast)' },
    ],
  },
} as const;
