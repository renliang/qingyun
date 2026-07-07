import { desc } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { getDayPillar } from "@/lib/bazi/today";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { assetToken } from "@/lib/mp/asset-token";
import { CopyArticleButton } from "./_components/CopyArticleButton";
import { CopyTextButton } from "./_components/CopyTextButton";
import { RegenerateButton } from "./_components/RegenerateButton";
import { VideoRegenerateButton } from "./_components/VideoRegenerateButton";

export const dynamic = "force-dynamic";

/**
 * 公众号日运文章交付页（spec mp-daily §4）
 * 权限：登录 + ADMIN_PHONES 白名单；非白名单 notFound() 掩护。
 */
export default async function MpDailyPage() {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/");
  if (!isAdminUser(userId)) notFound();

  const rows = getDb()
    .select()
    .from(mpArticles)
    .orderBy(desc(mpArticles.date))
    .limit(7)
    .all();
  const today = rows[0];
  // 服务端判定"今天"（UTC+8），跨日边界（cron 前窗口）rows[0] 还是昨天时给补生成入口
  const todayDate = getDayPillar().date;

  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: 16 }}>
      <h1 style={{ fontSize: 20, margin: "8px 0 4px" }}>公众号 · 每日文章</h1>
      <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18, margin: "4px 0 16px" }}>
        <li>点「复制全文」→ 公众号后台新建图文 → 粘贴</li>
        <li>下载卡片图，编辑器里上传为首图/封面</li>
        <li>「阅读原文」填 http://140.143.168.131:3100?src=mp → 群发</li>
      </ol>

      {today && today.date !== todayDate ? (
        <p style={{ background: "#fef3cd", borderRadius: 4, padding: "6px 10px", fontSize: 13 }}>
          今日（{todayDate}）文章尚未生成，下方展示的是 {today.date} 的文章。
          <RegenerateButton label="生成今日文章" />
        </p>
      ) : null}

      {!today ? (
        <p>
          今日文章尚未生成。<RegenerateButton />
        </p>
      ) : (
        <section>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <strong>{today.date}</strong>
            {today.degraded ? (
              <span style={{ background: "#fef3cd", padding: "2px 8px", borderRadius: 4, fontSize: 12 }}>
                AI 解读降级为兜底文案，建议重新生成
              </span>
            ) : null}
            <CopyArticleButton html={today.content_html} />
            <RegenerateButton date={today.date} />
          </div>
          {today.card_image_path ? (
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/admin/mp-daily/card/${today.date}`}
                alt="日运卡片"
                style={{ maxWidth: "100%" }}
              />
              <a href={`/api/admin/mp-daily/card/${today.date}`} download={`${today.date}.png`}>
                下载卡片图
              </a>
            </p>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>卡片图生成失败，可点重新生成重试。</p>
          )}
          <div
            style={{ border: "1px solid #eee", borderRadius: 8, padding: 8 }}
            dangerouslySetInnerHTML={{ __html: today.content_html }}
          />
        </section>
      )}

      {today?.xhs_text ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>小红书素材</h2>
          <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18 }}>
            <li>复制文案 → 小红书发图文笔记粘贴（首行是标题）</li>
            <li>下载竖图作为笔记首图</li>
          </ol>
          <CopyTextButton text={today.xhs_text} />
          {today.xhs_image_path ? (
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/admin/mp-daily/card/${today.date}?v=xhs`} alt="小红书竖图" style={{ maxWidth: 320 }} />
              <a href={`/api/admin/mp-daily/card/${today.date}?v=xhs`} download={`${today.date}-xhs.png`}>下载竖图</a>
            </p>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>竖图生成失败，可点重新生成重试。</p>
          )}
          <pre style={{ whiteSpace: "pre-wrap", border: "1px solid #eee", borderRadius: 8, padding: 8, fontSize: 13 }}>{today.xhs_text}</pre>
        </section>
      ) : null}

      {today ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>日运视频</h2>
          {today.video_path ? (
            <>
              <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18 }}>
                <li>下载视频 → 视频号 / 抖音 / 小红书创作者后台上传（自动发布 P3 接入）</li>
                <li>钉钉群每天 8 点半后也会收到本条素材直链</li>
              </ol>
              {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 字幕已烧录进画面 */}
              <video
                controls
                preload="metadata"
                src={`/api/mp-assets/${today.date}?v=video&token=${assetToken(today.date)}`}
                style={{ maxWidth: 320 }}
              />
              <p>
                <a
                  href={`/api/mp-assets/${today.date}?v=video&token=${assetToken(today.date)}`}
                  download={`${today.date}.mp4`}
                >
                  下载视频
                </a>
                <VideoRegenerateButton date={today.date} />
              </p>
            </>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>
              今日视频未生成。<VideoRegenerateButton date={today.date} />
            </p>
          )}
        </section>
      ) : null}

      {rows.length > 1 ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>最近 7 天</h2>
          <ul>
            {rows.slice(1).map((r) => (
              <li key={r.date}>
                {r.date}
                {r.degraded ? " ⚠️" : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
