import type { ParticipantRole } from '../types';

const CLIENT_ID_KEY = 'ick_court_client_id';
const PLAYER_NAME_KEY = 'ick_court_player_name';

export function getOrCreateClientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) {
      return existing;
    }
    const created = `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(CLIENT_ID_KEY, created);
    return created;
  } catch {
    return `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  }
}

export function loadSavedName(): string {
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(PLAYER_NAME_KEY, name.slice(0, 14));
  } catch {
    // Ignore storage errors
  }
}

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getShareUrl(code: string, mode: ParticipantRole = 'player'): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams();
  params.set('room', code);
  if (mode === 'spectator') {
    params.set('mode', 'watch');
  }
  return `${base}?${params.toString()}`;
}

export function readUrlJoinParams(): { code: string; mode: ParticipantRole } {
  const params = new URLSearchParams(window.location.search);
  const queryRoom = (params.get('room') || params.get('code') || '').replace(/\D/g, '').slice(0, 6);
  const hashRoom = window.location.hash.replace(/^#/, '').replace(/\D/g, '').slice(0, 6);
  const code = queryRoom.length === 6 ? queryRoom : hashRoom.length === 6 ? hashRoom : '';
  const modeParam = (params.get('mode') || '').toLowerCase();
  const mode: ParticipantRole =
    modeParam === 'watch' || modeParam === 'view' || modeParam === 'spectator'
      ? 'spectator'
      : 'player';
  return { code, mode };
}

export function syncUrlRoom(code: string | null, mode?: ParticipantRole): void {
  const url = new URL(window.location.href);
  url.hash = '';
  if (code) {
    url.searchParams.set('room', code);
    if (mode === 'spectator') {
      url.searchParams.set('mode', 'watch');
    } else {
      url.searchParams.delete('mode');
    }
  } else {
    url.searchParams.delete('room');
    url.searchParams.delete('code');
    url.searchParams.delete('mode');
  }
  window.history.replaceState({}, '', url.toString());
}
