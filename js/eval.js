import { legalMovesFor } from './rules.js?v=18';

// Heuristic weights, measured in "tower units" (1.00 = 100 centi-towers).
const HEIGHT_WEIGHT = [0, 0.35, 1.15, 6];
const WIN_MOVE_ON_TURN = 5.5;
const WIN_MOVE_OFF_TURN = 2.4;
const MOBILITY_WEIGHT = 0.07;
const NO_MOBILITY_PENALTY = 2.2;
const CENTER_WEIGHT = 0.04;
const LEVEL2_APPROACH_WEIGHT = 0.22;
const TEMPO_WEIGHT = 0.05;
const WIN_PROBABILITY_SCALE = 2.0;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Position-only evaluation. Returns an estimate in centi-towers and a
 * logistic win probability from Red's point of view.
 */
export function evaluatePosition(state) {
  if (!state || !Array.isArray(state.board) || !Array.isArray(state.pieces)) {
    return { terminal: null, redWin: 0.5, blueWin: 0.5, score: 0 };
  }
  if (state.phase === 'over') {
    if (state.winner === 0) return { terminal: 'red', redWin: 1, blueWin: 0, score: null };
    if (state.winner === 1) return { terminal: 'blue', redWin: 0, blueWin: 1, score: null };
    return { terminal: 'draw', redWin: 0.5, blueWin: 0.5, score: null };
  }

  const board = state.board;
  const pieces = state.pieces;
  const turn = state.turn === 1 ? 1 : 0;
  let score = 0;

  for (const piece of pieces) {
    if (!piece || (piece.player !== 0 && piece.player !== 1)) continue;
    const sign = piece.player === 0 ? 1 : -1;
    const height = board[piece.r] && Number.isInteger(board[piece.r][piece.c]) ? board[piece.r][piece.c] : 0;
    const moves = legalMovesFor(piece, board, pieces);
    const nonWinningMoves = moves.filter(move => !move.win);
    const winningMoves = moves.filter(move => move.win).length;

    let value = HEIGHT_WEIGHT[Math.min(height, 3)] || 0;
    if (winningMoves > 0) {
      value += piece.player === turn ? WIN_MOVE_ON_TURN : WIN_MOVE_OFF_TURN;
    }
    value += Math.min(nonWinningMoves.length, 8) * MOBILITY_WEIGHT;
    if (moves.length === 0) value -= NO_MOBILITY_PENALTY;

    const distance = Math.abs(piece.r - 2) + Math.abs(piece.c - 2);
    value += (4 - distance) * CENTER_WEIGHT;

    let level2Approaches = 0;
    for (const move of nonWinningMoves) {
      if (board[move.r] && board[move.r][move.c] === 2) level2Approaches += 1;
    }
    value += Math.min(level2Approaches, 2) * LEVEL2_APPROACH_WEIGHT;

    score += sign * value;
  }

  score += (turn === 0 ? 1 : -1) * TEMPO_WEIGHT;
  const centiTowers = Math.round(score * 100);
  const rawProbability = 1 / (1 + Math.pow(10, -score / WIN_PROBABILITY_SCALE));
  const redWin = clamp(rawProbability, 0.01, 0.99);
  return {
    terminal: null,
    redWin,
    blueWin: 1 - redWin,
    score: centiTowers
  };
}
