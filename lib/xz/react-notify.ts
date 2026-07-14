import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzReactDaily } from "@/lib/db/schema";
import { assetToken } from "@/lib/mp/asset-token";
import { sendMarkdown } from "@/lib/notify/dingtalk";

/**
 * 星座反应梗素材钉钉消息（星座第二条视频线，2026-07-14）
 *
 * 骨架照抄 lib/xz/notify.ts（各线复制实现、独立演化，勿抽公共模块）。
 * 绝对 URL 一律 PUBLIC_BASE_URL 拼（CLAUDE.md 坑 #14）；notifyReactAssets 吞一切错误。
 */

interface XzReactAssetRow {
  date: string;
  /** 当天选中的生活场景（xz_react_daily.topic 列） */
  topic: string;
  degraded: boolean;
  video_path: string;
}

/**
 * 组装钉钉 markdown（纯函数）。内部调 assetToken：SESSION_SECRET 缺失会 throw——
 * IO 调用方（notifyReactAssets）统一兜底。封面卡在生成编排里必产出，故无条件嵌图。
 */
export function buildReactAssetsMarkdown(row: XzReactAssetRow): { title: string; text: string } {
  const base = process.env.PUBLIC_BASE_URL ?? "https://www.wenshanai.com";
  const t = assetToken(row.date);
  const asset = (v: "xreact-cover" | "xreact-video") => `${base}/api/mp-assets/${row.date}?v=${v}&token=${t}`;

  const lines = [
    `### 问山星座反应梗素材 ${row.date}`,
    `**主题：十二星座遇到「${row.topic}」**${row.degraded ? "（⚠️ AI 降级，建议后台重生成）" : ""} · 视频 ${row.video_path ? "✓" : "✗ 未生成，可去后台重试"}`,
    `![反应梗封面](${asset("xreact-cover")})`,
  ];
  // 下载类链接带 &dl=1：强制浏览器下载而非 inline 播放（route Content-Disposition: attachment）
  if (row.video_path) lines.push(`- [下载视频 mp4](${asset("xreact-video")}&dl=1)`);

  return { title: `问山星座反应梗素材 ${row.date}`, text: lines.join("\n\n") };
}

/** 读库组消息并推送；行缺失/任何错误吞掉只记日志（供 generateReactVideo 收尾注入） */
export async function notifyReactAssets(date: string): Promise<void> {
  try {
    const [row] = getDb().select().from(xzReactDaily).where(eq(xzReactDaily.date, date)).limit(1).all();
    if (!row) {
      const ok = await sendMarkdown(`问山星座反应梗素材 ${date}`, `### 问山星座反应梗素材 ${date}\n\n⚠️ 今日反应梗未生成，请到后台排查。`);
      if (!ok) console.error(`[xz-react-notify] 反应梗素材推送未成功 date=${date}（webhook 未配或接口失败）`);
      return;
    }
    const msg = buildReactAssetsMarkdown({
      date, topic: row.topic, degraded: row.degraded, video_path: row.video_path,
    });
    const ok = await sendMarkdown(msg.title, msg.text);
    if (!ok) console.error(`[xz-react-notify] 反应梗素材推送未成功 date=${date}（webhook 未配或接口失败）`);
  } catch (e) {
    console.error(`[xz-react-notify] 反应梗素材推送异常 date=${date}`, e);
  }
}
