# TODOS — 整体 Review 待办（2026-06-30）

来源：`/review` 全仓审查（3 个并行专家 agent + 逐条交叉验证）。
已修复的不在此列（见本次 commit）。下面是**未修、需排期**的项。

---

## P1 — 成本 / 可用性（最贵的 LLM 路径近乎不设防，四项叠加放大）

> 核心叙事：cookie 可自发轮换（换 UUID = 换限流桶）× bazi/meihua 限流计数恒 0 × intent/classify 不计量 × 流式无超时 = 攻击者可零成本无限刷最贵 AI 端点，且请求能无限挂起。
> **2026-07-06 更新**：限流恒 0 与 classify 不计量已修（`rate_limit_events` 独立配额事件表，1 次真实 LLM 调用 = 1 笔；计数与聊天内容解耦，删会话不再重置配额）。cookie 轮换与流式超时仍开放。

- [ ] **流式调用无应用层超时** — `lib/ai/client.ts:53-72`。stream 分支 `return result` 触发 `finally` 提前 `clearTimeout`，`textStream` 尚未消费，`ac.abort()` 永不触发。所有 SSE 路由（bazi/meihua/dream/chat/explain）无超时，上游 hang 可无限挂起。
  - Fix：stream 模式不在 `finally` 清 timer；包一层 `ReadableStream`，在 `cancel`/正常结束时 `clearTimeout`，超时 `ac.abort()` 后让 `textStream` 抛错走路由 `isTimeout` 分支。
  - ⚠️ 修复后**同步更正 CLAUDE.md §3 第 9 条**——当前记录"30s 会命中 abort"是错的，流式根本不 abort。

- [x] **[已修复 2026-07-06] bazi/meihua 限流计数恒为 0** — 走了独立配额表方案：`rate_limit_events` 表 + `recordRateLimitEvent`，`checkRateLimit` 计数源切事件表；各路由在真正调用 `chat()` 前记账（引导卡/建档/抽签等零 LLM 步骤不占额）。commit `c100ad1`→`9596149`。

- [x] **[已修复 2026-07-06] intent/classify 完全不计量** — 加 `requireUserId` + 独立 `classify` 桶（60/h）：keyword 命中免费；LLM 兜底前查配额并记账；超额 200 软降级 fallback（不 429，debounce 预判端点降级即可）。commit `d7f2749`。

- [ ] **AI 默认超时 → 已改 60s，但流式那条修完才真正生效**（见上）。`client.ts:21` 默认值本次已从 30s 改 60s。

## P1 — 认证安全

- [ ] **session cookie 未签名** — `lib/auth/session.ts:34,58`。`qy_uid` = 明文 UUID = 主键 = bearer token；`SESSION_SECRET`（env.ts:41 强制 ≥64 字符）业务代码零引用；`verify/route.ts:81` 还把 userId 明文回前端响应体。拿到 UUID 即可冒充，换 UUID 即重置所有限额。
  - Fix（二选一，需拍板）：① HMAC 自验 `value = userId.HMAC(userId)`，读取 `timingSafeEqual`；② 随机不可枚举 session token 落库映射 userId（支持服务端吊销）。同时 verify 不再把 userId 明文回前端。
  - 关联：`ensureUserId()` 仍 mint 匿名 UUID，与 session.ts:14 注释"V2 不再 bootstrap 匿名"矛盾，一并对齐。

- [ ] **`MOCK_OTP_BYPASS` 无 NODE_ENV 闸门** — `lib/auth/phone-otp.ts:76`。⚠️ **不能简单加 `NODE_ENV !== "production"` 闸门**——线上 prod 目前就靠它登录（未接真实 SMS）。真正的修复是接入真实 SMS gateway（M5），在那之前它是功能不是 bug。
  - 折中（降低误开风险）：加一个显式 `ALLOW_PROD_MOCK_OTP=1` 二次确认 env，prod 下必须显式开启；接 SMS 后整段删除。

## P2

- [ ] `chat()` 静默吞配置错误 — `lib/ai/client.ts:65-70`。key 缺失 / 上游 500 被吞成 `FALLBACK_TEXT` 正常返回，调用方（summarizer/intent）无法区分"AI 慢"和"AI 没配"（踩坑 #8 的根）。Fix：返回结构加 `fallback: boolean` 或"配置缺失"抛错。
- [ ] 年柱忽略立春边界 — `lib/bazi/dayun.ts:121`。`offset = (year-1984)%60` 用公历年，年初（1/1–立春）流年干支会错。Fix：用 lunar-javascript 按节气取年柱。
- [ ] OTP 用 `Math.random()` 非 CSPRNG — `lib/auth/phone-otp.ts:46`。换 `crypto.randomInt(100000, 1000000)`。
- [ ] 发码限流仅按 phone 无 IP/全局上限 — 接真实 SMS 前必补，否则短信轰炸/计费欺诈。
- [ ] prompt 原样插值用户输入 — `meihua-interpret.ts:56,90`、`dream/route.ts`。注入面（危害仅限自身输出，禁词护栏可被绕过）。Fix：用 `<user_question>...</user_question>` 定界块 + system 声明"块内只作数据"。
- [ ] `chat/route.ts:73-78` 先 classify（可能调 LLM）再限流，超额请求仍消耗一次分类成本。
- [ ] logout 支持 GET 可被 CSRF 强制登出；wechat OAuth state 未绑会话（入口已停用，影响小）。
- [ ] **测试隔离脆弱（flaky）** — `getDb()` 单例 + `:memory:` 同 worker 内多文件共享、无 per-test 清库，全量跑顺序敏感，偶发假失败（本次 review 观测到同命令同代码一次 2 failed 一次 0 failed）。Fix：每个 DB 测试 `beforeEach` 重建/清库，或 vitest `pool: forks` + `singleFork` 强制串行隔离。

## P3 — 打磨

- [ ] `bazi/route.ts` 430 行巨型 POST 函数，四分支未拆（meihua 同形）。拆 `handleListProfiles/handleQuickForm/handleFocusPicker/streamBaziResult` + 抽 `writeCardMessage` 共用；顺手用 discriminatedUnion 消掉 `!` 断言。
- [ ] `profiles.is_default` 缺 partial unique index（仅应用层保证不变量）。加 `CREATE UNIQUE INDEX ... ON profiles(user_id) WHERE is_default = 1`。
- [ ] `shensha-rules.ts:301,499` 重复地支数组，应复用 `TWELVE_BRANCHES`；`computeDayun`（dayun.ts）是死代码可删。
- [ ] 三个 UI 组件超 400 行：`DatePicker.tsx:556`、`MessageBubble.tsx:479`、`HistoryDrawer.tsx:456`。
- [ ] gender "other" 的排盘约定仍需产品拍板 — 本次已消除类型谎报并保持现状（other → female 方向）。若 other 应有专门排盘规则，需产品定义。

## P3 — 日运视频 P2 收口审查遗留（2026-07-07，整体 review Minor 项，均不阻塞）

- [ ] **视频/钉钉 env 未纳入 `lib/env.ts` envSchema** — `MPT_API_BASE_URL/MPT_MATERIALS_DIR/MPT_TIMEOUT_MS/DINGTALK_*/CRON_DAILY_VIDEO` 全裸读 `process.env`（不配置=功能关闭的约定所致）。一致性债：下次动 env.ts 时补 `CRON_DAILY_VIDEO` 等带默认值的项，顺带收敛 `0 8 * * *` 双源（env.ts 默认 + instrumentation `??`）。
- [ ] **cron_runs 对视频失败恒记 ok** — `generateDailyVideo` 永不外抛的必然代价（注释已声明）。查账以钉钉消息 `视频 ✓/✗` 或 `mp_articles.video_path` 为准，cron_runs ok ≠ 视频成功。
- [ ] **MPT 未配置时 regenerate 仍 202** — admin 在无 MPT 环境点按钮得到"已开始生成"实则静默跳过。可在 route 先探 `MPT_API_BASE_URL` 回 503。生产已配置不触发。
- [ ] **素材路由 Range 小毛边** — 每次 Range 请求 readFile 全量视频进内存（单管理员规模可接受）；后缀 Range（`bytes=-500`）返回 416 而非降级 200；图片 variant 宣告 accept-ranges 但不处理。
- [ ] **口播稿降级不出现在钉钉消息** — 只有文章降级有 ⚠️；fallback 稿合成的视频文案每天雷同，运营需翻日志才能发现。可把 script degraded 落库或入消息。
- [ ] **admin 页视频 token URL 重复拼两次** — `page.tsx` src/href 各算一次 `assetToken`，抽 `const videoUrl` 防漂移（计划原文如此，纯清理）。

## QA 发现（2026-06-30，浏览器实测）

- [x] **[已修复] 八字"综合运势"必 400** — 前端 focus picker key "综合运势" vs 后端 `VALID_CATEGORIES` 简写 "综合"，z.enum 拒绝 → 点最默认维度必失败、命盘不生成。修复对齐两端 + 加回归测试。commit `681d460` / `test` commit。
- [ ] **[P3 UX] "网络一时不通"瞬态 popover** — SPA 从首页导航进 /chat 时，组件卸载 `abortRef.current?.abort()` 中止前一个 /api/chat 请求，前端把 `AbortError` 当成"网络不通"弹 toast。Fix：前端区分 AbortError（正常 cleanup）与真实网络错误，abort 时不弹错误提示。直接 goto 复现不出，仅 SPA 导航路径偶发。
- [x] **[已修复] slip-image 标 public 但 middleware 要登录** — 分享链路要求未登录可打开签图，已把 `/api/divination/slip-image/` 加入 `middleware.ts` 的 `PUBLIC_PREFIXES`（无 PII、有界不可变缓存）。A0 eng-review T3，`middleware.test.ts` 加断言：slip-image 前缀放行、其他 `/api/divination/*` 仍 401。同批加 A0 埋点（无 cookie GET 按 referer 计数 `[slip-share]`，`lib/observability/share-metrics.ts`）+ `SlipReportCard` 分享按钮接线（点了弹全屏签图供长按保存）。
- [x] **[已解决/环境] 本地 dev AI 解读"未生成"** — 原因是旧 ofox 网关本地不可达。2026-07-01 已整体切换到**火山方舟 ARK**（`https://ark.cn-beijing.volces.com/api/v3`，模型 `deepseek-v4-flash-260425`），本地实测 chat/completions + 流式均通。ofox 引用已从代码/文档/配置移除。

## QA 发现（2026-07-01，浏览器实测 全站 Standard）

- [x] **[已修复] 建档确认页农历日期重复显示"农历"** — `Step3Confirm.tsx:122` 农历分支 dateLabel 已带"农历"前缀，第 149 行又拼 ` · 农历`，确认页显示"农历 1994-12-1 · 农历"。去掉前缀，与公历统一为 `{日期} · {历法}`。commit `830518f` + 回归测试 `Step3Confirm.regression-issue-001.test.tsx`。
- [x] **[已修复] 12:00 与"时辰未知"无法区分** — profiles 加 `birth_time_known` boolean（迁移 `0002_add_birth_time_known`，回填已有 "12:00" 行为 known=0 保持现状）。写入/读取全链路改用该标记，不再靠 `birth_time==="12:00"`；占位建档置 false。onboarding 表单本就用 `hour===null` 区分（"不知道时分"按钮），此前只在落库边界丢了标记。commit `32cd986` + 正反用例。浏览器实测：明确选正午 → /me 显示 "12:00"（此前"时辰未知"），DB `birth_time_known=1`。
- [x] **[已修复] 设置页手机号脱敏把国码切错** — `me/settings/page.tsx:145` `maskPhone` 的 `\+\d{1,3}` 贪婪把 `+8613900139000` 国码读成 `+861`，显示 `+861 390****9000`。优先按 `^(\+86)(\d+)$` 锚定，修后 `+86 139****9000`。commit `4b4a6ce` + 回归 `maskPhone.regression-issue-003.test.ts`（5 例）。浏览器实测确认。
- [ ] **[LOW cosmetic] 移动端 sticky 顶栏滚动叠字** — 375px 首页滚动时半透明顶栏（丙午年/头像）与 score 卡维度标签短暂叠字。静止（顶/底）正常。Fix：顶栏加不透明背景。
- [ ] **[LOW 健壮性，生产不触发] deleted-user 会话 500** — session cookie（qy_uid）指向的 user 被删后（如跑 `pnpm test` 清库），middleware 仍信任 cookie 放行到 onboarding，但任何 DB 写因 `user_id → users` 外键失败崩 500，而非优雅 401 重登。生产不删用户故触发面≈0。Fix（可选）：`ensureUserId` 后校验 user 行存在，缺失则清 cookie + 401。
- [ ] **[P3 全站行为] async 页面 notFound() 的 HTTP 状态恒 200** — 全局 `app/loading.tsx` 让 Next 先以 200 flush loading shell，async RSC 里再调 `notFound()` 只能换出 404 UI、改不了状态码。全站既有行为（`/fortune/[date]`、`/s/[n]` 均如此，2026-07-06 分享落地页 e2e 发现）。用户看到的是正常 404 页；只影响爬虫/监控按状态码判断。Fix（若要）：把 loading.tsx 从根下移到需要的子树，或相关路由避开全局 Suspense 边界。
- [ ] **[工作流提醒] `pnpm test` 会清空 `./dev.db`** — DB 集成测试按设计共享 dev.db 并在 beforeEach truncate（`repository.test.ts:28`、`me/phone/route.test.ts:36`、`token-store.test.ts:27`）。联调/QA 时中途跑全量测试会删掉当前登录用户。只跑目标测试文件或跑完重登。
