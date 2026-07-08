import { getDb } from "@/lib/db";
import { beijingToday, getRecentArticles, type ArticleRow } from "@/lib/queries";
import { CopyArticleButton } from "./_components/CopyArticleButton";
import { CopyTextButton } from "./_components/CopyTextButton";
import { RegenerateButton } from "./_components/RegenerateButton";

export const dynamic = "force-dynamic";

/** 公众号日运交付页（迁移自主应用 app/admin/mp-daily，spec admin-app §5.2） */
export default function MpDailyPage() {
  let rows: ArticleRow[] = [];
  let dbError = false;
  try {
    rows = getRecentArticles(getDb(), 7);
  } catch (e) {
    console.error("[admin-mp-daily] 数据读取失败", e);
    dbError = true;
  }
  const today = rows[0];
  const todayDate = beijingToday();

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
        <li>「阅读原文」填 https://demo.aifuturex.com?src=mp → 群发</li>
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
          <pre style={{ whiteSpace: "pre-wrap", border: "1px solid #eee", borderRadius: 8, padding: 8, fontSize: 13, background: "#fff" }}>{today.xhs_text}</pre>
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
