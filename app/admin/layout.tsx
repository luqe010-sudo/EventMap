import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import AdminSidebar from "@/components/admin/AdminSidebar";
import { countPendingReviewEvents } from "@/lib/admin-events";
import { getCurrentUserContext } from "@/lib/auth";
import "./admin.css";

export const metadata: Metadata = {
  title: "Panel admina | MapaImprez",
  robots: {
    index: false,
    follow: false
  }
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  let isAdmin = false;
  try {
    isAdmin = (await getCurrentUserContext())?.profile?.role === "admin";
  } catch (error) {
    unstable_rethrow(error);
    console.error("[admin-layout] Failed to read the current profile", error);
  }

  // Pages redirect non-admins themselves; never show the panel navigation to them.
  if (!isAdmin) return children;

  let pendingCount: number | null = null;
  try {
    pendingCount = await countPendingReviewEvents();
  } catch (error) {
    unstable_rethrow(error);
    // A failed badge count must not break the panel.
    console.error("[admin-layout] Failed to load the pending review count", error);
  }

  return (
    <div className="admFrame">
      <AdminSidebar pendingCount={pendingCount} />
      <div className="admMain">{children}</div>
    </div>
  );
}
