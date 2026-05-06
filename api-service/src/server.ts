import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { errorHandler } from './middleware/error-handler.js';
import { logoutRoute } from './routes/auth/logout.js';
import { sendOtpRoute } from './routes/auth/phone/send-otp.js';
import { verifyRoute } from './routes/auth/phone/verify.js';
import { wechatRoute } from './routes/auth/wechat/index.js';
import { wechatCallbackRoute } from './routes/auth/wechat/callback.js';
import { chatRoute } from './routes/chat.js';
import { conversationsRoute } from './routes/chat/conversations.js';
import { searchRoute as conversationsSearchRoute } from './routes/chat/conversations/search.js';
import { setProfileRoute } from './routes/chat/set-profile.js';
import { conversationsByIdRoute } from './routes/conversations/by-id.js';
import { avatarStaticRoute } from './routes/avatar.js';
import { baziRoute } from './routes/divination/bazi.js';
import { dreamRoute } from './routes/divination/dream.js';
import { meihuaRoute } from './routes/divination/meihua.js';
import { qianwenRoute } from './routes/divination/qianwen.js';
import { qianwenExplainRoute } from './routes/divination/qianwen/explain.js';
import { slipImageRoute } from './routes/divination/slip-image.js';
import { todayRoute } from './routes/fortune/today.js';
import { healthzRoute } from './routes/healthz.js';
import { classifyRoute } from './routes/intent/classify.js';
import { avatarRoute } from './routes/me/avatar.js';
import { phoneChangeRoute } from './routes/me/phone/change.js';
import { phoneVerifyRoute } from './routes/me/phone/verify.js';
import { profilesRoute } from './routes/me/profiles.js';

const app = new Hono();

app.use('*', logger());
app.use(
  '*',
  cors({
    origin: (origin) =>
      origin === 'http://localhost:3000' ? origin : null,
    credentials: true,
  }),
);
app.onError(errorHandler);

app.route('/healthz', healthzRoute);
app.route('/auth/logout', logoutRoute);
app.route('/auth/phone/send-otp', sendOtpRoute);
app.route('/auth/phone/verify', verifyRoute);
app.route('/auth/wechat', wechatRoute);
app.route('/auth/wechat/callback', wechatCallbackRoute);
app.route('/avatar', avatarStaticRoute);
app.route('/chat/conversations/search', conversationsSearchRoute);
app.route('/chat/conversations', conversationsRoute);
app.route('/chat/set-profile', setProfileRoute);
app.route('/chat', chatRoute);
app.route('/conversations', conversationsByIdRoute);
app.route('/divination/bazi', baziRoute);
app.route('/divination/dream', dreamRoute);
app.route('/divination/meihua', meihuaRoute);
app.route('/divination/qianwen/explain', qianwenExplainRoute);
app.route('/divination/qianwen', qianwenRoute);
app.route('/divination/slip-image', slipImageRoute);
app.route('/fortune/today', todayRoute);
app.route('/intent/classify', classifyRoute);
app.route('/me/avatar', avatarRoute);
app.route('/me/phone/change', phoneChangeRoute);
app.route('/me/phone/verify', phoneVerifyRoute);
app.route('/me/profiles', profilesRoute);

const port = Number(process.env.PORT ?? 8787);
console.log(`[api-service] listening on :${port}`);

serve({ fetch: app.fetch, port });
