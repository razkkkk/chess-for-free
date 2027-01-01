import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import { AnalysisScheduler } from '../engine/analysisScheduler';
import { AnalysisCancelledError, type PositionEvaluator } from '../engine/stockfishWorker';
import {
  clearAllCachedData,
  getClassifiedAnalysis,
  getStoredVoicePreferences,
  resetDbConnectionForTests,
  saveClassifiedAnalysis,
  saveRawAnalysis,
  setPreference,
} from '../services/storage';
import { stopFanfare } from '../services/fanfareAudio';
import type { ClassifiedGameAnalysis, GameSummary, LabelCounts } from '../types/chess';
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
    fireEvent.click(screen.getByTestId('analysis-settings-btn'));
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
    fireEvent.click(screen.getByTestId('analysis-settings-btn'));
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

  it('toggles Settings menu with voice, speed, jokes toggle, and Stockfish depth info', async () => {
    class MockUtterance {
      text: string;
      rate = 1;
      voice: SpeechSynthesisVoice | null = null;
      constructor(t: string) {
        this.text = t;
      }
    }

    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    vi.stubGlobal('speechSynthesis', {
      paused: false,
      getVoices: () => [
        {
          default: true,
          lang: 'en-US',
          localService: true,
          name: 'Samantha',
          voiceURI: 'voice-us-samantha',
        } as SpeechSynthesisVoice,
      ],
      speak: vi.fn(),
      cancel: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const timeline = parseGameTimeline(sampleGame.pgn);
    const makeEmptyCounts = () => ({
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
      accuracy: { white: 92, black: 88 },
      playerAccuracy: 88,
      classifiedAt: 1000,
      counts: { white: makeEmptyCounts(), black: makeEmptyCounts() },
      playerCounts: makeEmptyCounts(),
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
        commentary: `Line ${ply.san}`,
        factualSummary: `Factual ${ply.san}`,
      })),
    });

    const onToggleJokes = vi.fn();
    render(
      <AnalysisView
        game={sampleGame}
        jokesEnabled={true}
        onToggleJokes={onToggleJokes}
        onBackToGames={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('move-counter-panel')).toBeInTheDocument();
    });

    const settingsBtn = screen.getByTestId('analysis-settings-btn');
    expect(settingsBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('analysis-settings-menu')).not.toBeInTheDocument();

    fireEvent.click(settingsBtn);
    expect(settingsBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('analysis-settings-menu')).toBeInTheDocument();
    expect(screen.getByTestId('voice-select')).toBeInTheDocument();
    expect(screen.getByTestId('voice-speed-select')).toBeInTheDocument();
    expect(screen.getByTestId('analysis-depth-info')).toHaveTextContent(
      `Analyzed with Stockfish ${APP_CONFIG.stockfish.version} at depth 14`,
    );

    fireEvent.click(screen.getByRole('button', { name: /Jokes: On/ }));
    expect(onToggleJokes).toHaveBeenCalledTimes(1);

    fireEvent.click(settingsBtn);
    expect(settingsBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('analysis-settings-menu')).not.toBeInTheDocument();
  });

  it('never calls scrollIntoView when stepping moves and scrolls only inside movelist-scroll', async () => {
    const timeline = parseGameTimeline(sampleGame.pgn);
    const makeEmptyCounts = () => ({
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
      accuracy: { white: 92, black: 88 },
      playerAccuracy: 88,
      classifiedAt: 1000,
      counts: { white: makeEmptyCounts(), black: makeEmptyCounts() },
      playerCounts: makeEmptyCounts(),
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
        commentary: `Line ${ply.san}`,
        factualSummary: `Factual ${ply.san}`,
      })),
    });

    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;

    try {
      const { container } = render(
        <AnalysisView game={sampleGame} jokesEnabled={true} onBackToGames={() => {}} />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('move-counter-panel')).toBeInTheDocument();
      });

      const scrollContainer = container.querySelector('.movelist-scroll') as HTMLDivElement;
      expect(scrollContainer).not.toBeNull();
      Object.defineProperty(scrollContainer, 'clientHeight', {
        configurable: true,
        value: 100,
      });
      scrollContainer.scrollTop = 0;
      vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
        top: 200,
        bottom: 300,
        left: 0,
        right: 350,
        width: 350,
        height: 100,
        x: 0,
        y: 200,
        toJSON: () => ({}),
      });

      const moveButtons = Array.from(
        scrollContainer.querySelectorAll('button.move-cell-btn'),
      ) as HTMLButtonElement[];
      expect(moveButtons.length).toBeGreaterThanOrEqual(4);
      moveButtons.forEach((btn, idx) => {
        vi.spyOn(btn, 'getBoundingClientRect').mockImplementation(() => {
          const top = 200 + idx * 40 - scrollContainer.scrollTop;
          return {
            top,
            bottom: top + 30,
            left: 0,
            right: 120,
            width: 120,
            height: 30,
            x: 0,
            y: top,
            toJSON: () => ({}),
          };
        });
      });

      // Step down past the 100px scroll container viewport (ply index 3 => top 320, bottom 350 => scrollTop becomes 50)
      fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
      fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
      fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
      fireEvent.click(screen.getByRole('button', { name: 'Next move' }));

      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(scrollContainer.scrollTop).toBe(50);

      fireEvent.click(screen.getByRole('button', { name: 'First position' }));
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(scrollContainer.scrollTop).toBe(0);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('places board-move-badge on moved piece including castling, corners, and flipped board', async () => {
    const cornerCastleGame: GameSummary = {
      ...sampleGame,
      id: 'g-corner-castle',
      pgn: '1. e4 g6 2. b3 Bg7 3. Bb2 Bxb2 4. Nc3 Bxa1 5. Qxa1 Nf6 6. Nf3 Nc6 7. Be2 e6 8. O-O Qe7 9. h3 b6 10. a3 Bb7 11. d3 O-O-O 12. Ng5 Rhg8 13. Nxf7 Kb8 14. Nxd8 Rxd8 15. Nd5 exd5 16. exd5 Rh8',
      white: { username: 'alice', rating: 1510, resultCode: 'win' },
      black: { username: 'bob', rating: 1495, resultCode: 'resigned' },
      searchedUsername: 'alice',
      playerColor: 'white',
      opponent: { username: 'bob', rating: 1495, resultCode: 'resigned' },
      playerRating: 1510,
      playerResult: 'win',
    };

    const timeline = parseGameTimeline(cornerCastleGame.pgn);
    const makeCounts = (count: number) => ({
      Opening: 0,
      Forced: 0,
      Genius: 0,
      Sharp: 0,
      Best: count,
      'Missed chance': 0,
      Superb: 0,
      Good: 0,
      Inaccuracy: 0,
      Mistake: 0,
      Blunder: 0,
    });

    await saveClassifiedAnalysis({
      gameId: cornerCastleGame.id,
      searchedUsername: 'alice',
      playerColor: 'white',
      endTime: cornerCastleGame.endTime,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      rulesVersion: APP_CONFIG.analysis.rulesVersion,
      accuracy: { white: 92, black: 88 },
      playerAccuracy: 92,
      classifiedAt: 1000,
      counts: { white: makeCounts(16), black: makeCounts(16) },
      playerCounts: makeCounts(16),
      plies: timeline.plies.map((ply) => ({
        plyIndex: ply.plyIndex,
        moveNumber: ply.moveNumber,
        color: ply.color,
        san: ply.san,
        uci: ply.uci,
        piece: ply.piece,
        label: ply.san === 'O-O' ? 'Sharp' : ply.to === 'a1' ? 'Blunder' : ply.to === 'h8' ? 'Genius' : 'Best',
        bestMoveUci: ply.uci,
        bestMoveSan: ply.san,
        bestScoreMover: 15,
        playedScoreMover: 15,
        rawLossCp: 0,
        effectiveLoss: 0,
        winProbBefore: 0.52,
        winProbAfter: 0.52,
        accuracy: 100,
        commentary: `Comment ${ply.san}`,
        factualSummary: `Fact ${ply.san}`,
      })),
    });

    render(<AnalysisView game={cornerCastleGame} jokesEnabled={true} onBackToGames={() => {}} />);

    await waitFor(() => {
      expect(screen.getByTestId('move-counter-panel')).toBeInTheDocument();
    });

    // At start position (ply 0), no piece has moved yet
    expect(screen.queryByTestId('board-move-badge')).not.toBeInTheDocument();

    // 1. White Kingside Castling (O-O -> King destination g1)
    fireEvent.click(screen.getByRole('button', { name: 'O-O Sharp' }));
    let badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-square', 'g1');
    expect(badge).toHaveAttribute('data-label', 'Sharp');
    expect(badge).toHaveAttribute('data-orientation', 'white');
    expect(badge).toHaveAttribute('data-col', '6');
    expect(badge).toHaveAttribute('data-row', '7');

    // Flip board -> g1 maps to (col=1, row=0)
    fireEvent.click(screen.getByRole('button', { name: 'Flip board' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-orientation', 'black');
    expect(badge).toHaveAttribute('data-col', '1');
    expect(badge).toHaveAttribute('data-row', '0');

    // 2. Black Queenside Castling (O-O-O -> King destination c8)
    fireEvent.click(screen.getByRole('button', { name: 'O-O-O Best' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-square', 'c8');
    expect(badge).toHaveAttribute('data-orientation', 'black');
    expect(badge).toHaveAttribute('data-col', '5');
    expect(badge).toHaveAttribute('data-row', '7');

    // Flip back to white -> c8 maps to (col=2, row=0)
    fireEvent.click(screen.getByRole('button', { name: 'Flip board' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-orientation', 'white');
    expect(badge).toHaveAttribute('data-col', '2');
    expect(badge).toHaveAttribute('data-row', '0');

    // 3. Corner square a1 (Qxa1) in white and flipped black orientations
    fireEvent.click(screen.getByRole('button', { name: 'Qxa1 Blunder' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-square', 'a1');
    expect(badge).toHaveAttribute('data-label', 'Blunder');
    expect(badge).toHaveAttribute('data-col', '0');
    expect(badge).toHaveAttribute('data-row', '7');

    fireEvent.click(screen.getByRole('button', { name: 'Flip board' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-col', '7');
    expect(badge).toHaveAttribute('data-row', '0');

    // 4. Corner square h8 (Rh8) in flipped black and white orientations
    fireEvent.click(screen.getByRole('button', { name: 'Rh8 Genius' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-square', 'h8');
    expect(badge).toHaveAttribute('data-label', 'Genius');
    expect(badge).toHaveAttribute('data-col', '0');
    expect(badge).toHaveAttribute('data-row', '7');

    fireEvent.click(screen.getByRole('button', { name: 'Flip board' }));
    badge = screen.getByTestId('board-move-badge');
    expect(badge).toHaveAttribute('data-col', '7');
    expect(badge).toHaveAttribute('data-row', '0');
  });

  it('shows Chess.com Game result banner, animates both kings with fanfare on checkmate/resignation/timeout/draw, follows Flip, and hides in Try moves', async () => {
    const startOscMock = vi.fn();
    const stopOscMock = vi.fn();

    class FakeAudioContext {
      currentTime = 0;
      state = 'running';
      destination = {};
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: startOscMock,
          stop: stopOscMock,
        };
      }
      close = vi.fn();
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string;
      rate = 1;
      voice: null = null;
      constructor(t: string) {
        this.text = t;
      }
    });
    vi.stubGlobal('speechSynthesis', {
      paused: false,
      getVoices: () => [],
      speak: vi.fn(),
      cancel: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    // 1. Checkmate game (Black wins by checkmate: Scholar's / Fool's mate 1. f3 e5 2. g4 Qh4#)
    const mateGame: GameSummary = {
      ...sampleGame,
      id: 'g-mate-end',
      pgn: '1. f3 e5 2. g4 Qh4# 0-1',
      white: { username: 'OpponentWhite', rating: 1400, resultCode: 'checkmated' },
      black: { username: 'Razkkkk', rating: 1550, resultCode: 'win' },
      searchedUsername: 'razkkkk',
      playerColor: 'black',
      opponent: { username: 'OpponentWhite', rating: 1400, resultCode: 'checkmated' },
      playerRating: 1550,
      playerResult: 'win',
      resultDetail: 'Won by checkmate',
    };

    const { rerender, unmount } = render(
      <AnalysisView game={mateGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );

    expect(screen.queryByTestId('game-result-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('board-outcome-layer')).not.toBeInTheDocument();

    // Jump to last move -> banner shows, both kings animate, fanfare plays once
    fireEvent.click(screen.getByRole('button', { name: 'Last move' }));
    expect(screen.getByTestId('game-result-banner')).toHaveTextContent('Razkkkk won by checkmate');
    expect(screen.getByTestId('king-anim-winner')).toHaveAttribute('data-king-color', 'b');
    expect(screen.getByTestId('king-anim-loser')).toHaveAttribute('data-king-color', 'w');
    const trumpetBeforeFlip = screen.getByTestId('king-outcome-trumpet');
    const defeatBeforeFlip = screen.getByTestId('king-outcome-defeat');
    expect(trumpetBeforeFlip).toHaveAttribute('data-square', 'e8');
    expect(trumpetBeforeFlip).toHaveAttribute('data-col', '3');
    expect(trumpetBeforeFlip).toHaveAttribute('data-row', '7'); // Black orientation -> e8 bottom row=7 col=3
    expect(defeatBeforeFlip).toHaveAttribute('data-square', 'e1');
    expect(defeatBeforeFlip).toHaveAttribute('data-col', '3');
    expect(defeatBeforeFlip).toHaveAttribute('data-row', '0');
    expect(startOscMock).toHaveBeenCalledTimes(8);

    // Flipping board follows both kings without re-triggering fanfare
    fireEvent.click(screen.getByRole('button', { name: 'Flip board' }));
    expect(screen.getByTestId('king-outcome-trumpet')).toHaveAttribute('data-col', '4');
    expect(screen.getByTestId('king-outcome-trumpet')).toHaveAttribute('data-row', '0');
    expect(screen.getByTestId('king-outcome-defeat')).toHaveAttribute('data-col', '4');
    expect(screen.getByTestId('king-outcome-defeat')).toHaveAttribute('data-row', '7');
    expect(startOscMock).toHaveBeenCalledTimes(8);

    // Replay button replays fanfare
    fireEvent.click(screen.getByTestId('replay-outcome-btn'));
    expect(startOscMock).toHaveBeenCalledTimes(16);

    // Existing mute button silences fanfare immediately & prevents Replay audio
    fireEvent.click(screen.getByTestId('voice-mute-btn'));
    expect(stopOscMock).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('replay-outcome-btn'));
    expect(startOscMock).toHaveBeenCalledTimes(16);

    // 2. Resignation game (non-checkmate board -> still shows winner/loser king icons & banner)
    unmount();
    startOscMock.mockClear();
    // Unmute voice/audio preference cleanly
    await setPreference('voicePreferences', { muted: false, voiceURI: '', rate: 1 });

    const resignGame: GameSummary = {
      ...sampleGame,
      id: 'g-resign-end',
      pgn: '1. e4 e5 2. Nf3 Nc6 1-0',
      white: { username: 'Razkkkk', rating: 1550, resultCode: 'win' },
      black: { username: 'BobPlayer', rating: 1500, resultCode: 'resigned' },
      searchedUsername: 'razkkkk',
      playerColor: 'white',
      opponent: { username: 'BobPlayer', rating: 1500, resultCode: 'resigned' },
      playerResult: 'win',
      resultDetail: 'Won by resignation',
    };

    const resignMount = render(
      <AnalysisView game={resignGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Last move' }));
    expect(screen.getByTestId('game-result-banner')).toHaveTextContent(
      'Razkkkk won by resignation',
    );
    expect(screen.getByTestId('king-outcome-trumpet')).toHaveAttribute('data-square', 'e1');
    expect(screen.getByTestId('king-outcome-defeat')).toHaveAttribute('data-square', 'e8');
    resignMount.unmount();

    // Re-render timeout & draw cleanly, and verify Try moves hides outcome
    const timeoutGame: GameSummary = {
      ...sampleGame,
      id: 'g-timeout-end',
      pgn: '1. e4 e5 0-1',
      white: { username: 'OpponentWhite', rating: 1500, resultCode: 'timeout' },
      black: { username: 'Razkkkk', rating: 1550, resultCode: 'win' },
      searchedUsername: 'razkkkk',
      playerColor: 'black',
      opponent: { username: 'OpponentWhite', rating: 1500, resultCode: 'timeout' },
      playerResult: 'win',
      resultDetail: 'Won on time',
    };

    const { rerender: rerenderVar, unmount: unmountVar } = render(
      <AnalysisView game={timeoutGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Last move' }));
    expect(screen.getByTestId('game-result-banner')).toHaveTextContent('Razkkkk won on time');
    expect(screen.getByTestId('king-outcome-trumpet')).toHaveAttribute('data-square', 'e8');
    expect(screen.getByTestId('king-outcome-defeat')).toHaveAttribute('data-square', 'e1');

    // Entering "Try moves" at the final timeout position (tap f1 -> c4) hides result banner & king outcomes!
    const sqF1 = document.getElementById('analysis-chessboard-square-f1')!;
    const sqC4 = document.getElementById('analysis-chessboard-square-c4')!;
    fireEvent.click(sqF1);
    fireEvent.click(sqC4);
    expect(screen.getByTestId('try-moves-card')).toBeInTheDocument();
    expect(screen.queryByTestId('game-result-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('board-outcome-layer')).not.toBeInTheDocument();

    // Back to game restores final position result cleanly
    fireEvent.click(screen.getByTestId('try-back-btn'));
    expect(screen.getByTestId('game-result-banner')).toBeInTheDocument();
    unmountVar();

    // 4. Draw game -> handshake on BOTH kings, NO fanfare
    startOscMock.mockClear();
    const drawGame: GameSummary = {
      ...sampleGame,
      id: 'g-draw-end',
      pgn: '1. e4 e5 1/2-1/2',
      white: { username: 'Razkkkk', rating: 1550, resultCode: 'agreed' },
      black: { username: 'BobPlayer', rating: 1540, resultCode: 'agreed' },
      searchedUsername: 'razkkkk',
      playerColor: 'white',
      opponent: { username: 'BobPlayer', rating: 1540, resultCode: 'agreed' },
      playerResult: 'draw',
      resultDetail: 'Draw by agreement',
    };

    const drawMount = render(
      <AnalysisView game={drawGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Last move' }));
    expect(screen.getByTestId('game-result-banner')).toHaveTextContent('Draw by agreement');
    expect(screen.getByTestId('king-outcome-handshake-w')).toHaveAttribute('data-square', 'e1');
    expect(screen.getByTestId('king-outcome-handshake-b')).toHaveAttribute('data-square', 'e8');
    expect(screen.queryByTestId('king-outcome-trumpet')).not.toBeInTheDocument();
    expect(screen.queryByTestId('king-outcome-defeat')).not.toBeInTheDocument();
    expect(startOscMock).not.toHaveBeenCalled();

    // Reduced-motion applies still icon class
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((q: string) => ({
        matches: q === '(prefers-reduced-motion: reduce)',
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    drawMount.rerender(
      <AnalysisView game={drawGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );
    expect(screen.getByTestId('king-anim-draw-w')).toHaveClass('is-reduced-motion');
    drawMount.unmount();
    stopFanfare();
    void rerender;
    void rerenderVar;
  });

  it('supports Try moves via tap with live engine analysis, Undo, Reset, and Back to game without altering saved Accuracy or counts', async () => {
    const timeline = parseGameTimeline(sampleGame.pgn);
    const makeCounts = (best: number, blunder: number): LabelCounts => ({
      Opening: 0,
      Forced: 0,
      Genius: 0,
      Sharp: 0,
      Best: best,
      'Missed chance': 0,
      Superb: 0,
      Good: 0,
      Inaccuracy: 0,
      Mistake: 0,
      Blunder: blunder,
    });

    await saveRawAnalysis({
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: APP_CONFIG.analysis.multiPv,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [timeline.initialFen, ...timeline.plies.map((p) => p.afterFen)].map((fen) => ({
        fen,
        bestMoveUci: 'd2d4',
        bestScoreCp: 20,
        mateIn: null,
        pvUci: ['d2d4'],
        secondBestMoveUci: 'c2c4',
        secondBestScoreCp: 10,
        thirdBestMoveUci: 'g1f3',
        thirdBestScoreCp: 5,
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
      accuracy: { white: 92.4, black: 81.2 },
      playerAccuracy: 81.2,
      classifiedAt: 1000,
      counts: { white: makeCounts(3, 0), black: makeCounts(2, 1) },
      playerCounts: makeCounts(2, 1),
      plies: timeline.plies.map((ply) => ({
        plyIndex: ply.plyIndex,
        moveNumber: ply.moveNumber,
        color: ply.color,
        san: ply.san,
        uci: ply.uci,
        piece: ply.piece,
        label: ply.plyIndex === 5 ? 'Blunder' : 'Best',
        bestMoveUci: ply.uci,
        bestMoveSan: ply.san,
        bestScoreMover: 20,
        playedScoreMover: 20,
        rawLossCp: 0,
        effectiveLoss: 0,
        winProbBefore: 0.52,
        winProbAfter: 0.52,
        accuracy: 100,
        commentary: `Line ${ply.san}`,
        factualSummary: `Factual ${ply.san}`,
      })),
    });

    const analyzedFens: string[] = [];
    const customEval: PositionEvaluator = {
      init: async () => {},
      newGame: async () => {},
      evaluatePosition: async (fen) => {
        analyzedFens.push(fen);
        return {
          fen,
          bestMoveUci: 'g8f6',
          bestScoreCp: -45,
          mateIn: null,
          pvUci: ['g8f6'],
          secondBestMoveUci: 'b8c6',
          secondBestScoreCp: -60,
          thirdBestMoveUci: 'f8c5',
          thirdBestScoreCp: -75,
          isCheckmate: false,
          isStalemate: false,
        };
      },
      dispose: () => {},
    };
    const scheduler = new AnalysisScheduler({ evaluator: customEval });

    render(
      <AnalysisView
        game={sampleGame}
        scheduler={scheduler}
        autoStartAnalysis={false}
        onBackToGames={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('move-counter-panel')).toBeInTheDocument();
    });

    // Go to ply 0 (1. e4 played) and tap e7 -> e6 (Black plays an alternative legal move!)
    fireEvent.click(screen.getByRole('button', { name: 'Next move' }));
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('1. e4 (1/6)');

    fireEvent.click(document.getElementById('analysis-chessboard-square-e7')!);
    fireEvent.click(document.getElementById('analysis-chessboard-square-e6')!);

    expect(screen.getByTestId('try-moves-card')).toBeInTheDocument();
    expect(screen.getByTestId('try-moves-line')).toHaveTextContent('1... e6');

    await waitFor(() => {
      expect(screen.getByTestId('try-moves-summary')).toHaveTextContent('1... e6 (-0.5)');
    });
    expect(analyzedFens).toHaveLength(1);
    expect(screen.getByTestId('eval-bar-label')).toHaveTextContent('-0.5');

    // Play a 2nd move in Try moves: White 2. d4
    fireEvent.click(document.getElementById('analysis-chessboard-square-d2')!);
    fireEvent.click(document.getElementById('analysis-chessboard-square-d4')!);
    expect(screen.getByTestId('try-moves-line')).toHaveTextContent('1... e6 2. d4');

    // Undo pops 2. d4 back to 1... e6 cleanly without losing Try moves state
    fireEvent.click(screen.getByTestId('try-undo-btn'));
    expect(screen.getByTestId('try-moves-line')).toHaveTextContent('1... e6');
    expect(screen.getByTestId('try-moves-line')).not.toHaveTextContent('2. d4');

    // Reset clears tried moves back to anchor while remaining in Try moves bar
    fireEvent.click(screen.getByTestId('try-reset-btn'));
    expect(screen.queryByTestId('try-moves-line')).not.toBeInTheDocument();
    expect(screen.getByTestId('try-undo-btn')).toBeDisabled();
    expect(screen.getByTestId('try-reset-btn')).toBeDisabled();

    // Back to game exits Try moves cleanly; Accuracy & saved IndexedDB remain untouched!
    fireEvent.click(screen.getByTestId('try-back-btn'));
    expect(screen.queryByTestId('try-moves-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('ply-indicator')).toHaveTextContent('1. e4 (1/6)');
    expect(screen.getByTestId('move-counter-panel')).toHaveTextContent('92.4%');
    expect(screen.getByTestId('move-counter-panel')).toHaveTextContent('81.2%');

    const persisted = await getClassifiedAnalysis(sampleGame.id);
    expect(persisted?.accuracy.white).toBeCloseTo(92.4, 2);
    expect(persisted?.accuracy.black).toBeCloseTo(81.2, 2);
    expect(persisted?.counts.black.Blunder).toBe(1);
    scheduler.dispose();
  });

  it('displays Top 3 moves with scores, numbered arrows 1-3, Show/Hide toggle, and <3 legal moves handling', async () => {
    // 2 legal moves ending after 1... Ka7
    const sparseGame: GameSummary = {
      ...sampleGame,
      id: 'g-top3-sparse',
      pgn: '[SetUp "1"]\n[FEN "k7/8/2K5/8/8/8/8/8 b - - 0 1"]\n\n1... Kb8 2. Kb6',
      white: { username: 'alice', rating: 1500, resultCode: 'agreed' },
      black: { username: 'bob', rating: 1500, resultCode: 'agreed' },
      searchedUsername: 'alice',
      playerColor: 'white',
      opponent: { username: 'bob', rating: 1500, resultCode: 'agreed' },
      playerResult: 'draw',
    };

    const timeline = parseGameTimeline(sparseGame.pgn);
    const fullStart = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    void fullStart;

    // Also verify standard 3-line position (initial fen of sampleGame) first
    const tSample = parseGameTimeline(sampleGame.pgn);
    const makeCounts = (count: number): LabelCounts => ({
      Opening: 0,
      Forced: 0,
      Genius: 0,
      Sharp: 0,
      Best: count,
      'Missed chance': 0,
      Superb: 0,
      Good: 0,
      Inaccuracy: 0,
      Mistake: 0,
      Blunder: 0,
    });

    await saveRawAnalysis({
      gameId: sampleGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: 3,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [tSample.initialFen, ...tSample.plies.map((p) => p.afterFen)].map((fen, idx) =>
        idx === 0
          ? {
              fen,
              bestMoveUci: 'e2e4',
              bestScoreCp: 32,
              mateIn: null,
              pvUci: ['e2e4'],
              lines: [
                { moveUci: 'e2e4', scoreCp: 32, mateIn: null, pvUci: ['e2e4'] },
                { moveUci: 'd2d4', scoreCp: 24, mateIn: null, pvUci: ['d2d4'] },
                { moveUci: 'g1f3', scoreCp: 16, mateIn: null, pvUci: ['g1f3'] },
              ],
              isCheckmate: false,
              isStalemate: false,
            }
          : {
              fen,
              bestMoveUci: 'e7e5',
              bestScoreCp: -20,
              mateIn: null,
              pvUci: ['e7e5'],
              isCheckmate: false,
              isStalemate: false,
            },
      ),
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
      accuracy: { white: 95, black: 95 },
      playerAccuracy: 95,
      classifiedAt: 1000,
      counts: { white: makeCounts(3), black: makeCounts(3) },
      playerCounts: makeCounts(3),
      plies: tSample.plies.map((ply) => ({
        plyIndex: ply.plyIndex,
        moveNumber: ply.moveNumber,
        color: ply.color,
        san: ply.san,
        uci: ply.uci,
        piece: ply.piece,
        label: 'Best',
        bestMoveUci: ply.uci,
        bestMoveSan: ply.san,
        bestScoreMover: 20,
        playedScoreMover: 20,
        rawLossCp: 0,
        effectiveLoss: 0,
        winProbBefore: 0.52,
        winProbAfter: 0.52,
        accuracy: 100,
        commentary: 'Nice move',
        factualSummary: 'Best move',
      })),
    });

    const firstRender = render(
      <AnalysisView game={sampleGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('top-move-choice-1')).toBeInTheDocument();
    });

    expect(screen.getByTestId('top-move-choice-1')).toHaveTextContent('1e4+0.3');
    expect(screen.getByTestId('top-move-choice-2')).toHaveTextContent('2d4+0.2');
    expect(screen.getByTestId('top-move-choice-3')).toHaveTextContent('3Nf3+0.2');

    expect(screen.getByTestId('top-moves-arrows-svg')).toHaveAttribute('data-orientation', 'black');
    expect(screen.getByTestId('top-move-arrow-1')).toHaveAttribute('data-uci', 'e2e4');
    expect(screen.getByTestId('top-move-arrow-2')).toHaveAttribute('data-uci', 'd2d4');
    expect(screen.getByTestId('top-move-arrow-3')).toHaveAttribute('data-uci', 'g1f3');

    // Toggle arrows Hide / Show
    const toggleArrowsBtn = screen.getByTestId('toggle-arrows-btn');
    expect(toggleArrowsBtn).toHaveTextContent('Hide arrows');
    fireEvent.click(toggleArrowsBtn);
    expect(toggleArrowsBtn).toHaveTextContent('Show arrows');
    expect(screen.queryByTestId('top-moves-arrows-svg')).not.toBeInTheDocument();
    // Chips stay visible
    expect(screen.getByTestId('top-move-choice-1')).toBeInTheDocument();

    fireEvent.click(toggleArrowsBtn);
    expect(screen.getByTestId('top-moves-arrows-svg')).toBeInTheDocument();
    firstRender.unmount();

    // Check position with only 2 legal moves
    await saveRawAnalysis({
      gameId: sparseGame.id,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      multiPv: 3,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      analyzedAt: 1000,
      positions: [
        {
          fen: timeline.initialFen,
          bestMoveUci: 'a8b8',
          bestScoreCp: -300,
          mateIn: null,
          pvUci: ['a8b8'],
          lines: [
            { moveUci: 'a8b8', scoreCp: -300, mateIn: null, pvUci: ['a8b8'] },
            { moveUci: 'a8a7', scoreCp: -420, mateIn: null, pvUci: ['a8a7'] },
          ],
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[0].afterFen,
          bestMoveUci: 'c6b6',
          bestScoreCp: 0,
          mateIn: null,
          pvUci: ['c6b6'],
          isCheckmate: false,
          isStalemate: false,
        },
        {
          fen: timeline.plies[1].afterFen,
          bestMoveUci: 'b8a8',
          bestScoreCp: 0,
          mateIn: null,
          pvUci: ['b8a8'],
          isCheckmate: false,
          isStalemate: false,
        },
      ],
    });
    await saveClassifiedAnalysis({
      gameId: sparseGame.id,
      searchedUsername: 'alice',
      playerColor: 'white',
      endTime: sparseGame.endTime,
      engineVersion: APP_CONFIG.stockfish.engineId,
      depth: 14,
      cacheVersion: APP_CONFIG.analysis.cacheVersion,
      rulesVersion: APP_CONFIG.analysis.rulesVersion,
      accuracy: { white: 90, black: 90 },
      playerAccuracy: 90,
      classifiedAt: 1000,
      counts: { white: makeCounts(1), black: makeCounts(1) },
      playerCounts: makeCounts(1),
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
        bestScoreMover: 0,
        playedScoreMover: 0,
        rawLossCp: 0,
        effectiveLoss: 0,
        winProbBefore: 0.5,
        winProbAfter: 0.5,
        accuracy: 100,
        commentary: 'Ok',
        factualSummary: 'Ok',
      })),
    });

    render(
      <AnalysisView game={sparseGame} autoStartAnalysis={false} onBackToGames={() => {}} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('top-move-choice-1')).toBeInTheDocument();
    });
    expect(screen.getByTestId('top-moves-panel')).toHaveTextContent('(2 legal moves)');
    expect(screen.getByTestId('top-move-choice-1')).toHaveTextContent('Kb8');
    expect(screen.getByTestId('top-move-choice-2')).toHaveTextContent('Ka7');
    expect(screen.queryByTestId('top-move-choice-3')).not.toBeInTheDocument();
    expect(screen.queryByTestId('top-move-arrow-3')).not.toBeInTheDocument();
  });
});
