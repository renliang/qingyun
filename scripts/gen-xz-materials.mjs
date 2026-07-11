// 星座素材一次性生成（计划 Task 7 / spec 2026-07-11-xz-daily §4）
// 用法（服务器 ~/occult 下）：AI_GATEWAY_API_KEY=xxx node scripts/gen-xz-materials.mjs [outDir]
// 12 星座主题图 + 8 张通用星空氛围图 = 20 张，落 outDir（默认 /tmp/xz-materials）
import fs from "node:fs";

const KEY = process.env.AI_GATEWAY_API_KEY;
if (!KEY) { console.error("缺 AI_GATEWAY_API_KEY"); process.exit(1); }
const MODEL = "doubao-seedream-4-0-250828"; // 2026-07-12 服务器实测可用
const OUT = process.argv[2] ?? "/tmp/xz-materials";

const SIGNS = ["白羊座","金牛座","双子座","巨蟹座","狮子座","处女座","天秤座","天蝎座","射手座","摩羯座","水瓶座","双鱼座"];
const STYLE = "深蓝夜空背景，金色星座连线与星点，中国水墨笔触晕染，神秘而温暖的氛围，画面简洁大气，无任何文字";
const AMBIENT = ["璀璨银河横贯夜空", "旋转的星云与薄雾", "一颗流星划过山峦上空", "新月与繁星相伴", "星光倒映在平静湖面", "云海之上的满天星斗", "远山剪影与北斗七星", "萤火般的星屑飘落竹林"];
const prompts = [
  ...SIGNS.map((s) => `${s}主题插画：${s}的象征形象与其星座连线图案融合，${STYLE}`),
  ...AMBIENT.map((a) => `星空氛围插画：${a}，${STYLE}`),
];

fs.mkdirSync(OUT, { recursive: true });
let fail = 0;
for (let i = 0; i < prompts.length; i++) {
  const name = `xingzuo-${String(i + 1).padStart(2, "0")}.jpg`;
  try {
    const r = await fetch("https://ark.cn-beijing.volces.com/api/v3/images/generations", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ model: MODEL, prompt: prompts[i], size: "1024x1024", response_format: "url", watermark: false }),
    });
    const j = await r.json();
    const url = j.data?.[0]?.url;
    if (!url) throw new Error(JSON.stringify(j).slice(0, 200));
    const img = Buffer.from(await (await fetch(url)).arrayBuffer());
    fs.writeFileSync(`${OUT}/${name}`, img);
    console.log("ok", name, img.length);
  } catch (e) {
    fail++;
    console.error("fail", name, String(e).slice(0, 200));
  }
}
console.log(`done: ${prompts.length - fail}/${prompts.length} ok`);
