import { Hono } from 'hono';
import { healthzRoute } from '../src/routes/healthz.js';
import { errorHandler } from '../src/middleware/error-handler.js';

export function buildTestApp() {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/healthz', healthzRoute);
  return app;
}
