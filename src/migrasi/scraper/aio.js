/**
 * Pengunduh serbaguna untuk !aio. Setiap sumber dicoba berurutan, dan file
 * selalu diunduh serta diperiksa dulu: sebagian situs memberi link yang
 * membalas kosong atau halaman HTML.
 */
import { isSafePublicHttpUrl } from "../compat/lib/utils.js";
import { sniffMime } from "../adapters/socket.js";
import mediaDownloader from "./mediadl.js";
import { unduhmedia, detectPlatform } from "./unduhmedia.js";
import { youtubeBuffer } from "./youtubei.js";

const UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36";
const MAX_BYTES = 80 * 1024 * 1024;
const MAX_ITEMS = 10;
const isHost = (url, pattern) => pattern.test(new URL(url).hostname);

async function getJson(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Unduh satu file dan pastikan isinya benar-benar media dengan jenis yang diharapkan. */
export async function fetchMedia(url, type, { fetchImpl = fetch } = {}) {
  if (!isSafePublicHttpUrl(url)) throw new Error("link tidak valid");
  const res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (/text\/|json/i.test(res.headers.get("content-type") || "")) throw new Error("bukan file media");
  const parts = [];
  let size = 0;
  for await (const chunk of res.body || []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`file lebih dari ${MAX_BYTES / 1048576} MB`);
    parts.push(chunk);
  }
  if (!size) throw new Error("file kosong");
  const buffer = Buffer.concat(parts);
  const mime = sniffMime(buffer);
  if (type !== "audio" && !mime.startsWith(`${type}/`)) throw new Error(`isi file bukan ${type}`);
  return { type, buffer };
}

// Setiap sumber menghasilkan { title, items: [{ type, urls }] }; `urls` = pilihan dari yang terbaik.
async function tikwm(url, fetchImpl) {
  const { code, msg, data } = await getJson(`https://www.tikwm.com/api/?hd=1&url=${encodeURIComponent(url)}`, fetchImpl);
  if (code !== 0 || !data) throw new Error(msg || "tidak ada hasil");
  const full = (link) => (link && link.startsWith("/") ? `https://www.tikwm.com${link}` : link);
  const images = data.images || [];
  return {
    title: data.title,
    items: images.length
      ? images.map((image) => ({ type: "image", urls: [full(image)] }))
      : [{ type: "video", urls: [data.hdplay, data.play, data.wmplay].map(full) }]
  };
}

async function azbry(url, fetchImpl) {
  const json = await getJson(`https://api.azbry.com/api/download/allinonev2?url=${encodeURIComponent(url)}`, fetchImpl);
  const list = (json?.result?.downloads || []).filter((item) => item?.url);
  if (!json?.status || !list.length) throw new Error("tidak ada hasil");
  const label = (item) => String(item.label || "");
  const images = list.filter((item) => /image|foto|photo/i.test(label(item)));
  const audio = list.filter((item) => /mp3|audio/i.test(label(item)));
  const score = (item) => (/no.?watermark/i.test(label(item)) ? 2 : 0) + (/hd/i.test(label(item)) ? 1 : 0);
  const video = list.filter((item) => !images.includes(item) && !audio.includes(item)).sort((a, b) => score(b) - score(a));
  const urls = (items) => items.map((item) => item.url);
  return {
    title: json.result.title,
    items: images.length
      ? images.map((item) => ({ type: "image", urls: [item.url] }))
      : [video.length ? { type: "video", urls: urls(video) } : { type: "audio", urls: urls(audio) }]
  };
}

function groupByType(list, title) {
  const of = (type) => list.filter((item) => item.type === type);
  const videos = of("video");
  const images = of("image");
  const audio = of("audio");
  const items = videos.length
    ? [{ type: "video", urls: videos.flatMap((item) => item.urls) }]
    : images.length && !audio.length
      ? images
      : audio.slice(0, 1);
  return { title, items };
}

async function mediadl(url) {
  const result = await mediaDownloader(url);
  return groupByType(result.downloads.map(({ type, url: link }) => ({ type, urls: [link] })), result.title === "-" ? "" : result.title);
}

async function unduh(url) {
  const result = await unduhmedia(url);
  if (!result.status) throw new Error(result.error);
  // Carousel bisa berisi beberapa video; semuanya dikirim, bukan dianggap pilihan kualitas.
  const items = result.media.filter((item) => item.type !== "thumbnail").map((item) => ({ type: item.type, urls: [item.download_url, item.url] }));
  const carousel = ["instagram", "threads", "pinterest"].includes(result.platform);
  return carousel ? { title: result.text, items } : groupByType(items, result.text);
}

function sourcesFor(url) {
  const sources = [["azbry", azbry], ["mediadownloader", mediadl]];
  if (isHost(url, /(^|\.)tiktok\.com$/i)) sources.unshift(["tikwm", tikwm]);
  if (detectPlatform(url)) sources.push(["unduhmedia", unduh]);
  return sources;
}

/** @returns {Promise<{source: string, title: string, files: {type: string, buffer: Buffer}[]}>} */
export async function downloadAny(url, { fetchImpl = fetch, sources, youtube = youtubeBuffer } = {}) {
  const errors = [];
  if (isHost(url, /(^|\.)(youtube\.com|youtu\.be)$/i)) {
    try {
      const video = await youtube(url, "480", { maxBytes: MAX_BYTES });
      return { source: "youtube", title: video.title, files: [{ type: "video", buffer: video.buffer }] };
    } catch (e) {
      errors.push(`youtube: ${e.message}`);
    }
  }
  for (const [name, run] of sources || sourcesFor(url)) {
    try {
      const { title, items } = await run(url, fetchImpl);
      const files = [];
      let reason = "tidak ada media";
      for (const { type, urls } of items.slice(0, MAX_ITEMS)) {
        for (const link of new Set(urls.filter(Boolean))) {
          try {
            files.push(await fetchMedia(link, type, { fetchImpl }));
            break;
          } catch (e) {
            reason = e.message;
          }
        }
      }
      if (files.length) return { source: name, title: title || "", files };
      throw new Error(reason);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(errors.join(" | "));
}

export default downloadAny;
