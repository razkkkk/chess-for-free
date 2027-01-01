interface FanfareSession {
  ctx: AudioContext;
  nodes: AudioNode[];
  timerId: ReturnType<typeof setTimeout> | null;
}

let activeSession: FanfareSession | null = null;

function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext;
}

export function stopFanfare(): void {
  const session = activeSession;
  activeSession = null;
  if (!session) return;

  if (session.timerId !== null) {
    clearTimeout(session.timerId);
  }
  for (const node of session.nodes) {
    try {
      if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
        (node as OscillatorNode).stop();
      }
      node.disconnect();
    } catch {
      // Ignore Web Audio teardown errors when context already closed
    }
  }
  try {
    void session.ctx.close?.();
  } catch {
    // Ignore close errors
  }
}

export function playWinnerFanfare(): boolean {
  stopFanfare();

  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return false;

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }

    const master = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, ctx.currentTime);

    master.gain.setValueAtTime(0.16, ctx.currentTime);
    filter.connect(master);
    master.connect(ctx.destination);

    // Celebratory short 4-note brass triad fanfare: C5 -> E5 -> G5 -> C6
    const notes = [
      { freq: 523.25, start: 0.0, duration: 0.13 },
      { freq: 659.25, start: 0.11, duration: 0.13 },
      { freq: 783.99, start: 0.22, duration: 0.14 },
      { freq: 1046.5, start: 0.34, duration: 0.36 },
    ];

    const nodes: AudioNode[] = [master, filter];
    const baseTime = ctx.currentTime;

    for (const note of notes) {
      const noteStart = baseTime + note.start;
      const noteEnd = noteStart + note.duration;

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, noteStart);

      const overtone = ctx.createOscillator();
      overtone.type = 'sawtooth';
      overtone.frequency.setValueAtTime(note.freq * 2, noteStart);

      const noteGain = ctx.createGain();
      noteGain.gain.setValueAtTime(0.0001, noteStart);
      noteGain.gain.linearRampToValueAtTime(0.8, noteStart + 0.02);
      noteGain.gain.exponentialRampToValueAtTime(0.001, noteEnd);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.setValueAtTime(0.18, noteStart);

      osc.connect(noteGain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(noteGain);
      noteGain.connect(filter);

      osc.start(noteStart);
      osc.stop(noteEnd + 0.02);
      overtone.start(noteStart);
      overtone.stop(noteEnd + 0.02);

      nodes.push(osc, overtone, noteGain, overtoneGain);
    }

    const totalMs = 820;
    const timerId = setTimeout(() => {
      if (activeSession?.ctx === ctx) {
        stopFanfare();
      }
    }, totalMs);

    activeSession = { ctx, nodes, timerId };
    return true;
  } catch {
    return false;
  }
}
