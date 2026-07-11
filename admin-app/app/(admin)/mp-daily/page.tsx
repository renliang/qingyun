import { getDb } from "@/lib/db";
import {
  beijingToday,
  getPublishes,
  getRecentArticles,
  getXzRow,
  type ArticleRow,
  type PublishRow,
  type XzRow,
} from "@/lib/queries";
import { assetToken } from "@/lib/asset-token";
import { CopyArticleButton } from "./_components/CopyArticleButton";
import { CopyTextButton } from "./_components/CopyTextButton";
import { RegenerateButton } from "./_components/RegenerateButton";
import { VideoRegenerateButton } from "./_components/VideoRegenerateButton";
import { PublishRetryButton } from "./_components/PublishRetryButton";
import { XzRegenerateButton } from "./_components/XzRegenerateButton";
import { XzPublishRetryButton } from "./_components/XzPublishRetryButton";
import { ReplyWorkshop } from "./_components/ReplyWorkshop";

export const dynamic = "force-dynamic";

const PLATFORM_NAMES: Record<string, string> = {
  tencent: "视频号",
  xiaohongshu: "小红书",
  xiaohongshu_note: "小红书图文",
  douyin: "抖音",
  kuaishou: "快手",
};

const STATUS_ICONS: Record<string, string> = { ok: "✓", failed: "✗" };

/** 公众号日运交付页（迁移自主应用 app/admin/mp-daily，spec admin-app §5.2） */
export default function MpDailyPage() {
  let rows: ArticleRow[] = [];
  let publishes: PublishRow[] = [];
  let dbError = false;
  try {
    const db = getDb();
    rows = getRecentArticles(db, 7);
    if (rows[0]) publishes = getPublishes(db, rows[0].date);
  } catch (e) {
    console.error("[admin-mp-daily] 数据读取失败", e);
    dbError = true;
  }
  const today = rows[0];
  const todayDate = beijingToday();
  const tomorrowDate = beijingToday(new Date(Date.now() + 86_400_000));

  // 星座榜当行（明日优先，无则今日）。独立 try/catch：主应用未迁 xz_daily 表时
  // 这里 SELECT 会 throw，不该拖垮整页（mp_articles 部分仍要能用）。
  let xz: XzRow | undefined;
  try {
    xz = getXzRow(getDb(), todayDate, tomorrowDate);
  } catch (e) {
    console.error("[admin-mp-daily] xz_daily 读取失败（表未迁移？）", e);
  }
  let xzTop3 = "";
  if (xz) {
    try {
      xzTop3 = (JSON.parse(xz.top3) as string[]).join("、");
    } catch {
      xzTop3 = xz.top3; // 解析失败原样展示，别让坏数据崩页面
    }
  }

  // 素材直连主应用公开路由（浏览器可达地址，非容器互联名）
  const publicBase = process.env.PUBLIC_BASE_URL ?? "https://www.wenshanai.com";
  let videoUrl = "";
  if (today?.video_path) {
    try {
      videoUrl = `${publicBase}/api/mp-assets/${today.date}?v=video&token=${assetToken(today.date)}`;
    } catch (e) {
      console.error("[admin-mp-daily] 素材 token 签发失败", e);
    }
  }

  if (dbError) {
    return (
      <main>
        <h1 style={{ fontSize: 20 }}>公众号 · 每日文章</h1>
        <p style={{ color: "#c0392b" }}>数据读取失败：检查 DB_PATH 与主应用数据卷挂载。</p>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 720 }}>
      <h1 style={{ fontSize: 20, margin: "8px 0 4px" }}>公众号 · 每日文章</h1>
      <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18, margin: "4px 0 16px" }}>
        <li>点「复制全文」→ 公众号后台新建图文 → 粘贴</li>
        <li>下载卡片图，编辑器里上传为首图/封面</li>
        <li>「阅读原文」填 https://www.wenshanai.com?src=mp → 群发</li>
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
              <img src={`/api/mp-daily/card/${today.date}`} alt="日运卡片" style={{ maxWidth: "100%" }} />
              <a href={`/api/mp-daily/card/${today.date}`} download={`${today.date}.png`}>
                下载卡片图
              </a>
            </p>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>卡片图生成失败，可点重新生成重试。</p>
          )}
          <div
            style={{ border: "1px solid #eee", borderRadius: 8, padding: 8, background: "#fff" }}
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
              <img src={`/api/mp-daily/card/${today.date}?v=xhs`} alt="小红书竖图" style={{ maxWidth: 320 }} />
              <a href={`/api/mp-daily/card/${today.date}?v=xhs`} download={`${today.date}-xhs.png`}>下载竖图</a>
            </p>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>竖图生成失败，可点重新生成重试。</p>
          )}
          {today.xhs_image_count >= 3 ? (
            <p style={{ fontSize: 13 }}>
              三图集：
              <a href={`/api/mp-daily/card/${today.date}?v=xhs`} target="_blank">封面</a>｜
              <a href={`/api/mp-daily/card/${today.date}?v=xhs2`} target="_blank">详情</a>｜
              <a href={`/api/mp-daily/card/${today.date}?v=xhs3`} target="_blank">尾图</a>
            </p>
          ) : null}
          <pre style={{ whiteSpace: "pre-wrap", border: "1px solid #eee", borderRadius: 8, padding: 8, fontSize: 13, background: "#fff" }}>{today.xhs_text}</pre>
        </section>
      ) : null}

      {today?.xhs_interactive_text ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>小红书 · 今日互动帖（手动发布）</h2>
          <pre style={{ whiteSpace: "pre-wrap", background: "#f7f4ee", padding: 8 }}>
            {today.xhs_interactive_text}
          </pre>
          <CopyTextButton text={today.xhs_interactive_text} />
          {/* 封面图可能生成失败：404 时浏览器裂图即提示，文案仍可无图手发 */}
          <p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/mp-daily/card/${today.date}?v=interactive`} alt="互动帖封面" width={200} />
          </p>
        </section>
      ) : null}
      <ReplyWorkshop />

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 15 }}>日运视频</h2>
        {videoUrl && today ? (
          <div>
            <video controls preload="metadata" src={videoUrl} style={{ maxWidth: 320, display: "block", marginBottom: 8 }} />
            <a href={videoUrl} download={`${today.date}.mp4`} style={{ marginRight: 12 }}>
              下载视频
            </a>
            <VideoRegenerateButton date={today.date} />
          </div>
        ) : today?.video_path ? (
          <p style={{ color: "#c0392b", fontSize: 13 }}>
            素材 token 签发失败（SESSION_SECRET 未配置）。<VideoRegenerateButton date={today.date} />
          </p>
        ) : (
          <p style={{ color: "#8a7a9a", fontSize: 13 }}>
            今日视频未生成。<VideoRegenerateButton date={today?.date} />
          </p>
        )}
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 15 }}>分发</h2>
        {publishes.length ? (
          <ul style={{ fontSize: 13, paddingLeft: 18, listStyle: "none", margin: "4px 0 8px" }}>
            {publishes.map((p) => (
              <li key={p.platform}>
                {STATUS_ICONS[p.status] ?? "–"} {PLATFORM_NAMES[p.platform] ?? p.platform}
                {p.detail ? `：${p.detail}` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p style={{ color: "#8a7a9a", fontSize: 13 }}>今日未分发</p>
        )}
        <PublishRetryButton date={today?.date} />
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 15 }}>星座榜</h2>
        {xz ? (
          <div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
              <strong>{xz.date}</strong>
              {xz.date === tomorrowDate ? (
                <span style={{ fontSize: 12, color: "#8a7a9a" }}>（明日榜）</span>
              ) : (
                <span style={{ background: "#fef3cd", padding: "2px 8px", borderRadius: 4, fontSize: 12 }}>
                  明日（{tomorrowDate}）榜尚未生成，展示的是 {xz.date} 的榜
                </span>
              )}
              {xz.degraded ? (
                <span style={{ background: "#fef3cd", padding: "2px 8px", borderRadius: 4, fontSize: 12 }}>
                  口播稿降级为兜底文案，建议重新生成
                </span>
              ) : null}
            </div>
            <p style={{ fontSize: 13, margin: "4px 0" }}>TOP3：{xzTop3 || "–"}</p>
            <p style={{ fontSize: 13, margin: "4px 0", color: xz.video_path ? undefined : "#8a7a9a" }}>
              视频：{xz.video_path || "未生成"}
            </p>
            {xz.script ? (
              <pre style={{ whiteSpace: "pre-wrap", border: "1px solid #eee", borderRadius: 8, padding: 8, fontSize: 13, background: "#fff" }}>{xz.script}</pre>
            ) : null}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <XzRegenerateButton />
              <XzPublishRetryButton date={xz.date} />
            </div>
          </div>
        ) : (
          <div>
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>星座榜尚未生成（今日/明日均无记录）。</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <XzRegenerateButton />
              <XzPublishRetryButton />
            </div>
          </div>
        )}
      </section>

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
