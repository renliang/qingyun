import "server-only";
import path from "node:path";
import fs from "node:fs/promises";

/**
 * BGM 目录约定（原生视频管线）：BGM_DIR（默认 /app/bgm，compose 只读挂载
 * 宿主 ~/MoneyPrinterTurbo/storage/bgm-xingzuo → /app/bgm/xingzuo）。
 * 曲目许可记录 ops/mpt-patches/BGM.md。目录/文件缺失不致命——
 * renderVideo 对缺失 BGM warn 后无 BGM 出片。
 */

export function bgmDir(): string {
  return process.env.BGM_DIR ?? "/app/bgm";
}

/**
 * 日运线 BGM：从 BGM_DIR/daily 里按日期种子确定性取一首；
 * 目录缺失/为空 → undefined（无 BGM 出片）。MPT 时代日运用其内置曲库随机，
 * 去 MPT 后需运营自备曲目落此目录，未备期间日运片无 BGM。
 */
export async function pickDailyBgm(date: string): Promise<string | undefined> {
  const dir = path.join(bgmDir(), "daily");
  let files: string[];
  try {
    files = (await fs.readdir(dir)).filter((n) => n.toLowerCase().endsWith(".mp3")).sort();
  } catch {
    return undefined;
  }
  if (files.length === 0) return undefined;
  const d = Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
  if (!Number.isFinite(d)) throw new Error(`invalid date: ${date}`);
  return path.join(dir, files[d % files.length]);
}
