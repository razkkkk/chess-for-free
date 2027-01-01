import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { clearAllCachedData, resetDbConnectionForTests, setPreference } from './services/storage';

function mockMatchMedia(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return dark;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.delete(cb);
    },
    dispatchEvent: () => false,
  };

  vi.stubGlobal('matchMedia', vi.fn(() => mql));

  return {
    setDark(next: boolean) {
      dark = next;
      const evt = { matches: next, media: mql.media } as MediaQueryListEvent;
      listeners.forEach((cb) => cb(evt));
    },
  };
}

describe('App theme and voice behavior', () => {
  beforeEach(async () => {
    resetDbConnectionForTests();
    await clearAllCachedData();
    await setPreference('voicePreferences', undefined);
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('follows dark system preference on first visit', async () => {
    mockMatchMedia(true);
    render(<App />);

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
    expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();
  });

  it('starts light when system is light, reacts to system change, and toggle sets data-theme="dark"', async () => {
    const controller = mockMatchMedia(false);
    render(<App />);

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });

    // Phone OS switches to dark on first visit before any manual toggle
    controller.setDark(true);
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });

    // Phone OS switches back to light, then user toggles manually to dark
    controller.setDark(false);
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
  });

  it('does not speak on App page load and cancels speech when navigating away from Analysis', async () => {
    mockMatchMedia(false);
    const speak = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string;
      constructor(t: string) {
        this.text = t;
      }
    });
    vi.stubGlobal('speechSynthesis', {
      paused: false,
      getVoices: () => [],
      speak,
      cancel,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    render(<App />);
    expect(speak).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Analysis' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'About' })[0]);
    expect(speak).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalled();
  });
});
