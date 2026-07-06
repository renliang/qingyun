import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/**
 * AI Gateway 配置 — 通用 OpenAI 兼容接口
 *
 * 支持任意 OpenAI 兼容上游：
 *   - 火山方舟 ARK (https://ark.cn-beijing.volces.com/api/v3) — 线上在用
 *   - DeepSeek 官方 (https://api.deepseek.com)
 *   - one-api / new-api / openrouter 等聚合网关
 *   - 自建 LiteLLM / openai-forward 代理
 *
 * 配置优先级（从高到低）：
 *   AI_GATEWAY_*  >  DEEPSEEK_*  >  默认值
 *
 * 切换上游时只需在 .env.prod 改 3 行（线上火山方舟示例）：
 *   AI_GATEWAY_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
 *   AI_GATEWAY_API_KEY=<火山方舟 API Key>
 *   AI_GATEWAY_MODEL=deepseek-v4-flash-260425   # 火山用裸模型名，无 provider 前缀
 */

export const AI_MODEL =
  process.env.AI_GATEWAY_MODEL ??
  process.env.DEEPSEEK_MODEL ??
  "deepseek-chat";

const AI_BASE_URL =
  process.env.AI_GATEWAY_BASE_URL ??
  process.env.DEEPSEEK_BASE_URL ??
  "https://api.deepseek.com";

/**
 * 网关 provider 工厂
 *
 * - 优先 AI_GATEWAY_API_KEY，缺失退回 DEEPSEEK_API_KEY（兼容老配置）
 * - 都没有 → 抛错，调用方用 try/catch 回退到 fallback 文本
 * - name 用于 ai sdk 内部标识，与具体上游无关
 */
export function getGateway() {
  const apiKey = process.env.AI_GATEWAY_API_KEY ?? process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error(
      "AI 网关 key 未配置 — 请在 .env.local / .env.prod 填 AI_GATEWAY_API_KEY 或 DEEPSEEK_API_KEY",
    );
  }
  return createOpenAICompatible({
    name: "ai-gateway",
    baseURL: AI_BASE_URL,
    apiKey,
    // 流式响应带 usage 帧（OpenAI 协议 stream_options.include_usage）。
    // ARK 不带此参数时流里无 usage → tokensUsed=0 → mp-daily 误判 degraded（2026-07-07 踩坑）。
    includeUsage: true,
  });
}
