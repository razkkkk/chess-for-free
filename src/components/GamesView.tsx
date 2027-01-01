import type { GameFilterState, GameSummary, PlayerOutcome, TimeClass } from '../types/chess';
import { formatArchiveLabel, formatGameDate } from '../utils/chessComNormalize';
import { filterAndSortGames } from '../utils/gameFilters';
import { describePlayerResultFromCodes } from '../utils/gameResult';

interface GamesViewProps {
  activeUsername: string;
  games: GameSummary[];
  analyzedGameIds?: Set<string>;
  loadedArchiveUrls: string[];
  hasOlderArchives: boolean;
  excludedVariantCount: number;
  emptyArchives: boolean;
  loading: boolean;
  loadingOlder: boolean;
  filters: GameFilterState;
  onFiltersChange: (next: GameFilterState) => void;
  onLoadOlderMonth: () => void;
  onSelectGame: (game: GameSummary) => void;
}

const TIME_CLASS_OPTIONS: ReadonlyArray<{ value: 'all' | TimeClass; label: string }> = [
  { value: 'all', label: 'All speeds' },
  { value: 'bullet', label: 'Bullet' },
  { value: 'blitz', label: 'Blitz' },
  { value: 'rapid', label: 'Rapid' },
  { value: 'daily', label: 'Daily' },
];

const RESULT_OPTIONS: ReadonlyArray<{ value: 'all' | PlayerOutcome; label: string }> = [
  { value: 'all', label: 'All results' },
  { value: 'win', label: 'Wins' },
  { value: 'draw', label: 'Draws' },
  { value: 'loss', label: 'Losses' },
];

export function GamesView({
  activeUsername,
  games,
  analyzedGameIds,
  loadedArchiveUrls,
  hasOlderArchives,
  excludedVariantCount,
  emptyArchives,
  loading,
  loadingOlder,
  filters,
  onFiltersChange,
  onLoadOlderMonth,
  onSelectGame,
}: GamesViewProps) {
  if (!activeUsername) {
    return (
      <section className="card stack-sm" aria-label="Games list">
        <h1 className="page-title">Games</h1>
        <p className="muted-text">
          Enter a Chess.com username on the Home screen to load their recent standard chess games.
        </p>
      </section>
    );
  }

  const filteredGames = filterAndSortGames(games, filters);
  const loadedMonthLabels = loadedArchiveUrls
    .slice()
    .reverse()
    .map((u) => formatArchiveLabel(u));

  return (
    <section className="stack-md" aria-label="Games list">
      <div className="card stack-sm">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '0.5rem',
          }}
        >
          <h1 className="page-title">Games for {activeUsername}</h1>
          <span className="muted-text">
            {filteredGames.length} shown ({games.length} standard games loaded
            {loadedMonthLabels.length > 0 ? ` from ${loadedMonthLabels.join(', ')}` : ''})
          </span>
        </div>

        {excludedVariantCount > 0 && (
          <p className="muted-text" data-testid="excluded-variants-note">
            {excludedVariantCount} non-standard variant{' '}
            {excludedVariantCount === 1 ? 'game' : 'games'} excluded.
          </p>
        )}

        <div className="filters-bar">
          <div className="filter-group" role="group" aria-label="Filter by time control">
            <span className="filter-label">Speed</span>
            {TIME_CLASS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="chip"
                aria-pressed={filters.timeClass === opt.value}
                onClick={() => onFiltersChange({ ...filters, timeClass: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="filter-group" role="group" aria-label="Filter by result">
            <span className="filter-label">Result</span>
            {RESULT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="chip"
                aria-pressed={filters.result === opt.value}
                onClick={() => onFiltersChange({ ...filters, result: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {emptyArchives && (
        <div className="card banner">
          No game archives were found for <strong>{activeUsername}</strong> on Chess.com yet.
        </div>
      )}

      {!emptyArchives && !loading && filteredGames.length === 0 && (
        <div className="card stack-sm">
          <p className="muted-text">
            {games.length === 0
              ? 'No standard chess games found in the loaded months.'
              : 'No games match your current speed and result filters.'}
          </p>
        </div>
      )}

      <div className="games-list">
        {filteredGames.map((game) => {
          const isAnalyzed = analyzedGameIds?.has(game.id) ?? false;
          return (
            <button
              key={game.id}
              type="button"
              className="game-row"
              onClick={() => onSelectGame(game)}
              data-testid="game-list-item"
            >
              <div className="game-row-main">
                <div className="game-opponent-line">
                  <span
                    className={`color-pip ${
                      game.playerColor === 'white' ? 'color-pip-white' : 'color-pip-black'
                    }`}
                    title={`You played ${game.playerColor}`}
                  />
                  <span>vs {game.opponent.username}</span>
                  <span className="muted-text mono" style={{ fontWeight: 500 }}>
                    ({game.playerRating} vs {game.opponent.rating})
                  </span>
                  {isAnalyzed && <span className="analyzed-pill">Analyzed</span>}
                </div>
                <div className="game-meta-line">
                  <span>
                    {game.timeClass.charAt(0).toUpperCase() + game.timeClass.slice(1)} ·{' '}
                    {game.timeControlFormatted}
                  </span>
                  <span data-testid="game-row-result-detail">
                    {describePlayerResultFromCodes(
                      game.white.resultCode,
                      game.black.resultCode,
                      game.playerColor,
                    ) || game.resultDetail}
                  </span>
                  <span>{formatGameDate(game.endTime)}</span>
                </div>
              </div>
              <div className="game-row-side">
                <span className={`outcome-badge outcome-${game.playerResult}`}>
                  {game.playerResult}
                </span>
                <span className="muted-text" style={{ fontSize: '0.8rem' }}>
                  {game.playerColor === 'white' ? 'White' : 'Black'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {hasOlderArchives && (
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onLoadOlderMonth}
            disabled={loadingOlder || loading}
          >
            {loadingOlder ? 'Loading older month…' : 'Load older month'}
          </button>
        </div>
      )}
    </section>
  );
}
