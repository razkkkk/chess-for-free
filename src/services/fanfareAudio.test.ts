import { afterEach, describe, expect, it, vi } from 'vitest';
import { playWinnerFanfare, stopFanfare } from './fanfareAudio';

describe('fanfareAudio', () => {
  afterEach(() => {
    stopFanfare();
    vi.unstubAllGlobals();
  });

  it('plays synthesized multi-note fanfare when Web Audio is available and stops cleanly', () => {
    const startMock = vi.fn();
    const stopMock = vi.fn();
    const disconnectMock = vi.fn();
    const closeMock = vi.fn();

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
          disconnect: disconnectMock,
        };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: disconnectMock,
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: disconnectMock,
          start: startMock,
          stop: stopMock,
        };
      }
      close = closeMock;
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    expect(playWinnerFanfare()).toBe(true);
    expect(startMock).toHaveBeenCalledTimes(8); // 4 notes x (fundamental + overtone)

    stopFanfare();
    expect(stopMock).toHaveBeenCalled();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it('returns false without throwing when Web Audio API is unavailable', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    expect(playWinnerFanfare()).toBe(false);
  });
});
