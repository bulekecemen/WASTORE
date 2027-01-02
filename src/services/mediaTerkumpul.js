/** Ingat pesan media terakhir tiap orang, supaya beberapa foto atau berkas bisa diproses dengan satu perintah. */
import { userJidOf } from '../helpers.js';
import { userPart } from './groupStore.js';

const COLLECT_MS = 10 * 60_000;
const MAX_PEOPLE = 200;
export const userKey = (ctx) => `${ctx.jid}|${userPart(ctx.sender || userJidOf(ctx))}`;

/** Yang disimpan hanya pesannya; filenya baru diunduh saat diminta. */
export function createCollector(max) {
  const people = new Map();
  const fresh = (key) => (people.get(key) || []).filter((item) => Date.now() - item.at < COLLECT_MS);
  return {
    add(ctx, source) {
      const key = userKey(ctx);
      const recent = fresh(key);
      people.delete(key);
      people.set(key, [...recent, { source, at: Date.now() }].slice(-max));
      if (people.size > MAX_PEOPLE) people.delete(people.keys().next().value);
    },
    list: (ctx) => fresh(userKey(ctx)).map((item) => item.source),
    clear: (ctx) => people.delete(userKey(ctx))
  };
}
