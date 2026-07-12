#!/usr/bin/env node
/**
 * Seedance 星座动态素材生成（720p 竖屏 5s，lite 档）
 * 用法：在 qingyun 容器内跑（有 node + AI_GATEWAY_API_KEY + ark 网络通，本地 Mac 有 DNS 污染坑 #16）
 *   node scripts/gen-xz-motion.mjs /tmp/seedance [count]
 * 产物：/tmp/seedance/seedance-test-01.mp4 ...
 * 方舟 Seedance 为异步任务 API：create task → poll → 下载 video_url。
 * 参数经 prompt 尾部 `--ratio/--resolution/--duration` 传（Seedance 命令式参数，非顶层字段）。
 */
import fs from "node:fs";
import path from "node:path";

const API_KEY = process.env.AI_GATEWAY_API_KEY;
const BASE = process.env.AI_GATEWAY_BASE_URL ?? "https://ark.cn-beijing.volces.com/api/v3";
const MODEL = process.env.SEEDANCE_MODEL ?? "doubao-seedance-1-0-lite-t2v-250428";
if (!API_KEY) { console.error("缺 AI_GATEWAY_API_KEY"); process.exit(1); }

const outDir = process.argv[2] ?? "/tmp/seedance";
const count = Number(process.argv[3] ?? 10);
fs.mkdirSync(outDir, { recursive: true });

// 与现有 seedream 静图同风格（水墨 + 星空 + 金色星座线），动效克制、循环感强
const PROMPTS = [
  "中国水墨画风格的深蓝夜空，金色星座连线在星云间缓缓发光闪烁，墨色云雾缓慢流动，星光粒子飘落，镜头极缓慢上移，氛围空灵神秘",
  "水墨风格星空下的远山剪影，银河缓慢流转，金色光点如萤火般漂浮上升，淡墨云层从右向左缓慢飘过，镜头静止",
  "宣纸质感背景上晕开深蓝墨色星空，一组金色星座图案渐渐亮起又微微闪烁，细碎星尘缓慢旋转，镜头极缓慢推进",
  "水墨夜空中一轮朦胧明月，月光在墨色云海上流动，金色星轨缓慢划过天际，云雾聚散，整体静谧悠远",
  "深蓝星空水墨长卷，北斗七星金线依次点亮，流星拖着淡金色尾迹缓缓划过，墨色远山若隐若现，镜头缓慢右移",
  "水墨风格的星云漩涡缓慢旋转，蓝金二色交织，墨点如星辰明灭，一缕金色光带在画面中央缓慢波动，空灵大气",
  "夜空下水墨莲花池，星光倒映水面随涟漪轻轻晃动，金色光粒从水面缓缓升起飘向星空，镜头极缓慢下摇",
  "水墨古松枝头悬着满天繁星，金色星座连线在枝叶间隐现闪烁，薄雾缓慢流过，月色清冷，镜头静止微微呼吸感",
  "墨色天幕上金色罗盘星盘缓慢旋转，刻度与星点依次微光闪烁，周围星云缓慢流动，神秘庄重",
  "水墨风格山谷夜景，谷底云海翻涌流动，头顶银河横贯，金色流星雨稀疏飘落，镜头缓慢前推，意境辽远",
];

const headers = { "content-type": "application/json", authorization: `Bearer ${API_KEY}` };

async function createTask(prompt) {
  const r = await fetch(`${BASE}/contents/generations/tasks`, {
    method: "POST", headers,
    body: JSON.stringify({
      model: MODEL,
      content: [{ type: "text", text: `${prompt} --ratio 9:16 --resolution 720p --duration 5 --watermark false` }],
    }),
  });
  const d = await r.json();
  if (!r.ok || !d.id) throw new Error(`create ${r.status}: ${JSON.stringify(d).slice(0, 300)}`);
  return d.id;
}

async function pollTask(id) {
  for (let i = 0; i < 120; i++) {
    await new Promise((res) => setTimeout(res, 5000));
    const r = await fetch(`${BASE}/contents/generations/tasks/${id}`, { headers });
    const d = await r.json();
    if (d.status === "succeeded") return d.content?.video_url;
    if (d.status === "failed" || d.status === "cancelled") throw new Error(`task ${id} ${d.status}: ${JSON.stringify(d.error ?? {}).slice(0, 200)}`);
  }
  throw new Error(`task ${id} 超时`);
}

let ok = 0;
for (let i = 0; i < count; i++) {
  const n = String(i + 1).padStart(2, "0");
  const dest = path.join(outDir, `seedance-test-${n}.mp4`);
  try {
    const id = await createTask(PROMPTS[i % PROMPTS.length]);
    console.log(`[${n}] task=${id}`);
    const url = await pollTask(id);
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    fs.writeFileSync(dest, buf);
    ok++;
    console.log(`[${n}] ok ${buf.length} bytes`);
  } catch (e) {
    console.error(`[${n}] FAILED: ${e.message}`);
  }
}
console.log(`done: ${ok}/${count}`);
process.exit(ok > 0 ? 0 : 1);
