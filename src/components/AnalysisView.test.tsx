import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import { AnalysisScheduler } from '../engine/analysisScheduler';
import { AnalysisCancelledError, type PositionEvaluator } from '../engine/stockfishWorker';
import {
  clearAllCachedData,
  getStoredVoicePreferences,
  resetDbConnectionForTests,
  saveClassifiedAnalysis,
  saveRawAnalysis,
  setPreference,
} from '../services/storage';
import type { ClassifiedGameAnalysis, GameSummary } from '../types/chess';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { AnalysisView } from './AnalysisView';

const sampleGame: GameSummary = {
  id: 'g-replay-1',
  archiveUrl: 'https://api.chess.com/pub/player/bob/games/2026/12',
  url: 'https://www.chess.com/game/live/123',
  pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0',
  endTime: 1796000000,
  timeClass: 'rapid',
  timeControlRaw: '600',
  timeControlFormatted: '10 min',
  rated: true,
  rules: 'chess',
  white: { username: 'alice', rating: 1510, resultCode: 'win' },
  black: { username: 'bob', rating: 1495, resultCode: 'resigned' },
  searchedUsername: 'bob',
  playerColor: 'black',
  opponent: { username: 'alice', rating: 1510, resultCode: 'win' },
  playerRating: 1495,
  playerResult: 'loss',
  resultDetail: 'Resigned',
};

describe('AnalysisView replay, engine progress, counter, and commentary', () => {
  beforeEach(async () => {
    resetDbConnectionForTests();
    await clearAllCachedData();
    await setPreference('voicePreferences', undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('auto-orients to searched player, flips board, and steps with buttons, move clicks, and keyboard', () => {
    const onBackToGames = vi.fn();
    render(
      <AnalysisView
        game={sampleGame}
        autoStartAnalysis={false}
        onBackToGames={onBackToGames}
      />,
    );

    expect(screen.getByTestId('top-player-strip')).toHaveTextContent('alice');
    expect(screen.getByTestId('bottom-player-strip')).toHaveTextContent('bob');
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('Start · 0 / 6');
    expect(screen.getByTestId('chessboard-container')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Flip board' }));
    expect(screen.getByTestId('top-player-strip')).toHaveTextContent('bob');
    expect(screen.getByTestId('bottom-player-strip')).toHaveTextContent('alice');

    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('1. e4 (1/6)');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('1... e5 (2/6)');

    fireEvent.click(screen.getByRole('button', { name: 'Bb5' }));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('3. Bb5 (5/6)');

    fireEvent.click(screen.getByRole('button', { name: 'Last move' }));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('3... a6 (6/6)');

    fireEvent.click(screen.getByRole('button', { name: 'Previous move' }));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('3. Bb5 (5/6)');

    fireEvent.click(screen.getByRole('button', { name: 'First position' }));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('Start · 0 / 6');
  });

  it('shows progress bar with cancel, updates EvalBar, and cancels cleanly', async () => {
    let releasePosition: (() => void) | null = null;
    const controlledEval: PositionEvaluator = {
      init: async () => {},
      newGame: async () => {},
      evaluatePosition: async (fen, _depth, signal) => {
        await new Promise<void>((resolve, reject) => {
          releasePosition = resolve;
          signal?.addEventListener(
            'abort',
            () => {
              reject(new AnalysisCancelledError());
            },
            { once: true },
          );
        });
        return {
          fen,
          bestMoveUci: 'e2e4',
          bestScoreCp: 120,
          mateIn: null,
          pvUci: ['e2e4'],
          isCheckmate: false,
          isStalemate: false,
        };
      },
      dispose: () => {},
    };

    const scheduler = new AnalysisScheduler({ evaluator: controlledEval });
    render(
      <AnalysisView
        game={sampleGame}
        scheduler={scheduler}
        autoStartAnalysis={true}
        onBackToGames={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(releasePosition).not.toBeNull();
    });

    await act(async () => {
      releasePosition?.();
    });
    await waitFor(() => {
      expect(screen.getByTestId('eval-bar-label')).toHaveTextContent('+1.2');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.getByText(/Analysis cancelled/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Analyze Game' })).toBeInTheDocument();
    scheduler.dispose();
  });

  it('jumps through moves when tapping White/Black counter, shows Genius animation, and toggles jokes off', async () => {
    const timeline = parseGameTimeline(sampleGame.pgn);
    await saveRawAnalysis({
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: APP_CONFIG.analysis.multiPv,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [
        timeline.initialFen,
        ...timeline.plies.map((p) => p.afterFen),
      ].map((fen) => ({
        fen,
        bestMoveUci: 'e2e4',
        bestScoreCp: 0,
        mateIn: null,
        pvUci: ['e2e4'],
        secondBestMoveUci: 'd2d4',
        secondBestScoreCp: -10,
        secondMateIn: null,
        secondPvUci: ['d2d4'],
        isCheckmate: false,
        isStalemate: false,
      })),
    });

    const cached: ClassifiedGameAnalysis = {
      gameId: sampleGame.id,
      searchedUsername: 'bob',
      playerColor: 'black',
      endTime: sampleGame.endTime,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      rulesVersion: APP_CONFIG.analysis.rulesVersion,
      accuracy: { white: 92.4, black: 68.1 },
      playerAccuracy: 68.1,
      classifiedAt: 1000,
      counts: {
        white: {
          Opening: 0,
          Forced: 0,
          Genius: 1,
          Sharp: 0,
          Best: 1,
          'Missed chance': 0,
          Superb: 0,
          Good: 0,
          Inaccuracy: 0,
          Mistake: 1,
          Blunder: 0,
        },
        black: {
          Opening: 0,
          Forced: 0,
          Genius: 0,
          Sharp: 0,
          Best: 2,
          'Missed chance': 0,
          Superb: 0,
          Good: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 1,
        },
      },
      playerCounts: {
        Opening: 0,
        Forced: 0,
        Genius: 0,
        Sharp: 0,
        Best: 2,
        'Missed chance': 0,
        Superb: 0,
        Good: 0,
        Inaccuracy: 0,
        Mistake: 0,
        Blunder: 1,
      },
      plies: [
        {
          plyIndex: 0,
          moveNumber: 1,
          color: 'w',
          san: 'e4',
          uci: 'e2e4',
          piece: 'p',
          label: 'Best',
          bestMoveUci: 'e2e4',
          bestMoveSan: 'e4',
          bestScoreMover: 20,
          playedScoreMover: 20,
          rawLossCp: 0,
          effectiveLoss: 0,
          winProbBefore: 0.51,
          winProbAfter: 0.51,
          accuracy: 100,
          commentary: 'Funny Best line',
          factualSummary: 'Factual Best summary',
        },
        {
          plyIndex: 1,
          moveNumber: 1,
          color: 'b',
          san: 'e5',
          uci: 'e7e5',
          piece: 'p',
          label: 'Best',
          bestMoveUci: 'e7e5',
          bestMoveSan: 'e5',
          bestScoreMover: -20,
          playedScoreMover: -20,
          rawLossCp: 0,
          effectiveLoss: 0,
          winProbBefore: 0.49,
          winProbAfter: 0.49,
          accuracy: 100,
          commentary: 'Funny Black Best 1',
          factualSummary: 'Factual Black Best 1',
        },
        {
          plyIndex: 2,
          moveNumber: 2,
          color: 'w',
          san: 'Nf3',
          uci: 'g1f3',
          piece: 'n',
          label: 'Genius',
          bestMoveUci: 'g1f3',
          bestMoveSan: 'Nf3',
          bestScoreMover: 30,
          playedScoreMover: 30,
          rawLossCp: 0,
          effectiveLoss: 0,
          winProbBefore: 0.53,
          winProbAfter: 0.53,
          accuracy: 100,
          commentary: 'Funny Genius line',
          factualSummary: 'Factual Genius summary',
        },
        {
          plyIndex: 3,
          moveNumber: 2,
          color: 'b',
          san: 'Nc6',
          uci: 'b8c6',
          piece: 'n',
          label: 'Best',
          bestMoveUci: 'b8c6',
          bestMoveSan: 'Nc6',
          bestScoreMover: -30,
          playedScoreMover: -30,
          rawLossCp: 0,
          effectiveLoss: 0,
          winProbBefore: 0.47,
          winProbAfter: 0.47,
          accuracy: 100,
          commentary: 'Funny Black Best 2',
          factualSummary: 'Factual Black Best 2',
        },
        {
          plyIndex: 4,
          moveNumber: 3,
          color: 'w',
          san: 'Bb5',
          uci: 'f1b5',
          piece: 'b',
          label: 'Mistake',
          bestMoveUci: 'f1c4',
          bestMoveSan: 'Bc4',
          bestScoreMover: 25,
          playedScoreMover: -115,
          rawLossCp: 140,
          effectiveLoss: 138,
          winProbBefore: 0.52,
          winProbAfter: 0.39,
          accuracy: 55,
          commentary: 'Funny Mistake line',
          factualSummary: 'Factual Mistake summary',
          tip: 'Tip: Look at Bc4 instead.',
        },
        {
          plyIndex: 5,
          moveNumber: 3,
          color: 'b',
          san: 'a6',
          uci: 'a7a6',
          piece: 'p',
          label: 'Blunder',
          bestMoveUci: 'g8f6',
          bestMoveSan: 'Nf6',
          bestScoreMover: 115,
          playedScoreMover: -150,
          rawLossCp: 265,
          effectiveLoss: 255,
          winProbBefore: 0.6,
          winProbAfter: 0.36,
          accuracy: 32,
          commentary: 'Funny Blunder line',
          factualSummary: 'Factual Blunder summary',
          tip: 'Tip: Look at Nf6 instead.',
        },
      ],
    };
    await saveClassifiedAnalysis(cached);

    let jokesOn = true;
    const { rerender } = render(
      <AnalysisView
        game={sampleGame}
        jokesEnabled={jokesOn}
        onToggleJokes={() => {
          jokesOn = !jokesOn;
        }}
        onBackToGames={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('move-counter-panel')).toBeInTheDocument();
    });

    expect(screen.getByTestId('counter-w-accuracy')).toHaveTextContent('92.4%');
    expect(screen.getByTestId('counter-b-accuracy')).toHaveTextContent('68.1%');
    expect(screen.getByTestId('counter-w-Opening')).toBeInTheDocument();
    expect(screen.getByTestId('counter-w-Sharp')).toBeInTheDocument();
    expect(screen.getByTestId('counter-w-Missed chance')).toBeInTheDocument();
    expect(screen.getByTestId('counter-w-Superb')).toBeInTheDocument();

    // Every analyzed move cell in the move list displays both icon SVG and text label
    const bb5Button = screen.getByRole('button', { name: 'Bb5 Mistake' });
    expect(bb5Button.querySelector('svg')).not.toBeNull();
    expect(bb5Button).toHaveTextContent('Mistake');

    const a6Button = screen.getByRole('button', { name: 'a6 Blunder' });
    expect(a6Button.querySelector('svg')).not.toBeNull();
    expect(a6Button).toHaveTextContent('Blunder');

    // Tap White's Genius count (1) -> jumps to 2. Nf3 and applies is-genius class
    fireEvent.click(screen.getByTestId('counter-w-Genius'));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('2. Nf3 (3/6)');
    expect(screen.getByTestId('move-commentary-card')).toHaveClass('is-genius');
    expect(screen.getByTestId('commentary-text')).toHaveTextContent('Funny Genius line');

    // Tap Black's Best count (2) twice -> cycles through 1... e5 and 2... Nc6
    fireEvent.click(screen.getByTestId('counter-b-Best'));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('2... Nc6 (4/6)');
    fireEvent.click(screen.getByTestId('counter-b-Best'));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('1... e5 (2/6)');

    // Tap White's Mistake count -> shows plain tip
    fireEvent.click(screen.getByTestId('counter-w-Mistake'));
    expect(screen.getByTestId('commentary-text')).toHaveTextContent('Funny Mistake line');
    expect(screen.getByTestId('commentary-tip')).toHaveTextContent('Tip: Look at Bc4 instead.');

    // Toggle Jokes Off -> shows clean factual summary
    rerender(
      <AnalysisView
        game={sampleGame}
        jokesEnabled={false}
        onToggleJokes={() => {}}
        onBackToGames={() => {}}
      />,
    );
    expect(screen.getByTestId('commentary-text')).toHaveTextContent('Factual Mistake summary');
    expect(screen.getByTestId('commentary-tip')).toHaveTextContent('Tip: Look at Bc4 instead.');
  });

  it('hides voice commentary controls when speechSynthesis is unsupported', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    render(
      <AnalysisView
        game={sampleGame}
        autoStartAnalysis={false}
        onBackToGames={() => {}}
      />,
    );

    expect(screen.queryByTestId('voice-mute-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voice-settings-row')).not.toBeInTheDocument();
  });

  it('is ON by default, waits for user tap instead of page load, cancels on move change/tab hide/unmount, and saves voice/speed/mute choices', async () => {
    class MockUtterance {
      text: string;
      rate = 1;
      voice: SpeechSynthesisVoice | null = null;
      lang = '';
      constructor(t: string) {
        this.text = t;
      }
    }

    const voices: SpeechSynthesisVoice[] = [
      {
        default: true,
        lang: 'en-US',
        localService: true,
        name: 'Samantha',
        voiceURI: 'voice-us-samantha',
      },
      {
        default: false,
        lang: 'en-GB',
        localService: true,
        name: 'Daniel',
        voiceURI: 'voice-gb-daniel',
      },
    ];

    const speak = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    vi.stubGlobal('speechSynthesis', {
      paused: false,
      getVoices: () => voices,
      speak,
      cancel,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const timeline = parseGameTimeline(sampleGame.pgn);
    await saveRawAnalysis({
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: APP_CONFIG.analysis.multiPv,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [
        timeline.initialFen,
        ...timeline.plies.map((p) => p.afterFen),
      ].map((fen) => ({
        fen,
        bestMoveUci: 'e2e4',
        bestScoreCp: 0,
        mateIn: null,
        pvUci: ['e2e4'],
        secondBestMoveUci: 'd2d4',
        secondBestScoreCp: -10,
        secondMateIn: null,
        secondPvUci: ['d2d4'],
        isCheckmate: false,
        isStalemate: false,
      })),
    });

    await saveClassifiedAnalysis({
      gameId: sampleGame.id,
      searchedUsername: 'bob',
      playerColor: 'black',
      endTime: sampleGame.endTime,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      rulesVersion: APP_CONFIG.analysis.rulesVersion,
      accuracy: { white: 90, black: 85 },
      playerAccuracy: 85,
      classifiedAt: 1000,
      counts: {
        white: {
          Opening: 0,
          Forced: 0,
          Genius: 0,
          Sharp: 0,
          Best: 3,
          'Missed chance': 0,
          Superb: 0,
          Good: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 0,
        },
        black: {
          Opening: 0,
          Forced: 0,
          Genius: 0,
          Sharp: 0,
          Best: 3,
          'Missed chance': 0,
          Superb: 0,
          Good: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 0,
        },
      },
      playerCounts: {
        Opening: 0,
        Forced: 0,
        Genius: 0,
        Sharp: 0,
        Best: 3,
        'Missed chance': 0,
        Superb: 0,
        Good: 0,
        Inaccuracy: 0,
        Mistake: 0,
        Blunder: 0,
      },
      plies: timeline.plies.map((ply) => ({
        plyIndex: ply.plyIndex,
        moveNumber: ply.moveNumber,
        color: ply.color,
        san: ply.san,
        uci: ply.uci,
        piece: ply.piece,
        label: 'Best',
        bestMoveUci: ply.uci,
        bestMoveSan: ply.san,
        bestScoreMover: 15,
        playedScoreMover: 15,
        rawLossCp: 0,
        effectiveLoss: 0,
        winProbBefore: 0.52,
        winProbAfter: 0.52,
        accuracy: 100,
        commentary: `Voice line ${ply.san}`,
        factualSummary: `Factual ${ply.san}`,
      })),
    });

    const firstMount = render(
      <AnalysisView
        game={sampleGame}
        jokesEnabled={true}
        onBackToGames={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('move-counter-panel')).toBeInTheDocument();
    });

    // ON by default, does NOT speak on page load
    const muteBtn = screen.getByTestId('voice-mute-btn');
    expect(muteBtn).toHaveTextContent('Mute voice');
    expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
    expect(speak).not.toHaveBeenCalled();

    // Tap Next move -> speaks first move
    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(1);
    expect((speak.mock.calls[0][0] as MockUtterance).text).toBe('Voice line e4');

    // Choose voice & speed -> cancels prior speech, re-reads current move, and saves choice
    fireEvent.change(screen.getByTestId('voice-select'), {
      target: { value: 'voice-gb-daniel' },
    });
    expect(speak).toHaveBeenCalledTimes(2);
    expect((speak.mock.calls[1][0] as MockUtterance).voice).toBe(voices[1]);

    fireEvent.change(screen.getByTestId('voice-speed-select'), {
      target: { value: '1.25' },
    });
    expect(speak).toHaveBeenCalledTimes(3);
    expect((speak.mock.calls[2][0] as MockUtterance).rate).toBe(1.25);

    await waitFor(async () => {
      const saved = await getStoredVoicePreferences();
      expect(saved).toEqual({ muted: false, voiceURI: 'voice-gb-daniel', rate: 1.25 });
    });

    // Tap another move in move list -> cancels old speech and speaks new move at saved speed/voice
    fireEvent.click(screen.getByRole('button', { name: 'Nf3 Best' }));
    expect(cancel.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(speak).toHaveBeenCalledTimes(4);
    const nf3Utterance = speak.mock.calls[3][0] as MockUtterance;
    expect(nf3Utterance.text).toBe('Voice line Nf3');
    expect(nf3Utterance.rate).toBe(1.25);
    expect(nf3Utterance.voice).toBe(voices[1]);

    // Tab becomes hidden -> stops speech
    const cancelCountBeforeHide = cancel.mock.calls.length;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(cancel.mock.calls.length).toBe(cancelCountBeforeHide + 1);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    // Mute -> cancels speech, saves muted=true, and stays quiet on move taps
    fireEvent.click(muteBtn);
    expect(muteBtn).toHaveTextContent('Voice muted');
    expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
    const speakCountWhenMuted = speak.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    expect(speak.mock.calls.length).toBe(speakCountWhenMuted);

    await waitFor(async () => {
      const saved = await getStoredVoicePreferences();
      expect(saved).toEqual({ muted: true, voiceURI: 'voice-gb-daniel', rate: 1.25 });
    });

    // Unmount (leaving screen) cancels speech
    const cancelBeforeUnmount = cancel.mock.calls.length;
    firstMount.unmount();
    expect(cancel.mock.calls.length).toBeGreaterThan(cancelBeforeUnmount);

    // Reload / later visit restores muted state, voiceURI, and speed, and does not speak
    speak.mockClear();
    render(
      <AnalysisView
        game={sampleGame}
        jokesEnabled={true}
        onBackToGames={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('voice-mute-btn')).toHaveTextContent('Voice muted');
    });
    expect((screen.getByTestId('voice-select') as HTMLSelectElement).value).toBe('voice-gb-daniel');
    expect((screen.getByTestId('voice-speed-select') as HTMLSelectElement).value).toBe('1.25');

    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    expect(speak).not.toHaveBeenCalled();

    // Unmuting again reads current move with restored voice & speed
    fireEvent.click(screen.getByTestId('voice-mute-btn'));
    expect(screen.getByTestId('voice-mute-btn')).toHaveTextContent('Mute voice');
    expect(speak).toHaveBeenCalledTimes(1);
    const unmutedUtterance = speak.mock.calls[0][0] as MockUtterance;
    expect(unmutedUtterance.text).toBe('Voice line e4');
    expect(unmutedUtterance.voice).toBe(voices[1]);
    expect(unmutedUtterance.rate).toBe(1.25);
  });
});
