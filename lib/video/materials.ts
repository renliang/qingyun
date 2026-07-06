import "server-only";
import fs from "node:fs/promises";

/**
 * MPT 本地素材清单（spec daily-video-p2 §4.2）
 *
 * 读主应用容器只读挂载的素材目录（宿主 ~/MoneyPrinterTurbo/storage/local_videos），
 * 映射为 MPT 容器内路径（MPT 路径白名单要求，见 CLAUDE.md §2 同机邻居表）。
 * 服务器素材增删自动生效，代码零改动。
 */

const MPT_CONTAINER_PREFIX = "/MoneyPrinterTurbo/storage/local_videos";
const DEFAULT_DIR = "/app/mpt-materials";

export async function listMaterials(): Promise<string[]> {
  const dir = process.env.MPT_MATERIALS_DIR ?? DEFAULT_DIR;
  const names = await fs.readdir(dir); // 目录缺失自然 throw ENOENT
  const mp4s = names.filter((n) => n.endsWith(".mp4")).sort();
  if (mp4s.length === 0) throw new Error(`素材目录为空：${dir}（检查 compose 只读挂载）`);
  return mp4s.map((n) => `${MPT_CONTAINER_PREFIX}/${n}`);
}
