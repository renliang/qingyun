import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import {
  verifyState,
  exchangeCodeForToken,
  fetchUserinfo,
  type OAuthTokenResp,
} from '@occult/auth/wechat/oauth';
import { SESSION_COOKIE_KEY } from '@occult/auth/session-keys';
import { shouldSecureCookie } from '@occult/auth/cookie-flags';
import { getDb } from '@occult/db/client';
import { users, wechatBind, profiles } from '@occult/db/schema';

/**
 * GET /auth/wechat/callback?code=...&state=...
 *
 * 微信带 ?code & ?state 回跳本路由（行为对齐 web/app/api/auth/wechat/callback/route.ts）：
 *   1. verifyState：HMAC + 5min TTL
 *   2. exchangeCodeForToken：code → access_token（per-user，one-shot）
 *   3. fetchUserinfo：拿 openid / nickname / headimgurl
 *   4. upsert wechat_bind：openid 唯一索引；首次 → 同时建 users + 默认 profiles
 *   5. setCookie qy_uid（与 setSessionCookie 属性一致）
 *   6. 302：首次 → /onboarding；老用户 → /
 *
 * 特殊处理：
 *   - errcode 40029 (code 已使用 / 用户回退/分享) → 302 重启 OAuth (/api/auth/wechat)
 *
 * 占位 profile（onboarding 必须覆盖）：
 *   gender=other / 1990-01-01 / 12:00 / solar / "未填"
 */

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export const wechatCallbackRoute = new Hono();

wechatCallbackRoute.get('/', async (c) => {
  const code = c.req.query('code');
  const state = c.req.query('state');

  if (!state) return c.text('missing state', 400);
  if (!code) return c.text('missing code', 400);

  const v = verifyState(state);
  if (!v.ok) return c.text(`invalid state: ${v.reason}`, 401);

  let token: OAuthTokenResp;
  try {
    token = await exchangeCodeForToken(code);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/errcode\s*40029/.test(msg)) {
      return c.redirect('/api/auth/wechat', 302);
    }
    throw e;
  }

  const info = await fetchUserinfo(token.access_token, token.openid);
  const db = getDb();
  const now = new Date().toISOString();

  const existing = await db
    .select()
    .from(wechatBind)
    .where(eq(wechatBind.openid, info.openid))
    .limit(1);

  let userId: string;
  let isFirstTime = false;

  if (existing[0]) {
    // 老用户：同步 nickname/avatar，更新 last_synced_at；privacy_accepted_at 为 NULL 时回填 now
    userId = existing[0].user_id;
    await db
      .update(wechatBind)
      .set({
        nickname: info.nickname,
        avatar_url: info.headimgurl,
        last_synced_at: now,
      })
      .where(eq(wechatBind.user_id, userId));
    await db
      .update(users)
      .set({ privacy_accepted_at: now })
      .where(and(eq(users.id, userId), isNull(users.privacy_accepted_at)));
  } else {
    // 首次：users + wechat_bind + 默认 profile（同步事务，drizzle better-sqlite3 限制不能 async）
    userId = crypto.randomUUID();
    db.transaction((tx) => {
      tx.insert(users)
        .values({
          id: userId,
          created_at: now,
          updated_at: now,
          privacy_accepted_at: now,
        })
        .run();
      tx.insert(wechatBind)
        .values({
          user_id: userId,
          openid: info.openid,
          unionid: info.unionid,
          nickname: info.nickname,
          avatar_url: info.headimgurl,
          raw_userinfo: JSON.stringify(info),
          bound_at: now,
          last_synced_at: now,
        })
        .run();
      tx.insert(profiles)
        .values({
          id: crypto.randomUUID(),
          user_id: userId,
          is_default: true,
          nickname: info.nickname,
          avatar_url: info.headimgurl,
          gender: 'other',
          birth_date: '1990-01-01',
          birth_time: '12:00',
          birth_calendar: 'solar',
          birth_place: '未填',
          created_at: now,
          updated_at: now,
        })
        .run();
    });
    isFirstTime = true;
  }

  setCookie(c, SESSION_COOKIE_KEY, userId, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: shouldSecureCookie(),
    maxAge: ONE_YEAR_SECONDS,
    path: '/',
  });

  const target = isFirstTime ? '/onboarding' : '/';
  return c.redirect(target, 302);
});
