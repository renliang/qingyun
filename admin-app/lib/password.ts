import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const KEYLEN = 64;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEYLEN, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

/** 生成 "scrypt:<salt hex 32>:<hash hex 128>"（scrypt 默认 N=16384,r=8,p=1） */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

/** 常数时间比较；stored 格式非法一律 false（fail-closed，不抛错） */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]{32}$/.test(saltHex) || !/^[0-9a-f]{128}$/.test(hashHex)) return false;
  try {
    const derived = await scryptAsync(password, Buffer.from(saltHex, "hex"));
    return timingSafeEqual(derived, Buffer.from(hashHex, "hex"));
  } catch {
    return false;
  }
}
