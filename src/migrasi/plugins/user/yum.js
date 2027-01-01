import { getDatabase } from "../../compat/lib/database.js";
import { getRole } from "./level.js";
import { getUserStatusLabel } from "../../compat/lib/level.js";
import config from "../../adapters/config.js";

const DEFAULT_ENERGI = config.energi?.default ?? 25;
const EXP_PER_LEVEL = 10000;

const pluginConfig = {
  name: "yumprofile",
  alias: ["yumprofil", "yumme", "yumstats", "yumyp"],
  category: "user",
  description: "Lihat profil, level, dan saldo user",
  usage: ".yumprofile [@user]",
  example: ".yumprofile",
  cooldown: 5,
  energi: 0,
  isEnabled: true,
};

function formatNumber(num) {
  return (num ?? 0).toLocaleString("id-ID");
}

function isVipActive(user) {
  if (!user?.isVip) return false;
  if (!user.vipExpired || user.vipExpired === -1) return true;
  return Date.now() < user.vipExpired;
}

async function handler(m, { sock }) {
  await m.react('🕕');

  try {
    const db = getDatabase();
    const target = m.mentionedJid?.[0] || m.quoted?.sender || m.sender;
    const user = db.getUser(target) || db.setUser(target);

    if (!user.rpg) user.rpg = {};
    const userExp = user.exp || 0;
    const userLevel = Math.min(Math.floor(userExp / EXP_PER_LEVEL) + 1, 900001);

    user.rpg.level = userLevel;
    user.rpg.health = user.rpg.health || 100;
    user.rpg.maxHealth = 100 + (userLevel - 1) * 10;
    user.rpg.mana = user.rpg.mana || 100;
    user.rpg.maxMana = 100 + (userLevel - 1) * 5;
    user.rpg.stamina = user.rpg.stamina || 100;
    user.rpg.maxStamina = 100 + (userLevel - 1) * 5;

    const currentLevelExp = (userLevel - 1) * EXP_PER_LEVEL;
    const levelUpExp = userLevel * EXP_PER_LEVEL;
    const expInLevel = userExp - currentLevelExp;
    const expNeeded = levelUpExp - currentLevelExp;
    const role = getRole(userLevel);

    const isOwnerUser = config.isOwner ? config.isOwner(target) : false;
    const isPremiumUser = (config.isPremium ? config.isPremium(target) : false);
    const vipActive = isVipActive(user);

    const { label: statusLabel } = getUserStatusLabel({
      isOwner: isOwnerUser,
      isVip: vipActive,
      isPremium: isPremiumUser,
    });

    const energiDisplay = isOwnerUser || vipActive || isPremiumUser
      ? "Unlimited"
      : (user.energi === -1 ? "Unlimited" : (user.energi ?? DEFAULT_ENERGI));

    const savedName = user.name === "Unknown" ? "" : user.name;
    const nameText = savedName || (target === m.sender ? m.pushName : target.split("@")[0]) || "Unknown";

    const caption = [
      `👤 *${nameText}*`,
      `${statusLabel}, ${role}`,
      "",
      `Level: *${formatNumber(userLevel)}* (EXP ${formatNumber(expInLevel)}/${formatNumber(expNeeded)})`,
      `HP: *${formatNumber(user.rpg.health)}/${formatNumber(user.rpg.maxHealth)}*`,
      `Mana: *${formatNumber(user.rpg.mana)}/${formatNumber(user.rpg.maxMana)}*`,
      `Stamina: *${formatNumber(user.rpg.stamina)}/${formatNumber(user.rpg.maxStamina)}*`,
      "",
      `Koin: *${formatNumber(user.koin || 0)}*`,
      `Bank: *${formatNumber(user.rpg.bank || 0)}*`,
      `Energi: *${energiDisplay === "Unlimited" ? "Tanpa batas" : formatNumber(energiDisplay)}*`,
      ...(user.rpg.spouse ? [`Pasangan: @${user.rpg.spouse.split("@")[0]}`] : []),
    ].join("\n");
    const mentions = [target, ...(user.rpg.spouse ? [user.rpg.spouse] : [])];
    const ppUrl = await Promise.resolve().then(() => sock.profilePictureUrl(target, "image")).catch(() => null);
    const sent = ppUrl
      ? await sock.sendMessage(m.chat, { image: { url: ppUrl }, caption, mentions }, { quoted: m }).then(() => true, () => false)
      : false;
    if (!sent) await sock.sendMessage(m.chat, { text: caption, mentions }, { quoted: m });
    await m.react('✅');
  } catch (error) {
    console.error("[YUMPROFILE_ERROR]", error);
    await m.react('❌');
    m.reply(`❌ Gagal memuat profil.\n\n> ${error?.message || error}`);
  }
}

export { pluginConfig as config, handler };