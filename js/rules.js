export const SIZE = 5;
export const ROMAN = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ'];
export const CIRCLED = ['①', '②'];
export const PLAYERS = [
  { name: '红方', short: '红', tone: 'red', cls: 'red' },
  { name: '蓝方', short: '蓝', tone: 'blue', cls: 'blue' }
];
export const DIRS8 = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1]
];
export const DIRS4 = [[-1, 0], [1, 0], [0, -1], [0, 1]];

// 零基坐标：红方 B2、D4；蓝方 D2、B4。
export const INITIAL_PIECES = [
  { id: 'r1', player: 0, r: 1, c: 1 },
  { id: 'r2', player: 0, r: 3, c: 3 },
  { id: 'b1', player: 1, r: 1, c: 3 },
  { id: 'b2', player: 1, r: 3, c: 1 }
];

export function inBounds(r, c) {
  return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
}

export function coordLabel(r, c) {
  return `${String.fromCharCode(65 + c)}${r + 1}`;
}

export function pieceIndex(piece, pieces) {
  const sameSide = pieces.filter(item => item.player === piece.player);
  return sameSide.findIndex(item => item.id === piece.id);
}

export function pieceShort(piece, pieces) {
  return `${PLAYERS[piece.player].short}${CIRCLED[pieceIndex(piece, pieces)] || ''}`;
}

export function buildOptionsFor(r, c, pieces, board) {
  const occupied = new Set(pieces.map(piece => `${piece.r},${piece.c}`));
  const options = [];
  for (const [dr, dc] of DIRS4) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inBounds(nr, nc) || occupied.has(`${nr},${nc}`)) continue;
    const level = board[nr][nc];
    if (level >= 4) continue;
    options.push({ r: nr, c: nc, level, cap: level === 3 });
  }
  return options;
}

export function legalMovesFor(piece, board, pieces) {
  const fromLevel = board[piece.r][piece.c];
  if (fromLevel >= 3) return [];
  const occupied = new Set(pieces.map(item => `${item.r},${item.c}`));
  const moves = [];
  for (const [dr, dc] of DIRS8) {
    const nr = piece.r + dr;
    const nc = piece.c + dc;
    if (!inBounds(nr, nc) || occupied.has(`${nr},${nc}`)) continue;
    const targetLevel = board[nr][nc];
    if (targetLevel >= 4 || targetLevel - fromLevel > 1) continue;
    if (targetLevel === 3) {
      moves.push({ r: nr, c: nc, win: true });
      continue;
    }
    const movedPieces = pieces.map(item => (
      item.id === piece.id ? { ...item, r: nr, c: nc } : item
    ));
    if (buildOptionsFor(nr, nc, movedPieces, board)) {
      moves.push({ r: nr, c: nc, win: false });
    }
  }
  return moves;
}

export function hasAnyLegalMove(player, board, pieces) {
  return pieces.some(piece => (
    piece.player === player && legalMovesFor(piece, board, pieces).length > 0
  ));
}

export function makeInitialLog() {
  return [{ tone: 'system', badge: '始', text: '红方先行。选择一枚己方棋子开始行动。' }];
}

export function makeInitialState() {
  return {
    board: Array.from({ length: SIZE }, () => Array(SIZE).fill(0)),
    pieces: INITIAL_PIECES.map(piece => ({ ...piece })),
    turn: 0,
    phase: 'select',
    selectedId: null,
    winner: null,
    winReason: null,
    moveCount: 0,
    lastFrom: null,
    log: makeInitialLog()
  };
}

export function makeSnapshot(state) {
  return {
    board: state.board.map(row => row.slice()),
    pieces: state.pieces.map(piece => ({ ...piece })),
    turn: state.turn,
    phase: state.phase === 'over' ? 'over' : 'select',
    selectedId: state.selectedId,
    winner: state.winner,
    winReason: state.winReason,
    moveCount: state.moveCount || 0,
    lastFrom: state.lastFrom ? state.lastFrom.slice() : null,
    log: state.log.map(entry => ({ ...entry }))
  };
}
