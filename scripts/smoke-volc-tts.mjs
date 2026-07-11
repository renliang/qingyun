// 豆包大模型 TTS 冒烟（spec 2026-07-11-xz-daily §3 / 计划 Task 5）
// 用法：VOLC_TTS_APPID=xxx VOLC_TTS_TOKEN=xxx node scripts/smoke-volc-tts.mjs
// 验证三件事：鉴权是否可用、zh_male_wennuanahu_uranus_bigtts 音色是否开通、是否返回时间戳
import { randomUUID } from "node:crypto";
import fs from "node:fs";

const appid = process.env.VOLC_TTS_APPID ?? "";
const token = process.env.VOLC_TTS_TOKEN ?? "";
if (!token) {
  console.error("缺 VOLC_TTS_TOKEN");
  process.exit(1);
}

const body = {
  app: { appid, token, cluster: "volcano_tts" },
  user: { uid: "wenshan-smoke" },
  audio: { voice_type: "zh_male_wennuanahu_uranus_bigtts", encoding: "mp3", speed_ratio: 1.0 },
  request: {
    reqid: randomUUID(),
    text: "明天谁最旺，星座榜马上揭晓。",
    text_type: "plain",
    operation: "query",
    with_timestamp: 1,
  },
};

const r = await fetch("https://openspeech.bytedance.com/api/v1/tts", {
  method: "POST",
  headers: { "content-type": "application/json", Authorization: `Bearer;${token}` },
  body: JSON.stringify(body),
});
const j = await r.json().catch(() => ({}));
console.log("http:", r.status, "| code:", j.code, "| message:", j.message ?? j.Message ?? "");
if (j.data) {
  const buf = Buffer.from(j.data, "base64");
  fs.writeFileSync("/tmp/volc-smoke.mp3", buf);
  console.log("audio bytes:", buf.length, "→ /tmp/volc-smoke.mp3");
  console.log("addition(时间戳载荷前 300 字):", JSON.stringify(j.addition ?? {}).slice(0, 300));
} else {
  console.log("无音频返回，完整响应前 500 字:", JSON.stringify(j).slice(0, 500));
}
