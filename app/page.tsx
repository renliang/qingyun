import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/layout";
import { GlassCard, Sparkle, WatercolorDot, Divider, LogoMark } from "@/components/su";
import { MountainHero } from "@/components/home/MountainHero";
import { Button } from "@/components/ui/button";
import { FortuneSummaryCard } from "@/components/fortune/FortuneSummaryCard";
import { LuckyAttrsCard } from "@/components/fortune/LuckyAttrsCard";
import { LauncherStack } from "@/components/fortune/LauncherStack";
import { ProfileSwitcher, type ProfileSwitcherItem } from "@/components/profile/ProfileSwitcher";
import { LoginGate } from "@/components/auth/LoginGate";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { listProfiles } from "@/lib/profile/repository";
import {
  fetchTodayFortune,
  NoDefaultProfileError,
} from "@/lib/fortune/fetch-today";
import { getLunarToday } from "@/lib/util/lunar-date";
import { srcQueryString } from "@/lib/observability/src-param";

/**
 * 首页 — 参考"轻运阁"三卡式：FortuneSummaryCard / LuckyAttrsCard / LauncherStack
 *
 * 4 种页面状态：
 *   1. 未认证 → middleware 已经把它跳到 /api/auth/wechat；这里 try/catch 兜底
 *   2. 未建档 / 默认档丢失 → /onboarding（理论上 M1.7 已建占位档）
 *   3. 默认档为占位（birth_place="未填" / gender="other"）→ "继续完善" CTA
 *   4. 默认档已填 → 三张独立白卡（运势分数 / 幸运物 / 4 入口）
 */
export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams: Promise<{ src?: string | string[] }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e: unknown) {
    if (e instanceof UnauthenticatedError) {
      return <LoginGate />;
    }
    throw e;
  }

  // 归因入口透传（spec mp-daily §10）：公众号/小红书流量落地 `?src=mp`（或分享回流
  // `?src=share`），首页两处 onboarding 跳转（未建档 redirect / 占位档 CTA）都要带上，
  // 否则 Step3Confirm 提交时读不到 window.location.search，漏斗在此断链。
  const rawSrc = (await searchParams)?.src;
  const srcQs = srcQueryString(Array.isArray(rawSrc) ? rawSrc[0] : rawSrc);

  const profileList = await listProfiles(userId);
  const def = profileList.find((p) => p.is_default);
  if (!def) redirect(`/onboarding${srcQs}`);

  const isPlaceholder = def.birth_place === "未填" || def.gender === "other";
  const { headerText } = getLunarToday();
  const hour = (new Date().getUTCHours() + 8) % 24;

  return (
    <>
      <AppHeader
        left={<LogoMark size={26} />}
        title={
          <span
            className="font-[family-name:var(--font-serif)] text-[12px] tracking-ritual text-[var(--color-ink-mist)]"
            data-testid="home-lunar-date"
          >
            {headerText}
          </span>
        }
        right={<HomeAvatar nickname={def.nickname} />}
      />
      <div className="relative flex flex-1 flex-col items-center gap-5 p-4 pb-28">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <WatercolorDot color="lavender" size={140} className="absolute left-[8%] top-[14%]" />
          <WatercolorDot color="pink" size={120} className="absolute right-[10%] top-[20%]" />
          <WatercolorDot color="blue" size={140} className="absolute bottom-[18%] left-[35%]" />
        </div>

        <MountainHero nickname={def.nickname} dateLine={headerText} hour={hour} />

        <div className="relative z-10 mt-6 w-full max-w-md space-y-4">
          {profileList.length >= 2 && (
            <div className="flex justify-center">
              <ProfileSwitcher profiles={toSwitcherItems(profileList)} />
            </div>
          )}
          {isPlaceholder ? (
            <CompleteProfileCard nickname={def.nickname} srcQs={srcQs} />
          ) : (
            <FortuneSection userId={userId} nickname={def.nickname} />
          )}
        </div>
      </div>
    </>
  );
}

function HomeAvatar({ nickname }: { nickname: string }) {
  const initial = (nickname || "我").slice(0, 1);
  return (
    <Link
      href="/me"
      aria-label="我的"
      className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-accent-lavender)]/30 font-[family-name:var(--font-serif)] text-[13px] text-[var(--color-ink-plum)] shadow-[0_1px_4px_rgba(160,140,210,0.25)]"
    >
      {initial}
    </Link>
  );
}

async function FortuneSection({
  userId,
  nickname: _nickname,
}: {
  userId: string;
  nickname: string;
}) {
  let fortune;
  try {
    fortune = fetchTodayFortune({ userId });
  } catch (e) {
    if (e instanceof NoDefaultProfileError) {
      redirect("/onboarding");
    }
    throw e;
  }

  return (
    <>
      <FortuneSummaryCard
        date={fortune.date}
        overall={fortune.overall}
        scores={fortune.scores}
        oneLiner={fortune.oneLiner}
      />
      <LuckyAttrsCard attrs={fortune.attributes} />
      <LauncherStack />
    </>
  );
}

function toSwitcherItems(
  list: Awaited<ReturnType<typeof listProfiles>>,
): ProfileSwitcherItem[] {
  return list.map((p) => ({
    id: p.id,
    nickname: p.nickname,
    is_default: p.is_default,
    birth_date: p.birth_date,
    birth_calendar: p.birth_calendar,
    avatar_url: p.avatar_url,
  }));
}

function CompleteProfileCard({
  nickname,
  srcQs,
}: {
  nickname: string;
  srcQs: string;
}) {
  return (
    <GlassCard className="space-y-4 p-7 text-center">
      <h1 className="font-[family-name:var(--font-serif)] text-[22px] tracking-ritual2 text-[var(--color-ink-plum)]">
        {nickname || "你好"} <Sparkle size={12} />
      </h1>
      <p className="text-sm text-[var(--color-ink-mist)]">
        档案还差一点，把生辰补全才能开始算命
      </p>
      <Divider />
      <p className="text-xs leading-relaxed text-[var(--color-ink-fade)]">
        支持公历 / 农历，按真太阳时排盘。
        <br />
        档案只你自己可见。
      </p>
      <Link href={`/onboarding${srcQs}`} className="block">
        <Button className="h-12 w-full rounded-full bg-[var(--color-night-cta)] font-[family-name:var(--font-serif)] text-[15px] tracking-ritual text-[var(--color-night-cta-text)] shadow-pill hover:opacity-90">
          继续完善信息
        </Button>
      </Link>
    </GlassCard>
  );
}
