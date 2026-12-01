import {
  getBillingApiKey,
  mergeDevicesWithMeta,
  MonitorState,
  WifiClient,
  UnknownDevice,
  DeviceState,
} from "@/lib/store";

export const DEFAULT_BASE_URL = "https://wifitrackere.vercel.app";

export function normalizeMac(raw?: string | null): string {
  if (!raw) return "";
  return String(raw).trim().toUpperCase().replace(/-/g, ":");
}

export function isValidMac(mac: string): boolean {
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac);
}

export function isValidIp(ip: string): boolean {
  const parts = String(ip || "").trim().split(".");
  return (
    parts.length === 4 &&
    parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255)
  );
}

export function isValidSsidId(ssidId: string): boolean {
  return /^DEV\.WIFI\.AP\d+$/.test(String(ssidId || "").trim());
}

export function isValidRadioId(radioId: string): boolean {
  return /^DEV\.WIFI\.RD\d+$/.test(String(radioId || "").trim());
}

export function getDnsBlockRule(ip: string): string {
  return `||*^$important,client=${ip.trim()}`;
}

export function isIpDnsBlocked(state: MonitorState, ip?: string): boolean {
  if (!ip || !isValidIp(ip)) return false;
  const target = getDnsBlockRule(ip);
  return (state.dnsFilter?.userRules || []).some((r) => r.trim() === target);
}

export function isSubRouterDevice(params: {
  category?: string;
  vendor?: string;
  httpTitle?: string;
  openPorts?: string[];
  name?: string;
  connectionType?: "wifi" | "cable";
}): boolean {
  // Never treat Wi-Fi clients, cameras/DVRs, PCs, or explicit phones as cable sub-routers
  if (params.connectionType === "wifi") return false;
  if (params.category === "camera" || params.category === "pc") return false;
  if (params.category === "router") return true;
  if (params.category === "phone") return false;

  const hay = `${params.vendor || ""} ${params.httpTitle || ""} ${params.name || ""}`.toLowerCase();
  const phoneKeywords = ["iphone", "ipad", "galaxy", "redmi", "xiaomi", "android", "p30", "lite", "nova", "itel"];
  if (phoneKeywords.some((kw) => hay.includes(kw))) return false;

  const routerKeywords = [
    "tp-link",
    "tplink",
    "tenda",
    "belkin",
    "d-link",
    "dlink",
    "netgear",
    "mikrotik",
    "mercusys",
    "totolink",
    "archer",
    "tl-wr",
    "router",
    "repeater",
    "access point",
  ];
  if (routerKeywords.some((kw) => hay.includes(kw))) return true;

  // Huawei/ZTE on LAN cable without phone indicators (e.g. 192.168.8.1 rogue router)
  if ((hay.includes("huawei") || hay.includes("zte")) && params.connectionType === "cable") {
    return true;
  }

  return false;
}

export function extractApiKeyForUrls(req: Request, bodyApiKey?: string): string {
  try {
    const url = new URL(req.url);
    const q =
      url.searchParams.get("api_key") ||
      url.searchParams.get("apiKey") ||
      url.searchParams.get("key");
    if (q && q.trim()) return q.trim();
  } catch {
    // ignore
  }
  const h = req.headers.get("x-api-key") || req.headers.get("api-key");
  if (h && h.trim()) return h.trim();
  const auth = req.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  if (bodyApiKey && bodyApiKey.trim()) return bodyApiKey.trim();
  return getBillingApiKey();
}

export function getRequestBaseUrl(req: Request): string {
  try {
    const u = new URL(req.url);
    if (u.origin && u.origin !== "null") return u.origin;
  } catch {
    // ignore
  }
  return DEFAULT_BASE_URL;
}

export function getAgentStatus(state: MonitorState): {
  agentOnline: boolean;
  lastSyncAt: string | null;
  syncAgeSec: number | null;
} {
  if (!state.updatedAt) {
    return { agentOnline: false, lastSyncAt: null, syncAgeSec: null };
  }
  const ms = Date.parse(state.updatedAt);
  if (Number.isNaN(ms)) {
    return { agentOnline: false, lastSyncAt: state.updatedAt, syncAgeSec: null };
  }
  const ageSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  return {
    agentOnline: ageSec <= 60,
    lastSyncAt: state.updatedAt,
    syncAgeSec: ageSec,
  };
}

export interface ResolvedSubscriber {
  mac: string;
  ip: string;
  name: string;
  knownDev?: DeviceState;
  wifiInfo?: WifiClient;
  unknownDev?: UnknownDevice;
  connectionType: "wifi" | "cable";
  interfaceLabel: string;
  ssidInstId?: string;
  isSubRouter: boolean;
  isRegistered: boolean;
}

export function resolveSubscriber(
  state: MonitorState,
  rawMac?: string | null,
  rawIp?: string | null
): ResolvedSubscriber {
  let upperMac = normalizeMac(rawMac);
  const cleanIp = String(rawIp || "").trim();
  const metaMap = state.deviceMeta || {};
  const knownDevices = mergeDevicesWithMeta(state.devices || [], metaMap);

  const matchByTarget = (m?: string, ip?: string) => {
    if (upperMac && normalizeMac(m) === upperMac) return true;
    if (cleanIp && ip === cleanIp) return true;
    return false;
  };

  const knownDev = knownDevices.find(
    (d) => matchByTarget(d.mac, d.ip) || (cleanIp && d.expectedIp === cleanIp)
  );
  const wifiInfo = (state.wifiClients || []).find((w) => matchByTarget(w.mac, w.ip));
  const unknownDev = (state.unknownDevices || []).find((u) => matchByTarget(u.mac, u.ip));
  const lease = (state.dhcpLeases || []).find((l) => matchByTarget(l.mac, l.ip));

  if (!upperMac) {
    upperMac =
      normalizeMac(knownDev?.mac) ||
      normalizeMac(wifiInfo?.mac) ||
      normalizeMac(unknownDev?.mac) ||
      normalizeMac(lease?.mac) ||
      "";
  }

  const resolvedIp =
    wifiInfo?.ip ||
    knownDev?.ip ||
    unknownDev?.ip ||
    lease?.ip ||
    knownDev?.expectedIp ||
    cleanIp ||
    "";

  const meta = upperMac ? metaMap[upperMac] || {} : {};
  const name = (
    meta.name ||
    knownDev?.name ||
    wifiInfo?.friendlyName ||
    wifiInfo?.hostname ||
    unknownDev?.friendlyName ||
    unknownDev?.hostname ||
    lease?.hostname ||
    upperMac ||
    resolvedIp ||
    "مشترك"
  ).trim();

  const isWifi =
    Boolean(wifiInfo) ||
    knownDev?.medium === "wifi" ||
    knownDev?.medium === "WLAN" ||
    unknownDev?.medium === "WLAN" ||
    (wifiInfo?.port || unknownDev?.port || "").startsWith("DEV.WIFI.AP");

  const connectionType: "wifi" | "cable" = isWifi ? "wifi" : "cable";

  const ssidInstId =
    (wifiInfo?.port && isValidSsidId(wifiInfo.port) ? wifiInfo.port : undefined) ||
    (unknownDev?.port && isValidSsidId(unknownDev.port) ? unknownDev.port : undefined) ||
    (knownDev?.port && isValidSsidId(knownDev.port) ? knownDev.port : undefined);

  const ssidObj = ssidInstId
    ? (state.wlanSsids || []).find((s) => s.instId === ssidInstId)
    : undefined;

  const interfaceLabel = isWifi
    ? ssidObj
      ? `${ssidObj.essid || ssidObj.alias} (${ssidObj.band || wifiInfo?.band || "Wi-Fi"})`
      : `SSID: ${wifiInfo?.ssidName || wifiInfo?.band || unknownDev?.port || "Wi-Fi"}`
    : knownDev?.port || unknownDev?.port || lease?.port || "LAN";

  const isSubRouter = isSubRouterDevice({
    category: meta.category || knownDev?.category || wifiInfo?.category || unknownDev?.category,
    vendor: knownDev?.vendor || wifiInfo?.vendor || unknownDev?.vendor,
    httpTitle: knownDev?.httpTitle || unknownDev?.httpTitle,
    openPorts: knownDev?.openPorts || unknownDev?.openPorts,
    name,
    connectionType,
  });

  return {
    mac: upperMac,
    ip: resolvedIp,
    name,
    knownDev,
    wifiInfo,
    unknownDev,
    connectionType,
    interfaceLabel,
    ssidInstId,
    isSubRouter,
    isRegistered: Boolean(knownDev),
  };
}

/**
 * Builds the subscriber list for API v1.
 * Strictly returns ONLY Sub-Router subscribers connected via LAN/cable (excludes Wi-Fi clients, DVRs, PCs).
 */
export function buildRouterSubscribers(
  state: MonitorState,
  baseUrl: string,
  apiKey: string
) {
  const metaMap = state.deviceMeta || {};
  const knownDevices = mergeDevicesWithMeta(state.devices || [], metaMap);

  const firewallBlockedMacs = new Set(
    (state.blockedRules || []).map((r) => normalizeMac(r.mac))
  );
  const identityBannedMacs = new Set(
    (state.bannedIdentities || []).map((b) => normalizeMac(b.sourceMac))
  );
  const dhcpPinnedMacs = new Set(
    (state.dhcpStaticRules || []).map((r) => normalizeMac(r.mac))
  );
  const activeTimeRuleMacs = new Set(
    (state.timeRules || []).filter((t) => t.enabled).map((t) => normalizeMac(t.mac))
  );

  const allMacs: string[] = [];
  const seen = new Set<string>();
  const addMac = (raw?: string) => {
    const m = normalizeMac(raw);
    if (!m || !isValidMac(m) || seen.has(m)) return;
    if (metaMap[m]?.removed) return;
    seen.add(m);
    allMacs.push(m);
  };

  for (const d of knownDevices) addMac(d.mac);
  for (const u of state.unknownDevices || []) addMac(u.mac);

  const results = [];

  for (const upperMac of allMacs) {
    const res = resolveSubscriber(state, upperMac);

    // Strictly exclude Wi-Fi clients and non-router devices (PCs, DVRs, phones)
    if (res.connectionType === "wifi" || !res.isSubRouter) {
      continue;
    }

    const meta = metaMap[upperMac] || {};
    const d = res.knownDev;
    const u = res.unknownDev;

    const isFirewallBlocked =
      firewallBlockedMacs.has(upperMac) || Boolean(d?.blocked) || Boolean(u?.blocked);
    const isIdentityBanned = identityBannedMacs.has(upperMac);
    const isDnsBlocked = isIpDnsBlocked(state, res.ip);
    const hasTimeRule = activeTimeRuleMacs.has(upperMac);
    const isBlocked = isFirewallBlocked || isIdentityBanned || isDnsBlocked;

    const blockMethods: string[] = [];
    if (isFirewallBlocked) blockMethods.push("firewall");
    if (isIdentityBanned) blockMethods.push("identity");
    if (isDnsBlocked) blockMethods.push("dns_block");
    if (hasTimeRule) blockMethods.push("schedule");

    const supportedCutMethods = ["auto", "firewall", "identity", "dns_block", "schedule", "full"];
    const proxyPath = res.ip && isValidIp(res.ip) ? `/api/proxy/${res.ip}` : null;

    results.push({
      mac: upperMac,
      ip: res.ip || "0.0.0.0",
      name: res.name,
      group: meta.group || d?.group || "",
      vendor: d?.vendor || u?.vendor || "Router",
      category: "router",
      isSubRouter: true,
      isRegistered: res.isRegistered,
      connectionType: "cable" as const,
      interface: res.interfaceLabel,
      isOnline: Boolean(d?.online || u),
      isBlocked,
      paymentStatus: meta.paymentStatus || (isBlocked ? "late" : "paid"),
      blockMethods,
      blockDetails: {
        firewallBlocked: isFirewallBlocked,
        identityBanned: isIdentityBanned,
        dnsBlocked: isDnsBlocked,
        timeRuleActive: hasTimeRule,
      },
      dhcpPinned: dhcpPinnedMacs.has(upperMac),
      openPorts: d?.openPorts || u?.openPorts || [],
      customNote: meta.note || "",
      linkTime: d?.linkTime || null,
      supportedCutMethods,
      proxyUrl: proxyPath ? `${baseUrl}${proxyPath}` : null,
      quickUrls: {
        cut: `${baseUrl}/api/v1/access/cut?mac=${encodeURIComponent(upperMac)}&method=auto&api_key=${encodeURIComponent(apiKey)}&reason=Unpaid`,
        restore: `${baseUrl}/api/v1/access/restore?mac=${encodeURIComponent(upperMac)}&api_key=${encodeURIComponent(apiKey)}&reason=Paid`,
        status: `${baseUrl}/api/v1/access/status?mac=${encodeURIComponent(upperMac)}&api_key=${encodeURIComponent(apiKey)}`,
      },
    });
  }

  return results;
}
