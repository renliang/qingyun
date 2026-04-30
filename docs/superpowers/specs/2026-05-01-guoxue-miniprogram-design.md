# 国学小程序版（V3.0）— 设计文档

**日期**：2026-05-01
**作者**：edy（结对：Claude Code）
**状态**：待实施
**前置文档**：`2026-04-27-qingyun-full-impl-design.md`（V2.0 Web 版总设计，作为本次重构基线）

---

## 1. 概要

### 1.1 变更目标

把现有 Next.js 14 Web 形态（轻运 AI / qingyun-ai V2.0）扩展为 **微信小程序 + Web 双端形态**，并在产品定位上从"占卜算命"转型为"**国学文化解读**"，使产品能通过微信小程序公开市场审核。

### 1.2 当前状态（迁移基线）

- Next.js 14 + React + Tailwind + shadcn 单体 Web 工程
- 4 个核心功能：八字 / 梅花易数 / 抽签 / 解梦 + Chat + 每日/每周/每月运势
- SQLite + Drizzle，单文件挂 Docker volume
- 已有：手机号 OTP 登录（mock）+ 公众号 OAuth
- 部署：腾讯云单实例 Docker，`192.144.226.27:3000`

### 1.3 目标产物（V3.0）

- **微信小程序**：5 个 tab（今日 / 命盘 / 雅集 / 问道 / 我），通过审核可在小程序公开市场上线
- **Web**：现有 Next.js 保留，作为公众号 H5 入口和合规逃生通道
- **后端**：独立 Hono 服务，Postgres 数据库
- **统一身份**：基于微信开放平台 `unionid` 跨小程序 / 公众号 / Web 同账号

---

## 2. 上线策略

### 2.1 上线场景：上微信公开市场（最严合规口径）

任何人扫码 / 搜索都能进入。审核不可能放水，必须严格按"非算命"产品过审。

### 2.2 包装深度：中度（保功能、重塑话术）

| 维度 | 中度包装做什么 |
|---|---|
| 功能 | 4 个核心 + Chat 全保留，结构基本不动 |
| AI 输出 | 彻底重写：从"运势预测 / 财运吉凶"改为"古人观念中此格局如何 / 文化典故 / 自我反思引导" |
| UI 文案 | 所有"运势 / 吉凶 / 改运 / 大运"字眼替换；命名采用古意（"今日宜知 / 雅集 / 问道"） |
| 合规标注 | 所有命盘 / 解读页底部红字"文化解读·仅供参考·非占卜决策依据" |
| 类目 | 主报"教育—文化教育"，备报"工具—生活服务" |
| 运势模块 | **整体砍除**，替换为「国学日历」（今日宜知 + 节气讲解 + 当日典故） |

预期：第一次提审被驳回的概率 30-50%，准备 2-3 轮申诉文案。

### 2.3 商业模式：v1 全免费（付费钩子预留）

v1 不开任何付费墙，但数据模型预留：
- `users.vip_until` `users.vip_tier` 字段
- `ai_calls` 全量记账（每次调用的 token 数 + 美元成本）
- `user_quota` 当日次数限流（chat 30/天、divination 5/天）

未来 v1.1 上付费时，UI 加付费墙、middleware 看 `vip_until > now()` 放行，零返工。

---

## 3. 技术架构

### 3.1 Monorepo 结构

```
occult/                                       ← 项目根（pnpm workspace + turborepo）
├── web/                                      ← 现有 Next.js 14（保留，仅做前端 SSR）
│   ├── app/{chat,fortune,me,onboarding,...}  ← 现有页面
│   └── (原 app/api/* 已迁出，留超薄代理或直接删除)
│
├── miniapp/                                  ← 新 Taro 4.x React 工程
│   ├── src/pages/{today,bazi,yaji,wendao,me}
│   ├── src/components/                       ← 国学皮肤组件（NutUI-React-Taro 当底）
│   └── project.config.json
│
├── api-service/                              ← 新独立 Node 后端（Hono + Drizzle）
│   ├── src/routes/{chat,divination,calendar,auth,...}
│   ├── src/middleware/                       ← unionid auth / rate limit / cors / lexicon-filter
│   └── src/server.ts                         ← Hono entry
│
└── packages/
    ├── core/                                 ← 业务核心（八字算法、梅花算法、prompt 模板、env、validator、lexicon-filter）
    │   └── 现有 lib/{bazi,profile,fortune,ai,...} 全部迁来，零业务改动
    ├── db/                                   ← Drizzle schema + Postgres migrations
    ├── auth/                                 ← unionid + openid 鉴权 helper
    └── ui-tokens/                            ← 国学水墨极简 design token（Tailwind config + SCSS 变量同源）
```

**包管理器**：pnpm 9.x（已用）+ workspaces。
**构建编排**：turborepo（理由：缓存命中率高，build 速度对小团队差异显著）。

### 3.2 后端拓扑

| 服务 | 域名 | 备案 | 运行 | 说明 |
|---|---|---|---|---|
| Web (Next.js) | `www.xxx.com` | ICP 必需 | 腾讯云 Docker / Vercel | SSR + 公众号 H5 入口 |
| API Service | `api.xxx.com` | ICP 必需 | 腾讯云 Docker（PM2） | Hono，所有业务 API |
| Postgres | 内网 | — | 腾讯云 TDSQL-C 或自建 PG 16 Docker | 仅 API Service 可访问 |
| 小程序 | `xxx.weixin.qq.com` | 微信小程序备案（独立流程） | 微信平台 | 通过 `request 合法域名` 白名单访问 `api.xxx.com` |

### 3.3 关键技术选型

| 决策点 | 选择 | 理由 |
|---|---|---|
| 小程序框架 | Taro 4.x React | 复用 React 心智 + 业务逻辑 80% 直接共享；社区成熟 |
| 后端框架 | Hono | 比 Express 轻、TS 一等公民、middleware 模型清晰 |
| 数据库 | Postgres 16 | SQLite 单机限制；多端共用必须中央化 |
| 小程序 UI 库 | NutUI-React-Taro | 京东系，Taro 适配维护积极；Taroify 备选 |
| ORM | Drizzle（沿用） | 现有迁移成本最低，PG/SQLite 双 dialect 支持 |
| 部署编排 | Docker Compose（沿用） | 单机够用，量起来再上 K8s |

---

## 4. 信息架构 + 视觉皮肤

### 4.1 5 个 Tab

| Tab | 命名 | 替代了什么 | 主要内容 |
|---|---|---|---|
| 1 | **今日** | 每日/每周/每月运势 | 国学日历：今日宜知一句（《周易》《论语》等出处）、节气讲解、当日典故 |
| 2 | **命盘** | 八字 | 个人命盘 → AI"文化解读"（古人观念中此格局的含义、五行哲学讲解） |
| 3 | **雅集** | 占卜工具入口 | 三个子页：梅花鉴赏 / 古签鉴赏 / 梦境典释 |
| 4 | **问道** | Chat | 国学知识 AI 助手；prompt 严控不输出"吉凶 / 财运 / 改运"结论 |
| 5 | **我** | (沿用) | 命盘存档、收藏典故、设置、用户协议 / 隐私协议入口 |

**命名思路**：全部避开"算 / 卜 / 占 / 凶吉 / 运势"字眼。"雅集"取文人雅集之意；"问道"取古人学问语境；"今日宜知"取古人黄历语境。

### 4.2 水墨极简 Design Tokens（`packages/ui-tokens/`）

```ts
// tokens.ts
export const tokens = {
  color: {
    bg:        '#FAFAFA',   // 主背景
    surface:   '#FFFFFF',   // 卡片
    ink:       '#1A1A1A',   // 主文字 / 主色
    inkSoft:   '#666666',   // 次文字
    inkMute:   '#999999',   // 辅助文字
    border:    '#E5E5E5',   // 描边
    accent:    '#C8102E',   // 朱砂红，仅点缀（页面占比 ≤ 5%）
    divider:   '#EEEEEE',
  },
  font: {
    title:  '"Songti SC", "Source Han Serif SC", serif',
    body:   '"PingFang SC", "Helvetica Neue", sans-serif',
    mono:   '"SF Mono", monospace',
  },
  radius: { sm: '4px', md: '8px', lg: '12px' },
  space:  { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '32px' },
} as const;
```

- **Web**：`tailwind.config.ts` 引用 tokens，覆盖现有 `globals.css` 里 oklch token
- **小程序**：`packages/ui-tokens` 同时输出 `.scss` 变量给 Taro

---

## 5. 合规话术系统（生命线）

### 5.1 `lexicon-filter`（`packages/core/lexicon-filter.ts`）

后置过滤模型输出，把高风险词替换为合规词：

```ts
const REPLACEMENTS: Record<string, string> = {
  '运势': '机遇',
  '财运': '财源相关象征',
  '凶吉': '吉凶意象',
  '吉': '正面意象',
  '凶': '反面意象',
  '改运': '转化',
  '大运': '周期变化',
  '桃花运': '人际机缘',
  '算命': '文化解读',
  '占卜': '古文化体验',
  '命中注定': '古人观念中所说的命格',
  // ... 持续维护
};
```

**100% 测试覆盖**（合规生命线）：每个替换词对都有 unit test，含边界（标点 / 多次出现 / 否定语境）。

### 5.2 Prompt 系统层重写

所有 AI 调用的 system prompt 强制声明：

> 你是国学文化解读助手。输出风格必须是文化讲解 + 历史背景 + 用户自我反思引导。
> **禁止**：给出预测、吉凶判断、改运建议、财运结论、桃花运结论、健康预测。
> **必须**：引用古籍出处（《周易》《论语》《史记》等）；解释文化背景；引导用户自行思考。

每个功能模块（八字 / 梅花 / 抽签 / 解梦 / chat）的 system prompt 都按此模板重写，放 `packages/core/prompts/`。

### 5.3 UI 强制标注

- 所有命盘 / 解读 / 雅集页底部固定显示：
  > **文化解读·仅供参考，非占卜决策依据**
  - 颜色：accent (#C8102E) 红字
  - 字号：12px
  - 不可关闭、不可滚动出视野（fixed 或 sticky 跟随）
- 用户协议 / 隐私协议页（"我"tab 入口）必填，审核硬性要求

### 5.4 审核类目申报

- **主报**：教育 → 文化教育 → 国学 / 传统文化
  - 风险：该类目通常要求营业执照含"教育""培训""文化传播"相关经营范围；部分子类还要求增值电信业务许可（ICP 增值）
  - 如果资质不全，主报会直接卡在类目申请环节
- **备报**：工具 → 生活服务 → 生活百科 / 生活工具
  - 兜底类目，对资质要求最低（普通企业/个体工商户营业执照即可）

**实施建议**：M0 阶段先确认手头营业执照经营范围。若不含教育/文化传播 → 直接备报路径上线，不浪费时间走教育申报。

---

## 6. 数据模型

### 6.1 核心表（Postgres，`packages/db/schema.ts`）

```ts
users {
  id            uuid PK
  unionid       text UNIQUE NULL    -- 微信开放平台统一 id
  openid_mini   text UNIQUE NULL    -- 小程序 openid
  openid_oa     text UNIQUE NULL    -- 公众号 openid
  phone         text UNIQUE NULL    -- 可选，召回用
  vip_until     timestamptz NULL    -- D 模式钩子，v1 全 NULL
  vip_tier      text DEFAULT 'free' -- free | standard | premium
  created_at    timestamptz
  last_seen_at  timestamptz
}

profiles {                          -- 沿用现有结构
  id, user_id (FK), name, gender,
  birth_date_utc, birth_is_leap_month,
  bazi_pillars (jsonb),
  ...
}

conversations { id, user_id, title, created_at }
messages      { id, conversation_id, role, content, created_at }

divinations {                       -- 现 4 类合并
  id, user_id, profile_id (FK NULL),
  type            text,             -- bazi | meihua | qianwen | dream
  input           jsonb,
  ai_output_raw   text,             -- 原始模型输出（审计用）
  ai_output       text,             -- 经 lexicon-filter 过滤后的输出（用户看）
  created_at
}

daily_calendar {                    -- 国学日历（替代运势）
  date            date PK,
  ganzhi          text,             -- 乙酉年丙寅月...
  jieqi           text NULL,
  yi_zhi_quote    text,
  yi_zhi_source   text,             -- 出处（如《周易》）
  story           text,             -- 当日典故
  generated_by    text              -- ai | manual
}

ai_calls {                          -- 成本钩子
  id, user_id, model, prompt_tokens, completion_tokens,
  cost_usd numeric(10,6), latency_ms, created_at
}

user_quota {                        -- rate limit
  user_id PK, day date PK,
  chat_count, divination_count, dream_count
}

subscriptions {                     -- 小程序订阅消息授权
  id, user_id, template_id, status, expires_at
}

saved_items {                       -- 我的收藏
  id, user_id, kind, ref_id, snapshot jsonb, created_at
}
```

### 6.2 SQLite → Postgres 迁移

**主要 schema 改动**：
- `INTEGER` 时间戳 → `TIMESTAMPTZ`
- `TEXT` 长字段加 `VARCHAR(n)` 约束（Postgres 强类型）
- JSON 字段从 string 改 `JSONB`
- 主键 uuid 不再用 `text`，改 PG 原生 `uuid` 类型
- 索引重生成（PG 索引 hint 跟 SQLite 不一样）

**迁移脚本**：`scripts/migrate-sqlite-to-pg.ts`
1. 从生产 SQLite dump 全表
2. 在测试 PG 库 import
3. schema validator 校验所有 row 满足新 schema
4. 上线时停服 30 分钟切换 + 24h 双写过渡（API Service 同步写两个 DB）

### 6.3 v1 付费钩子（不开但留好）

- middleware 拦截：
  ```
  IF user_quota[user_id, today].divination_count >= 5
    AND user.vip_until < NOW():
    RETURN 402, { code: 'QUOTA_EXCEEDED' }
  ```
- v1：UI 收到 402 显示"今日体验额度已用完，明天再来"
- v1.1：UI 改成"开通会员解除限制" + 接微信支付

---

## 7. 认证体系

### 7.1 unionid 模型

注册微信开放平台（300 元一次性认证），把小程序 + 公众号绑到同一个开放平台账号下。同一真人在小程序 / 公众号 / Web 都拿到同一个 `unionid`。

`users.unionid` 是跨端身份的"主键候选"（实际 PK 是 uuid，但 unionid 加 UNIQUE 索引）。

### 7.2 三入口流程

```
小程序入口：
  wx.login() → code → POST api.xxx.com/auth/wechat-mini
    → code2session(appid, secret, code)
    → 拿到 { openid, unionid, session_key }
    → upsert users by unionid
    → 返回 { session_token, user }

公众号 H5（Web）入口：
  公众号 OAuth → /api/auth/wechat-oa/callback
    → 拿到 { openid_oa, unionid }
    → upsert users by unionid
    → set cookie qy_uid

Phone OTP（保留为次要）：
  POST /auth/phone-otp/verify
    → 找 phone 绑定的 user，没有则建匿名 user
    → 用户后续登录小程序时若 unionid 匹配的 user.phone == 该 phone，自动合并
```

### 7.3 账号合并冲突

unionid 找到的 user 与 phone 找到的 user 不同时：
- **以 unionid user 为主**（保留）
- phone user 的 `profiles` / `conversations` / `divinations` / `saved_items` 通过 `user_id` 改键迁移
- 合并完成后删除 phone user

合并操作走事务 + 审计日志，便于事后排查。

---

## 8. 实施路线（≈ 11 周单人节奏）

| Milestone | 时长 | 内容 | 阻塞依赖 |
|---|---|---|---|
| **M0 · 前置** | 1 周 | 敲定品牌名 + 注册 .com 域名；注册微信开放平台（300 元认证）/ 申请小程序号 / 域名 ICP 备案 / 起 PG 实例；确认营业执照经营范围决定类目主备报 | — |
| **M1 · Monorepo 重组** | 1 周 | pnpm workspace；现 `lib/*` 迁 `packages/{core,db,auth,ui-tokens}`；web 跑通 typecheck/test | — |
| **M2 · API Service + PG 迁移** | 1.5 周 | 起 Hono 服务；迁 `app/api/*`→Hono routes；schema 适配 PG；写 SQLite→PG 迁移脚本；双服务版部署 | M1 |
| **M3 · 小程序骨架 + Auth** | 1.5 周 | Taro 4.x React 项目；`wx.login`→`/auth/wechat-mini`；unionid 体系打通 | M0 开放平台审核 |
| **M4 · 小程序 5 个 tab** | 3 周 | 今日（国学日历 + cron 生成）/ 命盘 / 雅集 / 问道（Taro SSE 见风险）/ 我 | M2 |
| **M5 · 国学包装 + 合规化** | 1 周 | `lexicon-filter` 实现 + 全 prompt 重写 + 红字标注全覆盖 + 类目申报材料 | M4 |
| **M6 · 测试 + 提审** | 2 周 | 内审 + 体验版灰度 + 代码包瘦身 + 提交审核 + 申诉准备 | M5 |

**并行机会**：M0 跑认证 + 备案的同时做 M1/M2（不依赖微信侧）。

---

## 9. 风险

| 风险 | 概率 | 杀伤 | 缓解 | 兜底 |
|---|---|---|---|---|
| 审核驳回 | 高 | 高 | 合规话术系统 + 类目主报教育 + 申诉文案准备 | 被驳的功能砍出小程序，留 Web/H5 |
| **教育类目资质不足** | 中 | 高 | M0 先确认营业执照经营范围；不足则直接备报"工具—生活服务" | 走备报，不强求教育类目 |
| Taro SSE 流式不支持 | 高 | 中 | `wx.request enableChunked` + 自解 SSE | v1 改非流式（loading 转圈），v1.1 优化 |
| 小程序代码包 2MB 限制 | 中 | 中 | 每 tab 独立分包；图标走网络图片；NutUI 按需引入 | 砍冷门图标/字体 |
| 开放平台认证 / ICP 备案延期 | 中 | 中 | M0 第一天双线启动 | 推 M3，但 M1/M2 不阻塞 |
| **小程序中文字体渲染**（Songti SC 在 Android 微信里 fallback 到系统字体） | 高 | 低 | 标题字体改用 web-font 注入（思源宋体子集，按页面常用字裁剪 < 200KB），或接受 Android 端默认字体降级 | Android 端用系统宋体 fallback |
| **`lexicon-filter` 替换后中文不通顺** | 中 | 低 | 替换后跑一次轻量 LLM"语句通顺修饰"（成本可控，每次 < 100 tokens）；100% 测试时校验语法合理性 | 接受少量不通顺，由人工运营回收典型 case 加规则 |
| SQLite → PG 数据迁移丢数 | 低 | 高 | dump 备份 + 本地全量验证 + 24h 双写过渡 | 从 SQLite dump 恢复 |

---

## 10. 测试策略

| 范围 | 工具 | 覆盖目标 |
|---|---|---|
| `packages/core` | vitest | **100%**（八字 / 梅花 / 文化解读 prompt / lexicon-filter / profile 仓储） |
| `packages/db` | testcontainers + vitest | schema 迁移 + Drizzle 查询 |
| `api-service` | Hono testing helper + 临时 PG | 每个 route 集成测试 |
| `web` | 现有 vitest | SSR 关键路径 snapshot |
| `miniapp` | Taro Jest + 微信开发者工具 CLI | 单元 + 关键页面 e2e |
| **`lexicon-filter`** | vitest | **100%**（合规生命线，覆盖所有黑名单词 + 边界） |

---

## 11. 提审 Checklist（M6 不齐不提审）

- [ ] 类目"教育—文化教育"申报材料齐全
- [ ] 所有命盘/解读/雅集页底部红字"文化解读·仅供参考·非占卜决策依据"全覆盖
- [ ] 用户协议 + 隐私协议页（小程序硬性要求）
- [ ] 小程序代码包：main < 2MB，总 < 20MB
- [ ] `api.xxx.com` HTTPS + ICP 备案 + 在小程序合法域名白名单
- [ ] `lexicon-filter` 测试 100% 通过
- [ ] 至少 5 名内测用户走完全流程无 bug
- [ ] 5 名内测用户中至少 2 名在微信扫码场景测试过（非开发者工具）

---

## 12. 不在本设计范围内（YAGNI）

显式排除，避免范围蠕动：

- **小程序内付费墙**：v1 不开（钩子在数据层留好），v1.1 再设计 UI 流程
- **小程序流量主广告**：DAU 门槛 1000，v1 必然达不到，不实现
- **抽签 / 梅花 v1.1 升级**：v1 都按"古籍鉴赏"包装实现，v1.1 再研究是否需要更深度功能
- **用户内容（UGC）**：不做评论 / 论坛 / 用户分享，避免内容审核负担
- **付费购买大师真人解读**：不引入第三方人员，避免资质问题
- **直播 / 视频内容**：v1 仅文字 + 静态图
- **支付宝 / 抖音小程序**：Taro 理论支持多端编译，但 v1 只跑微信端，其它端等微信稳定后再说

---

## 13. 后续 v1.1 钩子（v1 留好但不做）

实现 v1 时只做"数据 + 接口预埋"，UI / 业务逻辑等 v1.1 实施：

- `users.vip_until` `users.vip_tier` 字段（付费墙）
- `ai_calls` cost 全量记账（运营后台 / 财务对账）
- `subscriptions` 表（小程序订阅消息授权，v1.1 接入推送）
- `saved_items` 表（v1.1 加分享卡片功能）
- 国学日历内容 `generated_by = 'manual'` 字段（v1.1 加内容运营后台）

---

## 14. 关联文档

- 视觉皮肤 mockup：`.superpowers/brainstorm/80682-1777558638/content/visual-style.html`（A 水墨极简）
- 信息架构 mockup：`.superpowers/brainstorm/80682-1777558638/content/info-architecture.html`（5 tab）
- V2.0 Web 版总设计（迁移基线）：`docs/superpowers/specs/2026-04-27-qingyun-full-impl-design.md`
- V1 实施计划：`docs/superpowers/plans/2026-04-24-qingyun-ai-{p1-skeleton,p2-features}.md`
