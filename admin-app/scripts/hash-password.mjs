// 用法: node scripts/hash-password.mjs '<password>'
import { randomBytes, scrypt } from "node:crypto";

const password = process.argv[2];
if (!password) {
  console.error("用法: node scripts/hash-password.mjs '<password>'");
  process.exit(1);
}
const salt = randomBytes(16);
scrypt(password, salt, 64, (err, hash) => {
  if (err) throw err;
  console.log(`scrypt:${salt.toString("hex")}:${hash.toString("hex")}`);
});
