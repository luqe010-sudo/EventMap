import WidePage from "@/components/WidePage";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import GoogleOnboardingForm from "@/components/GoogleOnboardingForm";
import { GOOGLE_ONBOARDING_COOKIE } from "@/lib/oauth-state";
import { createSupabaseUserClient } from "@/lib/supabase-user";
import { safeNextPath } from "@/lib/navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Dokończ rejestrację | MapaImprez",
  robots: {
    index: false,
    follow: false
  }
};

async function GoogleOnboardingPageContent({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNextPath((await searchParams).next);
  const supabase = await createSupabaseUserClient();
  const { data, error: userError } = await supabase.auth.getUser();
  if (userError || !data.user) redirect("/login");

  const cookieStore = await cookies();
  if (cookieStore.get(GOOGLE_ONBOARDING_COOKIE)?.value !== data.user.id) redirect("/");

  return (
    <main className="appShell managementShell">
      <section className="managementPanel loginPanel">
        <p className="eyebrow">Konto Google połączone</p>
        <h1>Dokończ rejestrację</h1>
        <p className="authOnboardingIntro">
          Wybierz typ konta i zaakceptuj wymagane dokumenty. Profil MapaImprez powstanie dopiero po
          zatwierdzeniu tego formularza.
        </p>
        <GoogleOnboardingForm next={next} />
      </section>
    </main>
  );
}

export default function GoogleOnboardingPage(props: Parameters<typeof GoogleOnboardingPageContent>[0]) {
  return <WidePage><GoogleOnboardingPageContent {...props} /></WidePage>;
}
