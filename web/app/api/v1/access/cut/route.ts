import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState, PendingCommand } from "@/lib/store";
import {
  getDnsBlockRule,
  isValidIp,
  isValidMac,
  resolveSubscriber,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

const ALLOWED_METHODS = [
  "auto",
  "firewall",
  "identity",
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
  start?: string;
  end?: string;
  days?: number[];
}) {
  const rawMethod = String(params.method || "auto").trim().toLowerCase();
  if (rawMethod === "wifi_acl" || rawMethod === "ssid") {
    return {
      ok: false,
      status: 403,
      error: "طرق الواي فاي (wifi_acl / ssid) مستبعدة — هاد الـ API مخصص لأصحاب الروترات بالكابل فقط.",
    };
  }

  const method: CutMethod = (ALLOWED_METHODS as readonly string[]).includes(rawMethod)
    ? (rawMethod as CutMethod)
    : "auto";

  if (!params.mac && !params.ip) {
    return { ok: false, status: 400, error: "Provide 'mac' or 'ip' for the target sub-router." };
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
  if (resolved.connectionType === "wifi" || (!resolved.isSubRouter && (resolved.knownDev || resolved.wifiInfo || resolved.unknownDev))) {
    return {
      ok: false,
      status: 403,
      error: "هاد الـ API مخصص لأصحاب الروترات فقط؛ الأجهزة المتصلة بالواي فاي أو الأجهزة الشخصية مستبعدة.",
    };
  }

  const upperMac = resolved.mac;
  const clientIp = resolved.ip;
  const clientName = resolved.name || "Router Client";

  if (!upperMac && method !== "dns_block") {
    return {
      ok: false,
      status: 404,
      error: "Could not resolve router MAC address for this IP. Pass 'mac' explicitly.",
    };
  }

  if (method === "dns_block" && (!clientIp || !isValidIp(clientIp))) {
    return {
      ok: false,
      status: 400,
      error: "DNS block requires a valid router IP.",
    };
  }

  const cleanReason = String(params.reason || "عدم أداء واجب الاشتراك").trim();
  const nowIso = new Date().toISOString();

  if (upperMac) {
    state.deviceMeta = state.deviceMeta || {};
    state.deviceMeta[upperMac] = {
      ...(state.deviceMeta[upperMac] || {}),
      paymentStatus: "late",
      note: `تم القطع (${method}): ${cleanReason}`,
    };
  }

  const queuedCommands: string[] = [];

  // 1. ZTE Router Firewall MAC Filter block (cuts WAN/internet for the entire sub-router)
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

  // 2. Identity Engine Persistent DNA Ban
  if (upperMac && (method === "auto" || method === "identity" || method === "full")) {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "auto_track_ban",
      mac: upperMac,
      name: clientName,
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
        blockTypes: ["firewall"],
        createdAt: nowIso,
      });
    }
  }

  // 3. AdGuard DNS Cutoff for the sub-router IP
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

  // 4. Recurring Schedule Cutoff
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
    mac: upperMac || "ROUTER",
    name: clientName,
    message: `تم قطع الإنترنت على صاحب الروتر (${method}). السبب: ${cleanReason}`,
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
      isSubRouter: true,
      connectionType: "cable",
      interface: resolved.interfaceLabel,
      reason: cleanReason,
      methodApplied: method,
      executedAt: nowIso,
    },
    queuedCommands,
    message: `تم قطع الإنترنت على روتر ${clientName} بنجاح.`,
  };
}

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
    start: searchParams.get("start") || undefined,
    end: searchParams.get("end") || undefined,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
  }
  return NextResponse.json(res);
}
