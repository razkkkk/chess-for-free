import type {
  ChessComRawGame,
  GamePlayerSide,
  GameSummary,
  PlayerOutcome,
  PlayerProfile,
  TimeClass,
} from '../types/chess';

const DRAW_CODES = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

const VALID_TIME_CLASSES = new Set<TimeClass>(['bullet', 'blitz', 'rapid', 'daily']);

const STANDARD_START_FEN_PREFIX = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function resolveDisplayUsername(
  rawInput: string,
  profile?: PlayerProfile,
  games?: GameSummary[],
  fallbackDisplay?: string,
): string {
  const cleanLower = normalizeUsername(rawInput);
  const trimmed = rawInput.trim();

  const memberMatch = profile?.url?.match(/\/member\/([^/?#]+)/i);
  const profileSlug =
    memberMatch && memberMatch[1].toLowerCase() === cleanLower ? memberMatch[1] : undefined;

  if (profileSlug && profileSlug !== cleanLower) {
    return profileSlug;
  }

  if (
    profile?.username &&
    profile.username.toLowerCase() === cleanLower &&
    profile.username !== cleanLower
  ) {
    return profile.username;
  }

  if (games && games.length > 0) {
    for (const game of games) {
      if (
        game.white.username.toLowerCase() === cleanLower &&
        game.white.username !== cleanLower
      ) {
        return game.white.username;
      }
      if (
        game.black.username.toLowerCase() === cleanLower &&
        game.black.username !== cleanLower
      ) {
        return game.black.username;
      }
    }
  }

  if (profileSlug) {
    return profileSlug;
  }

  if (trimmed && trimmed !== cleanLower) {
    return trimmed;
  }

  if (fallbackDisplay && fallbackDisplay.toLowerCase() === cleanLower) {
    return fallbackDisplay;
  }

  return trimmed || cleanLower;
}

export function isValidUsername(raw: string): boolean {
  const cleaned = raw.trim();
  return /^[a-zA-Z0-9_-]{2,30}$/.test(cleaned);
}

export function parseArchiveYearMonth(archiveUrl: string): { year: number; month: number } | null {
  const match = archiveUrl.match(/\/games\/(\d{4})\/(\d{2})\/?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

export function isArchiveMonthEnded(year: number, month: number, nowMs: number = Date.now()): boolean {
  // Month end in UTC: first instant of the following month (1-based month -> 0-based JS Date month)
  const monthEndUtcMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
  return nowMs >= monthEndUtcMs;
}

export function formatTimeControl(raw: string, timeClass: TimeClass): string {
  if (!raw) return timeClass;
  if (raw.includes('/')) {
    const parts = raw.split('/');
    const secondsPerMove = Number(parts[1]);
    if (Number.isFinite(secondsPerMove) && secondsPerMove > 0) {
      const days = Math.round(secondsPerMove / 86400);
      if (days >= 1) {
        return days === 1 ? '1 day' : `${days} days`;
      }
      const hours = Math.round(secondsPerMove / 3600);
      return `${hours} hr`;
    }
    return 'Daily';
  }

  const [baseStr, incStr] = raw.split('+');
  const baseSec = Number(baseStr);
  const incSec = incStr ? Number(incStr) : 0;
  if (!Number.isFinite(baseSec) || baseSec <= 0) return raw;

  if (baseSec < 60) {
    return incSec > 0 ? `${baseSec}s+${incSec}` : `${baseSec} sec`;
  }
  const minutes = baseSec / 60;
  const minLabel = Number.isInteger(minutes) ? `${minutes}` : minutes.toFixed(1);
  return incSec > 0 ? `${minLabel}+${incSec}` : `${minLabel} min`;
}

export function mapOutcome(resultCode: string): PlayerOutcome {
  if (resultCode === 'win') return 'win';
  if (DRAW_CODES.has(resultCode)) return 'draw';
  return 'loss';
}

export function describeResultDetail(
  playerOutcome: PlayerOutcome,
  playerCode: string,
  opponentCode: string,
): string {
  if (playerOutcome === 'win') {
    if (opponentCode === 'checkmated') return 'Won by checkmate';
    if (opponentCode === 'resigned') return 'Won by resignation';
    if (opponentCode === 'timeout') return 'Won on time';
    if (opponentCode === 'abandoned') return 'Won (abandoned)';
    return 'Won';
  }
  if (playerOutcome === 'draw') {
    if (playerCode === 'stalemate' || opponentCode === 'stalemate') return 'Draw by stalemate';
    if (playerCode === 'repetition' || opponentCode === 'repetition') return 'Draw by repetition';
    if (playerCode === 'insufficient' || opponentCode === 'insufficient') {
      return 'Draw (insufficient material)';
    }
    if (playerCode === 'timevsinsufficient' || opponentCode === 'timevsinsufficient') {
      return 'Draw (timeout vs insufficient)';
    }
    if (playerCode === '50move' || opponentCode === '50move') return 'Draw (50-move rule)';
    if (playerCode === 'agreed' || opponentCode === 'agreed') return 'Draw by agreement';
    return 'Draw';
  }
  if (playerCode === 'checkmated') return 'Lost by checkmate';
  if (playerCode === 'resigned') return 'Resigned';
  if (playerCode === 'timeout') return 'Lost on time';
  if (playerCode === 'abandoned') return 'Lost (abandoned)';
  return 'Lost';
}

export function isStandardChessGame(raw: ChessComRawGame): boolean {
  if (raw.rules !== 'chess') return false;
  if (!raw.pgn || !raw.pgn.trim()) return false;
  const variantHeader = raw.pgn.match(/^\[Variant\s+"([^"]+)"\]/m);
  if (variantHeader && variantHeader[1].toLowerCase() !== 'standard') {
    return false;
  }
  const setupHeader = raw.pgn.match(/^\[SetUp\s+"([^"]+)"\]/m);
  if (setupHeader && setupHeader[1] === '1') {
    const fenHeader = raw.pgn.match(/^\[FEN\s+"([^"]+)"\]/m);
    if (fenHeader && !fenHeader[1].startsWith(STANDARD_START_FEN_PREFIX)) {
      return false;
    }
  }
  return true;
}

export function normalizeRawGame(
  raw: ChessComRawGame,
  archiveUrl: string,
  searchedUsername: string,
): GameSummary | null {
  if (!isStandardChessGame(raw)) {
    return null;
  }

  const normalizedSearch = normalizeUsername(searchedUsername);
  const whiteName = raw.white.username.toLowerCase();
  const blackName = raw.black.username.toLowerCase();

  let playerColor: 'white' | 'black';
  if (whiteName === normalizedSearch) {
    playerColor = 'white';
  } else if (blackName === normalizedSearch) {
    playerColor = 'black';
  } else {
    playerColor = 'white';
  }

  const white: GamePlayerSide = {
    username: raw.white.username,
    rating: raw.white.rating,
    resultCode: raw.white.result,
  };
  const black: GamePlayerSide = {
    username: raw.black.username,
    rating: raw.black.rating,
    resultCode: raw.black.result,
  };

  const playerSide = playerColor === 'white' ? white : black;
  const opponent = playerColor === 'white' ? black : white;
  const playerResult = mapOutcome(playerSide.resultCode);
  const timeClass: TimeClass = VALID_TIME_CLASSES.has(raw.time_class as TimeClass)
    ? (raw.time_class as TimeClass)
    : 'blitz';

  return {
    id: raw.url,
    archiveUrl,
    url: raw.url,
    pgn: raw.pgn ?? '',
    endTime: raw.end_time,
    timeClass,
    timeControlRaw: raw.time_control,
    timeControlFormatted: formatTimeControl(raw.time_control, timeClass),
    rated: Boolean(raw.rated),
    rules: 'chess',
    white,
    black,
    searchedUsername: normalizedSearch,
    playerColor,
    opponent,
    playerRating: playerSide.rating,
    playerResult,
    resultDetail: describeResultDetail(playerResult, playerSide.resultCode, opponent.resultCode),
  };
}

export function formatGameDate(endTimeSeconds: number): string {
  const date = new Date(endTimeSeconds * 1000);
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatArchiveLabel(archiveUrl: string): string {
  const parsed = parseArchiveYearMonth(archiveUrl);
  if (!parsed) return archiveUrl;
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, 1));
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
