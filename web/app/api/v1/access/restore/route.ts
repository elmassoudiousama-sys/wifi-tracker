import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";
import {
  getDnsBlockRule,
  isValidIp,
  isValidMac,
  resolveSubscriber,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

async function executeRestore(params: {
  mac?: string;
  ip?: string;
  reason?: string;
  clearSchedule?: boolean;
}) {
  if (!params.mac && !params.ip) {
    return { ok: false, status: 400, error: "Either 'mac' or 'ip' is required" };
  }

  if (params.mac) {
    const cleaned = String(params.mac).trim().toUpperCase().replace(/-/g, ":");
    if (!isValidMac(cleaned)) {
      return { ok: false, status: 400, error: "Invalid MAC address format" };
    }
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
  const cleanReason = String(params.reason || "تم استلام واجب الاشتراك").trim();
  const nowIso = new Date().toISOString();

  if (upperMac) {
    state.deviceMeta = state.deviceMeta || {};
    state.deviceMeta[upperMac] = {
      ...(state.deviceMeta[upperMac] || {}),
      paymentStatus: "paid",
      note: `تم الأداء: ${cleanReason}`,
    };
  }

  const queuedCommands: string[] = [];

  if (upperMac) {
    // 1. Unblock from ZTE Router Firewall
    const existingBlock = (state.blockedRules || []).find(
      (r) => r.mac.toUpperCase() === upperMac
    );
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "unblock",
      mac: upperMac,
      name: clientName,
      instId: existingBlock?.instId,
      createdAt: nowIso,
    });
    queuedCommands.push(`firewall_unblock (${upperMac})`);

    // 2. Unban from Identity Engine
    const existingBanned = (state.bannedIdentities || []).find(
      (b) =>
        b.sourceMac.toUpperCase() === upperMac ||
        (b.bannedMacs || []).some((m) => m.toUpperCase() === upperMac)
    );
    if (existingBanned) {
      state.commands.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        action: "unban_identity",
        mac: upperMac,
        name: clientName,
        instId: existingBanned.id,
        createdAt: nowIso,
      });
      queuedCommands.push(`identity_tracker_unban (${upperMac})`);
    }

    // 3. Clear schedule rule if present
    if (params.clearSchedule !== false && (state.timeRules || []).some((r) => r.mac.toUpperCase() === upperMac)) {
      state.timeRules = (state.timeRules || []).filter((r) => r.mac.toUpperCase() !== upperMac);
      queuedCommands.push(`time_rule_cleared (${upperMac})`);
    }

    state.devices = (state.devices || []).map((d) =>
      d.mac.toUpperCase() === upperMac ? { ...d, blocked: false } : d
    );
    state.unknownDevices = (state.unknownDevices || []).map((u) =>
      u.mac.toUpperCase() === upperMac ? { ...u, blocked: false } : u
    );
    state.blockedRules = (state.blockedRules || []).filter(
      (r) => r.mac.toUpperCase() !== upperMac
    );
    state.bannedIdentities = (state.bannedIdentities || []).filter(
      (b) =>
        b.sourceMac.toUpperCase() !== upperMac &&
        !(b.bannedMacs || []).some((m) => m.toUpperCase() === upperMac)
    );
  }

  // 4. Remove AdGuard DNS block rule for this router IP if present
  if (clientIp && isValidIp(clientIp)) {
    const targetRule = getDnsBlockRule(clientIp);
    const prevRules = state.dnsFilter?.userRules || [];
    if (prevRules.includes(targetRule)) {
      const nextRules = prevRules.filter((r) => r !== targetRule);
      state.commands.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        action: "agh_set_rules",
        mac: "AGH_RULES",
        name: `DNS Restore (${clientName})`,
        rules: nextRules,
        createdAt: nowIso,
      });
      if (state.dnsFilter) {
        state.dnsFilter = { ...state.dnsFilter, userRules: nextRules };
      }
      queuedCommands.push(`agh_dns_unblock (${clientIp})`);
    }
  }

  state.alerts.unshift({
    type: "billing_restore",
    mac: upperMac || "ROUTER",
    name: clientName,
    message: `تم استرجاع الإنترنت لصاحب الروتر بعد الأداء. السبب: ${cleanReason}`,
    at: nowIso,
  });
  state.alerts = state.alerts.slice(0, 60);

  state.devicesDirty = true;
  await writeState(state);

  return {
    ok: true,
    status: "restored",
    client: {
      mac: upperMac || null,
      ip: clientIp || null,
      name: clientName,
      isSubRouter: true,
      reason: cleanReason,
      executedAt: nowIso,
    },
    queuedCommands,
    message: `تم استرجاع الإنترنت لروتر ${clientName} بنجاح.`,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = authorizeApiKey(req, body?.api_key || body?.apiKey || body?.key);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const res = await executeRestore(body);
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
    }
    return NextResponse.json(res);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Failed to process restore request", details: msg }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const clearSchedParam = searchParams.get("clearSchedule");
  const res = await executeRestore({
    mac: searchParams.get("mac") || undefined,
    ip: searchParams.get("ip") || undefined,
    reason: searchParams.get("reason") || undefined,
    clearSchedule: clearSchedParam === "false" ? false : true,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
  }
  return NextResponse.json(res);
}
