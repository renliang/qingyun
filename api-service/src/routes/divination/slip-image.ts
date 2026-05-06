import { Hono } from 'hono';
import { renderSlipToBuffer, type SlipCategory } from '@occult/core/canvas/slip-render';
import { getSlip, DIVINATION_DIMS } from '@occult/core/divination/slips';

/**
 * GET /divination/slip-image/:n
 *
 * Public (no auth). Returns a server-side rendered PNG of slip number `n`.
 *
 * 行为对齐 web/app/api/divination/slip-image/[n]/route.ts:
 *   - 400: n 不是数字 / 不在 1-100
 *   - 404: 第 n 签不存在 (getSlip 抛错)
 *   - 200: image/png with Cache-Control: public, max-age=86400, immutable
 *
 * Optional ?category=<SlipCategory> picks per-dimension reading rendered below the poem.
 */
export const slipImageRoute = new Hono();

slipImageRoute.get('/:n', async (c) => {
  const n = c.req.param('n');
  const slipNumber = Number.parseInt(n, 10);
  if (!Number.isFinite(slipNumber) || slipNumber < 1 || slipNumber > 100) {
    return c.json(
      { error: `slipNumber 必须是 1-100，收到 ${n}` },
      400,
    );
  }

  let slip;
  try {
    slip = getSlip(slipNumber);
  } catch {
    return c.json({ error: `第 ${slipNumber} 签不存在` }, 404);
  }

  const rawCategory = c.req.query('category');
  const category =
    rawCategory && isValidCategory(rawCategory) ? rawCategory : undefined;
  const dimensionReading = category ? slip.categoryReadings[category] : undefined;

  const png = await renderSlipToBuffer({
    slipNumber: slip.number,
    level: slip.level,
    title: slip.title,
    poem: slip.poem,
    category,
    dimensionReading,
  });

  return c.body(new Uint8Array(png), 200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=86400, immutable',
    'Content-Length': String(png.length),
  });
});

function isValidCategory(s: string): s is SlipCategory {
  return (DIVINATION_DIMS as readonly string[]).includes(s);
}
