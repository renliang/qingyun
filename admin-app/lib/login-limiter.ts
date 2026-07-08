// 进程内登录失败限速（spec §4）：同 key 15 分钟窗口最多 5 次失败。
// 路由层 key 恒为 "global"（:3200 直连公网，XFF 可伪造不可作 key；单管理员全局限速最严也最简），
// Map 因此至多 1 个 entry，无无限增长问题。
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
