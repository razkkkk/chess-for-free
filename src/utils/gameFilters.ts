import type { GameFilterState, GameSummary } from '../types/chess';

export function filterAndSortGames(
  games: GameSummary[],
  filters: GameFilterState,
): GameSummary[] {
  return games
    .filter((game) => {
      if (filters.timeClass !== 'all' && game.timeClass !== filters.timeClass) {
        return false;
      }
      if (filters.result !== 'all' && game.playerResult !== filters.result) {
        return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => b.endTime - a.endTime);
}
