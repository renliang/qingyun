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

/** mp4 视频 + 静态插画（MPT preprocess_video 对图片自动转带动效 clip） */
const MATERIAL_EXTS = [".mp4", ".jpg", ".jpeg", ".png"];

export async function listMaterials(): Promise<string[]> {
  const dir = process.env.MPT_MATERIALS_DIR ?? DEFAULT_DIR;
  const entries = await fs.readdir(dir, { withFileTypes: true }); // 目录缺失自然 throw ENOENT
  // 仅收录常规文件（子目录/软链排除；不支持软链，isFile 对软链返回 false 即预期），扩展名大小写不敏感
  const files = entries
    .filter((e) => e.isFile() && MATERIAL_EXTS.some((x) => e.name.toLowerCase().endsWith(x)))
    .map((e) => e.name)
    .sort();
  if (files.length === 0) throw new Error(`素材目录为空：${dir}（检查 compose 只读挂载）`);
  return files.map((n) => `${MPT_CONTAINER_PREFIX}/${n}`);
}
