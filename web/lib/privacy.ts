import type { MonitorState } from "@/lib/store";

/**
 * MAC addresses excluded from DNS Query Log & visit/activity tracking.
 * Always matched dynamically by MAC -> active IP so a router sharing the same
 * IP (e.g. expectedIp 192.168.1.10 for router 'lhaj') is NEVER accidentally excluded.
 */
export const PRIVACY_EXCLUDED_MACS = new Set<string>(["DE:BE:10:65:2B:A5"]);

const ROUTER_HINTS = [
  "tp-link",
  "tplink",
  "tenda",
  "belkin",
  "d-link",
  "dlink",
  "netgear",
  "mikrotik",
  "mercusys",
  "router",
];

function isRouterEntry(entry: {
  mac?: string;
  category?: string;
  vendor?: string;
  discoveryInfo?: { deviceTypeGuess?: string; isGatewayDevice?: boolean };
}): boolean {
  const mac = String(entry.mac || "").trim().toUpperCase();
  if (PRIVACY_EXCLUDED_MACS.has(mac)) return false;
  if (entry.category === "router") return true;
  if (entry.discoveryInfo?.deviceTypeGuess === "router") return true;
  if (entry.discoveryInfo?.isGatewayDevice === true) return true;
  const v = String(entry.vendor || "").toLowerCase();
  return ROUTER_HINTS.some((kw) => v.includes(kw));
}

/**
 * Resolves live IP addresses currently belonging ONLY to privacy-excluded MACs,
 * ensuring any IP actively held by a router is never added to the exclusion set.
 */
export function resolvePrivacyExcludedIps(state: Partial<MonitorState> | null | undefined): Set<string> {
  const excludedIps = new Set<string>();
  if (!state) return excludedIps;

  const activeRouterIps = new Set<string>();
  const candidateMacIps: Array<{ mac: string; ip: string }> = [];

  for (const d of state.devices || []) {
    const mac = String(d.mac || "").trim().toUpperCase();
    const ip = String(d.ip || "").trim();
    if (!ip) continue;
    if (isRouterEntry(d)) {
      activeRouterIps.add(ip);
    }
    if (PRIVACY_EXCLUDED_MACS.has(mac)) {
      candidateMacIps.push({ mac, ip });
    }
  }

  for (const w of state.wifiClients || []) {
    const mac = String(w.mac || "").trim().toUpperCase();
    const ip = String(w.ip || "").trim();
    if (!ip) continue;
    if (isRouterEntry(w)) {
      activeRouterIps.add(ip);
    }
    if (PRIVACY_EXCLUDED_MACS.has(mac)) {
      candidateMacIps.push({ mac, ip });
    }
  }

  for (const u of state.unknownDevices || []) {
    const mac = String(u.mac || "").trim().toUpperCase();
    const ip = String(u.ip || "").trim();
    if (!ip) continue;
    if (isRouterEntry(u)) {
      activeRouterIps.add(ip);
    }
    if (PRIVACY_EXCLUDED_MACS.has(mac)) {
      candidateMacIps.push({ mac, ip });
    }
  }

  for (const l of state.dhcpLeases || []) {
    const mac = String(l.mac || "").trim().toUpperCase();
    const ip = String(l.ip || "").trim();
    if (!ip) continue;
    if (PRIVACY_EXCLUDED_MACS.has(mac)) {
      candidateMacIps.push({ mac, ip });
    }
  }

  for (const item of candidateMacIps) {
    if (!activeRouterIps.has(item.ip)) {
      excludedIps.add(item.ip);
    }
  }

  return excludedIps;
}

const ACTIVITY_ALERT_TYPES = new Set(["new_device", "auto_reblock", "suspicious_mac"]);

/**
 * Strips DNS query logs and visit/activity tracking alerts only for privacy-excluded MACs.
 */
export function sanitizeStatePrivacy<T extends Partial<MonitorState>>(state: T): T {
  const excludedIps = resolvePrivacyExcludedIps(state);

  let nextDnsFilter = state.dnsFilter;
  if (nextDnsFilter && Array.isArray(nextDnsFilter.queryLog) && excludedIps.size > 0) {
    nextDnsFilter = {
      ...nextDnsFilter,
      queryLog: nextDnsFilter.queryLog.filter(
        (q) => !excludedIps.has(String(q.client || "").trim())
      ),
    };
  }

  let nextAlerts = state.alerts;
  if (Array.isArray(nextAlerts)) {
    nextAlerts = nextAlerts.filter((a) => {
      const mac = String(a.mac || "").trim().toUpperCase();
      if (PRIVACY_EXCLUDED_MACS.has(mac) && ACTIVITY_ALERT_TYPES.has(a.type)) {
        return false;
      }
      const msg = String(a.message || "").toUpperCase();
      for (const exMac of PRIVACY_EXCLUDED_MACS) {
        if (msg.includes(exMac) && ACTIVITY_ALERT_TYPES.has(a.type)) {
          return false;
        }
      }
      return true;
    });
  }

  return {
    ...state,
    ...(nextDnsFilter ? { dnsFilter: nextDnsFilter } : {}),
    ...(nextAlerts ? { alerts: nextAlerts } : {}),
  };
}
