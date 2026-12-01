import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";
import {
  getDnsBlockRule,
  isValidIp,
  isValidMac,
  isValidSsidId,
  resolveSubscriber,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

async function executeRestore(params: {
  mac?: string;
  ip?: string;
  reason?: string;
  ssidInstId?: string;
  clearSchedule?: boolean;
}) {
  const requestedSsid = String(params.ssidInstId || "").trim();
  if (requestedSsid && !isValidSsidId(requestedSsid)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid ssidInstId. Expected ZTE format like 'DEV.WIFI.AP1'.",
    };
  }

  if (!params.mac && !params.ip && !requestedSsid) {
    return { ok: false, status: 400, error: "Either 'mac', 'ip', or 'ssidInstId' is required" };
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
  const upperMac = resolved.mac;
  const clientIp = resolved.ip;
  const clientName = resolved.name || requestedSsid || "Client";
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

  // 1. Re-enable SSID if provided
  if (requestedSsid) {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "set_ssid_config",
      mac: requestedSsid,
      name: `تشغيل SSID: ${clientName}`,
      instId: requestedSsid,
      interface: requestedSsid,
      enable: true,
      createdAt: nowIso,
    });
    state.wlanSsids = (state.wlanSsids || []).map((s) =>
      s.instId === requestedSsid ? { ...s, enable: true } : s
    );
    queuedCommands.push(`set_ssid_config (${requestedSsid} -> Enabled)`);
  }

  if (upperMac) {
    // 2. Unblock from ZTE Router Firewall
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

    // 3. Unblock from Wi-Fi L2 ACL (all matching rules for this MAC)
    const matchingAcl = (state.wlanAclRules || []).filter(
      (r) => r.mac.toUpperCase() === upperMac
    );
    if (matchingAcl.length > 0) {
      for (const acl of matchingAcl) {
        state.commands.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          action: "wifi_acl_unblock",
          mac: upperMac,
          name: clientName,
          instId: acl.instId,
          interface: acl.interface,
          createdAt: nowIso,
        });
      }
    } else {
      state.commands.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        action: "wifi_acl_unblock",
        mac: upperMac,
        name: clientName,
        createdAt: nowIso,
      });
    }
    queuedCommands.push(`wifi_acl_unblock (${upperMac})`);

    // 4. Unban from Identity Engine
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

    // 5. Remove time schedule rules if clearSchedule !== false
    if (params.clearSchedule !== false && (state.timeRules || []).some((r) => r.mac.toUpperCase() === upperMac)) {
      state.timeRules = (state.timeRules || []).filter((r) => r.mac.toUpperCase() !== upperMac);
      queuedCommands.push(`time_rule_cleared (${upperMac})`);
    }

    // Optimistic state updates
    state.devices = (state.devices || []).map((d) =>
      d.mac.toUpperCase() === upperMac ? { ...d, blocked: false } : d
    );
    state.wifiClients = (state.wifiClients || []).map((w) =>
      w.mac.toUpperCase() === upperMac ? { ...w, blocked: false } : w
    );
    state.unknownDevices = (state.unknownDevices || []).map((u) =>
      u.mac.toUpperCase() === upperMac ? { ...u, blocked: false } : u
    );
    state.blockedRules = (state.blockedRules || []).filter(
      (r) => r.mac.toUpperCase() !== upperMac
    );
    state.wlanAclRules = (state.wlanAclRules || []).filter(
      (r) => r.mac.toUpperCase() !== upperMac
    );
    state.bannedIdentities = (state.bannedIdentities || []).filter(
      (b) =>
        b.sourceMac.toUpperCase() !== upperMac &&
        !(b.bannedMacs || []).some((m) => m.toUpperCase() === upperMac)
    );
  }

  // 6. Remove AdGuard DNS block rule for this client IP if present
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
    mac: upperMac || requestedSsid || "ROUTER",
    name: clientName,
    message: `تم استرجاع الإنترنت بعد استلام الأداء. السبب: ${cleanReason}`,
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
      isSubRouter: resolved.isSubRouter,
      reason: cleanReason,
      executedAt: nowIso,
    },
    queuedCommands,
    message: `تم استرجاع الإنترنت لـ ${clientName} بنجاح.`,
  };
}

/**
 * POST /api/v1/access/restore
 */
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

/**
 * GET /api/v1/access/restore?mac=AA:BB:CC:DD:EE:FF&api_key=...&reason=...
 */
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
    ssidInstId: searchParams.get("ssidInstId") || undefined,
    clearSchedule: clearSchedParam === "false" ? false : true,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
  }
  return NextResponse.json(res);
}
