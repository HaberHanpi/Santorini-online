const ACTIVE_ROOM_KEY = 'santorini-active-room-v1';
const FLASH_KEY = 'santorini-flash-v1';

export function sanitizeRoomCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function roomStorageKey(code) {
  return `santorini-online-${code}`;
}

export function saveRoomCredential(code, token, seat) {
  try {
    window.sessionStorage.setItem(roomStorageKey(code), JSON.stringify({ token, seat }));
  } catch (_) { /* ignore */ }
}

export function readRoomCredential(code) {
  try {
    const raw = window.sessionStorage.getItem(roomStorageKey(code));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data.token !== 'string' || data.token.length < 8) return null;
    if (data.seat !== 0 && data.seat !== 1) return null;
    return { token: data.token, seat: data.seat };
  } catch (_) {
    return null;
  }
}

export function clearRoomCredential(code) {
  try { window.sessionStorage.removeItem(roomStorageKey(code)); } catch (_) { /* ignore */ }
}

export function setActiveRoom(code) {
  try {
    if (code) window.sessionStorage.setItem(ACTIVE_ROOM_KEY, code);
    else window.sessionStorage.removeItem(ACTIVE_ROOM_KEY);
  } catch (_) { /* ignore */ }
}

export function getActiveRoom() {
  try {
    const code = sanitizeRoomCode(window.sessionStorage.getItem(ACTIVE_ROOM_KEY));
    return code.length === 6 ? code : '';
  } catch (_) {
    return '';
  }
}

export function clearActiveRoom(code = '') {
  try {
    if (!code || getActiveRoom() === code) window.sessionStorage.removeItem(ACTIVE_ROOM_KEY);
  } catch (_) { /* ignore */ }
}

export function inviteLinkFor(code) {
  const url = new URL('online.html', window.location.href);
  url.search = '';
  url.searchParams.set('room', sanitizeRoomCode(code));
  return url.href;
}

export function setFlash(message) {
  try { window.sessionStorage.setItem(FLASH_KEY, String(message || '')); } catch (_) { /* ignore */ }
}

export function consumeFlash() {
  try {
    const message = window.sessionStorage.getItem(FLASH_KEY) || '';
    window.sessionStorage.removeItem(FLASH_KEY);
    return message;
  } catch (_) {
    return '';
  }
}
