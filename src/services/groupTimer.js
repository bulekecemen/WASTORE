/**
 * Timer buka/tutup grup otomatis (akszyn).
 * Status timer disimpan di setelan grup agar dipulihkan setelah bot restart.
 */
import db from '../db.js';
import { currentScope, scopedDataKey } from './scope.js';
import { updateGroupSettings } from './groupStore.js';

export const MAX_GC_TIMER_MS = 7 * 86_400_000;
const RETRY_MAX = 30;
const RETRY_DELAY_MS = 10_000;

const timers = new Map();
// Bot utama dan jadibot bisa berada di grup yang sama.
const timerKey = (jid) => scopedDataKey('timer', jid);
let sockProvider = () => null;

export function setGcSockProvider(provider) {
  sockProvider = typeof provider === 'function' ? provider : () => null;
}

function clearTimer(jid) {
  const timer = timers.get(timerKey(jid));
  if (timer) clearTimeout(timer);
  timers.delete(timerKey(jid));
}

async function fireGcTimer(jid, action, attempt = 0) {
  // Timer dijadwalkan di dalam scope instance: pakai socket instance, bukan bot utama.
  // Di dalam scope jadibot, jangan pernah memakai socket bot utama.
  const scope = currentScope();
  const sock = scope ? scope.getSock?.() : sockProvider();
  if (!sock || typeof sock.groupSettingUpdate !== 'function') {
    if (attempt < RETRY_MAX) {
      const retry = setTimeout(() => {
        timers.delete(timerKey(jid));
        void fireGcTimer(jid, action, attempt + 1);
      }, RETRY_DELAY_MS);
      retry.unref?.();
      timers.set(timerKey(jid), retry);
    }
    return;
  }

  try {
    await sock.groupSettingUpdate(jid, action === 'open' ? 'not_announcement' : 'announcement');
    await sock
      .sendMessage(jid, {
        text:
          action === 'open'
            ? '🔓 Grup dibuka otomatis. Semua member bisa mengirim pesan.'
            : '🔒 Grup ditutup otomatis. Hanya admin yang bisa mengirim pesan.'
      })
      .catch(() => null);
  } catch (error) {
    console.warn(`[gcTimer] Gagal ubah pengaturan grup ${jid}: ${error.message}`);
  }
  updateGroupSettings(jid, { gcTimer: null });
}

function schedule(jid, action, at) {
  clearTimer(jid);
  const when = Number(at);
  if (!Number.isFinite(when)) return;
  const delay = Math.max(0, Math.min(when - Date.now(), MAX_GC_TIMER_MS));
  const timer = setTimeout(() => {
    timers.delete(timerKey(jid));
    void fireGcTimer(jid, action);
  }, delay);
  timer.unref?.();
  timers.set(timerKey(jid), timer);
}

/** Simpan timer baru ke setelan grup lalu jalankan. */
export function setGroupTimer(jid, action, at) {
  const next = action === 'open' ? 'open' : 'close';
  const when = Number(at);
  updateGroupSettings(jid, { gcTimer: { action: next, at: when } });
  schedule(jid, next, when);
}

/** Hapus timer grup (buka/tutup manual membatalkan jadwal otomatis). */
export function clearGroupTimer(jid) {
  clearTimer(jid);
  const current = db.getGroup(jid);
  if (current?.gcTimer) updateGroupSettings(jid, { gcTimer: null });
}

/** Pulihkan timer yang tersimpan setelah bot start. */
export function restoreGcTimers() {
  const groups = db.listGroups() || {};
  for (const [jid, record] of Object.entries(groups)) {
    const timer = record?.gcTimer;
    if (!timer || !timer.action || !Number.isFinite(Number(timer.at))) continue;
    const action = timer.action === 'open' ? 'open' : 'close';
    if (Number(timer.at) <= Date.now()) {
      void fireGcTimer(jid, action);
      continue;
    }
    schedule(jid, action, timer.at);
  }
}

export function pendingTimerCount() {
  return timers.size;
}
