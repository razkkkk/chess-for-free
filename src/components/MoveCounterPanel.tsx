import { MOVE_LABEL_ORDER } from '../engine/moveClassifier';
import type { ClassifiedPly, LabelCounts, MoveLabel } from '../types/chess';
import { MoveLabelIcon } from './MoveLabelIcon';

interface MoveCounterPanelProps {
  whiteName: string;
  blackName: string;
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteCounts: LabelCounts;
  blackCounts: LabelCounts;
  classifiedPlies: ClassifiedPly[];
  activePly: number;
  onJumpToPly: (plyIndex: number) => void;
}

function formatAccuracy(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}

export function MoveCounterPanel({
  whiteName,
  blackName,
  whiteAccuracy,
  blackAccuracy,
  whiteCounts,
  blackCounts,
  classifiedPlies,
  activePly,
  onJumpToPly,
}: MoveCounterPanelProps) {
  const handleJump = (color: 'w' | 'b', label: MoveLabel) => {
    const matching = classifiedPlies
      .filter((p) => p.color === color && p.label === label)
      .map((p) => p.plyIndex);
    if (matching.length === 0) return;

    const currentIdx = matching.indexOf(activePly);
    if (currentIdx !== -1) {
      const nextIdx = (currentIdx + 1) % matching.length;
      onJumpToPly(matching[nextIdx]);
      return;
    }

    const nextAfterActive = matching.find((idx) => idx > activePly);
    onJumpToPly(nextAfterActive ?? matching[0]);
  };

  return (
    <div className="card stack-sm" data-testid="move-counter-panel">
      <div className="counter-header">
        <strong>Accuracy & Move Breakdown</strong>
        <span className="muted-text" style={{ fontSize: '0.8rem' }}>
          Tap any count to jump through those moves
        </span>
      </div>

      <div
        className="counter-table"
        role="table"
        aria-label="Accuracy and move counts for White and Black"
      >
        <div className="counter-row counter-head" role="row">
          <span role="columnheader" className="counter-col-white">
            {whiteName}
          </span>
          <span role="columnheader" className="counter-col-label">
            Metric
          </span>
          <span role="columnheader" className="counter-col-black">
            {blackName}
          </span>
        </div>

        <div className="counter-row counter-accuracy-row" role="row">
          <div className="counter-accuracy-cell mono" data-testid="counter-w-accuracy">
            {formatAccuracy(whiteAccuracy)}
          </div>
          <div className="counter-label-cell">
            <span>Accuracy</span>
          </div>
          <div className="counter-accuracy-cell mono" data-testid="counter-b-accuracy">
            {formatAccuracy(blackAccuracy)}
          </div>
        </div>

        {MOVE_LABEL_ORDER.map((label) => {
          const wCount = whiteCounts[label];
          const bCount = blackCounts[label];
          const activeMove =
            activePly >= 0 ? classifiedPlies.find((p) => p.plyIndex === activePly) : undefined;
          const whiteHighlighted = activeMove?.color === 'w' && activeMove.label === label;
          const blackHighlighted = activeMove?.color === 'b' && activeMove.label === label;

          return (
            <div key={label} className="counter-row" role="row">
              <button
                type="button"
                className="counter-count-btn mono"
                disabled={wCount === 0}
                data-active={whiteHighlighted ? 'true' : undefined}
                onClick={() => handleJump('w', label)}
                aria-label={`${whiteName} ${label}: ${wCount}`}
                data-testid={`counter-w-${label}`}
              >
                {wCount}
              </button>

              <div className="counter-label-cell">
                <MoveLabelIcon label={label} size={16} />
                <span>{label}</span>
              </div>

              <button
                type="button"
                className="counter-count-btn mono"
                disabled={bCount === 0}
                data-active={blackHighlighted ? 'true' : undefined}
                onClick={() => handleJump('b', label)}
                aria-label={`${blackName} ${label}: ${bCount}`}
                data-testid={`counter-b-${label}`}
              >
                {bCount}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
