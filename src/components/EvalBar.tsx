import { formatEvalLabel, whiteWinPercentForBar } from '../engine/uciParser';
import type { RawPositionEval } from '../types/chess';

interface EvalBarProps {
  evalPosition: RawPositionEval | undefined;
  orientation: 'white' | 'black';
}

export function EvalBar({ evalPosition, orientation }: EvalBarProps) {
  const whitePct = evalPosition ? whiteWinPercentForBar(evalPosition) : 50;
  const label = evalPosition ? formatEvalLabel(evalPosition) : '—';
  const fillFromStartPct = orientation === 'white' ? whitePct : 100 - whitePct;
  const whiteOnBottom = orientation === 'white';

  return (
    <div
      className="eval-bar-wrapper"
      data-orientation={orientation}
      aria-label={`Position evaluation ${label}`}
      data-testid="eval-bar"
    >
      <div className="eval-bar-track">
        <div
          className={`eval-bar-fill ${whiteOnBottom ? 'eval-white' : 'eval-black'}`}
          style={{ ['--eval-pct' as string]: `${fillFromStartPct}%` }}
        />
      </div>
      <span className="eval-bar-label mono" data-testid="eval-bar-label">
        {label}
      </span>
    </div>
  );
}
