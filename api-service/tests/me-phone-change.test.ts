import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { sendOtp, __resetForTests } from '@occult/auth/phone-otp';
import { getDb } from '@occult/db/client';
import { users, phoneBind } from '@occult/db/schema';
import { phoneChangeRoute } from '../src/routes/me/phone/change.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /me/phone/change (Task 19).
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate.
 * 每个 test 用独立 user/phone 避免互相污染：phone_e164 全局 unique，
 * UPDATE 路径覆盖一段同一 user 的二次绑定。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/me/phone/change', phoneChangeRoute);
  return app;
}

const TEST_UID_BASE = `me-phone-change-${Date.now()}`;

async function seedUser(uid: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(users).values({ id: uid, created_at: now, updated_at: now });
}

async function seedPhoneBind(uid: string, phone: string): Promise<void> {
  const db = getDb();
  await db.insert(phoneBind).values({
    user_id: uid,
    phone_e164: phone,
    bound_at: new Date().toISOString(),
  });
}

/**
 * 抓 sendOtp 实际生成的 6 位 code —— phone-otp 的 store 不导出，
 * 通过劫持 console.info 抓 `[otp] <phone> <code>` 行（同 auth-phone-verify.test.ts 模式）。
 */
function captureOtp(phone: string): string {
  const original = console.info;
  let captured: string | null = null;
  console.info = (...args: unknown[]): void => {
    const line = args.join(' ');
    const m = /^\[otp\]\s+(\S+)\s+(\d{6})$/.exec(line);
    if (m && m[1] === phone && m[2]) captured = m[2];
  };
  try {
    const r = sendOtp(phone);
    if (!r.sent) throw new Error('sendOtp rate-limited unexpectedly');
  } finally {
    console.info = original;
  }
  if (!captured) throw new Error('did not capture OTP code from console.info');
  return captured;
}

async function postJson(
  app: Hono,
  body: unknown,
  cookie?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cookie) headers['Cookie'] = cookie;
  return app.request('/me/phone/change', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  for (const suffix of [
    'insert',
    'update',
    'verify-fail',
    'invalid-json',
    'validation',
    'conflict-current',
    'conflict-other',
  ]) {
    await seedUser(`${TEST_UID_BASE}-${suffix}`);
  }
});

beforeEach(() => {
  __resetForTests();
});

describe('POST /me/phone/change', () => {
  it('401 without cookie', async () => {
    const app = buildApp();
    const res = await postJson(app, {
      phone: '+8613000000001',
      code: '123456',
    });
    expect(res.status).toBe(401);
  });

  it('400 invalid_json', async () => {
    const uid = `${TEST_UID_BASE}-invalid-json`;
    const app = buildApp();
    const res = await app.request('/me/phone/change', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `qy_uid=${uid}`,
      },
      body: 'not-json{',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_json');
  });

  it('400 validation (bad phone format)', async () => {
    const uid = `${TEST_UID_BASE}-validation`;
    const app = buildApp();
    const res = await postJson(
      app,
      { phone: 'not-e164', code: '123456' },
      `qy_uid=${uid}`,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('400 validation (bad code format)', async () => {
    const uid = `${TEST_UID_BASE}-validation`;
    const app = buildApp();
    const res = await postJson(
      app,
      { phone: '+8613000000002', code: 'abc' },
      `qy_uid=${uid}`,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('400 verify_failed when no OTP was sent', async () => {
    const uid = `${TEST_UID_BASE}-verify-fail`;
    const app = buildApp();
    const res = await postJson(
      app,
      { phone: '+8613000000003', code: '000000' },
      `qy_uid=${uid}`,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe('verify_failed');
    expect(body.reason).toBe('expired');
  });

  it('200 ok — INSERT path (user has no phone_bind)', async () => {
    const uid = `${TEST_UID_BASE}-insert`;
    const phone = '+8613000000010';
    const code = captureOtp(phone);
    const app = buildApp();
    const res = await postJson(app, { phone, code }, `qy_uid=${uid}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);

    const db = getDb();
    const [row] = await db
      .select()
      .from(phoneBind)
      .where(eq(phoneBind.user_id, uid))
      .limit(1);
    expect(row?.phone_e164).toBe(phone);
    expect(row?.bound_at).toBeTruthy();
    expect(row?.last_changed_at ?? null).toBeNull();
  });

  it('200 ok — UPDATE path (user already has phone_bind)', async () => {
    const uid = `${TEST_UID_BASE}-update`;
    const oldPhone = '+8613000000020';
    const newPhone = '+8613000000021';
    await seedPhoneBind(uid, oldPhone);

    const code = captureOtp(newPhone);
    const app = buildApp();
    const res = await postJson(
      app,
      { phone: newPhone, code },
      `qy_uid=${uid}`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);

    const db = getDb();
    // 不应有重复行；user_id 是 PK，只有一行
    const rows = await db
      .select()
      .from(phoneBind)
      .where(eq(phoneBind.user_id, uid));
    expect(rows.length).toBe(1);
    expect(rows[0]?.phone_e164).toBe(newPhone);
    expect(rows[0]?.last_changed_at).toBeTruthy();

    // old phone 已不存在
    const oldRows = await db
      .select()
      .from(phoneBind)
      .where(eq(phoneBind.phone_e164, oldPhone));
    expect(oldRows.length).toBe(0);
  });

  it('409 phone_already_bound (phone bound by another user)', async () => {
    const otherUid = `${TEST_UID_BASE}-conflict-other`;
    const currentUid = `${TEST_UID_BASE}-conflict-current`;
    const phone = '+8613000000030';
    await seedPhoneBind(otherUid, phone);

    const code = captureOtp(phone);
    const app = buildApp();
    const res = await postJson(
      app,
      { phone, code },
      `qy_uid=${currentUid}`,
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('phone_already_bound');

    // 当前 user 仍未绑定
    const db = getDb();
    const rows = await db
      .select()
      .from(phoneBind)
      .where(eq(phoneBind.user_id, currentUid));
    expect(rows.length).toBe(0);
  });
});
