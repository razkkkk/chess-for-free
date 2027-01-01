import { useEffect, useState, type FormEvent } from 'react';
import { getRefreshCooldownRemainingMs } from '../services/syncService';
import { RefreshIcon } from './Icons';

interface UsernameFormProps {
  activeUsername: string;
  lastManualRefreshAt: number;
  loading: boolean;
  onLoadUsername: (username: string) => void;
  onRefresh: () => void;
}

function formatCooldown(ms: number): string {
  const totalSecs = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function UsernameForm({
  activeUsername,
  lastManualRefreshAt,
  loading,
  onLoadUsername,
  onRefresh,
}: UsernameFormProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [cooldownMs, setCooldownMs] = useState(() =>
    getRefreshCooldownRemainingMs(lastManualRefreshAt),
  );

  const inputValue = draft ?? activeUsername;

  useEffect(() => {
    const timer = setInterval(() => {
      setCooldownMs(getRefreshCooldownRemainingMs(lastManualRefreshAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [lastManualRefreshAt]);

  const displayedCooldown = lastManualRefreshAt
    ? Math.max(0, Math.min(cooldownMs, getRefreshCooldownRemainingMs(lastManualRefreshAt)))
    : 0;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onLoadUsername(inputValue);
  };

  return (
    <form className="username-form" onSubmit={handleSubmit} aria-label="Chess.com username lookup">
      <label htmlFor="chesscom-username-input" className="muted-text">
        Chess.com username
      </label>
      <div className="input-row">
        <input
          id="chesscom-username-input"
          type="text"
          className="text-input"
          placeholder="e.g. hikaru"
          value={inputValue}
          onChange={(e) => setDraft(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          disabled={loading}
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !inputValue.trim()}>
          {loading ? 'Loading…' : 'Load Games'}
        </button>
        {activeUsername && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRefresh}
            disabled={loading || displayedCooldown > 0}
            title={
              displayedCooldown > 0
                ? `Refresh available in ${formatCooldown(displayedCooldown)}`
                : 'Check Chess.com for new games'
            }
          >
            <RefreshIcon />
            {displayedCooldown > 0 ? `Refresh (${formatCooldown(displayedCooldown)})` : 'Refresh'}
          </button>
        )}
      </div>
    </form>
  );
}
