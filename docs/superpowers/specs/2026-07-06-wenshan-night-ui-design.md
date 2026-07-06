# 问山「夜山」UI 改版 — 设计 spec

- 日期：2026-07-06
- 背景：品牌已从「轻运 AI」更名「问山」（commit aee1853）。UI 随之从「素笺仙气」（淡紫纸色浅色系）改版为「夜山」（深青墨蓝深色沉浸系），参考用户提供的 "Card I like" 卡片设计（深夜雪山、沉浸式卡片、大圆角、反白 CTA）。
- 可视化提案（用户已批准）：https://claude.ai/code/artifact/661f2a17-944a-4ab9-916f-88ba65315160
- 设计立意：求签问卦是夜深人静的事——深色沉浸回到使用场景本身。「素笺仙气」是晨间的纸，「夜山」是夜里的山。

## 1. 目标与非目标

**目标**
1. 全站 UI 迁移到夜山深色体系：token 层原地换值 + 逐页走查。
2. 首页新做山景 hero（真实雪山夜景摄影 webp + 渐变融底 + 时段问候）。
3. 保留仪式资产：朱印红、书法体、米纸仪式卡（深谷浮纸效果）。

**非目标（下期）**
- canvas 分享物料不动：签图 / 公众号横卡 / 小红书竖图保持米色国风（社交平台讨喜；下期评估统一）。
- 不做浅色/深色双主题——夜山是唯一主题（deliberate 选择，非暗色模式适配）。
- admin-app（尚未实施）不在本 spec 范围；实施时直接用夜山 token。
- 不换字体（serif 标题 + 书法体仪式字保留，深底上衬线更有夜山文人气）。

## 2. 夜山设计 token

### 2.1 核心九色

| 名 | 值 | 用途 |
|---|---|---|
| 夜山·底 | `#0B1B21` | 页面背景（--background） |
| 山岩·面 | `#122931` | 卡片/面板（--card、--color-paper 重定义） |
| 山岩·亮 | `#1A3540` | 悬浮层 / AI 聊天气泡 / hover |
| 雪线 | `#EDF4F3` | 主文字（--foreground） |
| 雾 | `#8FA8A6` | 次级文字（--muted-foreground） |
| 雾·深 | `#5E7775` | 三级文字 / 占位符 |
| 月白 | `#F5F8F7` | 主 CTA 按钮底（--primary），字色 `#0F2A32` |
| 星光金 | `#D8C08D` | 强调色（--accent 替代薰衣草紫）：运势数值、标签、focus ring |
| 朱印红 | `#C0453A` | 印章/仪式（保留，原 token 不动或校正到此值） |
| 签纸米 | `#F6EFDF` | 仪式卡浮纸（保留），纸上墨字 `#3D3629` |

### 2.2 五行色（提亮一档，深底对比度达标）

水 `#8FB6E8` / 金 `#D9C9DC` / 木 `#9CCFA8` / 火 `#E8A0B4` / 土 `#DCBE94`

### 2.3 其他

- **圆角**：--radius 基值 10px → **14px**（全档随动放大，靠拢参考图大圆角）。
- **边框/分隔**：`rgba(237,244,243,0.08)`。
- **阴影**：深底阴影用大模糊低透明黑（如 `0 12px 40px rgba(0,0,0,0.45)`），米纸卡必须带投影（浮纸效果）。
- **对比度**：全部文字/底组合过 WCAG AA（4.5:1 正文、3:1 大字）；五行色仅用于图形/大字不用于小正文。

## 3. Token 迁移映射（globals.css 原地换值）

| 旧（素笺仙气） | 新（夜山） | 说明 |
|---|---|---|
| --color-paper / --color-bg-paper / --color-paper-base `#faf5fb` | `#122931` | 卡片底全站自动切换 |
| --color-paper-warm `#fefdfe` | `#1A3540` | 提亮面 |
| --color-ink-plum `#4a3d5c` | `#EDF4F3` | 主文字反转 |
| --color-ink-mist `#574966` | `#C7D6D4`（雪线降半档） | |
| --color-ink-fade `#8a7ea0` | `#8FA8A6` | 次级文字 |
| --color-ink-ghost `#a69ab8` | `#5E7775` | 三级文字 |
| --color-accent-lavender `#c9a1d9` | `#D8C08D` 星光金 | 强调换向 |
| --color-accent-plum `#8b5d8b` | `#D8C08D`（同上收敛） | |
| --color-accent-bagua `#9b8ebf` | `#8FA8A6` | 降为中性 |
| --color-wuxing-* 五色 | §2.2 提亮版 | |
| shadcn :root token（--background/--card/--primary/--ring…） | 按 §2.1 对应 | shadcn 组件自动跟随 |
| 仪式特化 token（抽签米黄/八字古铜/解梦夜空/红朱印章） | **不动** | 仪式资产保留；解梦夜空天然契合 |

- 语义漂移说明：--color-paper 更名不现实（引用面大），**保留变量名、注释标注「夜山改版后 paper=山岩面」**。
- `.dark` variant / 双主题机制不启用。

## 4. 组件与页面规范

### 4.1 组件

- **主 CTA**：月白底 `#F5F8F7` + 深青字 `#0F2A32`，胶囊形（999px），全页面同屏只出现一个反白 CTA。
- **次按钮**：透明底 + `rgba(237,244,243,0.22)` 描边。
- **标签/chip**：星光金 12% 透明底 + 星光金字。
- **聊天气泡**：问山（assistant）= 山岩·亮 `#1A3540` 左上小圆角；用户 = 月白底深青字右下小圆角。
- **仪式卡**（SlipReportCard / 八字报告等）：签纸米底 + 墨字 + 朱印，外加深底投影（浮纸）。
- **数据展示**（运势分/七维柱/八属性）：数值用星光金 + serif；柱图轨道 `#1A3540`、填充星光金或五行色。
- **BottomNav**：`rgba(11,27,33,0.85)` + backdrop-blur，激活项雪线白；tab 命名：今日 / **问山**（原聊天）/ 运势 / 我的。
- **focus ring**：星光金 2px。

### 4.2 首页 hero（新做）

- 真实雪山夜景摄影 2-3 张（Pexels 免版权，压 webp 各 <150KB，`public/mountains/`），`next/image` + 模糊占位。
- 底部线性渐变融入 `#0B1B21`（参考图右卡手法），文字叠图带 text-shadow。
- 问候语按时段（早安/午后/晚上好）+ 日期干支行。
- hero 下方：日运卡 → 幸运四属性 grid → 「问一签」主 CTA → 功能入口。

### 4.3 页面走查清单（逐页修硬编码色/对比度）

首页 / chat（含各仪式卡挂载态）/ fortune/[date] / onboarding 全流程 / me + me/profiles / s/[n] 分享落地页 / about / legal/terms / legal/privacy / feedback / not-found / error / loading。

### 4.4 系统层

- `app/manifest.ts`：theme_color / background_color → `#0B1B21`。
- layout `<meta name="theme-color">` → `#0B1B21`。
- 微信内置浏览器实测一轮（深色下 cookie 提示、输入框自动填充底色等 UA 差异）。

## 5. 错误处理 / 风险

- **对比度回归**：token 换值后个别组件出现深字深底（原 hardcode 紫字）→ 走查清单逐页目检 + 对关键组合跑对比度计算。
- **图片加载失败**：hero 图 onError 降级为纯渐变（渐变本身即完整视觉，图挂了不破相）。
- **canvas 物料与 UI 风格暂时不一致**：接受（spec §1 非目标），分享图的米色国风独立成立。
- **第三方组件（shadcn/Select 等）**：跟随 token；深色下弹层阴影需手动校（--popover）。

## 6. 测试

1. 现有组件测试断言结构/文案为主，颜色改动预期零破坏；快照类若有随改随更。
2. `pnpm typecheck && pnpm test` 全量回归不掉（1438 基线）。
3. 手动走查 §4.3 清单逐页（桌面 + 移动视口 + 微信内置浏览器）。
4. hero 图片：慢网模拟（模糊占位可见）、断图降级验证。

## 7. 分期与部署

1. **Task 层**：token 换值 → 首页 hero → 逐页走查修补 → manifest/meta → 回归。
2. 部署随下一次全量 rsync + `--no-cache` 重建（与 mp-daily/更名一批上线；`.env.prod` 的 `NEXT_PUBLIC_APP_NAME=问山` 同批改）。
3. 下期候选：canvas 物料夜山版、admin-app 夜山实现、双主题（如有用户诉求）。

## 实现偏差记录（2026-07-07 实现时）

1. **BottomNav 维持 3 tab**（今日/问山/我的），spec §4.1 的「运势」独立 tab 涉及信息架构变更，本期不做——fortune 仍由首页卡片进入。
2. **WatercolorDot 保留组件与 prop 名**，色板从粉紫水彩改为夜山光晕（金/粉/青低透明），调用方零改动。
3. **`.dark` 块标注保留而非删除**——shadcn ui 组件（button/input/textarea/select）内有 `dark:` 前缀类，删块有风险；已加注释声明夜山是唯一主题。
4. **--color-ink-ghost 提亮为 #86A19F**（spec 定的 #5E7775 对比度不达标，on #1A3540 仅 2.69:1，调整后 4.68:1 过 AA）。
5. **hero 图按机器实测选定**：hero-1 = Pexels #1366919（黄昏雪峰），hero-2 = Pexels #933054（暮光山影）；渐变终点用 var(--color-night-bg) 而非硬编码。
6. **hover 提亮色 #1F3D49 暂为硬编码**（3 处，无对应 token）——下期若继续扩展深色组件建议收敛为 --color-night-hover token。
7. **仪式卡外阴影统一 rgba(0,0,0,0.45) 浮纸投影**；SlipResultCard/MeihuaResultCard 内部五行签级配色（含粉色系）判定为仪式内部资产保留。
8. **顺手修复**：更名遗漏的拆字残留（「轻 运 分 数」→「今 日 运 势」、「轻 运 解 读」→「问 山 解 读」）、chat 页头「AI 问答」→「问山」、schema.test 与 cron 补跑撞车的测试隔离 bug。
