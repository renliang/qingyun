import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzDaily } from "@/lib/db/schema";
import { assetToken } from "@/lib/mp/asset-token";
import { sendMarkdown } from "@/lib/notify/dingtalk";

/**
 * 星座榜素材钉钉消息（spec 2026-07-11-xz-daily §6）
 *
 * 骨架照抄 lib/notify/daily-assets.ts（各线复制实现、独立演化，勿抽公共模块）。
 * 绝对 URL 一律 PUBLIC_BASE_URL 拼（CLAUDE.md 坑 #14，反代后请求推导不可达）。
 * notifyXzAssets 吞一切错误：推送是视频线的下游附属，失败只记日志。
 */

interface XzAssetRow {
  date: string;
  /** TOP3 星座名 JSON array 原文（xz_daily.top3 列） */
  top3: string;
  degraded: boolean;
  video_path: string;
}

/**
 * 组装钉钉 markdown（纯函数）。内部调 assetToken：SESSION_SECRET 缺失会 throw；
 * top3 JSON 解析失败同样 throw——IO 调用方（notifyXzAssets）统一兜底。
 * 封面卡在生成编排里必产出（data/mp/{date}-xz.png），无独立列，故无条件嵌图。
 */
export function buildXzAssetsMarkdown(row: XzAssetRow): { title: string; text: string } {
  const base = process.env.PUBLIC_BASE_URL ?? "https://www.wenshanai.com";
  const t = assetToken(row.date);
  const asset = (v: "xz-cover" | "xz-video") => `${base}/api/mp-assets/${row.date}?v=${v}&token=${t}`;
  const top3 = (JSON.parse(row.top3) as string[]).join(" · ");

  const lines = [
    `### 问山星座榜素材 ${row.date}`,
    `**TOP3：${top3}**${row.degraded ? "（⚠️ AI 降级，建议后台重生成）" : ""} · 视频 ${row.video_path ? "✓" : "✗ 未生成，可去后台重试"}`,
    `![星座榜封面](${asset("xz-cover")})`,
  ];
  // 下载类链接带 &dl=1：强制浏览器下载而非 inline 播放（route Content-Disposition: attachment）
  if (row.video_path) lines.push(`- [下载视频 mp4](${asset("xz-video")}&dl=1)`);

  return { title: `问山星座榜素材 ${row.date}`, text: lines.join("\n\n") };
}

/** 读库组消息并推送；行缺失/任何错误吞掉只记日志（供 generateXzVideo 收尾注入） */
export async function notifyXzAssets(date: string): Promise<void> {
  try {
    const [row] = getDb().select().from(xzDaily).where(eq(xzDaily.date, date)).limit(1).all();
    if (!row) {
      const ok = await sendMarkdown(`问山星座榜素材 ${date}`, `### 问山星座榜素材 ${date}\n\n⚠️ 今日榜单未生成，请到后台排查。`);
      if (!ok) console.error(`[xz-notify] 星座榜素材推送未成功 date=${date}（webhook 未配或接口失败）`);
      return;
    }
    const msg = buildXzAssetsMarkdown({
      date, top3: row.top3, degraded: row.degraded, video_path: row.video_path,
    });
    const ok = await sendMarkdown(msg.title, msg.text);
    if (!ok) console.error(`[xz-notify] 星座榜素材推送未成功 date=${date}（webhook 未配或接口失败）`);
  } catch (e) {
    console.error(`[xz-notify] 星座榜素材推送异常 date=${date}`, e);
  }
}
