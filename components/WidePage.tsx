import type { ReactNode } from "react";
import WideRail from "@/components/WideRail";
import { listRailCategories } from "@/lib/category-popularity";

/**
 * Wide desktop frame for public subpages (terms, organizer info, sign-in, account, 404…):
 * the side menu and the full-width top bar of the event pages, with the page itself in the main column.
 * Below 1024 px the wrapper is layout-neutral (display: contents) and the page uses the phone layout.
 */
export default async function WidePage({ children }: { children: ReactNode }) {
  const categories = await listRailCategories();
  return (
    <div className="widePage">
      <WideRail categories={categories} />
      <div className="widePageMain">{children}</div>
    </div>
  );
}
