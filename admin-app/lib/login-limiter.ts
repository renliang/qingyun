// 进程内登录失败限速（spec §4）：同 key 15 分钟窗口最多 5 次失败。
// 直连 :3200 场景拿不到稳定客户端 IP 时 key 退化为 "unknown"（全局限速，单管理员可接受、且更严）。
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

interface Entry {
  count: number;
  windowStart: number;
}

const failures = new Map<string, Entry>();

export function isLockedOut(key: string, nowMs: number = Date.now()): boolean {
  const e = failures.get(key);
  if (!e) return false;
  if (nowMs - e.windowStart > WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return e.count >= MAX_FAILURES;
}

export function recordFailure(key: string, nowMs: number = Date.now()): void {
  const e = failures.get(key);
  if (!e || nowMs - e.windowStart > WINDOW_MS) {
    failures.set(key, { count: 1, windowStart: nowMs });
    return;
  }
  failures.set(key, { count: e.count + 1, windowStart: e.windowStart });
}

export function clearFailures(key: string): void {
  failures.delete(key);
}

export function resetAllForTest(): void {
  failures.clear();
}
