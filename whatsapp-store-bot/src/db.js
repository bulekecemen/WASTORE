import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const filePath = path.resolve(ROOT, config.database.file);

const emptyData = () => ({ users: {}, orders: {}, topups: {} });

function load() {
  try {
    if (!fs.existsSync(filePath)) return emptyData();
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      topups: parsed.topups && typeof parsed.topups === 'object' ? parsed.topups : {}
    };
  } catch (error) {
    console.error(`Gagal membaca database (${filePath}): ${error.message}. Mulai dengan data kosong.`);
    return emptyData();
  }
}

let data = load();
let saveTimer = null;

export function flushDatabase() {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, filePath);
  } catch (error) {
    console.error(`Gagal menyimpan database: ${error.message}`);
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushDatabase();
  }, 250);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}

function ensureUser(jid) {
  if (!data.users[jid]) {
    data.users[jid] = {
      jid,
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
      optOut: false,
      favorites: []
    };
  }
  return data.users[jid];
}

const db = {
  // ---------- Users ----------
  touchUser(jid) {
    const user = ensureUser(jid);
    user.lastSeenAt = Date.now();
    scheduleSave();
    return user;
  },

  getUser(jid) {
    return data.users[jid] || null;
  },

  setOptOut(jid, value) {
    const user = ensureUser(jid);
    user.optOut = Boolean(value);
    scheduleSave();
    return user.optOut;
  },

  isOptedOut(jid) {
    return Boolean(data.users[jid]?.optOut);
  },

  listBroadcastUsers() {
    return Object.values(data.users).filter((user) => !user.optOut);
  },

  userCount() {
    return Object.keys(data.users).length;
  },

  // ---------- Favorites ----------
  toggleFavorite(jid, itemId) {
    const user = ensureUser(jid);
    const id = String(itemId);
    const index = user.favorites.indexOf(id);
    let added;
    if (index >= 0) {
      user.favorites.splice(index, 1);
      added = false;
    } else {
      user.favorites.unshift(id);
      user.favorites = user.favorites.slice(0, 30);
      added = true;
    }
    scheduleSave();
    return added;
  },

  isFavorite(jid, itemId) {
    return Boolean(data.users[jid]?.favorites?.includes(String(itemId)));
  },

  listFavorites(jid) {
    return data.users[jid]?.favorites || [];
  },

  // ---------- Orders ----------
  addOrder(record) {
    const existing = data.orders[record.refId];
    if (existing) {
      Object.assign(existing, record, { updatedAt: Date.now() });
      scheduleSave();
      return existing;
    }
    data.orders[record.refId] = {
      kind: 'order',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      terminal: false,
      lastStatus: null,
      ...record
    };
    scheduleSave();
    return data.orders[record.refId];
  },

  updateOrder(refId, patch) {
    const record = data.orders[refId];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    return record;
  },

  getOrder(refId) {
    return data.orders[refId] || null;
  },

  listUserOrders(jid) {
    return Object.values(data.orders)
      .filter((record) => record.jid === jid)
      .sort((a, b) => a.createdAt - b.createdAt);
  },

  listPendingOrders() {
    return Object.values(data.orders).filter((record) => !record.terminal);
  },

  // ---------- Top ups ----------
  addTopup(record) {
    const existing = data.topups[record.refId];
    if (existing) {
      Object.assign(existing, record, { updatedAt: Date.now() });
      scheduleSave();
      return existing;
    }
    data.topups[record.refId] = {
      kind: 'topup',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      terminal: false,
      lastStatus: null,
      ...record
    };
    scheduleSave();
    return data.topups[record.refId];
  },

  updateTopup(refId, patch) {
    const record = data.topups[refId];
    if (!record) return null;
    Object.assign(record, patch, { updatedAt: Date.now() });
    scheduleSave();
    return record;
  },

  getTopup(refId) {
    return data.topups[refId] || null;
  },

  listPendingTopups() {
    return Object.values(data.topups).filter((record) => !record.terminal);
  },

  // ---------- Stats ----------
  statsToday(now = new Date()) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const startMs = start.getTime();
    const orders = Object.values(data.orders).filter((record) => record.createdAt >= startMs);
    const topups = Object.values(data.topups).filter((record) => record.createdAt >= startMs);
    const byStatus = {};
    for (const order of orders) {
      const status = String(order.status || 'pending').toLowerCase();
      byStatus[status] = (byStatus[status] || 0) + 1;
    }
    return {
      orders: orders.length,
      ordersByStatus: byStatus,
      topups: topups.length,
      users: Object.keys(data.users).length
    };
  }
};

export default db;
