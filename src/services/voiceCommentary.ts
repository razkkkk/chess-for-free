import { clampSpeechRate } from './storage';
import type { VoicePreferences } from '../types/chess';

export interface SpeechVoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
  isDefault: boolean;
  voice: SpeechSynthesisVoice;
}

function getUtteranceConstructor(): typeof SpeechSynthesisUtterance | undefined {
  if (typeof window === 'undefined') return undefined;
  const winWithSpeech = window as unknown as {
    SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  };
  return winWithSpeech.SpeechSynthesisUtterance ?? globalThis.SpeechSynthesisUtterance;
}

export function isSpeechSynthesisSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const synth = window.speechSynthesis;
  if (!synth || typeof synth.speak !== 'function' || typeof synth.cancel !== 'function') {
    return false;
  }
  return typeof getUtteranceConstructor() === 'function';
}

export function getVoiceOptionId(
  voice: Pick<SpeechSynthesisVoice, 'voiceURI' | 'name' | 'lang'>,
): string {
  return voice.voiceURI || `${voice.name}::${voice.lang}`;
}

export function getAvailableVoiceOptions(): SpeechVoiceOption[] {
  if (!isSpeechSynthesisSupported()) return [];
  try {
    const raw = window.speechSynthesis.getVoices?.() ?? [];
    const seen = new Set<string>();
    const options: SpeechVoiceOption[] = [];
    for (const voice of raw) {
      const id = getVoiceOptionId(voice);
      if (seen.has(id)) continue;
      seen.add(id);
      options.push({
        voiceURI: id,
        name: voice.name || 'System voice',
        lang: voice.lang || '',
        isDefault: Boolean(voice.default),
        voice,
      });
    }
    return options.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  } catch {
    return [];
  }
}

export function subscribeVoicesChanged(onChange: () => void): () => void {
  if (!isSpeechSynthesisSupported()) return () => {};
  const synth = window.speechSynthesis;
  if (typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', onChange);
    return () => {
      synth.removeEventListener?.('voiceschanged', onChange);
    };
  }
  const previous = synth.onvoiceschanged;
  synth.onvoiceschanged = onChange;
  return () => {
    if (synth.onvoiceschanged === onChange) {
      synth.onvoiceschanged = previous ?? null;
    }
  };
}

export function cancelSpeech(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech synthesis cancellation failures
  }
}

export function speakCommentaryLine(
  text: string,
  prefs: Pick<VoicePreferences, 'voiceURI' | 'rate'>,
): boolean {
  if (!isSpeechSynthesisSupported()) return false;
  const trimmed = text.trim();
  const synth = window.speechSynthesis;
  const Utterance = getUtteranceConstructor();
  if (!Utterance) return false;

  try {
    synth.cancel();
    if (!trimmed) return false;

    const utterance = new Utterance(trimmed);
    utterance.rate = clampSpeechRate(prefs.rate);

    if (prefs.voiceURI) {
      const match = getAvailableVoiceOptions().find((opt) => opt.voiceURI === prefs.voiceURI);
      if (match) {
        utterance.voice = match.voice;
        if (match.lang) {
          utterance.lang = match.lang;
        }
      }
    }

    if (synth.paused && typeof synth.resume === 'function') {
      synth.resume();
    }
    synth.speak(utterance);
    return true;
  } catch {
    return false;
  }
}
