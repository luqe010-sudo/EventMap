import type { ReactNode } from "react";

/** Compact page header for admin views: title + short description, actions on the right. */
export default function AdminPageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="admPageHeader">
      <div>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="admPageActions">{actions}</div> : null}
    </header>
  );
}
