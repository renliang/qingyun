# 问山「夜山」UI 改版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 全站 UI 从「素笺仙气」浅色系迁移到「夜山」深青沉浸系（token 换值 + 首页山景 hero + 逐页硬编码色清理），canvas 分享物料不动。

**Architecture:** 三层推进——① globals.css token 层原地换值（引用 token 的组件自动变）；② su 基础组件与 BottomNav 夜山化；③ 按页面群清理硬编码粉紫色（统一映射规则表）。仪式资产（朱印/书法体/米纸卡/仪式特化 token）原样保留。

**Tech Stack:** Tailwind CSS v4（@theme inline token）、shadcn token、next/image。无新依赖。

**Spec:** `docs/superpowers/specs/2026-07-06-wenshan-night-ui-design.md`（含夜山九色 §2.1、迁移映射 §3）

---

## 全局色值映射规则（所有 task 共用，替换硬编码色时查这张表）

| 旧值（大小写不敏感） | 新值 | 语义 |
|---|---|---|
| `#c9a1d9`（薰衣草紫） | `var(--color-accent-lavender)`（已重定义为 #D8C08D） | 强调 → 星光金 |
| `#8b5d8b` / `#9b8ebf` | `var(--color-accent-plum)` / `var(--color-accent-bagua)` | 同上收敛 |
| `#F0B8C8`（粉，渐变按钮常用） | `#F5F8F7` 月白（且按钮字色改 `#0F2A32`） | CTA 反白 |
| `#faf5fb` / `#fefdfe`（纸白） | `var(--color-paper)` / `var(--color-paper-warm)` | 面板 |
| `#ffe8f0` / `#e8e4ff` / `#e4f0ff`（浅色氛围渐变） | 夜山渐变（见 Task 1 body 背景） | 氛围 |
| `rgba(200,170,220,*)` / `rgba(201,161,217,*)`（紫阴影） | `rgba(0,0,0,0.45)` 系（--shadow-* 已重定义） | 阴影 |
| `rgba(196,186,221,0.4)`（hairline） | `rgba(237,244,243,0.10)` | 描边 |
| 文字色硬编码 `#4a3d5c`/`#574966`/`#8a7ea0` | 对应 ink token（已重定义为浅色） | 文字 |
| **不换**：`--color-ritual-*` 全系、`#a83333` 朱印、米黄/古铜/夜空仪式色 | — | 仪式资产 |

通用原则：能改成 token 引用就改 token（治本）；纯装饰一次性值直接写夜山新值。每改完一个文件目检该页面。

---

### Task 1: token 层大切换（globals.css + manifest + viewport）

**Files:**
- Modify: `app/globals.css`（62-122 行素笺 token、124-157 行 shadcn :root、193-239 行 base/utilities）
- Modify: `app/manifest.ts:17-18`、`app/layout.tsx:51`

- [ ] **Step 1: 替换 @theme inline 中「素笺仙气」token 块（globals.css 原 57-121 行区域）为夜山版**

```css
  /* ===== 夜山 Night Ridge 设计语言（2026-07 问山改版）===== */
  /* 变量名保留素笺时代命名（引用面大），值全部切换夜山：
     paper=山岩面 / ink=雪线文字（反转）/ accent=星光金 */
  --color-ink-plum: #EDF4F3;   /* 雪线 · 主文字 */
  --color-ink-mist: #C7D6D4;   /* 雪线降半档 */
  --color-ink-fade: #8FA8A6;   /* 雾 · 次级文字 */
  --color-ink-ghost: #5E7775;  /* 雾深 · 三级文字 */

  /* 强调色 → 星光金 */
  --color-accent-lavender: #D8C08D;
  --color-accent-plum: #D8C08D;
  --color-accent-bagua: #8FA8A6;

  /* 五行色（提亮一档，深底可读） */
  --color-wuxing-water: #8FB6E8;
  --color-wuxing-metal: #D9C9DC;
  --color-wuxing-wood: #9CCFA8;
  --color-wuxing-fire: #E8A0B4;
  --color-wuxing-earth: #DCBE94;

  /* 面板色（原纸色） */
  --color-paper-base: #122931;
  --color-paper-warm: #1A3540;
  --color-paper: #122931;
  --color-bg-paper: #0B1B21;

  /* 夜山补充 token */
  --color-night-bg: #0B1B21;
  --color-night-panel: #122931;
  --color-night-panel-2: #1A3540;
  --color-night-line: rgba(237, 244, 243, 0.08);
  --color-night-cta: #F5F8F7;
  --color-night-cta-text: #0F2A32;
  --color-night-gold: #D8C08D;
  --color-night-snow: #E8EEF0;
```

仪式特化 token（--color-ritual-* 全部）与 --tracking-*、--ease-suit **保持原文不动**。

- [ ] **Step 2: 同文件更新阴影与圆角 token**

```css
  /* 卡面圆角（radius-card 16→20 贴大圆角） */
  --radius-chip: 10px;
  --radius-card: 20px;
  --radius-surface: 32px;

  /* 夜山阴影（原仙气紫阴影 → 深底黑阴影） */
  --shadow-glass: 0 8px 24px rgba(0, 0, 0, 0.35);
  --shadow-pill: 0 2px 16px rgba(0, 0, 0, 0.4);
  --shadow-float: 0 20px 60px rgba(0, 0, 0, 0.5);
```

- [ ] **Step 3: 替换 shadcn `:root` 块（原 124-157 行）关键值**（.dark 块保持不动，不启用）

```css
:root {
  --background: #0B1B21;
  --foreground: #EDF4F3;
  --card: #122931;
  --card-foreground: #EDF4F3;
  --popover: #1A3540;
  --popover-foreground: #EDF4F3;
  --primary: #F5F8F7;
  --primary-foreground: #0F2A32;
  --secondary: #1A3540;
  --secondary-foreground: #EDF4F3;
  --muted: #1A3540;
  --muted-foreground: #8FA8A6;
  --accent: #1A3540;
  --accent-foreground: #D8C08D;
  --destructive: oklch(0.577 0.245 27.325);
  --border: rgba(237, 244, 243, 0.1);
  --input: rgba(237, 244, 243, 0.14);
  --ring: #D8C08D;
  --chart-1: #D8C08D;
  --chart-2: #8FB6E8;
  --chart-3: #9CCFA8;
  --chart-4: #E8A0B4;
  --chart-5: #DCBE94;
  --radius: 0.875rem; /* 10px → 14px，全档随动（spec §2.3） */
  --sidebar: #122931;
  --sidebar-foreground: #EDF4F3;
  --sidebar-primary: #F5F8F7;
  --sidebar-primary-foreground: #0F2A32;
  --sidebar-accent: #1A3540;
  --sidebar-accent-foreground: #EDF4F3;
  --sidebar-border: rgba(237, 244, 243, 0.1);
  --sidebar-ring: #D8C08D;
}
```

- [ ] **Step 4: 替换 @layer base 的 body 背景（原 197-208 行）与 @layer utilities 的 .glass/.hairline**

```css
  html,
  body {
    @apply font-sans;
    color: var(--color-ink-plum);
    background:
      radial-gradient(ellipse 70% 45% at 50% 0%, #10303a 0%, transparent 65%),
      radial-gradient(ellipse 55% 40% at 85% 8%, rgba(216, 192, 141, 0.06) 0%, transparent 60%),
      linear-gradient(180deg, #071318 0%, #0b1b21 40%, #0b1b21 100%);
    background-attachment: fixed;
    min-height: 100dvh;
  }
```

```css
  .glass {
    background-color: rgba(11, 27, 33, 0.78);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
  }
  .hairline {
    border: 0.5px solid rgba(237, 244, 243, 0.1);
  }
```

- [ ] **Step 5: manifest 与 viewport theme-color**

`app/manifest.ts`：`background_color: "#0B1B21"`、`theme_color: "#0B1B21"`，注释「theme_color 用夜山底色」。
`app/layout.tsx:51`：`themeColor: "#0B1B21"`。

- [ ] **Step 6: 回归 + 目检**

Run: `pnpm typecheck && pnpm vitest run`
Expected: 1438 基线全过（token 换值不碰结构）
Run: `pnpm dev` 后浏览器开首页/chat/me —— 页面已整体变深，允许存在个别粉紫硬编码残留（后续 task 清理），但不允许白底白字不可读。

- [ ] **Step 7: Commit**

```bash
git add app/globals.css app/manifest.ts app/layout.tsx
git commit -m "feat(ui): 夜山 token 层切换 — 素笺仙气全量换值 + shadcn root + body 夜山渐变 + radius 14"
```

---

### Task 2: su 基础组件 + BottomNav 夜山化

**Files:**
- Modify: `components/su/GlassCard.tsx`、`components/su/WatercolorDot.tsx`、`components/su/Sparkle.tsx`、`components/su/Divider.tsx`、`components/su/LogoMark.tsx`（按下述规则）
- Modify: `components/layout/BottomNav.tsx`
- Test: 既有 `components/**/*.test.tsx` 断言随改随更（预期只有文案/常量类断言需要动）

- [ ] **Step 1: 逐个打开 5 个 su 组件，按全局映射规则替换硬编码色**

要点（打开文件核对实际代码后应用）：
- `GlassCard`：白玻璃 `rgba(255,255,255,*)` → `rgba(18,41,49,0.72)`（山岩玻璃）；边框走 `--color-night-line`。
- `WatercolorDot`：粉/紫/蓝水彩色斑 → 低透明夜山光晕，color map 改为 `{ lavender: "rgba(216,192,141,0.10)", pink: "rgba(232,160,180,0.08)", blue: "rgba(143,182,232,0.10)" }`（保留 prop 名不动调用方）。
- `Sparkle`：星形点缀色 → `var(--color-night-gold)`。
- `Divider`：线色 → `var(--color-night-line)`。
- `LogoMark`：印章红保留；若有纸色底改 `transparent`。

- [ ] **Step 2: BottomNav 改造（components/layout/BottomNav.tsx）**

```tsx
const TABS = [
  { href: "/", key: "home", label: "今日" },
  { href: "/chat", key: "chat", label: "问山" },
  { href: "/me", key: "me", label: "我的" },
] as const;
```

nav 样式行改为：

```tsx
    <nav className="glass sticky bottom-0 z-30 flex h-14 border-t border-[var(--color-night-line)]">
```

激活/未激活色：

```tsx
              active
                ? "text-[var(--color-night-snow)]"
                : "text-[var(--color-ink-ghost)] hover:text-[var(--color-ink-fade)]",
```

（spec §4.1 写了 4 tab 含「运势」——实际产品信息架构是 3 tab、fortune 由首页卡进入，本期不动结构，只改名：首页→今日、AI问答→问山。记入 spec 偏差。）

- [ ] **Step 3: 回归**

Run: `pnpm typecheck && pnpm vitest run components app`
Expected: 若 BottomNav 测试断言旧 label（「首页」「AI问答」）则同步更新断言后全过。

- [ ] **Step 4: Commit**

```bash
git add components/su components/layout
git commit -m "feat(ui): su 基础组件与 BottomNav 夜山化 — tab 更名 今日/问山/我的"
```

---

### Task 3: 首页山景 hero + 首页改造

**Files:**
- Create: `public/mountains/`（2 张 webp）、`components/home/MountainHero.tsx`
- Modify: `app/page.tsx`
- Test: `components/home/MountainHero.test.tsx`

- [ ] **Step 1: 下载 2 张雪山夜景摄影并压 webp**

```bash
mkdir -p public/mountains
# Pexels 免 key 照片下载（挑深色夜山/雾山竖横皆可裁的构图；下述 ID 为候选，
# 下载后人工目检不合适就换：https://www.pexels.com/search/dark%20mountain%20night/）
curl -sL "https://images.pexels.com/photos/1366919/pexels-photo-1366919.jpeg?w=1600" -o /tmp/m1.jpg
curl -sL "https://images.pexels.com/photos/2437291/pexels-photo-2437291.jpeg?w=1600" -o /tmp/m2.jpg
# 压 webp（质量 72，目标 <150KB）：
npx sharp-cli -i /tmp/m1.jpg -o public/mountains/hero-1.webp --format webp --quality 72 resize 1600 900 \
  || ffmpeg -i /tmp/m1.jpg -vf scale=1600:-1 -quality 72 public/mountains/hero-1.webp
npx sharp-cli -i /tmp/m2.jpg -o public/mountains/hero-2.webp --format webp --quality 72 resize 1600 900 \
  || ffmpeg -i /tmp/m2.jpg -vf scale=1600:-1 -quality 72 public/mountains/hero-2.webp
ls -lh public/mountains/
```

验收：每张 <150KB；目检为深色调山景（过亮/过绿的图换 ID 重下）。

- [ ] **Step 2: Write failing test**

```tsx
// components/home/MountainHero.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MountainHero, greetingForHour } from "./MountainHero";

describe("greetingForHour", () => {
  it("时段问候", () => {
    expect(greetingForHour(6)).toBe("早安");
    expect(greetingForHour(13)).toBe("午后好");
    expect(greetingForHour(20)).toBe("晚上好");
    expect(greetingForHour(2)).toBe("夜深了");
  });
});

describe("MountainHero", () => {
  it("渲染问候 + 日期行", () => {
    render(<MountainHero nickname="山下人" dateLine="七月六日 · 辛巳日" hour={20} />);
    expect(screen.getByText("晚上好，山下人")).toBeInTheDocument();
    expect(screen.getByText("七月六日 · 辛巳日")).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run components/home/MountainHero.test.tsx`
Expected: FAIL —— Cannot find module './MountainHero'

- [ ] **Step 4: Write MountainHero**

```tsx
// components/home/MountainHero.tsx
import Image from "next/image";

/** 时段问候（spec 夜山 §4.2）。0-4 夜深 / 5-10 早安 / 11-17 午后好 / 其余 晚上好 */
export function greetingForHour(h: number): string {
  if (h >= 0 && h <= 4) return "夜深了";
  if (h <= 10) return "早安";
  if (h <= 17) return "午后好";
  return "晚上好";
}

interface MountainHeroProps {
  nickname: string;
  dateLine: string;
  hour: number;
}

/**
 * 首页山景 hero：真实雪山夜景 + 底部渐变融入页面底色（参考图右卡手法）。
 * 图片加载失败时渐变底本身即完整视觉（spec §5 降级）。
 */
export function MountainHero({ nickname, dateLine, hour }: MountainHeroProps) {
  const img = hour >= 5 && hour <= 17 ? "/mountains/hero-1.webp" : "/mountains/hero-2.webp";
  return (
    <div className="relative -mx-4 -mt-14 h-[230px] overflow-hidden">
      <Image
        src={img}
        alt=""
        fill
        priority
        sizes="100vw"
        className="object-cover"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(7,19,24,0.25) 0%, rgba(11,27,33,0.05) 45%, rgba(11,27,33,0.85) 82%, #0B1B21 100%)",
        }}
      />
      <div className="absolute bottom-4 left-4 right-4">
        <h1
          className="font-[family-name:var(--font-serif)] text-[24px] tracking-ritual text-[var(--color-night-snow)]"
          style={{ textShadow: "0 2px 18px rgba(7,19,24,0.9)" }}
        >
          {greetingForHour(hour)}，{nickname}
        </h1>
        <p className="mt-0.5 text-[12px] text-[var(--color-ink-fade)]">{dateLine}</p>
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run components/home/MountainHero.test.tsx`
Expected: 2 passed

- [ ] **Step 6: 接入 app/page.tsx**

修改点（其余逻辑不动）：
1. import 增加 `import { MountainHero } from "@/components/home/MountainHero";`
2. `FortuneSection` 正常态分支（`!isPlaceholder`）前插入 hero：AppHeader 保留（沉浸态下 AppHeader 需要透明背景——给 AppHeader 外层加 `className="absolute inset-x-0 top-0 z-20"` 的包裹，若 AppHeader 不支持则本步在 page 内用绝对定位容器包住）。hour 由服务端算北京时：`const hour = (new Date().getUTCHours() + 8) % 24;`，dateLine 复用 `headerText`。
3. `<MountainHero nickname={def.nickname} dateLine={headerText} hour={hour} />` 置于 `<div className="relative flex flex-1 ...">` 内最上方；WatercolorDot 氛围层保留（已是夜山光晕）。
4. `CompleteProfileCard` 的渐变按钮（`from-[#F0B8C8] to-[#C9A1D9]`）按映射规则改反白：

```tsx
        <Button className="h-12 w-full rounded-full bg-[var(--color-night-cta)] font-[family-name:var(--font-serif)] text-[15px] tracking-ritual text-[var(--color-night-cta-text)] shadow-pill hover:opacity-90">
```

- [ ] **Step 7: 回归 + 目检**

Run: `pnpm typecheck && pnpm vitest run`
浏览器目检首页：hero 图融入底色无硬边；断网/改错图名验证降级（纯渐变仍成立）。

- [ ] **Step 8: Commit**

```bash
git add public/mountains components/home app/page.tsx
git commit -m "feat(ui): 首页山景 hero — 雪山夜景 webp + 渐变融底 + 时段问候"
```

---

### Task 4: 认证与 onboarding 链路清理

**Files:**
- Modify: `components/auth/LoginGate.tsx`、`components/auth/PhoneLoginForm.tsx`、`app/onboarding/_components/StepIndicator.tsx`、`StepShell.tsx`、`Step1Identity.tsx`（及同目录其余 Step* 若含硬编码色）

- [ ] **Step 1**: `grep -n -i "c9a1d9\|f0b8c8\|8b5d8b\|ffe8f0\|e8e4ff\|a4b8e8\|faf5fb\|fff\b\|white" <每个文件>`，按全局映射规则逐处替换；渐变主按钮一律改反白 CTA（写法同 Task 3 Step 6 第 4 点）。
- [ ] **Step 2**: 浏览器走 onboarding 全流程（3 步建档）目检：输入框深底可读、日期选择器（shadcn Select 弹层）跟随 --popover、StepIndicator 进度色用星光金。
- [ ] **Step 3**: `pnpm typecheck && pnpm vitest run app/onboarding components/auth` 全过。
- [ ] **Step 4**: Commit `git commit -m "feat(ui): 登录与建档链路夜山化"`

---

### Task 5: 首页卡片群清理

**Files:**
- Modify: `components/fortune/FortuneSummaryCard.tsx`、`LuckyAttrsCard.tsx`、`LauncherStack.tsx`、`components/profile/ProfileSwitcher.tsx`、`components/profile/AvatarPicker.tsx`、`components/profile/PhoneBindCard.tsx`

- [ ] **Step 1**: 同 Task 4 手法逐文件替换。专项要求：运势总分数字改星光金 + serif（`text-[var(--color-night-gold)] font-[family-name:var(--font-serif)]`）；LuckyAttrsCard 五行/属性图标色走提亮五行 token；LauncherStack 入口卡若有各自浅色底统一 `var(--color-paper)` 面板 + hover `var(--color-paper-warm)`。
- [ ] **Step 2**: 目检首页完整态（有档案 + 有运势数据）。
- [ ] **Step 3**: `pnpm vitest run components` 全过。
- [ ] **Step 4**: Commit `git commit -m "feat(ui): 首页卡片群夜山化 — 运势数值星光金"`

---

### Task 6: chat 页走查（仪式卡只查挂载环境不动卡体）

**Files:**
- Modify: `app/chat/_components/ChatInput.tsx`、`cards/TextBubble.tsx`、`cards/FormCard.tsx`、`cards/BaziResultCard.tsx`、`cards/SlipImageCard.tsx`、`cards/SlipImageFullscreen.tsx`（及 grep 出的同目录其他硬编码文件）

- [ ] **Step 1**: 气泡规范（spec §4.1）：assistant 气泡底 `var(--color-night-panel-2)`，用户气泡底 `var(--color-night-cta)` 字 `var(--color-night-cta-text)`。TextBubble 按此改。
- [ ] **Step 2**: ChatInput：输入条深色玻璃（`.glass` + night-line 边），发送按钮星光金或反白。
- [ ] **Step 3**: 仪式卡（SlipReportCard/SlipImageRitualOverlay/八字古铜/解梦夜空）**卡体不动**；只处理卡外挂载容器（若有白底 wrapper 改面板色）并给米纸卡补深底投影：卡根元素追加 `shadow-[0_12px_40px_rgba(0,0,0,0.45)]`（若已有 shadow 类则替换）。
- [ ] **Step 4**: 目检：发消息、抽签全流程、八字表单卡、解梦弹窗。`pnpm vitest run app/chat` 全过。
- [ ] **Step 5**: Commit `git commit -m "feat(ui): chat 链路夜山化 — 气泡反白/深面，仪式卡浮纸投影"`

---

### Task 7: fortune 详情页群清理

**Files:**
- Modify: `components/fortune/DimensionBars7Vertical.tsx`、`AttributesGrid8.tsx`、`DimensionDetailCards.tsx`、`DayWeekMonthSwitcher.tsx`、`DeepAskButton.tsx`、`FortuneReadingsBlock.tsx`、`app/fortune/[date]/page.tsx`

- [ ] **Step 1**: 柱图轨道 `var(--color-night-panel-2)`、填充星光金/五行色；switcher 选中态反白胶囊；DeepAskButton 次按钮描边样式（`border border-[rgba(237,244,243,0.22)]`）。其余按映射规则。
- [ ] **Step 2**: 目检 /fortune/{今日} 整页 + 日周月切换。`pnpm vitest run components/fortune` 全过。
- [ ] **Step 3**: Commit `git commit -m "feat(ui): 运势详情页夜山化 — 柱图星光金"`

---### Task 8: 杂页收尾（me / about / legal / feedback / s/[n] / not-found / error / divination 组件）

**Files:**
- Modify: `app/me/page.tsx`、`app/me/profiles/page.tsx`、`app/about/page.tsx`、`app/legal/terms/page.tsx`、`app/legal/privacy/page.tsx`、`app/feedback/page.tsx`、`app/s/[n]/page.tsx`、`app/not-found.tsx`、`app/error.tsx`、`components/divination/SlipResultCard.tsx`、`MeihuaResultCard.tsx`

- [ ] **Step 1**: 全仓最后一次扫描：`grep -rn -i "c9a1d9\|f0b8c8\|8b5d8b\|ffe8f0\|e8e4ff\|a4b8e8\|faf5fb\|fefdfe\|rgba(255,255,255\|bg-white\|text-white" --include="*.tsx" app components | grep -v ritual` —— 命中即按映射规则处理（`text-white` 在反白按钮上是错的要改 cta-text；在深底大标题上改 night-snow）。
- [ ] **Step 2**: /s/[n] 分享落地页专项：这是拉新第一触点，深底 + 米纸签文卡浮纸 + 反白「测测我的今日运势」CTA；OG/metadata 不动。
- [ ] **Step 3**: 目检清单剩余页面（me、about、legal×2、feedback、404、error 态）。
- [ ] **Step 4**: `pnpm typecheck && pnpm vitest run` 全量。
- [ ] **Step 5**: Commit `git commit -m "feat(ui): 杂页夜山收尾 — 全仓硬编码浅色清零"`

---

### Task 9: 全量回归 + spec 偏差记录

- [ ] **Step 1**: `pnpm typecheck && pnpm vitest run` —— 1438 基线全过（断言更新后数量可能微增）。
- [ ] **Step 2**: 手动走查 spec §4.3 全清单（桌面 + 375px 移动视口）：首页 / chat 全仪式流 / fortune / onboarding / me 系 / s/[n] / about / legal / feedback / 404 / error。每页确认：无白底白字、无粉紫残留、focus 可见（星光金 ring）。
- [ ] **Step 3**: spec 末尾追加「实现偏差记录」：

```markdown
## 实现偏差记录（2026-07-06 实现时）

1. **BottomNav 维持 3 tab**（今日/问山/我的），spec §4.1 的「运势」独立 tab 涉及信息架构变更，本期不做——fortune 仍由首页卡片进入。
2. **WatercolorDot 保留组件与 prop 名**，色板从粉紫水彩改为夜山光晕（金/粉/青低透明），调用方零改动。
3. （执行中如有其他偏差补记于此）
```

- [ ] **Step 4**: Commit `git commit -m "docs(spec): 夜山 UI 实现偏差记录"`
- [ ] **Step 5**: 部署不在本计划内——随下一次全量 rsync 批次（同批带：更名 + mp-daily + 夜山；`.env.prod` 改 `NEXT_PUBLIC_APP_NAME=问山`）。

---

## Self-Review 记录

- **Spec coverage**：§2 token（T1）、§3 映射（T1+全局规则表）、§4.1 组件（T2/5/6/7）、§4.2 hero（T3）、§4.3 走查清单（T4-8 分片 + T9 总检）、§4.4 系统层（T1 Step 5）、§5 风险（T3 降级/T9 对比度）、§6 测试（各 task 回归 + T9）、§7 分期（T9 Step 5）。
- **Placeholder scan**：走查类 task（T4-T8）以「全局映射规则表 + 每文件专项要求」为完整规范，不逐行预写 25+ 文件 diff（实际值需打开文件核对，预写必错）；规则表本身无歧义。
- **类型一致性**：`greetingForHour`/`MountainHero` props 在 T3 内自洽；night-* token 名 T1 定义、T2/3/5/6/7 引用一致。
