"use client";

import { type KeyboardEvent, type MouseEvent, type ReactNode, useCallback, useRef, useState } from "react";

// Tabs for /admin/engine. Every panel is rendered on the server (forms and
// server actions keep working without JS); this component only shows one at a
// time and mirrors the active tab in ?tab= so a reload lands on the same view.
// Links inside the panels marked with data-engine-tab switch tabs in place
// (capture phase, so next/link sees defaultPrevented and skips navigation).

export type EngineTab = { key: string; label: string; badge?: number; tone?: "warn" | "danger" };

type Props = { tabs: EngineTab[]; initial: string; panels: Record<string, ReactNode> };

export default function EngineTabs({ tabs, initial, panels }: Props) {
  const [active, setActive] = useState(tabs.some(tab => tab.key === initial) ? initial : tabs[0]?.key);
  const listRef = useRef<HTMLDivElement>(null);

  const select = useCallback((key: string, focus = false) => {
    if (!tabs.some(tab => tab.key === key)) return;
    setActive(key);
    const url = new URL(window.location.href);
    url.searchParams.delete("notice");
    url.searchParams.delete("error");
    if (key === tabs[0]?.key) url.searchParams.delete("tab"); else url.searchParams.set("tab", key);
    window.history.replaceState(window.history.state, "", url);
    if (focus) listRef.current?.querySelector<HTMLButtonElement>(`#engine-tab-${key}`)?.focus();
    else listRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [tabs]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex(tab => tab.key === active);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(tabs[(next + tabs.length) % tabs.length].key, true);
  };

  const onPanelClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("[data-engine-tab]");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    select(link.dataset.engineTab ?? "");
  };

  return (
    <div className="engineTabsRoot">
      <div className="engineTabBar" role="tablist" aria-label="Sekcje Event Engine" ref={listRef} onKeyDown={onKeyDown}>
        {tabs.map(tab => (
          <button
            key={tab.key}
            id={`engine-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={tab.key === active}
            aria-controls={`engine-panel-${tab.key}`}
            tabIndex={tab.key === active ? 0 : -1}
            className={`engineTabButton ${tab.key === active ? "engineTabButtonActive" : ""}`}
            onClick={() => select(tab.key)}
          >
            {tab.label}
            {tab.badge ? <span className={`engineTabBadge ${tab.tone ? `engineTabBadge-${tab.tone}` : ""}`}>{tab.badge}</span> : null}
          </button>
        ))}
      </div>
      <div onClickCapture={onPanelClick}>
        {tabs.map(tab => (
          <div key={tab.key} id={`engine-panel-${tab.key}`} role="tabpanel" aria-labelledby={`engine-tab-${tab.key}`} hidden={tab.key !== active} className="engineTabPanel">
            {panels[tab.key]}
          </div>
        ))}
      </div>
    </div>
  );
}
