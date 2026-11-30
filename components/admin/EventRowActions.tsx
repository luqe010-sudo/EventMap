"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { Archive, Check, Loader2, MoreHorizontal, Pencil, Trash2, X } from "lucide-react";
import { useAnchoredPopover } from "@/components/admin/AdminTable";

type StatusAction = (formData: FormData) => Promise<void>;

type EventRowActionsProps = {
  editHref: string;
  title: string;
  reviewNote: string | null;
  publishAction?: StatusAction;
  rejectAction: StatusAction;
  archiveAction?: StatusAction;
  deleteAction?: () => Promise<void>;
  /** Review queue shows labelled publish/reject buttons instead of icons. */
  variant?: "compact" | "review";
};

export default function EventRowActions({
  editHref,
  title,
  reviewNote,
  publishAction,
  rejectAction,
  archiveAction,
  deleteAction,
  variant = "compact"
}: EventRowActionsProps) {
  const router = useRouter();
  const [deleting, startDelete] = useTransition();
  const [mode, setMode] = useState<"menu" | "reject">("menu");
  const menu = useAnchoredPopover<HTMLButtonElement>(variant === "review" ? 300 : 240, "end");
  const review = variant === "review";

  function openMenu(nextMode: "menu" | "reject") {
    setMode(nextMode);
    menu.setOpen(!(menu.open && mode === nextMode));
  }

  function onDelete() {
    if (!deleteAction) return;
    if (!confirm(`Czy na pewno chcesz trwale usunąć wydarzenie "${title}"? Tej operacji nie można cofnąć.`)) return;
    menu.setOpen(false);
    startDelete(async () => {
      try {
        await deleteAction();
        router.refresh();
      } catch (error) {
        alert(error instanceof Error ? error.message : "Wystąpił błąd podczas usuwania wydarzenia.");
      }
    });
  }

  return (
    <div className="admRowActions">
      <Link href={editHref} className={review ? "admRowButton" : "admIconButton"} title={review ? undefined : "Edytuj"} aria-label={review ? undefined : `Edytuj: ${title}`}>
        {review ? "Sprawdź" : <Pencil size={15} aria-hidden="true" />}
      </Link>
      {publishAction ? (
        <form action={publishAction}>
          <SubmitButton className={review ? "admRowButton" : "admIconButton"} tone="ok" label="Opublikuj" iconOnly={!review} icon={<Check size={15} aria-hidden="true" />} />
        </form>
      ) : null}
      {review ? (
        <button ref={menu.anchorRef} type="button" className="admRowButton" data-tone="bad" onClick={() => openMenu("reject")} aria-expanded={menu.open}>
          Odrzuć
        </button>
      ) : (
        <button
          ref={menu.anchorRef}
          type="button"
          className="admIconButton"
          onClick={() => openMenu("menu")}
          aria-haspopup="menu"
          aria-expanded={menu.open}
          aria-label={`Więcej akcji: ${title}`}
          title="Więcej akcji"
          disabled={deleting}
        >
          {deleting ? <Loader2 size={15} className="admSpin" aria-hidden="true" /> : <MoreHorizontal size={15} aria-hidden="true" />}
        </button>
      )}

      {menu.open ? menu.portal(
        mode === "reject" ? (
          <form className="admPopoverBody admRejectForm" action={async (formData) => { await rejectAction(formData); menu.setOpen(false); }}>
            <p className="admPopoverTitle">Odrzuć wydarzenie</p>
            <p className="admPopoverHint">Powód zobaczy organizator. Możesz zostawić puste.</p>
            <textarea name="review_note" rows={3} defaultValue={reviewNote ?? ""} placeholder="np. Brak daty zakończenia, niepełny opis…" autoFocus />
            <div className="admPopoverActions">
              <button type="button" className="admGhostButton" onClick={() => (review ? menu.setOpen(false) : setMode("menu"))}>Anuluj</button>
              <SubmitButton className="admSolidButton" tone="bad" label="Odrzuć" />
            </div>
          </form>
        ) : (
          <div className="admPopoverBody admMenu" role="menu">
            <button type="button" role="menuitem" className="admMenuItem" onClick={() => setMode("reject")}>
              <X size={15} aria-hidden="true" /> Odrzuć z powodem…
            </button>
            {archiveAction ? (
              <form action={async (formData) => { await archiveAction(formData); menu.setOpen(false); }}>
                <button type="submit" role="menuitem" className="admMenuItem"><Archive size={15} aria-hidden="true" /> Archiwizuj</button>
              </form>
            ) : null}
            {deleteAction ? (
              <>
                <hr className="admMenuSep" />
                <button type="button" role="menuitem" className="admMenuItem" data-tone="bad" onClick={onDelete}>
                  <Trash2 size={15} aria-hidden="true" /> Usuń trwale
                </button>
              </>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

function SubmitButton({ className, tone, label, icon, iconOnly }: { className: string; tone: "ok" | "bad"; label: string; icon?: React.ReactNode; iconOnly?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} data-tone={tone} disabled={pending} title={iconOnly ? label : undefined} aria-label={iconOnly ? label : undefined}>
      {pending ? <Loader2 size={15} className="admSpin" aria-hidden="true" /> : iconOnly ? icon : label}
    </button>
  );
}
