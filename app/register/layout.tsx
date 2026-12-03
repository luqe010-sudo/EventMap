import WidePage from "@/components/WidePage";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Rejestracja | MapaImprez",
  robots: {
    index: false,
    follow: false
  }
};

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return <WidePage>{children}</WidePage>;
}
