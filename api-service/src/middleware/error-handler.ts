import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  if (err instanceof ZodError) {
    return c.json(
      { error: 'validation_failed', details: err.flatten() },
      400,
    );
  }
  console.error('[api-service] uncaught error', err);
  return c.json({ error: 'internal_error' }, 500);
};
