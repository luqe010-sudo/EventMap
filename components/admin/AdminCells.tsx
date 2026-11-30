import Link from "next/link";
import type { ReactNode } from "react";
import { formatEventStatus } from "@/lib/event-editor";
import { formatPolishDate } from "@/lib/date-format";

/** Compact two-line date cell: day on top, time below, full value on hover. */
export function DateCell({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="admMuted">—</span>;
  const date = formatPolishDate(value, { day: "2-digit", month: "2-digit", year: "numeric" });
  const time = formatPolishDate(value, { hour: "2-digit", minute: "2-digit" });
  const full = formatPolishDate(value, { dateStyle: "full", timeStyle: "short" });
  return (
    <time className="admDate" dateTime={value} title={full}>
      <span>{date}</span>
      <small>{time}</small>
    </time>
  );
}

const STATUS_TONES: Record<string, string> = {
  draft: "neutral",
  pending_review: "warn",
  published: "ok",
  rejected: "bad",
  archived: "muted"
};

export function eventStatusTone(status: string | null | undefined) {
  return STATUS_TONES[status ?? "draft"] ?? "neutral";
}

export function StatusBadge({ status, label }: { status?: string | null; label?: string; }) {
  return (
    <span className="admBadge" data-tone={eventStatusTone(status)}>
      <span className="admBadgeDot" aria-hidden="true" />
      {label ?? formatEventStatus(status)}
    </span>
  );
}

export function Badge({ tone, children, title }: { tone: "ok" | "warn" | "bad" | "neutral" | "muted" | "brand"; children: ReactNode; title?: string }) {
  return (
    <span className="admBadge" data-tone={tone} title={title}>
      <span className="admBadgeDot" aria-hidden="true" />
      {children}
    </span>
  );
}

/** Single-line cell that truncates with an ellipsis and keeps the full text on hover. */
export function TextCell({ value, strong }: { value: string | null | undefined; strong?: boolean }) {
  if (!value) return <span className="admMuted">—</span>;
  return <span className={strong ? "admTrunc admStrong" : "admTrunc"} title={value}>{value}</span>;
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr className="admEmptyRow">
      <td colSpan={colSpan}>{children}</td>
    </tr>
  );
}

export function EditLink({ href, label = "Edytuj" }: { href: string; label?: string }) {
  return <Link href={href} className="admRowButton">{label}</Link>;
}
