import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState, PendingCommand } from "@/lib/store";
import {
  getDnsBlockRule,
  isValidIp,
  isValidMac,
  isValidSsidId,
  resolveSubscriber,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

const ALLOWED_METHODS = [
  "auto",
  "firewall",
  "wifi_acl",
  "identity",
  "ssid",
  "dns_block",
  "schedule",
  "full",
] as const;

type CutMethod = (typeof ALLOWED_METHODS)[number];

async function executeCut(params: {
  mac?: string;
  ip?: string;
  reason?: string;
  method?: string;
  ssidInstId?: string;
  interface?: string;
  start?: string;
  end?: string;
  days?: number[];
}) {
  const rawMethod = String(params.method || "auto").trim().toLowerCase() as CutMethod;
  const method: CutMethod = (ALLOWED_METHODS as readonly string[]).includes(rawMethod)
    ? rawMethod
    : "auto";

  const requestedSsid = String(params.ssidInstId || params.interface || "").trim();
  if (requestedSsid && !isValidSsidId(requestedSsid)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid ssidInstId. Expected ZTE format like 'DEV.WIFI.AP1' or 'DEV.WIFI.AP2'.",
    };
  }

  if (!params.mac && !params.ip && !requestedSsid) {
    return {
      ok: false,
      status: 400,
      error: "Provide at least 'mac', 'ip', or 'ssidInstId'.",
    };
  }

  if (params.mac) {
    const cleaned = String(params.mac).trim().toUpperCase().replace(/-/g, ":");
    if (!isValidMac(cleaned)) {
      return { ok: false, status: 400, error: "Invalid MAC address format (expected AA:BB:CC:DD:EE:FF)" };
    }
  }

  if (params.ip && !isValidIp(params.ip)) {
    return { ok: false, status: 400, error: "Invalid IPv4 address format" };
  }

  const state = await readState();
  state.commands = state.commands || [];
  state.alerts = state.alerts || [];

  const resolved = resolveSubscriber(state, params.mac, params.ip);
  const upperMac = resolved.mac;
  const clientIp = resolved.ip;
  const clientName = resolved.name || requestedSsid || "Client";
  const targetSsid = requestedSsid || resolved.ssidInstId || "DEV.WIFI.AP1";

  if (!upperMac && method !== "ssid" && method !== "dns_block") {
    return {
      ok: false,
      status: 404,
      error: "Could not resolve MAC address for this IP/target. Pass 'mac' explicitly.",
    };
  }

  if (method === "dns_block" && (!clientIp || !isValidIp(clientIp))) {
    return {
      ok: false,
      status: 400,
      error: "DNS block requires a valid subscriber IP (could not resolve IP for this MAC).",
    };
  }

  const cleanReason = String(params.reason || "عدم أداء واجب الاشتراك").trim();
  const nowIso = new Date().toISOString();

  // Mark paymentStatus = late in deviceMeta
  if (upperMac) {
    state.deviceMeta = state.deviceMeta || {};
    state.deviceMeta[upperMac] = {
      ...(state.deviceMeta[upperMac] || {}),
      paymentStatus: "late",
      note: `تم القطع (${method}): ${cleanReason}`,
    };
  }

  const queuedCommands: string[] = [];

  // 1. Dedicated SSID disable (for sub-routers or dedicated client Wi-Fi AP)
  if (method === "ssid" || (method === "full" && requestedSsid)) {
    const ssidToDisable = requestedSsid || resolved.ssidInstId || "DEV.WIFI.AP2";
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "set_ssid_config",
      mac: ssidToDisable,
      name: `قطع SSID: ${clientName}`,
      instId: ssidToDisable,
      interface: ssidToDisable,
      enable: false,
      createdAt: nowIso,
    });
    state.wlanSsids = (state.wlanSsids || []).map((s) =>
      s.instId === ssidToDisable ? { ...s, enable: false } : s
    );
    queuedCommands.push(`set_ssid_config (${ssidToDisable} -> Disabled)`);
  }

  // 2. ZTE Router Firewall MAC Filter block (works for BOTH cabled sub-routers & Wi-Fi devices)
  if (upperMac && (method === "auto" || method === "firewall" || method === "full")) {
    const cmd: PendingCommand = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "block",
      mac: upperMac,
      name: clientName,
      createdAt: nowIso,
    };
    state.commands.push(cmd);
    queuedCommands.push(`firewall_block (${upperMac})`);

    state.devices = (state.devices || []).map((d) =>
      d.mac.toUpperCase() === upperMac ? { ...d, blocked: true } : d
    );
    state.wifiClients = (state.wifiClients || []).map((w) =>
      w.mac.toUpperCase() === upperMac ? { ...w, blocked: true } : w
    );
    state.unknownDevices = (state.unknownDevices || []).map((u) =>
      u.mac.toUpperCase() === upperMac ? { ...u, blocked: true } : u
    );
    state.blockedRules = state.blockedRules || [];
    if (!state.blockedRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.blockedRules.push({
        instId: "pending",
        name: clientName,
        mac: upperMac,
      });
    }
  }

  // 3. ZTE Wi-Fi L2 ACL Kick (for Wi-Fi clients/routers on DEV.WIFI.AP1..8)
  const shouldWifiAcl =
    upperMac &&
    (method === "wifi_acl" ||
      method === "full" ||
      (method === "auto" && resolved.connectionType === "wifi"));
  if (shouldWifiAcl) {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "wifi_acl_block",
      mac: upperMac,
      name: clientName,
      interface: targetSsid,
      createdAt: nowIso,
    });
    queuedCommands.push(`wifi_acl_kick (${upperMac} on ${targetSsid})`);

    state.wlanAclRules = state.wlanAclRules || [];
    if (
      !state.wlanAclRules.some(
        (r) => r.mac.toUpperCase() === upperMac && (r.interface || "DEV.WIFI.AP1") === targetSsid
      )
    ) {
      state.wlanAclRules.push({
        instId: "pending",
        mac: upperMac,
        name: clientName,
        interface: targetSsid,
      });
    }
  }

  // 4. Identity Engine Persistent DNA Ban (anti-MAC-spoofing)
  if (upperMac && (method === "auto" || method === "identity" || method === "full")) {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "auto_track_ban",
      mac: upperMac,
      name: clientName,
      interface: targetSsid,
      createdAt: nowIso,
    });
    queuedCommands.push(`identity_tracker_ban (${upperMac})`);

    state.bannedIdentities = state.bannedIdentities || [];
    if (!state.bannedIdentities.some((b) => b.sourceMac.toUpperCase() === upperMac)) {
      state.bannedIdentities.push({
        id: `ban-${upperMac.replace(/:/g, "").toLowerCase()}`,
        sourceMac: upperMac,
        name: clientName,
        bannedMacs: [upperMac],
        blockTypes: resolved.connectionType === "wifi" ? ["firewall", "wifi_acl"] : ["firewall"],
        interface: targetSsid,
        createdAt: nowIso,
      });
    }
  }

  // 5. AdGuard DNS Full Cutoff for Client IP
  if ((method === "dns_block" || method === "full") && clientIp && isValidIp(clientIp)) {
    const blockRule = getDnsBlockRule(clientIp);
    const prevRules = state.dnsFilter?.userRules || [];
    const nextRules = Array.from(new Set([...prevRules, blockRule]));
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "agh_set_rules",
      mac: "AGH_RULES",
      name: `DNS Cut (${clientName})`,
      rules: nextRules,
      createdAt: nowIso,
    });
    if (state.dnsFilter) {
      state.dnsFilter = { ...state.dnsFilter, userRules: nextRules };
    }
    queuedCommands.push(`agh_dns_block (${blockRule})`);
  }

  // 6. Recurring Schedule Cutoff (TimeRule synced to agent)
  if (upperMac && method === "schedule") {
    const startVal = String(params.start || "23:00").trim();
    const endVal = String(params.end || "07:00").trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startVal) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endVal)) {
      return { ok: false, status: 400, error: "Invalid schedule time format (expected HH:MM)" };
    }
    state.timeRules = state.timeRules || [];
    const ruleId = `tr-api-${upperMac.replace(/:/g, "").toLowerCase()}`;
    const entry = {
      id: ruleId,
      mac: upperMac,
      name: clientName,
      start: startVal,
      end: endVal,
      ...(Array.isArray(params.days) ? { days: params.days } : {}),
      enabled: true,
    };
    const idx = state.timeRules.findIndex((r) => r.id === ruleId || r.mac.toUpperCase() === upperMac);
    if (idx >= 0) state.timeRules[idx] = entry;
    else state.timeRules.push(entry);
    queuedCommands.push(`time_rule_schedule (${startVal}-${endVal})`);
  }

  state.alerts.unshift({
    type: "billing_cut",
    mac: upperMac || requestedSsid || "ROUTER",
    name: clientName,
    message: `تم قطع الإنترنت (${method}) بواسطة نظام الفوترة. السبب: ${cleanReason}`,
    at: nowIso,
  });
  state.alerts = state.alerts.slice(0, 60);

  state.devicesDirty = true;
  await writeState(state);

  return {
    ok: true,
    status: "cut",
    client: {
      mac: upperMac || null,
      ip: clientIp || null,
      name: clientName,
      isSubRouter: resolved.isSubRouter,
      connectionType: resolved.connectionType,
      interface: resolved.interfaceLabel,
      reason: cleanReason,
      methodApplied: method,
      executedAt: nowIso,
    },
    queuedCommands,
    message: `تم قطع الإنترنت على ${clientName} بنجاح عبر ${queuedCommands.length} إجراءات.`,
  };
}

/**
 * POST /api/v1/access/cut
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = authorizeApiKey(req, body?.api_key || body?.apiKey || body?.key);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const res = await executeCut(body);
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
    }
    return NextResponse.json(res);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Failed to process cut request", details: msg }, { status: 400 });
  }
}

/**
 * GET /api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=auto&api_key=...&reason=...
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const res = await executeCut({
    mac: searchParams.get("mac") || undefined,
    ip: searchParams.get("ip") || undefined,
    reason: searchParams.get("reason") || undefined,
    method: searchParams.get("method") || "auto",
    ssidInstId: searchParams.get("ssidInstId") || undefined,
    interface: searchParams.get("interface") || undefined,
    start: searchParams.get("start") || undefined,
    end: searchParams.get("end") || undefined,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
  }
  return NextResponse.json(res);
}
