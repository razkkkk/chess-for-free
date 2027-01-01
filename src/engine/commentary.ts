import { COMMENTARY_TEMPLATES } from '../config/commentaryTemplates';
import type { ChessPieceSymbol, MoveLabel, TimelinePly } from '../types/chess';

const PIECE_NAMES: Record<ChessPieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function interpolateTemplate(
  template: string,
  ply: TimelinePly,
  bestMoveSan: string,
): string {
  const pieceName = PIECE_NAMES[ply.piece] ?? 'piece';
  const safeBest = bestMoveSan && bestMoveSan !== '—' ? bestMoveSan : ply.san;
  return template
    .replaceAll('{piece}', pieceName)
    .replaceAll('{Piece}', capitalize(pieceName))
    .replaceAll('{move}', ply.san)
    .replaceAll('{target}', ply.to)
    .replaceAll('{bestMove}', safeBest);
}

function buildSituationTag(ply: TimelinePly, totalPlies: number): string {
  if (ply.isCheckmate) return 'Checkmate';
  if (ply.isStalemate) return 'Stalemate';
  if (ply.isPromotion) return 'Promotion';
  if (ply.isKingsideCastle || ply.isQueensideCastle) return 'Castling';
  if (ply.isCheck && ply.isCapture) return 'Checking capture';
  if (ply.isCheck) return 'Check';
  if (ply.isCapture) return 'Capture';
  if (ply.plyIndex < 12) return 'Opening';
  if (totalPlies - ply.plyIndex <= 16) return 'Endgame';
  return 'Middlegame';
}

function buildPlainTip(
  ply: TimelinePly,
  label: MoveLabel,
  bestMoveSan: string,
): string | undefined {
  if (label !== 'Mistake' && label !== 'Blunder' && label !== 'Missed chance') {
    return undefined;
  }

  const hasAltBest = Boolean(bestMoveSan && bestMoveSan !== '—' && bestMoveSan !== ply.san);
  const altHint = hasAltBest ? `Look at ${bestMoveSan} instead` : 'Slow down and scan opponent threats first';

  if (label === 'Missed chance') {
    return `Tip: ${altHint}—after an opponent error, scan checks, captures, and loose targets before choosing a quiet move.`;
  }
  if (ply.isCheck && ply.piece !== 'k') {
    return `Tip: ${altHint}—forcing checks can still leave your pieces or king exposed afterwards.`;
  }
  if (ply.isCapture) {
    return `Tip: ${altHint}—double-check recaptures and defended squares before grabbing material.`;
  }
  if (ply.piece === 'k') {
    return `Tip: ${altHint}—check enemy checks and back-rank tactics before stepping the king.`;
  }
  if (ply.piece === 'q') {
    return `Tip: ${altHint}—keep an eye on loose squares so your queen stays safe from lower-value attackers.`;
  }
  return `Tip: ${altHint}—scan undefended pieces and opponent replies before committing ${ply.san}.`;
}

function buildFactualSummary(
  ply: TimelinePly,
  label: MoveLabel,
  bestMoveSan: string,
  effectiveLoss: number,
  openingName: string | undefined,
  totalPlies: number,
): string {
  const situation = buildSituationTag(ply, totalPlies);
  const roundedLoss = Math.round(effectiveLoss);

  if (label === 'Opening') {
    return openingName
      ? `Opening (${openingName}): ${ply.san} matches established book theory.`
      : `Opening: ${ply.san} matches established book theory.`;
  }
  if (label === 'Forced') {
    return `${situation}: ${ply.san} was the only legal move.`;
  }
  if (label === 'Sharp') {
    return `${situation}: ${ply.san} was the only move holding the advantage against the runner-up line.`;
  }
  if (label === 'Best') {
    return `${situation}: ${ply.san} matched the engine's first choice.`;
  }
  if (label === 'Genius') {
    return `${situation}: ${ply.san} is a sound piece sacrifice (loss ${roundedLoss} cp).`;
  }
  const bestPart =
    bestMoveSan && bestMoveSan !== '—' && bestMoveSan !== ply.san
      ? ` Engine preferred ${bestMoveSan}.`
      : '';
  return `${situation}: ${ply.san} (${label}, ~${roundedLoss} cp loss).${bestPart}`;
}

export function selectMoveCommentary(params: {
  ply: TimelinePly;
  label: MoveLabel;
  bestMoveSan: string;
  effectiveLoss: number;
  openingName?: string;
  totalPlies: number;
  lastTemplateByLabel: Partial<Record<MoveLabel, number>>;
  lastGlobalTemplateKey: string;
}): {
  commentary: string;
  factualSummary: string;
  tip?: string;
  templateIndex: number;
} {
  const templates = COMMENTARY_TEMPLATES[params.label];
  const seed = stableHash(
    `${params.ply.plyIndex}:${params.ply.san}:${params.ply.uci}:${params.label}:${params.bestMoveSan}`,
  );
  let idx = seed % templates.length;

  const prevSameLabelIdx = params.lastTemplateByLabel[params.label];
  const candidateKey = `${params.label}:${idx}`;

  if (
    templates.length > 1 &&
    (idx === prevSameLabelIdx || candidateKey === params.lastGlobalTemplateKey)
  ) {
    idx = (idx + 1) % templates.length;
    if (idx === prevSameLabelIdx && templates.length > 2) {
      idx = (idx + 1) % templates.length;
    }
  }

  const commentary = interpolateTemplate(templates[idx], params.ply, params.bestMoveSan);
  const factualSummary = buildFactualSummary(
    params.ply,
    params.label,
    params.bestMoveSan,
    params.effectiveLoss,
    params.openingName,
    params.totalPlies,
  );
  const tip = buildPlainTip(params.ply, params.label, params.bestMoveSan);

  return {
    commentary,
    factualSummary,
    tip,
    templateIndex: idx,
  };
}
