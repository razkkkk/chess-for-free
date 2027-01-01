import { APP_CONFIG } from '../config/appConfig';
import { MOVE_LABEL_ORDER } from '../engine/moveClassifier';
import type {
  ClassifiedGameAnalysis,
  GameSummary,
  MoveLabel,
  PlayerProfile,
} from '../types/chess';
import { computeHomeStats } from '../utils/homeStats';
import { MoveLabelIcon } from './MoveLabelIcon';
import { UsernameForm } from './UsernameForm';

interface HomeViewProps {
  activeUsername: string;
  formResetKey?: string | number;
  profile?: PlayerProfile;
  games: GameSummary[];
  classifiedAnalyses: ClassifiedGameAnalysis[];
  lastManualRefreshAt: number;
  loading: boolean;
  backgroundStatus: {
    running: boolean;
    completedInBatch: number;
    totalInBatch: number;
    currentGameLabel?: string;
    pausedReason?: 'hidden' | 'priority' | null;
  };
  hasOlderArchives: boolean;
  excludedVariantCount: number;
  jokesEnabled: boolean;
  onToggleJokes: () => void;
  onLoadUsername: (username: string) => void;
  onRefresh: () => void;
  onAnalyzeMore: () => void;
  onBrowseGames: () => void;
}

const HOME_LABEL_ORDER: readonly MoveLabel[] = MOVE_LABEL_ORDER;

export function HomeView({
  activeUsername,
  formResetKey,
  profile,
  games,
  classifiedAnalyses,
  lastManualRefreshAt,
  loading,
  backgroundStatus,
  hasOlderArchives,
  excludedVariantCount,
  jokesEnabled,
  onToggleJokes,
  onLoadUsername,
  onRefresh,
  onAnalyzeMore,
  onBrowseGames,
}: HomeViewProps) {
  const stats = computeHomeStats(games, classifiedAnalyses);
  const analyzedIds = new Set(classifiedAnalyses.map((c) => c.gameId));
  const hasUnanalyzedLoaded = games.some((g) => !analyzedIds.has(g.id));
  const canAnalyzeMore = Boolean(activeUsername) && (hasUnanalyzedLoaded || hasOlderArchives);

  return (
    <section className="stack-md" aria-label="Home">
      <div className="card stack-md">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.6rem',
          }}
        >
          <div className="stack-sm" style={{ gap: '0.25rem' }}>
            <h1 className="page-title">{APP_CONFIG.appName}</h1>
            <p className="muted-text">{APP_CONFIG.tagline}</p>
          </div>
          <button
            type="button"
            className="toggle-btn"
            aria-pressed={jokesEnabled}
            onClick={onToggleJokes}
          >
            Funny commentary: {jokesEnabled ? 'On' : 'Off'}
          </button>
        </div>

        <UsernameForm
          key={formResetKey}
          activeUsername={activeUsername}
          lastManualRefreshAt={lastManualRefreshAt}
          loading={loading}
          onLoadUsername={onLoadUsername}
          onRefresh={onRefresh}
        />
      </div>

      {activeUsername && (
        <>
          <div className="card stack-md" data-testid="home-totals-card">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '0.5rem',
              }}
            >
              <div className="stack-sm" style={{ gap: '0.25rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                  <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
                    {profile?.displayName
                      ? `${profile.displayName} (${activeUsername})`
                      : activeUsername}
                  </h2>
                  {stats.averagePlayerAccuracy !== null && (
                    <span className="home-accuracy-pill mono" data-testid="home-accuracy-pill">
                      Accuracy: {stats.averagePlayerAccuracy.toFixed(1)}%
                    </span>
                  )}
                </div>
                <p className="muted-text" data-testid="home-coverage-text">
                  Totals from <strong>{stats.analyzedGameCount}</strong> analyzed{' '}
                  {stats.analyzedGameCount === 1 ? 'game' : 'games'} ({stats.totalPlayerMoves}{' '}
                  player moves · {games.length} standard games loaded
                  {excludedVariantCount > 0
                    ? `, ${excludedVariantCount} variants excluded`
                    : ''}
                  )
                </p>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onAnalyzeMore}
                  disabled={!canAnalyzeMore || backgroundStatus.running || loading}
                >
                  {backgroundStatus.running ? 'Analyzing…' : 'Analyze more'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={onBrowseGames}>
                  Browse Games
                </button>
                <a
                  className="btn btn-secondary"
                  href={APP_CONFIG.chessComApi.playNextGameUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Play your next game
                </a>
              </div>
            </div>

            {backgroundStatus.running && (
              <div className="banner banner-info" role="status" data-testid="background-status">
                {backgroundStatus.pausedReason === 'hidden'
                  ? 'Background analysis paused while tab is hidden.'
                  : backgroundStatus.pausedReason === 'priority'
                    ? 'Background queue paused while you inspect an opened game.'
                    : `Analyzing latest games in background (${backgroundStatus.completedInBatch} / ${backgroundStatus.totalInBatch})${
                        backgroundStatus.currentGameLabel
                          ? ` · ${backgroundStatus.currentGameLabel}`
                          : ''
                      }…`}
              </div>
            )}

            <div className="totals-grid">
              {HOME_LABEL_ORDER.map((label) => (
                <div
                  key={label}
                  className={`total-stat-card ${
                    label === 'Genius' ? 'is-genius' : label === 'Sharp' ? 'is-sharp' : ''
                  }`}
                  data-testid={`home-total-${label}`}
                >
                  <div className="total-stat-head">
                    <MoveLabelIcon label={label} size={17} />
                    <span>{label}</span>
                  </div>
                  <div className="total-stat-value mono">{stats.playerCounts[label]}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="insights-grid">
            <div className="card stack-sm" data-testid="home-streaks-card">
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Streaks</h2>
              <div style={{ display: 'flex', gap: '1.25rem', flexWrap: 'wrap' }}>
                <div>
                  <div className="total-stat-value mono">{stats.playDayStreak}</div>
                  <div className="muted-text" style={{ fontSize: '0.85rem' }}>
                    Day play streak
                  </div>
                </div>
                <div>
                  <div className="total-stat-value mono">{stats.cleanGameStreak}</div>
                  <div className="muted-text" style={{ fontSize: '0.85rem' }}>
                    Blunder-free game streak
                  </div>
                </div>
              </div>
            </div>

            <div className="card stack-sm" data-testid="home-weekly-card">
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Since last week</h2>
              {stats.weeklyComparison.comparisonBasis === 'insufficient' ? (
                <p className="muted-text">
                  {stats.weeklyComparison.recentGames > 0
                    ? `${stats.weeklyComparison.recentGames} recent game(s) analyzed (${stats.weeklyComparison.recentPrecisionPct}% top moves, ${stats.weeklyComparison.recentBlundersPerGame} blunders/game). Analyze older games to compare week-over-week.`
                    : 'Analyze games across recent and prior weeks to see your week-over-week comparison.'}
                </p>
              ) : (
                <div className="stack-sm" style={{ gap: '0.3rem' }}>
                  <p className="muted-text">
                    Comparing your last 7 days ({stats.weeklyComparison.recentGames} games) vs{' '}
                    {stats.weeklyComparison.comparisonBasis === 'prior_week'
                      ? `prior week (${stats.weeklyComparison.priorGames} games)`
                      : `earlier games (${stats.weeklyComparison.priorGames} games)`}
                    :
                  </p>
                  <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap' }}>
                    <span>
                      Top moves:{' '}
                      <strong className="mono">
                        {stats.weeklyComparison.recentPrecisionPct}%
                      </strong>{' '}
                      (
                      {stats.weeklyComparison.precisionDeltaPct >= 0
                        ? `+${stats.weeklyComparison.precisionDeltaPct}%`
                        : `${stats.weeklyComparison.precisionDeltaPct}%`}
                      )
                    </span>
                    <span>
                      Blunders/game:{' '}
                      <strong className="mono">
                        {stats.weeklyComparison.recentBlundersPerGame}
                      </strong>{' '}
                      (
                      {stats.weeklyComparison.blundersDeltaPerGame > 0
                        ? `+${stats.weeklyComparison.blundersDeltaPerGame}`
                        : stats.weeklyComparison.blundersDeltaPerGame}
                      )
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="card stack-sm" data-testid="home-badges-card">
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Badges</h2>
            <div className="badges-grid">
              {stats.badges.map((badge) => (
                <div
                  key={badge.id}
                  className={`badge-tile ${badge.earned ? 'is-earned' : ''}`}
                  data-earned={badge.earned ? 'true' : 'false'}
                >
                  <span className="badge-title">
                    {badge.earned ? '★ ' : ''}
                    {badge.title}
                  </span>
                  <span className="badge-desc">{badge.description}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
