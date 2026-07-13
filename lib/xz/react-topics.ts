import "server-only";

/** 星座反应梗选题池（星座第二条视频线，2026-07-14）。生活场景，date 种子确定性轮转。
 * 合规口径：不涉婚恋吉凶/迷信/敏感，纯生活共鸣梗。运营用完补池即可。 */

export const REACT_TOPICS = [
  "加班到晚上十点", "闹钟响了第三遍还是起不来", "抢演唱会门票没抢到", "点的外卖忘了送餐具",
  "群里发红包手慢了", "周一早上睁开眼", "发工资当天", "健身卡办了没去过几次",
  "双十一凑满减", "朋友说改天请你吃饭", "微信步数被人超过", "奶茶刚买就洒了",
  "快递迟迟不更新物流", "开会突然被点名", "Wi-Fi 突然断了", "减肥的第一天",
  "看上的东西刚好涨价", "被安排去相亲", "家庭群里的养生文章", "堵车还赶时间",
  "手机电量只剩百分之一", "周五下班前领导发消息", "试衣间的灯光", "拍照被说不上镜",
  "出门才发现忘带钥匙", "下雨没带伞", "电影被剧透", "网购到手和图片不一样",
  "早八的闹钟", "刚洗完车就下雨", "答应早睡结果刷到两点", "同事的电脑比你快",
  "外卖超时了五分钟", "抢到了心仪的座位",
] as const;

/** FNV-1a → mulberry32（拷贝自 attributes.ts；那边未导出，沿「各文件复制实现」约定） */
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

export function pickReactTopic(date: string): { topic: string; index: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`invalid date: ${date}`);
  // T12:00:00+08:00 正午北京锚点同 attributes.ts（防时区日序漂移），此处仅校验日历合法
  if (!Number.isFinite(Date.parse(`${date}T12:00:00+08:00`))) throw new Error(`invalid date: ${date}`);
  const index = Math.floor(prng(`xzreact:${date}`)() * REACT_TOPICS.length);
  return { topic: REACT_TOPICS[index], index };
}
