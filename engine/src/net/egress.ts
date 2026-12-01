// Egress guard: on the owner's computer every request must leave through the VPN, never
// through the home connection. When ENGINE_REQUIRE_VPN_INTERFACE is set (e.g. "ProtonVPN"),
// nothing is sent unless a network interface with that name is up with a real address.
// Checked locally (os.networkInterfaces) — no request is made to find out.

import { networkInterfaces } from "node:os";

type Interfaces = ReturnType<typeof networkInterfaces>;

/** True when an interface whose name contains `name` (case-insensitive) has a non-internal address. */
export function vpnInterfaceUp(name: string, interfaces: Interfaces = networkInterfaces()): boolean {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return true;
  return Object.entries(interfaces).some(([ifaceName, addresses]) => ifaceName.toLowerCase().includes(wanted)
    && (addresses ?? []).some(address => !address.internal && address.address !== "0.0.0.0" && !address.address.startsWith("169.254.")));
}

/** Error message used when the VPN is down; matches looksLikeNetworkError, so work is deferred without penalty. */
export const VPN_DOWN_MESSAGE = "VPN nie działa — żadne żądanie nie wyjdzie z domowego łącza (network down).";

/** Returns a checker for the configured interface, or null when no VPN is required (e.g. on the VPS). */
export function egressGuard(requiredInterface: string | null, interfaces: () => Interfaces = networkInterfaces): (() => boolean) | null {
  if (!requiredInterface) return null;
  return () => vpnInterfaceUp(requiredInterface, interfaces());
}
