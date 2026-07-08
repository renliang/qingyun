/**
 * 解析 cron_runs 时间串为 epoch ms。兼容两种真实存在的格式：
 * - 完整 ISO（主应用 logCronRun 写入）："2026-07-08T00:30:00.013Z"
 * - SQL UTC（utcNowSql / 旧数据）："2026-07-08 00:30:00"
 * 非法输入返回 NaN（fail-soft，调用方自行兜底显示）。
 */
export function parseUtcMs(ts: string): number {
  if (!ts) return NaN;
  const normalized = ts.includes("T") ? ts : ts.replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(normalized);
  return new Date(hasZone ? normalized : `${normalized}Z`).getTime();
}
