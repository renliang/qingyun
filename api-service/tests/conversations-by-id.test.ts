import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { getDb } from '@occult/db/client';
import { conversations, messages, users } from '@occult/db/schema';
import { conversationsByIdRoute } from '../src/routes/conversations/by-id.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for DELETE /conversations/:id (Task 25)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate + foreign_keys=ON.
 * 覆盖：
 *   1. 401 无 cookie
 *   2. 404 会话不存在
 *   3. 404 跨用户（不能删别人的会话）
 *   4. 200 删自己的会话 + 行真的没了
 *   5. 200 cascade — 关联 messages 也被自动删除（schema 上 ON DELETE CASCADE）
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/conversations', conversationsByIdRoute);
  return app;
}

const TEST_UID = `conv-id-test-user-${Date.now()}`;
const OTHER_UID = `conv-id-other-user-${Date.now()}`;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  for (const id of [TEST_UID, OTHER_UID]) {
    await db.insert(users).values({ id, created_at: now, updated_at: now });
  }
});

describe('DELETE /conversations/:id', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/conversations/some-id', { method: 'DELETE' });
    expect(res.status).toBe(401);
  });

  it('returns 404 when conversation does not exist', async () => {
    const app = buildApp();
    const res = await app.request('/conversations/no-such-id', {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${TEST_UID}` },
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('会话不存在或无权操作');
  });

  it("returns 404 when conversation belongs to a different user (cross-user)", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    const convId = `cross-${Date.now()}`;
    await db.insert(conversations).values({
      id: convId,
      user_id: OTHER_UID,
      title: 'other user conv',
      last_message_at: now,
    });

    const app = buildApp();
    const res = await app.request(`/conversations/${convId}`, {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${TEST_UID}` },
    });
    expect(res.status).toBe(404);

    // Row 必须仍存在（不能被另一个用户删掉）
    const remaining = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, convId))
      .limit(1);
    expect(remaining[0]).toBeDefined();
  });

  it('deletes own conversation successfully', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    const convId = `own-${Date.now()}`;
    await db.insert(conversations).values({
      id: convId,
      user_id: TEST_UID,
      title: 'my conv',
      last_message_at: now,
    });

    const app = buildApp();
    const res = await app.request(`/conversations/${convId}`, {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${TEST_UID}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);

    const remaining = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, convId))
      .limit(1);
    expect(remaining[0]).toBeUndefined();
  });

  it('cascade-deletes related messages', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    const convId = `cascade-${Date.now()}`;
    const msgId = `msg-${Date.now()}`;
    await db.insert(conversations).values({
      id: convId,
      user_id: TEST_UID,
      title: 'cascade test',
      last_message_at: now,
    });
    await db.insert(messages).values({
      id: msgId,
      conversation_id: convId,
      role: 'user',
      content: 'hello',
    });

    const app = buildApp();
    const res = await app.request(`/conversations/${convId}`, {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${TEST_UID}` },
    });
    expect(res.status).toBe(200);

    const remainingMsg = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.id, msgId))
      .limit(1);
    expect(remainingMsg[0]).toBeUndefined();
  });
});
