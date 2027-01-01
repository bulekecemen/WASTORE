import { downloadAny } from "../../scraper/aio.js";
import { saluranCtx } from "../../compat/lib/context.js";

const pluginConfig = {
  name: "aio",
  alias: ["allinone", "download", "dl"],
  category: "downloader",
  description:
    "All in one downloader (IG, TikTok, FB, Twitter, YouTube, Pinterest, CapCut, dll)",
  usage: ".aio <url>",
  example: ".aio https://instagram.com/p/xxx",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const text = m.text?.trim() || m.quoted?.text || "";
  // Teks bagikan sering berisi kalimat lain di sekitar link.
  const url = text.match(/https?:\/\/[^\s<>"]+/i)?.[0] || text;

  if (!url) {
    return m.reply(
      `📥 *ᴀʟʟ ɪɴ ᴏɴᴇ ᴅᴏᴡɴʟᴏᴀᴅᴇʀ*\n\n` +
        `> Download dari berbagai platform!\n\n` +
        `╭⬡「 🌐 *ᴘʟᴀᴛꜰᴏʀᴍ*\n` +
        `┃ • Instagram\n` +
        `┃ • TikTok\n` +
        `┃ • Facebook\n` +
        `┃ • Twitter/X\n` +
        `┃ • YouTube\n` +
        `┃ • Pinterest\n` +
        `┃ • CapCut\n` +
        `┃ • Threads / Reddit\n` +
        `⬡\n\n` +
        `> *Contoh:* ${m.prefix}aio https://instagram.com/p/xxx`,
    );
  }

  if (!url.startsWith("http")) {
    return m.reply(`❌ URL tidak valid! Harus dimulai dengan http/https`);
  }

  await m.react("🕕");

  try {
    const { title, files } = await downloadAny(url);
    const contextInfo = saluranCtx();
    for (const [index, { type, buffer }] of files.entries()) {
      await sock.sendMedia(m.chat, buffer, index === 0 ? title.slice(0, 900) : "", m, { type, contextInfo });
    }
    await m.react("✅");
  } catch (error) {
    console.error("[aio] gagal:", error.message);
    await m.react("❌");
    await m.reply("❌ Media tidak bisa diunduh. Pastikan link-nya benar dan tidak privat, lalu coba lagi nanti.");
  }
}

export { pluginConfig as config, handler };