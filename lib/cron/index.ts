/**
 * Cron 注册中心（M5.1 已激活）
 *
 * node-cron 实际调度：startCron() 遍历 registry，逐个 cron.schedule()，
 * 任务体过 logCronRun() 包装（cron_runs 落账 + 吞错，不崩进程）。
 *
 * 用法：
 *   import { registerJob, startCron } from "@/lib/cron";
 *   registerJob({ name: "mp-daily-article", expr: "0 8 * * *", task: async () => {...} });
 *   instrumentation.ts → register() 调 startCron();
 *
 * registerJob 顺序：mp-daily-article（08:00）→ mp-daily-video（08:30，spec daily-video-p2）。
 */

import cron from "node-cron";
import { logCronRun } from "./run-logger";

export interface RegisteredJob {
  name: string;
  expr: string; // cron 表达式 e.g. "30 0 * * *"
  task: () => Promise<void>;
}

const registry: RegisteredJob[] = [];
let started = false;

/**
 * 注册一个 cron 任务。
 *
 * 重名 throw，避免静默覆盖。
 */
export function registerJob(job: RegisteredJob): void {
  if (registry.some((j) => j.name === job.name)) {
    throw new Error(`cron job already registered: ${job.name}`);
  }
  registry.push(job);
}

/**
 * 列出所有已注册任务（测试用）。
 */
export function listRegistered(): readonly RegisteredJob[] {
  return [...registry];
}

/**
 * 启动调度：node-cron 按 expr 触发，任务过 logCronRun 包装（cron_runs 落账 + 吞错）。
 *
 * 幂等：二次调用直接返回，不重复 schedule。resetCron() 只重置 registry/started
 * 标志，不 stop 已 schedule 的任务——生产里 startCron 只真跑一次，可接受，不为
 * 此引入 task 句柄管理（YAGNI）。
 */
export function startCron(): void {
  if (started) return;
  started = true;
  if (registry.length === 0) return;
  const timezone = process.env.CRON_TZ ?? "Asia/Shanghai";
  for (const job of registry) {
    // .env.prod 手滑写坏 CRON_DAILY_FORTUNE 之类的 expr 有前科（见 CLAUDE.md #8）——
    // 非法 expr 交给 cron.schedule 会同步 throw，把整个容器启动链路带崩。跳过而非
    // 崩进程：错一个任务不该拖垮其余任务和整个服务。
    if (!cron.validate(job.expr)) {
      console.error(`[cron] ${job.name} 非法 expr "${job.expr}"，跳过`);
      continue;
    }
    // logCronRun 内部永不外抛，但其首个 try 之外（getDb 等）同步 throw 会变
    // rejected promise —— 必须 .catch 兜底，否则 unhandledRejection 崩进程。
    cron.schedule(
      job.expr,
      () => {
        logCronRun(job.name, job.task).catch((e) => console.error(`[cron] ${job.name} 落账链路异常`, e));
      },
      { timezone },
    );
    console.info(`[cron] scheduled ${job.name} @ ${job.expr} (${timezone})`);
  }
}

/** 测试用：清空 registry，重置 started 标志 */
export function resetCron(): void {
  registry.length = 0;
  started = false;
}
