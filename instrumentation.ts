/**
 * Next.js instrumentation（M0.4 + M0.7 + mp-daily）
 *
 * 在 Node runtime 启动时跑一次：
 *   1. initSentry()             — M0 stub，M5.16 接 @sentry/nextjs
 *   2. registerJob + startCron  — node-cron 真调度（mp-daily-article 跑批）
 *   3. ensureTodayArticle       — 启动补跑，不 await 不阻塞启动
 *
 * Edge runtime 跳过（cron + Sentry 都需要 node 内置模块）。
 *
 * Next 16 自动检测此文件位置（项目根 / instrumentation.ts）。
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // M0.7 Sentry stub
  const { initSentry } = await import("@/lib/observability/sentry");
  initSentry();

  // mp-daily：公众号日运文章跑批（spec 2026-07-06-mp-daily-article；08:00 上班前就绪，spec daily-video-p2 §4.5）
  const { registerJob, listRegistered, startCron } = await import("@/lib/cron");
  const { generateDailyArticle, ensureTodayArticle } = await import("@/lib/mp/generate");
  const { generateDailyVideo } = await import("@/lib/video/generate");
  const { getDayPillar } = await import("@/lib/bazi/today");
  // dev 热重载下 register() 可能多次执行，registerJob 重名会 throw → 注册前查重（最小改法）
  if (!listRegistered().some((j) => j.name === "mp-daily-article")) {
    registerJob({
      name: "mp-daily-article",
      expr: process.env.CRON_DAILY_FORTUNE ?? "0 8 * * *",
      task: async () => { await generateDailyArticle(getDayPillar().date); },
    });
  }
  // mp-daily-video：文章后半小时合成视频 + 钉钉推送（spec daily-video-p2）。
  // 刻意无启动补跑：白天重启补跑一条要占 CPU 20 分钟挤压 C 端，漏了用 admin 手动重试。
  if (!listRegistered().some((j) => j.name === "mp-daily-video")) {
    const { publishDailyVideo } = await import("@/lib/publish/publish-daily");
    registerJob({
      name: "mp-daily-video",
      expr: process.env.CRON_DAILY_VIDEO ?? "30 8 * * *",
      task: async () => {
        const date = getDayPillar().date;
        await generateDailyVideo(date);
        await publishDailyVideo(date); // 分发（spec auto-publish §4）；未配 SAU env 时空转
      },
    });
  }
  startCron();
  // 启动补跑：不 await，不阻塞启动（spec §2/§6）；.catch 兜底防 unhandledRejection
  ensureTodayArticle().catch((e) => console.error("[mp-daily] 启动补跑异常", e));
}
