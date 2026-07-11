import "server-only";

/** 明日星座运势榜确定性参数（spec 2026-07-11-xz-daily §2.1）。无外部数据源，date 种子可复现。 */

export const SIGNS = ["白羊座","金牛座","双子座","巨蟹座","狮子座","处女座","天秤座","天蝎座","射手座","摩羯座","水瓶座","双鱼座"] as const;
export type Sign = (typeof SIGNS)[number];

/** 幸运色拷贝自 lib/fortune/attributes.ts 的五行色板（那边未导出；如调色两边要同步），按 PRNG 取 */
const COLORS = [
  { name: "象牙白", hex: "#E8D4E8" }, { name: "新柳绿", hex: "#BFD9C2" },
  { name: "雾烟蓝", hex: "#A4B8E8" }, { name: "胭脂粉", hex: "#F0B8C8" }, { name: "杏沙黄", hex: "#E8C9A4" },
] as const;

export interface XzSignDay {
  sign: Sign; rank: number; index: number;
  color: { name: string; hex: string }; number: number;
}
export interface XzBoard { date: string; top3: Sign[]; signs: XzSignDay[] }

/** FNV-1a → mulberry32：字符串种子伪随机（仓库无现成 util，自包含） */
function prng(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function epochDay(date: string): number {
  // T12:00:00+08:00 正午北京锚点是刻意选择：避免时区/夏令时导致日序漂移，勿"简化"成裸日期
  return Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
}

export function xzDailyBoard(date: string): XzBoard {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`invalid date: ${date}`);
  const d = epochDay(date);
  if (!Number.isFinite(d)) throw new Error(`invalid date: ${date}`);
  const windowIdx = [0, 1, 2].map((k) => (d * 3 + k) % 12);
  const inWindow = new Set(windowIdx);
  const rand = prng(`xz:${date}`);
  const scored = SIGNS.map((sign, i) => ({ sign, i, score: rand() }));
  const top = scored.filter((s) => inWindow.has(s.i)).sort((a, b) => b.score - a.score);
  const rest = scored.filter((s) => !inWindow.has(s.i)).sort((a, b) => b.score - a.score);
  const ordered = [...top, ...rest];
  const signs: XzSignDay[] = ordered.map((s, pos) => {
    const r = prng(`xz:${date}:${s.sign}`);
    return {
      sign: s.sign, rank: pos + 1,
      // TOP3: 99/94/90 起底减扰动；4-12 名 89→60 线性递减，保证严格降序
      index: pos < 3 ? 99 - pos * 4 - Math.floor(r() * 2) : 89 - (pos - 3) * 3 - Math.floor(r() * 2),
      color: COLORS[Math.floor(r() * COLORS.length)],
      number: Math.floor(r() * 9) + 1,
    };
  });
  return { date, top3: signs.slice(0, 3).map((s) => s.sign), signs };
}
