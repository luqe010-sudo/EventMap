"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { readWorkspaceReturnUrl, WORKSPACE_RETURN_EVENT } from "@/lib/public-workspace-history";

/** Address of Odkryj with the filters the visitor last used there ("/" before any visit). */
export function useWorkspaceReturnHref() {
  const pathname = usePathname();
  const [href, setHref] = useState("/");
  useEffect(() => {
    const sync = () => setHref(readWorkspaceReturnUrl() ?? "/");
    sync();
    window.addEventListener(WORKSPACE_RETURN_EVENT, sync);
    return () => window.removeEventListener(WORKSPACE_RETURN_EVENT, sync);
  }, [pathname]);
  return href;
}
