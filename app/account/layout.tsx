import WidePage from "@/components/WidePage";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Moje konto | MapaImprez",
  robots: {
    index: false,
    follow: false
  }
};

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return <WidePage>{children}</WidePage>;
}
