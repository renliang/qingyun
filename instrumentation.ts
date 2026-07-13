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
  // mp-daily-video：08:30 图文分发（+0-30min 抖动）；视频生成默认关（DAILY_VIDEO_CRON=1 开启日更，
  // 周更走 admin 手动触发）。job 名保留 mp-daily-video 以维持 cron_runs 查账连续性。
  // 刻意无启动补跑：白天重启补跑一条要占 CPU 20 分钟挤压 C 端，漏了用 admin 手动重试。
  if (!listRegistered().some((j) => j.name === "mp-daily-video")) {
    const { publishDailyVideo } = await import("@/lib/publish/publish-daily");
    const { runDailyVideoAndPublish } = await import("@/lib/publish/daily-task");
    registerJob({
      name: "mp-daily-video",
      expr: process.env.CRON_DAILY_VIDEO ?? "30 8 * * *",
      task: async () => {
        await runDailyVideoAndPublish(getDayPillar().date, {
          video: generateDailyVideo,
          publish: publishDailyVideo,
        });
      },
    });
  }
  // xz-daily：明日星座运势榜（spec 2026-07-11-xz-daily）——17:00 生成 / 18:30 发布（+0-30min 抖动）。
  // 目标日=明天（Asia/Shanghai）；XZ_ENABLED=1 才实跑（开关在 daily-task 编排壳内判定）。
  // 同日运线口径：刻意无启动补跑，漏了去 admin 手动触发。
  const tomorrowShanghai = (): string =>
    new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
  if (!listRegistered().some((j) => j.name === "xz-daily-gen")) {
    const { generateXzVideo } = await import("@/lib/xz/generate");
    const { runXzGen } = await import("@/lib/xz/daily-task");
    registerJob({
      name: "xz-daily-gen",
      expr: process.env.CRON_XZ_GEN ?? "0 17 * * *",
      task: async () => {
        await runXzGen(tomorrowShanghai(), { gen: generateXzVideo });
      },
    });
  }
  if (!listRegistered().some((j) => j.name === "xz-daily-publish")) {
    const { publishXzVideo } = await import("@/lib/xz/publish");
    const { runXzPublish } = await import("@/lib/xz/daily-task");
    registerJob({
      name: "xz-daily-publish",
      expr: process.env.CRON_XZ_PUBLISH ?? "30 18 * * *",
      task: async () => {
        await runXzPublish(tomorrowShanghai(), { publish: publishXzVideo });
      },
    });
  }
  // xz-react：星座反应梗（星座第二条视频线，2026-07-14）——当天 11:00 生成 / 12:30 发布（+0-30min 抖动）。
  // 目标日=今天（Asia/Shanghai，与运势榜的「明天」相反）；共用 XZ_ENABLED 总开关（判定在 daily-task 编排壳内）。
  // 复用 runXzGen/runXzPublish 编排壳：它们只依赖 XZ_ENABLED 判定与抖动，与线无关。
  const todayShanghai = (): string =>
    new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
  if (!listRegistered().some((j) => j.name === "xz-react-gen")) {
    const { generateReactVideo } = await import("@/lib/xz/react-generate");
    const { runXzGen } = await import("@/lib/xz/daily-task");
    registerJob({
      name: "xz-react-gen",
      expr: process.env.CRON_XZ_REACT_GEN ?? "0 11 * * *",
      task: async () => {
        await runXzGen(todayShanghai(), { gen: generateReactVideo });
      },
    });
  }
  if (!listRegistered().some((j) => j.name === "xz-react-publish")) {
    const { publishReactVideo } = await import("@/lib/xz/react-publish");
    const { runXzPublish } = await import("@/lib/xz/daily-task");
    registerJob({
      name: "xz-react-publish",
      expr: process.env.CRON_XZ_REACT_PUBLISH ?? "30 12 * * *",
      task: async () => {
        await runXzPublish(todayShanghai(), { publish: publishReactVideo });
      },
    });
  }
  startCron();
  // 启动补跑：不 await，不阻塞启动（spec §2/§6）；.catch 兜底防 unhandledRejection
  ensureTodayArticle().catch((e) => console.error("[mp-daily] 启动补跑异常", e));
}
