/**
 * Unduh langsung dari YouTube lewat paket youtubei.js, tanpa API key dan tanpa
 * situs konverter. Klien yang dipakai memberi link media langsung, jadi kode
 * pemutar YouTube tidak pernah dijalankan di bot.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { isFfmpegAvailable, runFfmpeg, withTempDir } from "../../services/ffmpeg.js";

const ID_RE = /(?:[?&]v=|youtu\.be\/|shorts\/|embed\/|live\/|\/v\/)([A-Za-z0-9_-]{11})/;
const CLIENTS = ["ANDROID_VR", "VISIONOS", "IOS"];
const CHUNK = 8 * 1024 * 1024;
const MAX_BYTES = 60 * 1024 * 1024;
const MAX_SECONDS = 30 * 60;
const TIMEOUT_MS = 90_000;

let clientPromise;

async function getClient() {
  clientPromise ??= import("youtubei.js").then(({ Innertube, Log }) => {
    Log.setLevel(Log.Level.NONE);
    // Bahasa Inggris wajib: durasi versi Indonesia ("3.04") terbaca 3 detik oleh paket ini.
    return Innertube.create({ retrieve_player: false, lang: "en", location: "ID" });
  });
  try {
    return await clientPromise;
  } catch (e) {
    clientPromise = undefined; // boleh dicoba lagi pada perintah berikutnya
    throw e;
  }
}

function withTimeout(promise, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error(signal.reason?.name === "TimeoutError" ? "waktu habis" : "Dibatalkan"));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Cari video. Bentuk hasil sama dengan ytSearch di ytsearch-safe.js. */
export async function youtubeSearch(query, { client, signal = AbortSignal.timeout(20_000) } = {}) {
  const yt = client || (await withTimeout(getClient(), signal));
  const { videos = [] } = await withTimeout(yt.search(query, { type: "video" }), signal);
  return {
    videos: videos
      .filter((v) => v.video_id)
      .map((v) => {
        const seconds = v.duration?.seconds || 0;
        const timestamp = (!v.is_live && v.duration?.text) || "LIVE";
        return {
          videoId: v.video_id,
          title: String(v.title || "(tanpa judul)"),
          url: `https://www.youtube.com/watch?v=${v.video_id}`,
          thumbnail: v.best_thumbnail?.url || `https://i.ytimg.com/vi/${v.video_id}/hqdefault.jpg`,
          views: Number(String(v.view_count || "").replace(/\D/g, "")) || 0,
          ago: String(v.published || ""),
          timestamp,
          seconds,
          author: { name: v.author?.name || "-" },
          duration: { timestamp, seconds },
        };
      }),
  };
}

async function findVideo(yt, query, signal) {
  const { videos } = await youtubeSearch(query, { client: yt, signal });
  const hit = videos.find((v) => v.seconds > 0 && v.seconds <= MAX_SECONDS);
  if (!hit) throw new Error("video tidak ditemukan");
  return hit.videoId;
}

const isMp4 = (f) => /^video\/mp4/.test(f.mime_type) && /avc1/.test(f.mime_type);
const byBitrate = (a, b) => (b.bitrate || 0) - (a.bitrate || 0);

function pickAudio(formats, mp4Only = false) {
  const list = formats.filter((f) => f.url && f.has_audio && !f.has_video && (!mp4Only || /^audio\/mp4/.test(f.mime_type)));
  const original = list.filter((f) => f.is_original !== false);
  return (original.length ? original : list).sort(byBitrate)[0];
}

// Resolusi terbesar yang tidak melebihi permintaan, kalau tidak ada pakai yang terkecil.
function pickHeight(list, height) {
  const sorted = [...list].sort((a, b) => b.height - a.height || byBitrate(a, b));
  return sorted.find((f) => f.height <= height) || sorted.at(-1);
}

async function download(format, { signal, maxBytes, fetchImpl }) {
  const total = Number(format.content_length) || 0;
  if (total > maxBytes) throw new Error(`file terlalu besar (maks ${Math.round(maxBytes / 1048576)} MB)`);
  const parts = [];
  let size = 0;
  do {
    const url = new URL(format.url);
    if (total) url.searchParams.set("range", `${size}-${Math.min(size + CHUNK, total) - 1}`);
    const res = await fetchImpl(url, { signal, headers: { Accept: "*/*", Referer: "https://www.youtube.com/" } });
    if (!res.ok) throw new Error(`YouTube menolak unduhan (HTTP ${res.status})`);
    if (/text\/|json|html/i.test(res.headers.get("content-type") || "")) throw new Error("bukan file media");
    let received = 0;
    for await (const chunk of res.body) {
      received += chunk.length;
      size += chunk.length;
      if (size > maxBytes) throw new Error(`file terlalu besar (maks ${Math.round(maxBytes / 1048576)} MB)`);
      parts.push(chunk);
    }
    if (!received) throw new Error("file kosong");
  } while (size < total);
  return Buffer.concat(parts);
}

async function toMp3(audio) {
  return withTempDir(async (dir) => {
    const input = path.join(dir, "in");
    const output = path.join(dir, "out.mp3");
    await fs.writeFile(input, audio);
    await runFfmpeg(["-y", "-i", input, "-vn", "-c:a", "libmp3lame", "-b:a", "128k", output], { timeout: TIMEOUT_MS });
    return fs.readFile(output);
  });
}

async function mux(video, audio) {
  return withTempDir(async (dir) => {
    const [v, a, output] = ["v.mp4", "a.m4a", "out.mp4"].map((name) => path.join(dir, name));
    await Promise.all([fs.writeFile(v, video), fs.writeFile(a, audio)]);
    await runFfmpeg(["-y", "-i", v, "-i", a, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", output], { timeout: TIMEOUT_MS });
    return fs.readFile(output);
  });
}

/**
 * @param {string} input   link, ID 11 karakter, atau judul
 * @param {string} format  "mp3", "mp4" (720), atau tinggi video ("360", "480", ...)
 * @returns hasil berbentuk sama dengan ytdl2Buffer (title, author, duration, thumbnail, buffer, ...)
 */
export async function youtubeBuffer(input, format = "mp3", { signal, maxBytes = MAX_BYTES, client, fetchImpl = fetch } = {}) {
  const text = String(input || "").trim();
  const limit = signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
  const options = { signal: limit, maxBytes, fetchImpl };
  const isAudio = format === "mp3";
  const height = Number.parseInt(format, 10) || 720;
  const ffmpeg = await isFfmpegAvailable();
  if (isAudio && !ffmpeg) throw new Error("ffmpeg belum terpasang");

  const yt = client || (await withTimeout(getClient(), limit));
  let videoId = ID_RE.exec(text)?.[1] || (/^[A-Za-z0-9_-]{11}$/.test(text) ? text : null);
  if (!videoId) {
    if (!text || /^https?:\/\//i.test(text)) throw new Error("bukan link YouTube");
    videoId = await findVideo(yt, text, limit);
  }

  const errors = [];
  for (const name of CLIENTS) {
    if (limit.aborted) break;
    try {
      const info = await withTimeout(yt.getBasicInfo(videoId, { client: name }), limit);
      const basic = info.basic_info || {};
      if (basic.is_live) throw new Error("siaran langsung tidak didukung");
      if (basic.duration > MAX_SECONDS) throw new Error(`durasi lebih dari ${MAX_SECONDS / 60} menit`);
      const combined = (info.streaming_data?.formats || []).filter((f) => f.url && isMp4(f));
      const adaptive = info.streaming_data?.adaptive_formats || [];

      let buffer;
      let quality = "128";
      if (isAudio) {
        const audio = pickAudio(adaptive);
        if (!audio) throw new Error(info.playability_status?.reason || "audio tidak tersedia");
        buffer = await toMp3(await download(audio, options));
      } else {
        const audio = pickAudio(adaptive, true);
        const separate = ffmpeg && audio ? pickHeight(adaptive.filter((f) => f.url && f.has_video && !f.has_audio && isMp4(f)), height) : null;
        const ready = pickHeight(combined, height);
        const video = separate && (!ready || separate.height > ready.height) ? separate : ready;
        if (!video) throw new Error(info.playability_status?.reason || "video tidak tersedia");
        quality = String(video.height);
        if (video === separate) {
          const videoBuffer = await download(video, options);
          const audioBuffer = await download(audio, { ...options, maxBytes: maxBytes - videoBuffer.length });
          buffer = await mux(videoBuffer, audioBuffer);
        } else {
          buffer = await download(video, options);
        }
      }
      return {
        status: true,
        source: "youtube",
        videoId,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        title: basic.title || "YouTube",
        author: basic.author || undefined,
        duration: basic.duration || undefined,
        thumbnail: basic.thumbnail?.[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        format: isAudio ? "mp3" : "mp4",
        requested: format,
        quality,
        size: buffer.length,
        buffer,
      };
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  if (signal?.aborted) throw new Error("Dibatalkan");
  throw new Error(errors.join(", ") || "waktu habis");
}

export default youtubeBuffer;
