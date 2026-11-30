import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState, PendingCommand } from "@/lib/store";

export const dynamic = "force-dynamic";

async function executeCut(params: {
  mac?: string;
  reason?: string;
  method?: string;
  ssidInstId?: string;
}) {
  const { mac, reason, method = "auto", ssidInstId } = params;
  if (!mac && !ssidInstId) {
    return { ok: false, status: 400, error: "Either 'mac' or 'ssidInstId' is required" };
  }

  const state = await readState();
  state.commands = state.commands || [];
  state.alerts = state.alerts || [];

  const upperMac = mac ? String(mac).trim().toUpperCase() : "";
  const cleanReason = String(reason || "عدم أداء واجب الاشتراك").trim();
  const nowIso = new Date().toISOString();

  // Find device friendly name if known
  const meta = (state.deviceMeta || {})[upperMac] || {};
  const knownDev = (state.devices || []).find((d) => d.mac.toUpperCase() === upperMac);
  const wifiDev = (state.wifiClients || []).find((w) => w.mac.toUpperCase() === upperMac);
  const clientName = (meta.name || knownDev?.name || wifiDev?.hostname || upperMac || ssidInstId || "Client") as string;

  // Update payment status to late in meta
  if (upperMac) {
    state.deviceMeta = state.deviceMeta || {};
    state.deviceMeta[upperMac] = {
      ...(state.deviceMeta[upperMac] || {}),
      paymentStatus: "late",
      note: `تم القطع آلياً: ${cleanReason}`,
    };
  }

  const queuedCommands: string[] = [];

  // 1. If cutting via dedicated SSID (for a sub-router connected as a virtual AP)
  if (ssidInstId || method === "ssid") {
    const targetSsid = ssidInstId || "DEV.WLAN.SSID2";
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "set_ssid_config",
      mac: targetSsid,
      name: `قطع SSID: ${clientName}`,
      interface: targetSsid,
      enable: false,
      createdAt: nowIso,
    });
    queuedCommands.push(`set_ssid_config (${targetSsid} -> Disabled)`);
  }

  // 2. Cut via MAC Filter / Firewall (blocks all IP traffic regardless of cable or wifi)
  if (upperMac && (method === "auto" || method === "firewall")) {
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
    state.blockedRules = state.blockedRules || [];
    if (!state.blockedRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.blockedRules.push({
        instId: "pending",
        name: clientName,
        mac: upperMac,
      });
    }
  }

  // 3. Cut via Wi-Fi ACL (Layer 2 kick from Wi-Fi access point)
  if (upperMac && (method === "auto" || method === "wifi_acl")) {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "wifi_acl_block",
      mac: upperMac,
      name: clientName,
      createdAt: nowIso,
    });
    queuedCommands.push(`wifi_acl_kick (${upperMac})`);

    state.wlanAclRules = state.wlanAclRules || [];
    if (!state.wlanAclRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.wlanAclRules.push({
        instId: "pending",
        mac: upperMac,
        name: clientName,
        interface: "ALL",
      });
    }
  }

  // 4. Identity Engine Permanent Ban (anti-MAC-spoofing)
  if (upperMac && (method === "auto" || method === "identity")) {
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
        id: `ban-${Date.now()}`,
        sourceMac: upperMac,
        name: clientName,
        bannedMacs: [upperMac],
        blockTypes: ["firewall", "wifi_acl"],
        createdAt: nowIso,
      });
    }
  }

  // Add audit log alert in dashboard
  state.alerts.unshift({
    type: "billing_cut",
    mac: upperMac || ssidInstId || "ROUTER",
    name: clientName,
    message: `تم قطع الإنترنت بواسطة نظام الفوترة. السبب: ${cleanReason}`,
    at: nowIso,
  });

  state.devicesDirty = true;
  await writeState(state);

  return {
    ok: true,
    status: "cut",
    client: {
      mac: upperMac,
      name: clientName,
      reason: cleanReason,
      methodApplied: method,
      executedAt: nowIso,
    },
    queuedCommands,
    message: `تم قطع الإنترنت على ${clientName} بنجاح عبر ${queuedCommands.length} وسائل أمان.`,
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
 * GET /api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&api_key=...&reason=...
 * Allows simple 1-click webhooks or URL calls.
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const mac = searchParams.get("mac") || undefined;
  const reason = searchParams.get("reason") || undefined;
  const method = searchParams.get("method") || "auto";
  const ssidInstId = searchParams.get("ssidInstId") || undefined;

  const res = await executeCut({ mac, reason, method, ssidInstId });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
  }
  return NextResponse.json(res);
}
