import "server-only";

/**
 * 星座榜 cron 编排壳（spec 2026-07-11-xz-daily；骨架照抄 lib/publish/daily-task.ts）：
 * - XZ_ENABLED=1 才跑（生成/发布共用一把总开关；未开时两个 job 都是空转，admin 手动触发不受影响）。
 * - 发布前加 0-30 分钟随机抖动，消除每天同一秒发布的机器特征（同日运线风控口径）。
 *   抖动睡在 cron task 内：cron_runs 该行 running 时长相应 +0~30min，admin stale 判定阈值 1h 不受影响。
 * 依赖注入便于测试；真实依赖由 instrumentation.ts 装配（目标日=明天，Asia/Shanghai）。
 */

export const XZ_PUBLISH_JITTER_MAX_MS = 30 * 60_000;

export function xzEnabled(): boolean {
  return process.env.XZ_ENABLED === "1";
}

export async function runXzGen(
  targetDate: string,
  deps: { gen: (d: string) => Promise<unknown> },
): Promise<void> {
  if (!xzEnabled()) {
    console.info(`[xz] XZ_ENABLED 未开启，跳过生成 date=${targetDate}`);
    return;
  }
  await deps.gen(targetDate);
}

export async function runXzPublish(
  targetDate: string,
  deps: {
    publish: (d: string) => Promise<unknown>;
    /** 测试注入 */
    sleep?: (ms: number) => Promise<void>;
    /** 测试注入，返回 [0,1) */
    random?: () => number;
  },
): Promise<void> {
  if (!xzEnabled()) {
    console.info(`[xz] XZ_ENABLED 未开启，跳过发布 date=${targetDate}`);
    return;
  }
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const jitterMs = Math.floor((deps.random ?? Math.random)() * XZ_PUBLISH_JITTER_MAX_MS);
  console.info(`[xz] 随机抖动 ${Math.round(jitterMs / 60_000)} 分钟后发布 date=${targetDate}`);
  await sleep(jitterMs);
  await deps.publish(targetDate);
}
