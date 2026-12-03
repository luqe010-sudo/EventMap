import WidePage from "@/components/WidePage";
import { safeNextPath } from "@/lib/navigation";
import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Logowanie | MapaImprez",
  robots: {
    index: false,
    follow: false
  }
};

type LoginPageProps = {
  searchParams: Promise<{ signup?: string; reset?: string; oauth_error?: string; next?: string }>;
};

async function LoginPageContent({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const isSignupSuccess = params?.signup === "success";
  const oauthError = getOAuthErrorMessage(params?.oauth_error);
  const next = safeNextPath(params?.next);

  return (
    <main className="appShell managementShell">
      <section className="managementPanel loginPanel">
        <p className="eyebrow">MapaImprez.pl</p>
        <h1>Logowanie</h1>
        <p className="authOnboardingIntro">Wróć do swoich ulubionych wydarzeń i odkrywaj kolejne.</p>

        {params.reset === "success" ? (
          <p className="formSuccess" role="status">Hasło zostało zmienione. Zaloguj się nowym hasłem.</p>
        ) : null}

        {isSignupSuccess && (
          <div className="formSuccess signupSuccessAlert" role="status">
            Konto utworzone. Jeśli otrzymasz wiadomość aktywacyjną, potwierdź adres e-mail przed logowaniem. Sprawdź też folder spam.
          </div>
        )}

        <LoginForm oauthError={oauthError} next={next} />
      </section>
    </main>
  );
}

function getOAuthErrorMessage(code: string | undefined) {
  if (code === "cancelled") return "Logowanie przez Google zostało anulowane.";
  if (code === "callback") return "Nie udało się dokończyć logowania przez Google. Spróbuj ponownie.";
  if (code === "start") return "Nie udało się rozpocząć logowania przez Google. Spróbuj ponownie.";
  return null;
}

export default function LoginPage(props: Parameters<typeof LoginPageContent>[0]) {
  return <WidePage><LoginPageContent {...props} /></WidePage>;
}
