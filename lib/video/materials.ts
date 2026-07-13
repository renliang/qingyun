import "server-only";
import path from "node:path";
import fs from "node:fs/promises";

/**
 * 视频素材清单（2026-07-13 去 MPT 化：返回本容器内绝对路径，直接喂 ffmpeg）
 *
 * 读主应用容器只读挂载的素材目录（宿主 ~/MoneyPrinterTurbo/storage/local_videos，
 * 目录名沿用历史，MPT 容器已非依赖）。服务器素材增删自动生效，代码零改动。
 */

const DEFAULT_DIR = "/app/mpt-materials";

/** mp4 视频 + 静态插画（图片走 compose.ts zoompan 慢推运镜） */
const MATERIAL_EXTS = [".mp4", ".jpg", ".jpeg", ".png"];

/**
 * 2026-07-12 起素材目录多线共用（日运 guofeng-* / 星座 xingzuo-*），必须按前缀分线收录——
 * 2026-07-12 早晨的真实事故：日运不过滤时把凌晨落位的星座图串进了当天日运视频。
 * 同时排除 MPT 时代写回目录的 `.jpg.mp4` 运镜缓存（与对应 .jpg 画面相同，收录=同图双份）。
 */
export async function listMaterials(prefix = "guofeng-"): Promise<string[]> {
  const dir = process.env.MPT_MATERIALS_DIR ?? DEFAULT_DIR;
  const entries = await fs.readdir(dir, { withFileTypes: true }); // 目录缺失自然 throw ENOENT
  // 仅收录常规文件（子目录/软链排除；不支持软链，isFile 对软链返回 false 即预期），扩展名大小写不敏感
  const files = entries
    .filter((e) => e.isFile() && MATERIAL_EXTS.some((x) => e.name.toLowerCase().endsWith(x)))
    .map((e) => e.name)
    .filter((n) => n.startsWith(prefix) && !n.toLowerCase().endsWith(".jpg.mp4"))
    .sort();
  if (files.length === 0) throw new Error(`素材目录无 ${prefix}* 素材：${dir}（检查 compose 只读挂载）`);
  return files.map((n) => path.join(dir, n));
}
