import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClassifiedGameAnalysis } from '../types/chess';
import { HomeView } from './HomeView';

const sampleAnalysis: ClassifiedGameAnalysis = {
  gameId: 'g1',
  searchedUsername: 'alice',
  playerColor: 'white',
  endTime: 1796000000,
  engineVersion: 'stockfish-19.0.2-lite-single',
  depth: 14,
  cacheVersion: 2,
  rulesVersion: 2,
  accuracy: { white: 88.5, black: 64.2 },
  playerAccuracy: 88.5,
  plies: [],
  counts: {
    white: {
      Opening: 2,
      Forced: 1,
      Genius: 2,
      Sharp: 1,
      Best: 10,
      'Missed chance': 0,
      Superb: 3,
      Good: 5,
      Inaccuracy: 2,
      Mistake: 1,
      Blunder: 0,
    },
    black: {
      Opening: 2,
      Forced: 0,
      Genius: 0,
      Sharp: 0,
      Best: 4,
      'Missed chance': 1,
      Superb: 1,
      Good: 3,
      Inaccuracy: 2,
      Mistake: 3,
      Blunder: 4,
    },
  },
  playerCounts: {
    Opening: 2,
    Forced: 1,
    Genius: 2,
    Sharp: 1,
    Best: 10,
    'Missed chance': 0,
    Superb: 3,
    Good: 5,
    Inaccuracy: 2,
    Mistake: 1,
    Blunder: 0,
  },
  classifiedAt: 1796000100000,
};

describe('HomeView', () => {
  it('renders totals from N analyzed games, player accuracy, player-only counts, streaks, badges, weekly comparison, and play link', () => {
    const onAnalyzeMore = vi.fn();

    render(
      <HomeView
        activeUsername="alice"
        games={[]}
        classifiedAnalyses={[sampleAnalysis]}
        lastManualRefreshAt={0}
        loading={false}
        backgroundStatus={{ running: false, completedInBatch: 0, totalInBatch: 0 }}
        hasOlderArchives={true}
        excludedVariantCount={0}
        jokesEnabled={true}
        onToggleJokes={() => {}}
        onLoadUsername={() => {}}
        onRefresh={() => {}}
        onAnalyzeMore={onAnalyzeMore}
        onBrowseGames={() => {}}
      />,
    );

    const coverage = screen.getByTestId('home-coverage-text');
    expect(coverage).toHaveTextContent('Totals from 1 analyzed game');
    expect(screen.getByTestId('home-accuracy-pill')).toHaveTextContent('Accuracy: 88.5%');
    expect(document.body.textContent).not.toMatch(/career totals/i);
    expect(document.body.textContent).not.toMatch(/game review/i);

    // Player-only counts (White), NOT Black's 4 blunders
    expect(screen.getByTestId('home-total-Opening')).toHaveTextContent('2');
    expect(screen.getByTestId('home-total-Genius')).toHaveTextContent('2');
    expect(screen.getByTestId('home-total-Sharp')).toHaveTextContent('1');
    expect(screen.getByTestId('home-total-Superb')).toHaveTextContent('3');
    expect(screen.getByTestId('home-total-Blunder')).toHaveTextContent('0');
    expect(screen.getByTestId('home-total-Best')).toHaveTextContent('10');

    expect(screen.getByTestId('home-streaks-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-weekly-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-badges-card')).toBeInTheDocument();

    const playLink = screen.getByRole('link', { name: 'Play your next game' });
    expect(playLink).toHaveAttribute('href', expect.stringContaining('chess.com'));

    fireEvent.click(screen.getByRole('button', { name: 'Analyze more' }));
    expect(onAnalyzeMore).toHaveBeenCalledTimes(1);
  });
});
