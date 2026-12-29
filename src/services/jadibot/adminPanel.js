/**
 * Panel admin jadibot sederhana (HTML tanpa framework).
 * Aktif hanya jika JADIBOT_ADMIN_PORT diisi. Semua aksi wajib token admin.
 */
import http from 'node:http';
import config from '../../../config.js';
import db from '../../db.js';
import { formatRupiah } from '../../helpers.js';
import { confirmManualOrder, rejectManualOrder, jbPlans, jbStoreAddon } from './payment.js';

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function authorized(req, url, token) {
  if (!token) return false;
  const provided = url.searchParams.get('token') || req.headers['x-admin-token'] || '';
  return String(provided) === String(token);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export function createJadibotAdminHandler({ manager, config: cfg = config, now = () => Date.now(), logger = null } = {}) {
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const token = cfg.jadibot?.adminToken || '';
    const respond = (status, body, type = 'text/html; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(body);
    };
    if (!token) {
      respond(403, 'Panel admin nonaktif: JADIBOT_ADMIN_TOKEN belum diisi.', 'text/plain; charset=utf-8');
      return;
    }
    if (!authorized(req, url, token)) {
      respond(401, 'Akses ditolak. Token admin salah.', 'text/plain; charset=utf-8');
      return;
    }

    const at = now();
    if (req.method === 'GET' && url.pathname === '/') {
      const instances = db.listJbInstances();
      const orders = db.listJbOrders().slice(-50).reverse();
      const plans = jbPlans();
      const addon = jbStoreAddon();
      const rows = instances
        .map((record) => {
          const left = Math.max(0, Number(record.expiresAt || 0) - at);
          const days = Math.ceil(left / 86_400_000);
          return `<tr><td>${escapeHtml(record.number || record.key)}</td><td>${escapeHtml(record.status)}</td><td>${escapeHtml(record.plan || '-')}</td><td>${days} hari</td><td>${escapeHtml(record.storeActive && Number(record.storeExpiresAt || 0) > at ? 'aktif' : 'nonaktif')}</td><td><form method="POST" action="/stop"><input type="hidden" name="number" value="${escapeHtml(record.key)}"><button>Stop</button></form></td></tr>`;
        })
        .join('');
      const orderRows = orders
        .map(
          (order) =>
            `<tr><td>${escapeHtml(order.id)}</td><td>${escapeHtml(order.type)}</td><td>${escapeHtml(order.number)}</td><td>${escapeHtml(order.paket)}</td><td>${escapeHtml(formatRupiah(order.harga))}</td><td>${escapeHtml(order.status)}</td><td>${escapeHtml(order.method)}</td><td>${order.status === 'PENDING' && order.method === 'manual' ? `<form method="POST" action="/order/confirm"><input type="hidden" name="id" value="${escapeHtml(order.id)}"><button>Konfirmasi</button></form><form method="POST" action="/order/reject"><input type="hidden" name="id" value="${escapeHtml(order.id)}"><button>Tolak</button></form>` : ''}</td></tr>`
        )
        .join('');
      const planInputs = plans
        .map((plan) => `<label>${escapeHtml(plan.nama)} <input name="plan_${escapeHtml(plan.id)}" value="${escapeHtml(plan.harga)}" size="8"></label>`)
        .join(' ');
      respond(
        200,
        `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Admin Jadibot</title></head><body>
<h1>Panel Admin Jadibot</h1>
<h2>Instance</h2>
<form method="POST" action="/stop-all"><button>Stop Semua</button></form>
<table border="1" cellpadding="4"><tr><th>Nomor</th><th>Status</th><th>Paket</th><th>Sisa</th><th>Store</th><th>Aksi</th></tr>${rows || '<tr><td colspan="6">Belum ada instance</td></tr>'}</table>
<h2>Order</h2><table border="1" cellpadding="4"><tr><th>ID</th><th>Tipe</th><th>Nomor</th><th>Paket</th><th>Harga</th><th>Status</th><th>Metode</th><th>Aksi</th></tr>${orderRows || '<tr><td colspan="8">Belum ada order</td></tr>'}</table>
<h2>Harga</h2><form method="POST" action="/prices">${planInputs} <label>Add-on Store <input name="store_price" value="${escapeHtml(addon.harga)}" size="8"></label> <button>Simpan Harga</button></form>
</body></html>`
      );
      return;
    }

    if (req.method === 'POST') {
      const body = new URLSearchParams(await readBody(req));
      try {
        if (url.pathname === '/stop-all') {
          const result = await manager.stopAll({});
          respond(200, `Stop semua: ${result.stopped}/${result.total} instance dihentikan.`, 'text/plain; charset=utf-8');
          return;
        }
        if (url.pathname === '/stop') {
          const result = await manager.stopInstance(body.get('number') || '');
          respond(result.ok ? 200 : 404, result.ok ? 'Instance dihentikan.' : result.error || 'Gagal.', 'text/plain; charset=utf-8');
          return;
        }
        if (url.pathname === '/order/confirm') {
          const result = await confirmManualOrder(body.get('id') || '', { manager, now: now(), by: 'panel' });
          respond(result.ok ? 200 : 400, result.ok ? 'Order dikonfirmasi dan diaktifkan.' : result.error, 'text/plain; charset=utf-8');
          return;
        }
        if (url.pathname === '/order/reject') {
          const result = await rejectManualOrder(body.get('id') || '', { manager, now: now() });
          respond(result.ok ? 200 : 400, result.ok ? 'Order ditolak.' : result.error, 'text/plain; charset=utf-8');
          return;
        }
        if (url.pathname === '/prices') {
          const prices = {};
          for (const plan of jbPlans()) {
            const value = Number(body.get(`plan_${plan.id}`));
            if (Number.isFinite(value) && value >= 0) prices[plan.id] = Math.round(value);
          }
          db.setSetting('jadibot.prices', prices);
          const storePrice = Number(body.get('store_price'));
          if (Number.isFinite(storePrice) && storePrice >= 0) {
            db.setSetting('jadibot.storeAddon', { ...jbStoreAddon(), harga: Math.round(storePrice) });
          }
          respond(200, 'Harga disimpan.', 'text/plain; charset=utf-8');
          return;
        }
      } catch (error) {
        logger?.warn?.({ error: error.message }, 'jadibot: aksi panel admin gagal');
        respond(500, 'Terjadi kesalahan.', 'text/plain; charset=utf-8');
        return;
      }
    }
    respond(404, 'Tidak ditemukan.', 'text/plain; charset=utf-8');
  };
}

export function startJadibotAdminServer({ manager, config: cfg = config, logger = null } = {}) {
  const port = Number(cfg.jadibot?.adminPort || 0);
  const token = cfg.jadibot?.adminToken || '';
  if (!port || !token) return null;
  const server = http.createServer(createJadibotAdminHandler({ manager, config: cfg, logger }));
  server.on('error', (error) => logger?.warn?.({ error: error.message }, 'jadibot: panel admin gagal start'));
  server.listen(port, '0.0.0.0', () => logger?.info?.({ port }, 'Panel admin jadibot aktif'));
  server.unref?.();
  return server;
}
