import "server-only";

/**
 * 08:30 cron 的编排壳（spec xhs-growth-pivot §2④）：
 * - 视频生成默认关：DAILY_VIDEO_CRON=1 显式开启日更；周更走 admin「重新生成视频」手动触发。
 * - 分发前加 0-30 分钟随机抖动，消除每天同一秒发布的机器特征（spec §3 风控）。
 *   抖动睡在 cron task 内：cron_runs 该行 running 时长相应 +0~30min，
 *   admin stale 判定阈值 1h 不受影响。
 * 依赖注入便于测试；真实依赖由 instrumentation.ts 装配。
 */

export const PUBLISH_JITTER_MAX_MS = 30 * 60_000;

export interface DailyTaskDeps {
  video: (date: string) => Promise<unknown>;
  publish: (date: string) => Promise<unknown>;
  /** 测试注入 */
  sleep?: (ms: number) => Promise<void>;
  /** 测试注入，返回 [0,1) */
  random?: () => number;
}

export function videoCronEnabled(): boolean {
  return process.env.DAILY_VIDEO_CRON === "1";
}

export async function runDailyVideoAndPublish(date: string, deps: DailyTaskDeps): Promise<void> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = deps.random ?? Math.random;

  if (videoCronEnabled()) {
    await deps.video(date);
  } else {
    console.info(`[publish] DAILY_VIDEO_CRON 未开启，跳过视频生成 date=${date}`);
  }

  const jitterMs = Math.floor(random() * PUBLISH_JITTER_MAX_MS);
  console.info(`[publish] 随机抖动 ${Math.round(jitterMs / 60_000)} 分钟后分发 date=${date}`);
  await sleep(jitterMs);
  await deps.publish(date);
}
