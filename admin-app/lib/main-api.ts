// 写操作转发主应用内部 API（spec §2）：admin 不复制生成管线，AI key 不出主应用。
export interface MainApiResult {
  status: number;
  body: unknown;
}

async function postInternal(path: string, body: Record<string, unknown> = {}): Promise<MainApiResult> {
  const origin = process.env.MAIN_APP_ORIGIN ?? "http://qingyun:3000";
  const token = process.env.INTERNAL_API_TOKEN ?? "";
  try {
    const r = await fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-token": token },
      body: JSON.stringify(body),
    });
    const resBody: unknown = await r.json().catch(() => null);
    return { status: r.status, body: resBody };
  } catch (e) {
    console.error(`[admin-main-api] ${path} 调用失败`, e);
    return { status: 502, body: { error: "主应用不可达" } };
  }
}

export async function regenerateArticle(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/mp-daily/regenerate", date ? { date } : {});
}

/** 触发日运视频重生成（主应用 202 异步，spec daily-video-p2 §4.6） */
export async function regenerateVideo(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/mp-daily/video/regenerate", date ? { date } : {});
}

/** 触发日运视频重新分发（主应用 202 异步，spec auto-publish §4） */
export async function regeneratePublish(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/mp-daily/publish/regenerate", date ? { date } : {});
}

/** 评论回复工坊（spec xhs-growth-pivot §2③）：body 由主应用路由 zod 校验，这里原样转发 */
export async function xhsReply(body: Record<string, unknown>): Promise<MainApiResult> {
  return postInternal("/api/internal/xhs-reply", body);
}

/** 触发星座榜视频重生成（主应用 202 异步；缺 date 时主应用默认「明天」Asia/Shanghai） */
export async function regenerateXz(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/xz/regenerate", date ? { date } : {});
}

/** 触发星座榜视频重新分发（主应用 202 异步，force 默认 true；缺 date 同上默认「明天」） */
export async function regenerateXzPublish(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/xz/publish/regenerate", date ? { date } : {});
}
