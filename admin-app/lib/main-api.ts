// 写操作转发主应用内部 API（spec §2）：admin 不复制生成管线，AI key 不出主应用。
export interface MainApiResult {
  status: number;
  body: unknown;
}

async function postInternal(path: string, date?: string): Promise<MainApiResult> {
  const origin = process.env.MAIN_APP_ORIGIN ?? "http://qingyun:3000";
  const token = process.env.INTERNAL_API_TOKEN ?? "";
  try {
    const r = await fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-token": token },
      body: JSON.stringify(date ? { date } : {}),
    });
    const body: unknown = await r.json().catch(() => null);
    return { status: r.status, body };
  } catch (e) {
    console.error(`[admin-main-api] ${path} 调用失败`, e);
    return { status: 502, body: { error: "主应用不可达" } };
  }
}

export async function regenerateArticle(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/mp-daily/regenerate", date);
}

/** 触发日运视频重生成（主应用 202 异步，spec daily-video-p2 §4.6） */
export async function regenerateVideo(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/mp-daily/video/regenerate", date);
}

/** 触发日运视频重新分发（主应用 202 异步，spec auto-publish §4） */
export async function regeneratePublish(date?: string): Promise<MainApiResult> {
  return postInternal("/api/internal/mp-daily/publish/regenerate", date);
}
