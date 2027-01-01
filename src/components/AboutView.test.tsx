import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import { AboutView } from './AboutView';

describe('AboutView', () => {
  it('shows Stockfish 19.0.2 source, Cburnett pieces license, non-affiliation note, and hides empty donation link', () => {
    render(
      <AboutView
        donationUrl=""
        cachedGamesCount={12}
        cachedAnalysesCount={10}
        onClearCache={async () => {}}
      />,
    );

    expect(screen.getByTestId('non-affiliation-note')).toHaveTextContent(
      'not affiliated with, endorsed by, or sponsored by Chess.com',
    );
    expect(screen.queryByTestId('about-donation-card')).not.toBeInTheDocument();

    const sfSourceLink = screen.getByRole('link', {
      name: `Stockfish.js v${APP_CONFIG.stockfish.version} source`,
    });
    expect(sfSourceLink).toHaveAttribute('href', APP_CONFIG.stockfish.sourceUrl);

    expect(screen.getByTestId('about-licenses-card')).toHaveTextContent('Cburnett');
    expect(screen.getByTestId('about-licenses-card')).toHaveTextContent('CC BY-SA 3.0 / GPL-2.0+');
    expect(screen.getByTestId('about-licenses-card')).toHaveTextContent('GPL-3.0');
    expect(screen.getByTestId('about-licenses-card')).toHaveTextContent('lichess-org/chess-openings');
    expect(screen.getByTestId('about-licenses-card')).toHaveTextContent('CC0-1.0');
  });

  it('displays donation link when configured and clears cache after inline confirmation', async () => {
    const onClearCache = vi.fn(async () => {});
    render(
      <AboutView
        donationUrl="https://example.org/donate"
        cachedGamesCount={5}
        cachedAnalysesCount={3}
        onClearCache={onClearCache}
      />,
    );

    const donateCard = screen.getByTestId('about-donation-card');
    expect(donateCard).toBeInTheDocument();
    expect(screen.getByRole('link', { name: APP_CONFIG.donationLabel })).toHaveAttribute(
      'href',
      'https://example.org/donate',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear local cache' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm clear cache' }));
    await waitFor(() => {
      expect(onClearCache).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('Local browser cache cleared.')).toBeInTheDocument();
  });
});
