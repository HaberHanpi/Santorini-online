// Rating brackets follow a Chess.com-style ladder (400-point steps, then 200-point steps).
// Rank names and their color families are inspired by Codeforces.
export const RANKS = [
  { key: 'newbie', name: 'Newbie', min: 0, max: 399, color: '#6b7280' },
  { key: 'pupil', name: 'Pupil', min: 400, max: 799, color: '#2e7d32' },
  { key: 'specialist', name: 'Specialist', min: 800, max: 1199, color: '#0e8f95' },
  { key: 'expert', name: 'Expert', min: 1200, max: 1399, color: '#2563eb' },
  { key: 'candidate-master', name: 'Candidate Master', min: 1400, max: 1599, color: '#a21caf' },
  { key: 'master', name: 'Master', min: 1600, max: 1799, color: '#c2610a' },
  { key: 'international-master', name: 'International Master', min: 1800, max: 1999, color: '#c2610a' },
  { key: 'grandmaster', name: 'Grandmaster', min: 2000, max: 2199, color: '#c62828' },
  { key: 'international-grandmaster', name: 'International Grandmaster', min: 2200, max: 2399, color: '#c62828' },
  { key: 'legendary-grandmaster', name: 'Legendary Grandmaster', min: 2400, max: Infinity, color: '#c62828' }
];

export const RATED_GAMES_REQUIRED = 5;
export const UNRATED_RANK = { key: 'unrated', name: 'Unrated', min: 0, max: 0, color: '#8a7f70' };

export function isProvisional(games) {
  const value = Number(games);
  return !Number.isFinite(value) || value < RATED_GAMES_REQUIRED;
}

export function formatRating(rating, games) {
  const value = Number(rating);
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return `${isProvisional(games) ? '?' : ''}${safe}`;
}

export function getRank(rating) {
  const value = Number(rating);
  const safe = Number.isFinite(value) ? value : 0;
  return RANKS.find(rank => safe >= rank.min && safe <= rank.max) || RANKS[RANKS.length - 1];
}

export function getPlayerRank(rating, games) {
  return isProvisional(games) ? UNRATED_RANK : getRank(rating);
}

export function nextRank(rating) {
  const current = getRank(rating);
  return RANKS.find(rank => rank.min > current.min) || null;
}

export function applyRankBadge(element, rating, games) {
  const rank = getPlayerRank(rating, games);
  if (!element) return rank;
  element.textContent = rank.name;
  element.className = `rank-badge rank-${rank.key}`;
  element.style.setProperty('--rank-color', rank.color);
  element.dataset.rank = rank.key;
  element.title = rank.key === 'unrated'
    ? 'Unrated · Complete 5 rated games to qualify'
    : rank.name;
  return rank;
}
