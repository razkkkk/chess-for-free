import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelSpeech,
  getAvailableVoiceOptions,
  isSpeechSynthesisSupported,
  speakCommentaryLine,
} from './voiceCommentary';

class MockUtterance {
  text: string;
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  lang = '';

  constructor(text: string) {
    this.text = text;
  }
}

describe('voiceCommentary service', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detects lack of speechSynthesis support cleanly', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    expect(isSpeechSynthesisSupported()).toBe(false);
    expect(getAvailableVoiceOptions()).toEqual([]);
    expect(speakCommentaryLine('Test move', { voiceURI: '', rate: 1 })).toBe(false);
  });

  it('cancels prior speech, applies selected voice and clamped rate, and speaks text', () => {
    const voices: SpeechSynthesisVoice[] = [
      {
        default: false,
        lang: 'en-GB',
        localService: true,
        name: 'Daniel',
        voiceURI: 'voice-gb-daniel',
      },
      {
        default: true,
        lang: 'en-US',
        localService: true,
        name: 'Samantha',
        voiceURI: 'voice-us-samantha',
      },
    ];

    const cancel = vi.fn();
    const speak = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    vi.stubGlobal('speechSynthesis', {
      paused: false,
      getVoices: () => voices,
      speak,
      cancel,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    expect(isSpeechSynthesisSupported()).toBe(true);
    expect(getAvailableVoiceOptions().map((v) => v.name)).toEqual(['Samantha', 'Daniel']);

    const spoke = speakCommentaryLine('  Clean and crisp e4!  ', {
      voiceURI: 'voice-gb-daniel',
      rate: 1.25,
    });

    expect(spoke).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(1);

    const spokenUtterance = speak.mock.calls[0][0] as MockUtterance;
    expect(spokenUtterance.text).toBe('Clean and crisp e4!');
    expect(spokenUtterance.rate).toBe(1.25);
    expect(spokenUtterance.voice).toBe(voices[0]);
    expect(spokenUtterance.lang).toBe('en-GB');

    cancelSpeech();
    expect(cancel).toHaveBeenCalledTimes(2);
  });
});
