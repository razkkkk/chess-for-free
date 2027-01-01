import { APP_CONFIG } from '../config/appConfig';
import { classifyGameFromRaw } from '../engine/moveClassifier';
import type { ClassifiedGameAnalysis, GameSummary, ParsedGameTimeline } from '../types/chess';
import { normalizeUsername } from '../utils/chessComNormalize';
import { parseGameTimeline } from '../utils/pgnTimeline';
import {
  getClassifiedAnalysis,
  getRawAnalysis,
  getUserClassifiedAnalyses,
  saveClassifiedAnalysis,
} from './storage';

export async function getOrReclassifyGameAnalysis(
  game: GameSummary,
  timeline?: ParsedGameTimeline,
): Promise<ClassifiedGameAnalysis | null> {
  const currentEngine = APP_CONFIG.stockfish.engineId;
  const currentRules = APP_CONFIG.analysis.rulesVersion;
  const currentCacheVersion = APP_CONFIG.analysis.cacheVersion;
  const requiredMultiPv = APP_CONFIG.analysis.multiPv;

  const cachedClassified = await getClassifiedAnalysis(game.id).catch(() => undefined);
  if (
    cachedClassified &&
    cachedClassified.engineVersion === currentEngine &&
    cachedClassified.rulesVersion === currentRules &&
    (cachedClassified.cacheVersion ?? 1) === currentCacheVersion
  ) {
    return cachedClassified;
  }

  const cachedRaw = await getRawAnalysis(game.id).catch(() => undefined);
  if (
    !cachedRaw ||
    cachedRaw.engineVersion !== currentEngine ||
    (cachedRaw.cacheVersion ?? 1) !== currentCacheVersion ||
    (cachedRaw.multiPv ?? 1) < requiredMultiPv
  ) {
    return null;
  }

  const parsed = timeline ?? parseGameTimeline(game.pgn);
  if (parsed.error || cachedRaw.positions.length !== parsed.plies.length + 1) {
    return null;
  }

  // Reclassify from raw cached engine scores when rulesVersion changed without re-running Stockfish
  const reclassified = classifyGameFromRaw(game, parsed, cachedRaw);
  await saveClassifiedAnalysis(reclassified).catch(() => undefined);
  return reclassified;
}

export async function loadAndReclassifyUserAnalyses(
  username: string,
  games: GameSummary[],
): Promise<ClassifiedGameAnalysis[]> {
  const currentEngine = APP_CONFIG.stockfish.engineId;
  const currentRules = APP_CONFIG.analysis.rulesVersion;
  const currentCacheVersion = APP_CONFIG.analysis.cacheVersion;

  const existing = await getUserClassifiedAnalyses(normalizeUsername(username)).catch(() => []);
  const byId = new Map(existing.map((c) => [c.gameId, c]));
  const gamesById = new Map(games.map((g) => [g.id, g]));

  const results: ClassifiedGameAnalysis[] = [];

  for (const game of games) {
    const cached = byId.get(game.id);
    if (
      cached &&
      cached.engineVersion === currentEngine &&
      cached.rulesVersion === currentRules &&
      (cached.cacheVersion ?? 1) === currentCacheVersion
    ) {
      results.push(cached);
      continue;
    }

    const updated = await getOrReclassifyGameAnalysis(game);
    if (updated) {
      results.push(updated);
    }
  }

  // Also include any analyzed games belonging to this user whose monthly archive isn't currently loaded
  for (const cached of existing) {
    if (
      !gamesById.has(cached.gameId) &&
      cached.engineVersion === currentEngine &&
      cached.rulesVersion === currentRules &&
      (cached.cacheVersion ?? 1) === currentCacheVersion
    ) {
      results.push(cached);
    }
  }

  return results.sort((a, b) => b.endTime - a.endTime);
}
