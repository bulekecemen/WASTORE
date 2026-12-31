import config from '../config.js';
import { scopedDataKey } from './services/scope.js';

// State percakapan sementara (in-memory). Semua session punya TTL dan otomatis dibersihkan.
const sessions = new Map();
const expiredSessions = new Map();
const sessionKey = (key) => scopedDataKey('session', key);

export function setSession(key, data, ttlMs = config.store.orderExpireMs) {
  const session = { ...data, _expiresAt: Date.now() + ttlMs };
  sessions.set(sessionKey(key), session);
  expiredSessions.delete(sessionKey(key));
  return session;
}

export function getSession(key) {
  const scopedKey = sessionKey(key);
  const session = sessions.get(scopedKey);
  if (!session) return null;

  if (Date.now() > session._expiresAt) {
    sessions.delete(scopedKey);
    expiredSessions.set(scopedKey, Date.now());
    if (expiredSessions.size > 500) {
      const cutoff = Date.now() - 10 * 60_000;
      for (const [entryKey, at] of expiredSessions.entries()) {
        if (at < cutoff) expiredSessions.delete(entryKey);
      }
    }
    return null;
  }

  return session;
}

/** True bila sesi untuk key ini baru saja kedaluwarsa (bukan sekadar tidak ada sesi). */
export function wasSessionExpired(key, ttlMs = 10 * 60_000) {
  const scopedKey = sessionKey(key);
  const at = expiredSessions.get(scopedKey);
  if (!at) return false;
  if (Date.now() - at > ttlMs) {
    expiredSessions.delete(scopedKey);
    return false;
  }
  return true;
}

export function updateSession(key, patch, ttlMs = config.store.orderExpireMs) {
  const session = getSession(key);
  if (!session) return null;
  return setSession(key, { ...session, ...patch }, ttlMs);
}

export function clearSession(key) {
  sessions.delete(sessionKey(key));
  expiredSessions.delete(sessionKey(key));
}

export function cleanupSessions() {
  const now = Date.now();
  for (const [key, session] of sessions.entries()) {
    if (now > session._expiresAt) sessions.delete(key);
  }
}

export function sessionCount() {
  return sessions.size;
}

// Alias lama agar tetap kompatibel.
export const cleanupExpiredOrders = cleanupSessions;
