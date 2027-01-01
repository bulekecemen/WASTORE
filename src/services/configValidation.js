/**
 * Validasi konfigurasi hasil gabungan config.js + .env.
 * Mengembalikan daftar pesan kesalahan dalam Bahasa Indonesia; kosong berarti valid.
 */
export function validateConfig(cfg = {}) {
  const errors = [];
  const num = (value) => Number(value);
  const positive = (value) => Number.isFinite(num(value)) && num(value) > 0;
  const nonNegative = (value) => Number.isFinite(num(value)) && num(value) >= 0;

  if (!cfg.bot || typeof cfg.bot !== 'object') errors.push('Bagian bot tidak ditemukan.');
  else {
    if (typeof cfg.bot.prefix !== 'string' || cfg.bot.prefix.length === 0) {
      errors.push('BOT_PREFIX harus berupa teks dan tidak boleh kosong.');
    }
    if (cfg.bot.mode && !['public', 'self', 'publik', 'pribadi'].includes(String(cfg.bot.mode).toLowerCase())) {
      errors.push('BOT_MODE hanya boleh public atau self.');
    }
  }

  const owners = cfg.owner?.numbers;
  if (!Array.isArray(owners)) errors.push('OWNER_NUMBERS harus berupa daftar nomor.');
  else {
    for (const number of owners) {
      if (!/^\d{8,15}$/.test(String(number))) {
        errors.push(`OWNER_NUMBERS tidak valid: ${String(number).slice(0, 20)} (gunakan format 628xxxx tanpa + atau spasi).`);
      }
    }
  }

  if (!cfg.database || typeof cfg.database.file !== 'string' || !cfg.database.file.trim()) {
    errors.push('DATABASE_FILE wajib diisi.');
  } else if (cfg.database.file.includes('\0')) {
    errors.push('DATABASE_FILE berisi karakter yang tidak valid.');
  }

  const payment = cfg.payment || {};
  for (const key of ['pollIntervalMs', 'pollTimeoutMs']) {
    if (payment[key] !== undefined && !positive(payment[key])) {
      errors.push(`${key === 'pollIntervalMs' ? 'PAYMENT_POLL_INTERVAL_MS' : 'PAYMENT_POLL_TIMEOUT_MS'} harus berupa angka lebih dari 0.`);
    }
  }
  if (payment.enabled !== false && cfg.sekalipay && !cfg.sekalipay.baseUrl) {
    errors.push('PAYMENT_BASE_URL wajib diisi.');
  }

  const webhook = payment.webhook;
  if (webhook?.enabled) {
    const port = num(webhook.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push('PAYMENT_WEBHOOK_PORT harus berupa angka 1-65535.');
    }
    const pathValue = String(webhook.path || '');
    if (!pathValue.startsWith('/')) errors.push('PAYMENT_WEBHOOK_PATH harus diawali "/".');
    if (!webhook.secret || String(webhook.secret).length < 8) {
      errors.push('PAYMENT_WEBHOOK_SECRET wajib diisi minimal 8 karakter saat webhook aktif.');
    }
  }

  const antiban = cfg.antiban;
  if (antiban) {
    for (const [key, envName] of [
      ['minDelayMs', 'ANTIBAN_MIN_DELAY_MS'],
      ['maxDelayMs', 'ANTIBAN_MAX_DELAY_MS'],
      ['perMinute', 'ANTIBAN_PER_MINUTE'],
      ['perUserPerMinute', 'ANTIBAN_PER_USER_PER_MINUTE'],
      ['perChatPerMinute', 'ANTIBAN_PER_CHAT_PER_MINUTE']
    ]) {
      if (antiban[key] !== undefined && !nonNegative(antiban[key])) {
        errors.push(`${envName} harus berupa angka 0 atau lebih.`);
      }
    }
    if (num(antiban.minDelayMs) > num(antiban.maxDelayMs)) {
      errors.push('ANTIBAN_MIN_DELAY_MS tidak boleh lebih besar dari ANTIBAN_MAX_DELAY_MS.');
    }
  }

  const login = cfg.login || cfg.bot?.loginMethod;
  if (login !== undefined && !['pairing', 'qr'].includes(String(login).toLowerCase())) {
    errors.push('LOGIN_METHOD hanya boleh pairing atau qr.');
  }

  return errors;
}
