import { createEmptyLabelCounts, MOVE_LABEL_ORDER } from '../engine/moveClassifier';
import type { ClassifiedGameAnalysis, GameSummary, LabelCounts } from '../types/chess';

export interface BadgeStatus {
  id: string;
  title: string;
  description: string;
  earned: boolean;
}

export interface WeeklyComparison {
  recentGames: number;
  priorGames: number;
  recentPrecisionPct: number;
  priorPrecisionPct: number;
  precisionDeltaPct: number;
  recentBlundersPerGame: number;
  priorBlundersPerGame: number;
  blundersDeltaPerGame: number;
  comparisonBasis: 'prior_week' | 'older_games' | 'insufficient';
}

export interface HomeStatsSummary {
  analyzedGameCount: number;
  totalPlayerMoves: number;
  averagePlayerAccuracy: number | null;
  playerCounts: LabelCounts;
  playDayStreak: number;
  cleanGameStreak: number;
  badges: BadgeStatus[];
  weeklyComparison: WeeklyComparison;
}

function toUtcDayKey(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computePlayDayStreak(games: GameSummary[], nowMs: number = Date.now()): number {
  if (games.length === 0) return 0;
  const playedDays = new Set(games.map((g) => toUtcDayKey(g.endTime)));

  const todaySec = Math.floor(nowMs / 1000);
  const todayKey = toUtcDayKey(todaySec);
  const yesterdaySec = todaySec - 86400;
  const yesterdayKey = toUtcDayKey(yesterdaySec);

  let cursorSec: number | null = null;
  if (playedDays.has(todayKey)) {
    cursorSec = todaySec;
  } else if (playedDays.has(yesterdayKey)) {
    cursorSec = yesterdaySec;
  } else {
    return 0;
  }

  let streak = 0;
  while (playedDays.has(toUtcDayKey(cursorSec))) {
    streak += 1;
    cursorSec -= 86400;
  }
  return streak;
}

function countMovesInCounts(c: LabelCounts): number {
  let total = 0;
  for (const label of MOVE_LABEL_ORDER) {
    total += c[label] ?? 0;
  }
  return total;
}

function summarizeWindow(list: ClassifiedGameAnalysis[]): {
  precisionPct: number;
  blundersPerGame: number;
} {
  if (list.length === 0) {
    return { precisionPct: 0, blundersPerGame: 0 };
  }
  let precise = 0;
  let totalMoves = 0;
  let blunders = 0;

  for (const item of list) {
    const c = item.playerCounts;
    const gameMoves = countMovesInCounts(c);
    precise += (c.Opening ?? 0) + c.Forced + c.Genius + (c.Sharp ?? 0) + c.Best + (c.Superb ?? 0);
    totalMoves += gameMoves;
    blunders += c.Blunder;
  }

  return {
    precisionPct: totalMoves > 0 ? Math.round((precise / totalMoves) * 100) : 0,
    blundersPerGame: Number((blunders / list.length).toFixed(2)),
  };
}

export function computeHomeStats(
  games: GameSummary[],
  classifiedList: ClassifiedGameAnalysis[],
  nowMs: number = Date.now(),
): HomeStatsSummary {
  const playerCounts = createEmptyLabelCounts();
  const sortedAnalyzed = classifiedList.slice().sort((a, b) => b.endTime - a.endTime);

  let totalPlayerMoves = 0;
  let hasBlunderFreeGame = false;
  let hasSharpAccuracyGame = false;
  let accuracySum = 0;
  let accuracyWeight = 0;

  for (const analysis of sortedAnalyzed) {
    const c = analysis.playerCounts;
    for (const label of MOVE_LABEL_ORDER) {
      playerCounts[label] += c[label] ?? 0;
    }

    const movesInGame = countMovesInCounts(c);
    totalPlayerMoves += movesInGame;

    if (typeof analysis.playerAccuracy === 'number' && Number.isFinite(analysis.playerAccuracy)) {
      const weight = movesInGame > 0 ? movesInGame : 1;
      accuracySum += analysis.playerAccuracy * weight;
      accuracyWeight += weight;
    }

    if (movesInGame >= 10 && c.Blunder === 0) {
      hasBlunderFreeGame = true;
    }
    if (movesInGame >= 10) {
      const sharpPct =
        (((c.Opening ?? 0) + c.Forced + c.Genius + (c.Sharp ?? 0) + c.Best + (c.Superb ?? 0)) /
          movesInGame) *
        100;
      if (sharpPct >= 60) {
        hasSharpAccuracyGame = true;
      }
    }
  }

  const averagePlayerAccuracy = accuracyWeight > 0 ? accuracySum / accuracyWeight : null;

  let cleanGameStreak = 0;
  for (const analysis of sortedAnalyzed) {
    if (analysis.playerCounts.Blunder === 0) {
      cleanGameStreak += 1;
    } else {
      break;
    }
  }

  const playDayStreak = computePlayDayStreak(games, nowMs);

  const nowSec = Math.floor(nowMs / 1000);
  const weekSec = 7 * 86400;
  const recent7 = sortedAnalyzed.filter((a) => nowSec - a.endTime <= weekSec);
  const prior7 = sortedAnalyzed.filter(
    (a) => nowSec - a.endTime > weekSec && nowSec - a.endTime <= 2 * weekSec,
  );
  const olderAll = sortedAnalyzed.filter((a) => nowSec - a.endTime > weekSec);

  let weeklyComparison: WeeklyComparison;
  if (recent7.length > 0 && prior7.length > 0) {
    const r = summarizeWindow(recent7);
    const p = summarizeWindow(prior7);
    weeklyComparison = {
      recentGames: recent7.length,
      priorGames: prior7.length,
      recentPrecisionPct: r.precisionPct,
      priorPrecisionPct: p.precisionPct,
      precisionDeltaPct: r.precisionPct - p.precisionPct,
      recentBlundersPerGame: r.blundersPerGame,
      priorBlundersPerGame: p.blundersPerGame,
      blundersDeltaPerGame: Number((r.blundersPerGame - p.blundersPerGame).toFixed(2)),
      comparisonBasis: 'prior_week',
    };
  } else if (recent7.length > 0 && olderAll.length > 0) {
    const r = summarizeWindow(recent7);
    const p = summarizeWindow(olderAll);
    weeklyComparison = {
      recentGames: recent7.length,
      priorGames: olderAll.length,
      recentPrecisionPct: r.precisionPct,
      priorPrecisionPct: p.precisionPct,
      precisionDeltaPct: r.precisionPct - p.precisionPct,
      recentBlundersPerGame: r.blundersPerGame,
      priorBlundersPerGame: p.blundersPerGame,
      blundersDeltaPerGame: Number((r.blundersPerGame - p.blundersPerGame).toFixed(2)),
      comparisonBasis: 'older_games',
    };
  } else {
    const r = summarizeWindow(recent7);
    weeklyComparison = {
      recentGames: recent7.length,
      priorGames: 0,
      recentPrecisionPct: r.precisionPct,
      priorPrecisionPct: 0,
      precisionDeltaPct: 0,
      recentBlundersPerGame: r.blundersPerGame,
      priorBlundersPerGame: 0,
      blundersDeltaPerGame: 0,
      comparisonBasis: 'insufficient',
    };
  }

  const badges: BadgeStatus[] = [
    {
      id: 'first-analysis',
      title: 'First Look',
      description: 'Analyzed your first standard game',
      earned: sortedAnalyzed.length >= 1,
    },
    {
      id: 'ten-analyzed',
      title: 'Steady Student',
      description: 'Analyzed 10 games',
      earned: sortedAnalyzed.length >= 10,
    },
    {
      id: 'genius-spotter',
      title: 'Genius Spark',
      description: 'Found a real Genius sacrifice',
      earned: playerCounts.Genius >= 1,
    },
    {
      id: 'clean-sheet',
      title: 'Clean Sheet',
      description: 'Played a 10+ move game with 0 blunders',
      earned: hasBlunderFreeGame,
    },
    {
      id: 'sharp-eye',
      title: 'Sharp Eye',
      description: '60%+ top moves in a 10+ move game',
      earned: hasSharpAccuracyGame,
    },
    {
      id: 'streak-three',
      title: 'Hat Trick',
      description: '3 analyzed games in a row with 0 blunders',
      earned: cleanGameStreak >= 3,
    },
  ];

  return {
    analyzedGameCount: sortedAnalyzed.length,
    totalPlayerMoves,
    averagePlayerAccuracy,
    playerCounts,
    playDayStreak,
    cleanGameStreak,
    badges,
    weeklyComparison,
  };
}
