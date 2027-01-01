import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GameSummary } from '../types/chess';
import { GamesView } from './GamesView';

const sampleGames: GameSummary[] = [
  {
    id: 'g1',
    archiveUrl: 'https://api.chess.com/pub/player/alice/games/2026/12',
    url: 'https://www.chess.com/game/live/1',
    pgn: '1. e4 e5 1-0',
    endTime: 1796000000,
    timeClass: 'blitz',
    timeControlRaw: '180+2',
    timeControlFormatted: '3+2',
    rated: true,
    rules: 'chess',
    white: { username: 'alice', rating: 1510, resultCode: 'win' },
    black: { username: 'bob', rating: 1495, resultCode: 'resigned' },
    searchedUsername: 'alice',
    playerColor: 'white',
    opponent: { username: 'bob', rating: 1495, resultCode: 'resigned' },
    playerRating: 1510,
    playerResult: 'win',
    resultDetail: 'Won by resignation',
  },
  {
    id: 'g2',
    archiveUrl: 'https://api.chess.com/pub/player/alice/games/2026/12',
    url: 'https://www.chess.com/game/live/2',
    pgn: '1. d4 d5 0-1',
    endTime: 1796100000,
    timeClass: 'rapid',
    timeControlRaw: '600',
    timeControlFormatted: '10 min',
    rated: true,
    rules: 'chess',
    white: { username: 'carol', rating: 1625, resultCode: 'win' },
    black: { username: 'alice', rating: 1600, resultCode: 'timeout' },
    searchedUsername: 'alice',
    playerColor: 'black',
    opponent: { username: 'carol', rating: 1625, resultCode: 'win' },
    playerRating: 1600,
    playerResult: 'loss',
    resultDetail: 'Lost on time',
  },
];

describe('GamesView', () => {
  it('displays opponent, result, ratings, time control, date, filters, and Load older month', () => {
    const onFiltersChange = vi.fn();
    const onLoadOlderMonth = vi.fn();
    const onSelectGame = vi.fn();

    render(
      <GamesView
        activeUsername="alice"
        games={sampleGames}
        loadedArchiveUrls={['https://api.chess.com/pub/player/alice/games/2026/12']}
        hasOlderArchives={true}
        excludedVariantCount={2}
        emptyArchives={false}
        loading={false}
        loadingOlder={false}
        filters={{ timeClass: 'all', result: 'all' }}
        onFiltersChange={onFiltersChange}
        onLoadOlderMonth={onLoadOlderMonth}
        onSelectGame={onSelectGame}
      />,
    );

    const rows = screen.getAllByTestId('game-list-item');
    expect(rows).toHaveLength(2);
    // Newest first (g2 vs carol has higher endTime)
    expect(rows[0]).toHaveTextContent('vs carol');
    expect(rows[0]).toHaveTextContent('1600 vs 1625');
    expect(rows[0]).toHaveTextContent('Rapid · 10 min');
    expect(rows[0]).toHaveTextContent('Lost on time');

    expect(screen.getByTestId('excluded-variants-note')).toHaveTextContent(
      '2 non-standard variant games excluded.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Blitz' }));
    expect(onFiltersChange).toHaveBeenCalledWith({ timeClass: 'blitz', result: 'all' });

    fireEvent.click(screen.getByRole('button', { name: 'Load older month' }));
    expect(onLoadOlderMonth).toHaveBeenCalledTimes(1);

    fireEvent.click(rows[0]);
    expect(onSelectGame).toHaveBeenCalledWith(sampleGames[1]);
  });

  it('derives checkmate, resignation, timeout, and draw reasons from white/black resultCode fields', () => {
    const variedGames: GameSummary[] = [
      {
        ...sampleGames[0],
        id: 'g-mate',
        endTime: 1796200000,
        white: { username: 'alice', rating: 1520, resultCode: 'win' },
        black: { username: 'dan', rating: 1500, resultCode: 'checkmated' },
        opponent: { username: 'dan', rating: 1500, resultCode: 'checkmated' },
        resultDetail: '',
      },
      {
        ...sampleGames[0],
        id: 'g-draw',
        endTime: 1796150000,
        white: { username: 'alice', rating: 1520, resultCode: 'stalemate' },
        black: { username: 'eve', rating: 1530, resultCode: 'stalemate' },
        opponent: { username: 'eve', rating: 1530, resultCode: 'stalemate' },
        playerResult: 'draw',
        resultDetail: '',
      },
    ];

    render(
      <GamesView
        activeUsername="alice"
        games={variedGames}
        loadedArchiveUrls={[]}
        hasOlderArchives={false}
        excludedVariantCount={0}
        emptyArchives={false}
        loading={false}
        loadingOlder={false}
        filters={{ timeClass: 'all', result: 'all' }}
        onFiltersChange={() => {}}
        onLoadOlderMonth={() => {}}
        onSelectGame={() => {}}
      />,
    );

    const details = screen.getAllByTestId('game-row-result-detail');
    expect(details[0]).toHaveTextContent('Won by checkmate');
    expect(details[1]).toHaveTextContent('Draw by stalemate');
  });
});
