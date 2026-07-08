// Web Crypto HMAC-SHA256 —— middleware(edge) 与 node 通用，因此 async。
export const SESSION_COOKIE = "qyadmin_session";
export const SESSION_TTL_SEC = 7 * 24 * 3600;

async function hmacHex(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** cookie 值 = "<expEpochSec>.<hmac(exp)>" */
export async function signSession(expEpochSec: number, secret: string): Promise<string> {
  const exp = String(expEpochSec);
  return `${exp}.${await hmacHex(exp, secret)}`;
}

/** secret 为空恒 false（env 未配 = fail-closed）；格式/签名/过期任一不对即 false */
export async function verifySession(
  value: string | undefined,
  secret: string,
  nowEpochSec: number,
): Promise<boolean> {
  if (!value || !secret) return false;
  const dot = value.indexOf(".");
  if (dot <= 0) return false;
  const exp = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  if (!/^\d{1,12}$/.test(exp) || Number(exp) <= nowEpochSec) return false;
  const expected = await hmacHex(exp, secret);
  // 定长 hex 逐字符比较（Web Crypto 无 timingSafeEqual；64 字符 XOR 累积即常数时间）
  if (mac.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= mac.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
