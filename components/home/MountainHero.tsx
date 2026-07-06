import Image from "next/image";

/** 时段问候（夜山 spec §4.2）。0-4 夜深 / 5-10 早安 / 11-17 午后好 / 其余 晚上好 */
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
 * 首页山景 hero：真实雪山夜景 + 底部渐变融入页面底色（夜山 spec §4.2）。
 * 图片加载失败时渐变底本身即完整视觉（spec §5 降级）。
 */
export function MountainHero({ nickname, dateLine, hour }: MountainHeroProps) {
  const img = hour >= 5 && hour <= 17 ? "/mountains/hero-1.webp" : "/mountains/hero-2.webp";
  return (
    <div className="relative -mx-4 -mt-6 h-[230px] w-full overflow-hidden">
      <Image src={img} alt="" fill priority sizes="100vw" className="object-cover" />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(7,19,24,0.25) 0%, rgba(11,27,33,0.05) 45%, rgba(11,27,33,0.85) 82%, var(--color-night-bg) 100%)",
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
