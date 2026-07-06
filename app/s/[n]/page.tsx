import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getSlip, type SlipFull } from "@/lib/divination/slips";
import { dimOfSlug, slugOfDim } from "@/lib/divination/dim-slug";
import { logShareLandingView } from "@/lib/observability/share-metrics";
import { getEnv } from "@/lib/env";

/**
 * /s/[n]?d=<slug> — 分享签文承接页（spec B）
 *
 * 签图 QR 的落点。未登录可看（middleware 页面路由全放行），
 * 零 DB / 零 LLM：只读 SLIPS_V2 内存常量。CTA 分流收在 ./go 路由，
 * 本页不读登录态做内容分支（headers() 仅用于 landing 埋点判重）。
 */
export const runtime = "nodejs";

interface PageProps {
  params: Promise<{ n: string }>;
  searchParams: Promise<{ d?: string }>;
}

function parseSlipNumber(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= 100 ? n : null;
}

function publicBase(): string {
  try {
    return getEnv().PUBLIC_BASE_URL;
  } catch {
    return ""; // env 异常时 og:image 退相对路径，页面本体不受影响
  }
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const n = parseSlipNumber((await params).n);
  if (n === null) return { title: "轻运 AI" };
  let slip: SlipFull;
  try {
    slip = getSlip(n);
  } catch {
    return { title: "轻运 AI" };
  }
  const dim = dimOfSlug((await searchParams).d);
  const title = `第 ${slip.number} 签 · ${slip.level} · ${slip.title} — 轻运 AI`;
  const image = `${publicBase()}/api/divination/slip-image/${slip.number}?category=${encodeURIComponent(dim)}`;
  return {
    title,
    description: slip.poem,
    openGraph: { title, description: slip.poem, images: [image] },
  };
}

export default async function SharedSlipPage({ params, searchParams }: PageProps) {
  const n = parseSlipNumber((await params).n);
  if (n === null) notFound();

  let slip: SlipFull;
  try {
    slip = getSlip(n);
  } catch {
    notFound();
  }

  const dim = dimOfSlug((await searchParams).d);
  const slug = slugOfDim(dim);

  const h = await headers();
  logShareLandingView({ slipNumber: n, dimSlug: slug, cookieHeader: h.get("cookie") });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-6 py-12">
      <p className="text-sm tracking-widest text-[var(--color-ink-fade)]">
        朋友与你分享了一支签 · {dim}
      </p>

      <section className="w-full rounded-2xl border border-[rgba(160,130,195,0.4)] bg-[#F5EFE6] px-6 py-10 text-center text-[#3a2a4a] shadow-sm">
        <p className="text-lg">
          第 {slip.number} 签
          <span className="mx-2 inline-block h-1 w-1 rounded-full bg-current align-middle" />
          <span>{slip.level}</span>
        </p>
        <h1 className="mt-6 font-serif text-3xl">{slip.title}</h1>
        <div className="mx-auto my-6 h-px w-24 bg-[rgba(160,130,195,0.4)]" />
        <p className="text-base leading-8">{slip.poem}</p>
        <p className="mt-8 text-sm leading-7 text-[rgba(80,60,100,0.85)]">
          {slip.categoryReadings[dim]}
        </p>
      </section>

      <a
        href={`/s/${n}/go?d=${slug}`}
        className="w-full rounded-full bg-[var(--color-accent-plum)] px-8 py-3 text-center text-white"
      >
        我也求一签 →
      </a>
      <p className="text-xs text-[var(--color-ink-fade)]">
        轻运 AI · 每日一签 · 生辰定制解读
      </p>
    </main>
  );
}
