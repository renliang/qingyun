import { notFound } from "next/navigation";
import { OnboardingClient } from "@/app/onboarding/_components/OnboardingClient";
import { LoginGate } from "@/components/auth/LoginGate";
import { requireUserId, UnauthenticatedError } from "@occult/auth/session";
import { listProfiles } from "@occult/core/profile/repository";
import { profileToOnboardingForm } from "@occult/core/profile/to-onboarding-form";

/**
 * /me/profiles/[id]/edit — 编辑特定档案（默认或非默认都可）
 *
 * 校验：profile 必须属于当前 user（防越权）。
 */
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ id: string }>;
}

export default async function EditProfilePage({ params }: Params) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) return <LoginGate />;
    throw e;
  }

  const { id } = await params;
  const list = await listProfiles(userId);
  const target = list.find((p) => p.id === id);
  if (!target) notFound();

  return (
    <OnboardingClient
      initial={profileToOnboardingForm(target)}
      profileId={target.id}
      avatarUrl={target.avatar_url}
      editing
      redirectTo="/me/profiles"
      successMessage="档案已更新"
    />
  );
}
