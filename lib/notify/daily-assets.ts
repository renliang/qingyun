import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { getDayPillar } from "@/lib/bazi/today";
import { assetToken } from "@/lib/mp/asset-token";
import { sendMarkdown } from "./dingtalk";

/**
 * 日运素材钉钉消息（spec daily-video-p2 §4.5b）
 *
 * 绝对 URL 一律 PUBLIC_BASE_URL 拼（CLAUDE.md 坑 #14，反代后请求推导不可达）。
 * notifyDailyAssets 吞一切错误：推送是视频线的下游附属，失败只记日志。
 */

interface AssetRow {
  date: string;
  ganzhi: string;
  degraded: boolean;
  video_path: string;
  card_image_path: string;
  xhs_image_path: string;
}

/** 组装钉钉 markdown（纯函数）。内部调 assetToken：SESSION_SECRET 缺失会 throw，IO 调用方需兜底。 */
export function buildDailyAssetsMarkdown(row: AssetRow): { title: string; text: string } {
  const base = process.env.PUBLIC_BASE_URL ?? "https://www.wenshanai.com";
  const t = assetToken(row.date);
  const asset = (v: "card" | "xhs" | "video") => `${base}/api/mp-assets/${row.date}?v=${v}&token=${t}`;

  const lines = [
    `### 问山日运素材 ${row.date}`,
    `**${row.ganzhi}日** · 文章 ✓${row.degraded ? "（⚠️ AI 降级，建议后台重生成）" : ""} · 视频 ${row.video_path ? "✓" : "✗ 未生成，可去后台重试"}`,
  ];
  if (row.card_image_path) lines.push(`![卡片](${asset("card")})`);
  // 下载类链接带 &dl=1：强制浏览器下载而非 inline 打开（route Content-Disposition: attachment）
  if (row.video_path) lines.push(`- [下载视频 mp4](${asset("video")}&dl=1)`);
  if (row.xhs_image_path) lines.push(`- [下载小红书竖图](${asset("xhs")}&dl=1)`);

  return { title: `问山日运素材 ${row.date}`, text: lines.join("\n\n") };
}

/** 读库组消息并推送；行缺失/任何错误吞掉只记日志 */
export async function notifyDailyAssets(date: string): Promise<void> {
  try {
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (!row) {
      const ok = await sendMarkdown(`问山日运素材 ${date}`, `### 问山日运素材 ${date}\n\n⚠️ 今日文章未生成，请到后台排查。`);
      if (!ok) console.error(`[notify] 日运素材推送未成功 date=${date}（webhook 未配或接口失败）`);
      return;
    }
    const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
    const msg = buildDailyAssetsMarkdown({
      date, ganzhi: `${day.gan}${day.zhi}`, degraded: row.degraded,
      video_path: row.video_path, card_image_path: row.card_image_path, xhs_image_path: row.xhs_image_path,
    });
    const ok = await sendMarkdown(msg.title, msg.text);
    if (!ok) console.error(`[notify] 日运素材推送未成功 date=${date}（webhook 未配或接口失败）`);
  } catch (e) {
    console.error(`[notify] 日运素材推送异常 date=${date}`, e);
  }
}
