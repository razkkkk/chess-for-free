export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily';

export type PlayerOutcome = 'win' | 'draw' | 'loss';

export type MoveLabel =
  | 'Opening'
  | 'Forced'
  | 'Genius'
  | 'Sharp'
  | 'Best'
  | 'Missed chance'
  | 'Superb'
  | 'Good'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder';

export interface PlayerProfile {
  username: string;
  displayName?: string;
  avatar?: string;
  title?: string;
  countryUrl?: string;
  status?: string;
  url?: string;
}

export interface ChessComRawSide {
  username: string;
  rating: number;
  result: string;
  '@id'?: string;
}

export interface ChessComRawGame {
  url: string;
  pgn?: string;
  time_control: string;
  end_time: number;
  rated: boolean;
  time_class: string;
  rules: string;
  initial_setup?: string;
  fen?: string;
  white: ChessComRawSide;
  black: ChessComRawSide;
}

export interface GamePlayerSide {
  username: string;
  rating: number;
  resultCode: string;
}

export interface GameSummary {
  id: string;
  archiveUrl: string;
  url: string;
  pgn: string;
  endTime: number;
  timeClass: TimeClass;
  timeControlRaw: string;
  timeControlFormatted: string;
  rated: boolean;
  rules: 'chess';
  white: GamePlayerSide;
  black: GamePlayerSide;
  searchedUsername: string;
  playerColor: 'white' | 'black';
  opponent: GamePlayerSide;
  playerRating: number;
  playerResult: PlayerOutcome;
  resultDetail: string;
}

export interface ArchiveMeta {
  url: string;
  username: string;
  year: number;
  month: number;
  etag?: string;
  lastFetchedAt: number;
  finalizedAfterMonthEnd: boolean;
  gameIds: string[];
  excludedVariantCount?: number;
}

export interface UserSyncRecord {
  username: string;
  displayUsername?: string;
  profile?: PlayerProfile;
  archiveUrls: string[];
  loadedArchiveUrls: string[];
  excludedVariantCount: number;
  lastSyncCheckedAt: number;
  lastManualRefreshAt: number;
}

export interface GameFilterState {
  timeClass: 'all' | TimeClass;
  result: 'all' | PlayerOutcome;
}

export type ThemeMode = 'light' | 'dark';

export interface VoicePreferences {
  muted: boolean;
  voiceURI: string;
  rate: number;
}

export type AppScreen = 'home' | 'games' | 'analysis' | 'about';

export type ChessPieceSymbol = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

export interface TimelinePly {
  plyIndex: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: ChessPieceSymbol;
  captured?: ChessPieceSymbol;
  promotion?: ChessPieceSymbol;
  isCapture: boolean;
  isEnPassant: boolean;
  isKingsideCastle: boolean;
  isQueensideCastle: boolean;
  isPromotion: boolean;
  isCheck: boolean;
  isCheckmate: boolean;
  isStalemate: boolean;
  legalMoveCountBefore: number;
  beforeFen: string;
  afterFen: string;
  kingInCheckSquare?: string;
}

export interface ParsedGameTimeline {
  initialFen: string;
  plies: TimelinePly[];
  headers: Record<string, string>;
  error?: string;
}

export interface RawEngineLine {
  moveUci: string;
  scoreCp: number;
  mateIn: number | null;
  pvUci: string[];
}

export interface RawPositionEval {
  fen: string;
  bestMoveUci: string;
  bestScoreCp: number;
  mateIn: number | null;
  pvUci: string[];
  secondBestMoveUci?: string;
  secondBestScoreCp?: number;
  secondMateIn?: number | null;
  secondPvUci?: string[];
  thirdBestMoveUci?: string;
  thirdBestScoreCp?: number;
  thirdMateIn?: number | null;
  thirdPvUci?: string[];
  lines?: RawEngineLine[];
  isCheckmate: boolean;
  isStalemate: boolean;
}

export interface RawGameAnalysis {
  gameId: string;
  engineVersion: string;
  depth: number;
  multiPv?: number;
  cacheVersion?: number;
  positions: RawPositionEval[];
  analyzedAt: number;
}

export interface AnalysisProgress {
  gameId: string;
  completed: number;
  total: number;
  percent: number;
}

export type LabelCounts = Record<MoveLabel, number>;

export interface ClassifiedPly {
  plyIndex: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  piece: ChessPieceSymbol;
  label: MoveLabel;
  bestMoveUci: string;
  bestMoveSan: string;
  bestScoreMover: number;
  playedScoreMover: number;
  rawLossCp: number;
  effectiveLoss: number;
  winProbBefore: number;
  winProbAfter: number;
  accuracy: number;
  openingName?: string;
  commentary: string;
  factualSummary: string;
  tip?: string;
}

export interface ClassifiedGameAnalysis {
  gameId: string;
  searchedUsername: string;
  playerColor: 'white' | 'black';
  endTime: number;
  engineVersion: string;
  depth: number;
  cacheVersion?: number;
  rulesVersion: number;
  plies: ClassifiedPly[];
  counts: {
    white: LabelCounts;
    black: LabelCounts;
  };
  playerCounts: LabelCounts;
  accuracy: {
    white: number | null;
    black: number | null;
  };
  playerAccuracy: number | null;
  classifiedAt: number;
}
