import { useState } from 'react';
import { APP_CONFIG } from '../config/appConfig';

interface AboutViewProps {
  donationUrl?: string;
  cachedGamesCount: number;
  cachedAnalysesCount: number;
  onClearCache: () => Promise<void>;
}

export function AboutView({
  donationUrl = APP_CONFIG.donationUrl,
  cachedGamesCount,
  cachedAnalysesCount,
  onClearCache,
}: AboutViewProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearedMessage, setClearedMessage] = useState<string | null>(null);

  const handleConfirmClear = async () => {
    setClearing(true);
    setClearedMessage(null);
    try {
      await onClearCache();
      setConfirmClear(false);
      setClearedMessage('Local browser cache cleared.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="stack-md" aria-label="About">
      <div className="card stack-sm">
        <h1 className="page-title">About {APP_CONFIG.appName}</h1>
        <p className="muted-text">
          {APP_CONFIG.appName} is a completely free, privacy-first static chess analysis app. Every
          board replay and Stockfish evaluation runs locally inside your browser with no account, no
          backend server, no tracking, no ad networks, and no locked features.
        </p>
        <p className="banner banner-info" data-testid="non-affiliation-note">
          <strong>Disclaimer:</strong> {APP_CONFIG.appName} is an independent open-source project
          and is <strong>not affiliated with, endorsed by, or sponsored by Chess.com</strong>. Public
          game archives are fetched directly from Chess.com’s official Published-Data API.
        </p>
      </div>

      {donationUrl && (
        <div className="card stack-sm" data-testid="about-donation-card">
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Support {APP_CONFIG.appName}</h2>
          <p className="muted-text">
            {APP_CONFIG.appName} stays free with zero ads or paywalls. If it helps your chess,
            optional support is always appreciated.
          </p>
          <div>
            <a
              className="btn btn-primary"
              href={donationUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {APP_CONFIG.donationLabel}
            </a>
          </div>
        </div>
      )}

      <div className="card stack-sm" data-testid="about-licenses-card">
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Open-Source Licenses & Credits</h2>

        <div className="stack-sm" style={{ gap: '0.4rem' }}>
          <div>
            <strong>{APP_CONFIG.appName}</strong> — Licensed under{' '}
            <strong>{APP_CONFIG.licenseName}</strong> (GNU General Public License v3.0) because it
            ships Stockfish.
          </div>

          <div>
            <strong>Stockfish {APP_CONFIG.stockfish.version}</strong> (lite single-threaded WASM) —
            Licensed under{' '}
            <a
              href={APP_CONFIG.stockfish.licenseUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {APP_CONFIG.stockfish.licenseName}
            </a>
            .{' '}
            <a
              href={APP_CONFIG.stockfish.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Stockfish.js v{APP_CONFIG.stockfish.version} source
            </a>{' '}
            ·{' '}
            <a
              href={APP_CONFIG.stockfish.npmUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              npm package v{APP_CONFIG.stockfish.version}
            </a>{' '}
            ·{' '}
            <a
              href={APP_CONFIG.stockfish.upstreamSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Official Stockfish C++ source
            </a>
            .
          </div>

          <div>
            <strong>Chess Piece Graphics</strong> — {APP_CONFIG.piecesAttribution.author}, licensed
            under{' '}
            <a
              href={APP_CONFIG.piecesAttribution.licenseUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {APP_CONFIG.piecesAttribution.licenseName}
            </a>
            . {APP_CONFIG.piecesAttribution.sourceNote}
          </div>

          <div>
            <strong>Opening Book Data</strong> —{' '}
            <a
              href={APP_CONFIG.openingsAttribution.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {APP_CONFIG.openingsAttribution.repoName}
            </a>{' '}
            ({APP_CONFIG.openingsAttribution.name}), released under{' '}
            <a
              href={APP_CONFIG.openingsAttribution.licenseUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {APP_CONFIG.openingsAttribution.licenseName}
            </a>{' '}
            (Public Domain Dedication).
          </div>

          <div className="muted-text" style={{ fontSize: '0.88rem' }}>
            Chess rules and PGN parsing via <code>chess.js</code> (BSD-2-Clause) and chessboard UI
            via <code>react-chessboard</code> (MIT).
          </div>
        </div>
      </div>

      <div className="card stack-sm" data-testid="about-cache-card">
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Local Browser Storage</h2>
        <p className="muted-text">
          Games and finished Stockfish evaluations are stored locally in your browser’s IndexedDB so
          the same game is never analyzed twice. Currently cached for this player:{' '}
          <strong className="mono">{cachedGamesCount}</strong>{' '}
          {cachedGamesCount === 1 ? 'game' : 'games'} and{' '}
          <strong className="mono">{cachedAnalysesCount}</strong> analyzed{' '}
          {cachedAnalysesCount === 1 ? 'game' : 'games'}.
        </p>

        {clearedMessage && (
          <div className="banner banner-info" role="status">
            {clearedMessage}
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {!confirmClear ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setClearedMessage(null);
                setConfirmClear(true);
              }}
            >
              Clear local cache
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void handleConfirmClear();
                }}
                disabled={clearing}
              >
                {clearing ? 'Clearing…' : 'Confirm clear cache'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmClear(false)}
                disabled={clearing}
              >
                Cancel
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
