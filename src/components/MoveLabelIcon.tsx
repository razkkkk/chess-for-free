import type { MoveLabel } from '../types/chess';

interface MoveLabelIconProps {
  label: MoveLabel;
  size?: number;
}

const MOVE_LABEL_COLOR_VAR: Record<MoveLabel, string> = {
  Opening: 'var(--label-opening)',
  Forced: 'var(--label-forced)',
  Genius: 'var(--label-genius)',
  Sharp: 'var(--label-sharp)',
  Best: 'var(--label-best)',
  'Missed chance': 'var(--label-missed-chance)',
  Superb: 'var(--label-superb)',
  Good: 'var(--label-good)',
  Inaccuracy: 'var(--label-inaccuracy)',
  Mistake: 'var(--label-mistake)',
  Blunder: 'var(--label-blunder)',
};

export function MoveLabelIcon({ label, size = 16 }: MoveLabelIconProps) {
  const color = MOVE_LABEL_COLOR_VAR[label];

  switch (label) {
    case 'Opening':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <rect x="1.5" y="1.5" width="17" height="17" rx="4.5" fill={color} />
          <path
            d="M5 6.5c1.8-.8 3.6-.5 5 .6 1.4-1.1 3.2-1.4 5-.6v7c-1.8-.7-3.6-.4-5 .6-1.4-1-3.2-1.3-5-.6v-7Z"
            stroke="#fff"
            strokeWidth="1.55"
            strokeLinejoin="round"
          />
          <path d="M10 7.1v6.9" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'Forced':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill={color} />
          <path d="M6.5 10h6M10.5 7l3 3-3 3" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'Genius':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <rect x="1" y="1" width="18" height="18" rx="5" fill={color} />
          <path
            d="M10 3.6 11.7 8.3 16.4 10l-4.7 1.7L10 16.4l-1.7-4.7L3.6 10l4.7-1.7L10 3.6Z"
            fill="#fff"
          />
        </svg>
      );
    case 'Sharp':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <polygon points="10,1.2 18.8,10 10,18.8 1.2,10" fill={color} />
          <path
            d="M11.2 4.8 7.1 10.4h2.9l-.9 4.8 3.9-5.6h-2.8l1-4.8Z"
            fill="#fff"
          />
        </svg>
      );
    case 'Best':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill={color} />
          <path d="M6.2 10.3 8.8 13l5-5.6" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'Missed chance':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill={color} />
          <path
            d="M6.8 13.2A4.5 4.5 0 1 1 13.2 6.8"
            stroke="#fff"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path d="M12.2 12.2 14.5 14.5" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      );
    case 'Superb':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill={color} />
          <path d="m6.5 12.5 3.5-3.4 3.5 3.4M6.5 8.8 10 5.4l3.5 3.4" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'Good':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill={color} />
          <circle cx="10" cy="10" r="3.4" fill="#fff" />
        </svg>
      );
    case 'Inaccuracy':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill={color} />
          <path d="M6.2 10.5c1.1-1.7 2.5-1.7 3.8 0 1.3 1.7 2.7 1.7 3.8 0" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'Mistake':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <path d="M10 1.8 18.4 16.8H1.6L10 1.8Z" fill={color} stroke={color} strokeLinejoin="round" strokeWidth="1" />
          <path d="M10 7v4.5M10 14.3h.01" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'Blunder':
      return (
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true">
          <rect x="1.5" y="1.5" width="17" height="17" rx="4" fill={color} />
          <path d="M6.7 6.7 13.3 13.3M13.3 6.7 6.7 13.3" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      );
  }
}
