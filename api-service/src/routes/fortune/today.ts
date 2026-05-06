import { Hono } from 'hono';
import {
  fetchTodayFortune,
  NoDefaultProfileError,
} from '@occult/core/fortune/fetch-today';
import { requireAuth } from '../../middleware/auth.js';

/**
 * GET /fortune/today
 *
 * Auth-required. Optional `?date=YYYY-MM-DD` query.
 *
 * 行为对齐 web/app/api/fortune/today/route.ts：
 *   - 401: 无 qy_uid cookie（requireAuth 中间件兜底）
 *   - 404 needs_profile: 用户没有 default profile（NoDefaultProfileError）
 *   - 200: { cached, date, overall, scores, attributes, one_liner, reading }
 *
 * 与 Next 版差异：
 *   - 这里走 Hono context，userId 由 requireAuth 中间件 set 到 c
 *     （Next 版用 server-only 的 ensureUserId() 直接 cookies()）
 *   - 其它错误交给 app.onError（errorHandler）兜底成 500
 */
export const todayRoute = new Hono();

todayRoute.use('/', requireAuth);

todayRoute.get('/', (c) => {
  const userId = c.get('userId');
  const date = c.req.query('date');

  try {
    const r = fetchTodayFortune({ userId, date });
    return c.json({
      cached: r.cached,
      date: r.date,
      overall: r.overall,
      scores: r.scores,
      attributes: r.attributes,
      one_liner: r.oneLiner,
      reading: r.reading,
    });
  } catch (e) {
    if (e instanceof NoDefaultProfileError) {
      return c.json({ error: 'needs_profile', message: '请先建档' }, 404);
    }
    throw e;
  }
});
