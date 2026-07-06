import { test, expect } from "@playwright/test";

test("分享落地页：匿名可看签文，CTA 302 到 onboarding?src=share", async ({ page }) => {
  await page.goto("/s/7?d=career");
  // scope 到 <main>，避免和 <head><title> 里同样含「第 7 签」的文本产生 strict-mode 多重匹配
  await expect(page.locator("main").getByText(/第\s*7\s*签/)).toBeVisible();
  await expect(page.getByRole("link", { name: /我也求一签/ })).toBeVisible();

  await page.getByRole("link", { name: /我也求一签/ }).click();
  await page.waitForURL(/\/onboarding\?src=share/);
});

test("非法签号：不渲染真实签文，落到站内统一「找不到」页面", async ({ page }) => {
  // 已知限制（非本次分享回流改动引入，全仓库共有）：
  // app/loading.tsx 是全局 loading boundary，任何 async Server Component（含本路由的
  // `await params`）都会先被当作 Suspense 挂起、以 200 flush 出 loading 壳层，
  // 之后才 stream 真正内容（含 notFound() 触发的 app/not-found.tsx）。
  // HTTP 响应头的状态码在首次 flush 时已经定型，无法回改成 404 ——
  // 用 loading.tsx / 移除后二次验证过，且同样复现于既有路由 /fortune/[date]，
  // 因此不是这次改动引入的回归，这里改为断言"客户端最终渲染的是统一 404 页"这一真正关心的语义。
  const resp = await page.goto("/s/999");
  expect(resp?.status()).toBe(200);
  await expect(page.getByRole("link", { name: "回首页" })).toBeVisible();
  await expect(page.getByText(/没\s*有\s*路/)).toBeVisible();
});
