/**
 * 口播稿分句（原生视频管线，2026-07-13 去 MPT 化）
 *
 * 语义移植 MPT utils.split_string_by_punctuations（ops/mpt-patches/voice.py
 * 的 volcano 逐句合成依赖同一断句）：按中英文标点/换行切句、丢空段。
 * 分句同时是 TTS 合成单元和字幕行单元——两者必须用同一份切分，
 * 字幕偏移才能与逐句 PCM 时长精确对齐（零漂移的前提）。
 * 小数点保护：数字间的 "." 不切（如 "指数 98.5"）。
 */

const PUNCTUATIONS = new Set([
  "?", ",", ".", ";", ":", "!", "…",
  "？", "，", "。", "、", "；", "：", "！",
  "\n",
]);

export function splitSentences(text: string): string[] {
  const result: string[] = [];
  let buf = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (PUNCTUATIONS.has(ch)) {
      const prev = text[i - 1] ?? "";
      const next = text[i + 1] ?? "";
      if (ch === "." && /\d/.test(prev) && /\d/.test(next)) {
        buf += ch; // 小数点不是句读
        continue;
      }
      result.push(buf);
      buf = "";
    } else {
      buf += ch;
    }
  }
  result.push(buf);
  return result.map((s) => s.trim()).filter(Boolean);
}
