import { describe, expect, it } from 'vitest';
import { COMMENTARY_TEMPLATES } from '../config/commentaryTemplates';
import type { MoveLabel } from '../types/chess';
import { parseGameTimeline } from '../utils/pgnTimeline';
import { selectMoveCommentary } from './commentary';
import { MOVE_LABEL_ORDER } from './moveClassifier';

describe('commentaryTemplates and selectMoveCommentary', () => {
  it('provides at least 15 templates for every move label', () => {
    for (const label of MOVE_LABEL_ORDER) {
      expect(COMMENTARY_TEMPLATES[label].length).toBeGreaterThanOrEqual(15);
    }
  });

  it('avoids back-to-back repeats and includes plain tips only on mistakes and blunders', () => {
    const timeline = parseGameTimeline('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6');
    const lastByLabel: Partial<Record<MoveLabel, number>> = {};
    let lastGlobal = '';
    const seenIndices: number[] = [];

    for (const ply of timeline.plies) {
      const pick = selectMoveCommentary({
        ply,
        label: 'Best',
        bestMoveSan: 'd4',
        effectiveLoss: 0,
        totalPlies: timeline.plies.length,
        lastTemplateByLabel: lastByLabel,
        lastGlobalTemplateKey: lastGlobal,
      });
      if (seenIndices.length > 0) {
        expect(pick.templateIndex).not.toBe(seenIndices[seenIndices.length - 1]);
      }
      seenIndices.push(pick.templateIndex);
      lastByLabel.Best = pick.templateIndex;
      lastGlobal = `Best:${pick.templateIndex}`;
      expect(pick.tip).toBeUndefined();
      expect(pick.commentary).not.toContain('{');
    }

    const mistakePick = selectMoveCommentary({
      ply: timeline.plies[2],
      label: 'Mistake',
      bestMoveSan: 'Bc4',
      effectiveLoss: 135,
      totalPlies: 8,
      lastTemplateByLabel: {},
      lastGlobalTemplateKey: '',
    });
    expect(mistakePick.tip).toContain('Tip:');
    expect(mistakePick.tip).toContain('Bc4');

    const blunderPick = selectMoveCommentary({
      ply: timeline.plies[4],
      label: 'Blunder',
      bestMoveSan: 'd4',
      effectiveLoss: 320,
      totalPlies: 8,
      lastTemplateByLabel: {},
      lastGlobalTemplateKey: '',
    });
    expect(blunderPick.tip).toContain('Tip:');
    expect(blunderPick.tip).toContain('d4');

    const missPick = selectMoveCommentary({
      ply: timeline.plies[3],
      label: 'Missed chance',
      bestMoveSan: 'Qxd4',
      effectiveLoss: 145,
      totalPlies: 8,
      lastTemplateByLabel: {},
      lastGlobalTemplateKey: '',
    });
    expect(missPick.tip).toContain('Tip:');
    expect(missPick.tip).toContain('Qxd4');

    const openingPick = selectMoveCommentary({
      ply: timeline.plies[0],
      label: 'Opening',
      bestMoveSan: 'e4',
      effectiveLoss: 0,
      openingName: 'B00 King\'s Pawn Game',
      totalPlies: 8,
      lastTemplateByLabel: {},
      lastGlobalTemplateKey: '',
    });
    expect(openingPick.factualSummary).toContain('B00');
  });
});
