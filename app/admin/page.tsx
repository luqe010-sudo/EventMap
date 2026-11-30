import Link from "next/link";
import { ArrowRight, CalendarPlus, ClipboardCheck, Cpu, MapPinPlus, UserPlus } from "lucide-react";
import { formatEventStatus, eventStatuses } from "@/lib/event-editor";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { DateCell, StatusBadge, TextCell, eventStatusTone } from "@/components/admin/AdminCells";
import { countAdminEventsByStatus, getAdminDashboard } from "@/lib/admin-events";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const [dashboard, counts] = await Promise.all([getAdminDashboard(), countAdminEventsByStatus()]);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);

  return (
    <main className="appShell managementShell">
      <AdminPageHeader title="Pulpit" description="Stan moderacji i najnowsze zgłoszenia w jednym miejscu." />

      {counts.pending_review > 0 ? (
        <Link href="/admin/review" className="admQueueBanner">
          <ClipboardCheck size={22} aria-hidden="true" />
          <span>
            <strong>{counts.pending_review.toLocaleString("pl-PL")} {pendingWord(counts.pending_review)} na Twoją decyzję</strong>
            <small>Przejrzyj kolejkę i opublikuj albo odrzuć zgłoszenia.</small>
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      ) : null}

      <section className="admStatGrid" aria-label="Wydarzenia według statusu">
        {eventStatuses.map((status) => (
          <Link
            key={status}
            href={status === "pending_review" ? "/admin/review" : `/admin/events?status=${status}`}
            className="admStat"
            data-tone={eventStatusTone(status)}
          >
            <span className="admStatLabel"><span className="admBadgeDot" aria-hidden="true" />{formatEventStatus(status)}</span>
            <strong>{counts[status].toLocaleString("pl-PL")}</strong>
            <span className="admStatBar" aria-hidden="true"><span style={{ width: `${total ? Math.max(2, (counts[status] / total) * 100) : 0}%` }} /></span>
          </Link>
        ))}
      </section>

      <div className="admDashGrid">
        <section className="admCard">
          <div className="admCardHead">
            <h2>Ostatnio dodane</h2>
            <Link href="/admin/events" className="admLinkButton">Wszystkie <ArrowRight size={14} aria-hidden="true" /></Link>
          </div>
          <div className="admTableScroll admTableScrollStatic">
            <table className="admTable">
              <thead>
                <tr>
                  <th scope="col"><span className="admThLabel">Tytuł</span></th>
                  <th scope="col"><span className="admThLabel">Data</span></th>
                  <th scope="col"><span className="admThLabel">Miasto</span></th>
                  <th scope="col"><span className="admThLabel">Status</span></th>
                </tr>
              </thead>
              <tbody>
                {dashboard.recentEvents.map((event) => (
                  <tr key={event.id}>
                    <td><Link href={`/admin/events/${event.id}/edit`} className="admTitleLink" title={event.title}>{event.title}</Link></td>
                    <td><DateCell value={event.start_at} /></td>
                    <td><TextCell value={event.location?.city?.name} /></td>
                    <td><StatusBadge status={event.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="admCard">
          <div className="admCardHead"><h2>Szybkie akcje</h2></div>
          <div className="admQuickGrid">
            <QuickAction href="/admin/events/new" icon={<CalendarPlus size={20} />} label="Dodaj wydarzenie" />
            <QuickAction href="/admin/review" icon={<ClipboardCheck size={20} />} label="Kolejka moderacji" />
            <QuickAction href="/admin/locations/new" icon={<MapPinPlus size={20} />} label="Dodaj lokalizację" />
            <QuickAction href="/admin/organizers/new" icon={<UserPlus size={20} />} label="Dodaj organizatora" />
            <QuickAction href="/admin/engine" icon={<Cpu size={20} />} label="Event Engine" />
          </div>
        </section>
      </div>
    </main>
  );
}

function QuickAction({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <Link href={href} className="admQuick">
      <span className="admQuickIcon" aria-hidden="true">{icon}</span>
      {label}
    </Link>
  );
}

function pendingWord(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (count === 1) return "wydarzenie czeka";
  return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? "wydarzenia czekają" : "wydarzeń czeka";
}
