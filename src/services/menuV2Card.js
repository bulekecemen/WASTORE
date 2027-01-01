/** Kartu !menuv2: gambar besar, sapaan, status bot, cuaca, jam, dan tips (canvas). */
import { cardText, fitText, font, loadCanvas } from './canvas.js';

const WIDTH = 900;
const BANNER = 506;
const PAD = 46;
const COLORS = { background: '#0d1424', panel: '#141d31', border: '#26324d', text: '#ffffff', muted: '#9aa7c2', accent: '#45dcc0', clock: '#0f3a3b' };
const WEATHER_TTL = 30 * 60_000;
const weatherCache = new Map();

function weatherLabel(code) {
  if (code === 0) return 'Cerah';
  if (code <= 2) return 'Cerah berawan';
  if (code === 3) return 'Berawan';
  if (code <= 48) return 'Berkabut';
  if (code <= 57) return 'Gerimis';
  if (code <= 67 || (code >= 80 && code <= 82)) return 'Hujan';
  if (code <= 77 || code === 85 || code === 86) return 'Salju';
  return 'Hujan petir';
}

/** Cuaca kota dari Open-Meteo (tanpa API key). Gagal atau lambat: string kosong. */
export async function cityWeather(city, { fetchImpl = fetch, now = Date.now() } = {}) {
  const name = String(city || '').trim();
  if (!name) return '';
  const cached = weatherCache.get(name);
  if (cached && now - cached.at < WEATHER_TTL) return cached.text;
  const getJson = async (url) => {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  let text = '';
  try {
    const place = (await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=id&name=${encodeURIComponent(name)}`)).results?.[0];
    if (place) {
      const { current } = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code`);
      text = `${place.name}, ${weatherLabel(current.weather_code)}, ${Math.round(current.temperature_2m)}°C`;
    }
  } catch {
    // Cuaca hanya pelengkap; menu tetap dikirim. Kegagalan ikut disimpan agar menu berikutnya tidak menunggu.
  }
  weatherCache.set(name, { at: now, text });
  return text;
}

/** @param {{banner: Buffer|null, botName: string, userName: string, tiles: [string, string][], weather: string, time: string, date: string, tip: string, footer: string}} data */
export async function renderMenuV2Card({ banner, botName, userName, tiles, weather, time, date, tip, footer }) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const image = banner ? await lib.loadImage(banner).catch(() => null) : null;
  const top = image ? BANNER : 0;
  const gap = 18;
  const tileRows = Math.ceil(tiles.length / 2);
  const height = top + 168 + tileRows * (104 + gap) + (weather ? 104 + gap : 0) + 92 + gap + 74 + 84;
  const canvas = lib.createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  const inner = WIDTH - PAD * 2;

  const box = (x, y, width, boxHeight, fill, stroke = COLORS.border) => {
    ctx.beginPath();
    ctx.roundRect(x, y, width, boxHeight, 18);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  };
  const text = (value, x, y, size, family, color, { align = 'left', maxWidth = inner } = {}) => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(fitText(ctx, String(value), family, size, Math.min(size, 20), maxWidth), x, y);
  };
  const tile = (label, value, x, y, width) => {
    box(x, y, width, 104, COLORS.panel);
    text(label, x + 24, y + 38, 21, 'Card Medium', COLORS.muted, { maxWidth: width - 48 });
    text(value, x + 24, y + 78, 29, 'Card Bold', COLORS.text, { maxWidth: width - 48 });
  };

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, WIDTH, height);
  if (image) {
    // Isi penuh area banner tanpa mengubah perbandingan gambar.
    const scale = Math.max(WIDTH / image.width, BANNER / image.height);
    const w = WIDTH / scale;
    const h = BANNER / scale;
    ctx.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, 0, WIDTH, BANNER);
  }

  let y = top + 72;
  text(cardText(botName, 'Bot'), PAD, y, 46, 'Card Bold', COLORS.text);
  text(`Halo, ${cardText(userName, 'Kak')}! Mau dibantu apa hari ini?`, PAD, y + 48, 27, 'Card Medium', COLORS.muted);
  y = top + 168;
  const half = (inner - gap) / 2;
  tiles.forEach(([label, value], index) => tile(label, value, PAD + (index % 2) * (half + gap), y + Math.floor(index / 2) * (104 + gap), half));
  y += tileRows * (104 + gap);
  if (weather) {
    tile('Cuaca', cardText(weather), PAD, y, inner);
    y += 104 + gap;
  }
  box(PAD, y, inner, 92, COLORS.clock, COLORS.accent);
  text(time, PAD + 24, y + 59, 38, 'Card Bold', COLORS.accent);
  text(date, WIDTH - PAD - 24, y + 56, 25, 'Card Medium', COLORS.text, { align: 'right', maxWidth: 480 });
  y += 92 + gap;
  box(PAD, y, inner, 74, COLORS.panel);
  ctx.fillStyle = COLORS.accent;
  ctx.beginPath();
  ctx.arc(PAD + 34, y + 37, 8, 0, Math.PI * 2);
  ctx.fill();
  text(cardText(tip), PAD + 58, y + 46, 25, 'Card Medium', COLORS.text, { maxWidth: inner - 82 });
  text(cardText(footer), WIDTH / 2, height - 30, 22, 'Card Medium', COLORS.muted, { align: 'center' });
  return canvas.encode('jpeg', 90);
}
