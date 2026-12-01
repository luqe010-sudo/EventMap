// Owner privacy: neutral User-Agent, robots.txt still honoured for the former name,
// nothing leaves the computer while the required VPN interface is down. No network.

import { describe, expect, it } from "vitest";
import { loadConfig, NEUTRAL_USER_AGENT } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { createConnectivityProbe, looksLikeNetworkError } from "../src/net/connectivity.ts";
import { egressGuard, VPN_DOWN_MESSAGE, vpnInterfaceUp } from "../src/net/egress.ts";
import { createFetcher, FetchRefused } from "../src/net/fetcher.ts";

const up = { ProtonVPN: [{ address: "10.2.0.2", netmask: "255.255.255.255", family: "IPv4" as const, mac: "00:00:00:00:00:00", internal: false, cidr: "10.2.0.2/32" }] };
const down = { Ethernet: [{ address: "192.168.1.10", netmask: "255.255.255.0", family: "IPv4" as const, mac: "aa:bb:cc:dd:ee:ff", internal: false, cidr: "192.168.1.10/24" }] };

describe("neutral identity", () => {
  it("sends no bot name, domain or contact by default", () => {
    const config = loadConfig({});
    expect(config.userAgent).toBe(NEUTRAL_USER_AGENT);
    expect(config.userAgent).not.toMatch(/mapaimprez|bot|http|@/i);
  });

  it("still honours robots.txt groups written for the former name, and the stricter rule wins", async () => {
    const db = openDb(":memory:");
    const sent: Array<{ url: string; ua: string | null }> = [];
    const fetcher = createFetcher(db, loadConfig({}), {
      resolve: async () => ["93.184.216.34"], sleep: async () => undefined, vpnUp: null,
      fetchImpl: (async (input: URL | string, init?: RequestInit) => {
        const url = String(input);
        sent.push({ url, ua: new Headers(init?.headers).get("user-agent") });
        if (url.endsWith("/robots.txt")) return new Response("User-agent: MapaImprezBot\nDisallow: /wydarzenia\n\nUser-agent: *\nDisallow: /admin", { status: 200 });
        return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
      }) as typeof fetch
    });
    await expect(fetcher.get("https://gok.example.pl/wydarzenia/1")).rejects.toMatchObject({ code: "robots" });
    await expect(fetcher.get("https://gok.example.pl/admin")).rejects.toBeInstanceOf(FetchRefused);
    expect((await fetcher.get("https://gok.example.pl/kontakt")).ok).toBe(true);
    expect(sent.every(item => item.ua === NEUTRAL_USER_AGENT)).toBe(true);
    db.close();
  });
});

describe("VPN egress guard", () => {
  it("detects the VPN adapter by name, ignoring other adapters and link-local addresses", () => {
    expect(vpnInterfaceUp("ProtonVPN", up)).toBe(true);
    expect(vpnInterfaceUp("protonvpn", up)).toBe(true);
    expect(vpnInterfaceUp("ProtonVPN", down)).toBe(false);
    expect(vpnInterfaceUp("ProtonVPN", { ProtonVPN: [{ ...up.ProtonVPN[0], address: "169.254.10.1" }] })).toBe(false);
    expect(egressGuard(null)).toBeNull();
  });

  it("refuses before any DNS lookup or request when the VPN is down; the error defers work without penalty", async () => {
    const db = openDb(":memory:");
    let lookups = 0;
    let requests = 0;
    const fetcher = createFetcher(db, loadConfig({ ENGINE_REQUIRE_VPN_INTERFACE: "ProtonVPN" }), {
      vpnUp: egressGuard("ProtonVPN", () => down),
      resolve: async () => { lookups += 1; return ["93.184.216.34"]; },
      fetchImpl: (async () => { requests += 1; return new Response(""); }) as unknown as typeof fetch
    });
    await expect(fetcher.get("https://gok.example.pl/")).rejects.toThrow(VPN_DOWN_MESSAGE);
    expect(lookups).toBe(0);
    expect(requests).toBe(0);
    expect(looksLikeNetworkError(VPN_DOWN_MESSAGE)).toBe(true);
    db.close();
  });

  it("the connectivity probe reports offline without sending anything", async () => {
    let probes = 0;
    const probe = createConnectivityProbe("https://example.supabase.co", (async () => { probes += 1; return new Response(""); }) as unknown as typeof fetch, () => false);
    expect(await probe()).toBe(false);
    expect(probes).toBe(0);
  });
});
