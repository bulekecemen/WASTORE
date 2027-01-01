import config from "../../../../config.js";
import { getDatabase } from "../../compat/lib/database.js";

const pluginConfig = {
  name: "fixstats",
  alias: ["fixrpg"],
  category: "owner",
  description: "Fix RPG stats semua user",
  usage: ".fixstats",
  example: ".fixstats",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 0,
  energi: 0,
  isEnabled: true,
};

const EXP_PER_LEVEL = 10000;
const MAX_LEVEL = 10000;

const OWNER_EXP = 9000000000;
const OWNER_KOIN = 7264700;

async function handler(m) {
  const db = getDatabase();
  const users = db.db.data.users;

  // Nomor owner dari config (OWNER_NUMBERS). Nilai yang sudah lebih besar tidak diturunkan.
  const owners = (config.owner.numbers || []).filter((number) => users[number]);
  for (const number of owners) {
    users[number].exp = Math.max(Number(users[number].exp) || 0, OWNER_EXP);
    users[number].koin = Math.max(Number(users[number].koin) || 0, OWNER_KOIN);
  }

  let count = 0;
  for (const key of Object.keys(users)) {
    const user = users[key];
    if (!user.rpg) user.rpg = {};
    const exp = user.exp || 0;
    const level = Math.min(Math.floor(exp / EXP_PER_LEVEL) + 1, MAX_LEVEL);
    const maxHealth  = 100 + (level - 1) * 10;
    const maxMana    = 100 + (level - 1) * 5;
    const maxStamina = 100 + (level - 1) * 5;
    user.rpg.level      = level;
    user.rpg.maxHealth  = maxHealth;
    user.rpg.maxMana    = maxMana;
    user.rpg.maxStamina = maxStamina;
    user.rpg.health     = maxHealth;
    user.rpg.mana       = maxMana;
    user.rpg.stamina    = maxStamina;
    count++;
  }

  await db.save();
  const info = owners.map(
    (number) => `Owner ${number}: exp ${users[number].exp.toLocaleString("id-ID")}, koin ${users[number].koin.toLocaleString("id-ID")}`
  );
  await m.reply([`✅ Selesai! ${count} user diperbaiki.`, ...info].join("\n"));
}

export { pluginConfig as config, handler };