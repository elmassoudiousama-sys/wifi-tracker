import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";

export const dynamic = "force-dynamic";

async function executeRestore(params: {
  mac?: string;
  reason?: string;
  ssidInstId?: string;
}) {
  const { mac, reason, ssidInstId } = params;
  if (!mac && !ssidInstId) {
    return { ok: false, status: 400, error: "Either 'mac' or 'ssidInstId' is required" };
  }

  const state = await readState();
  state.commands = state.commands || [];
  state.alerts = state.alerts || [];

  const upperMac = mac ? String(mac).trim().toUpperCase() : "";
  const cleanReason = String(reason || "تم استلام واجب الاشتراك").trim();
  const nowIso = new Date().toISOString();

  const meta = (state.deviceMeta || {})[upperMac] || {};
  const knownDev = (state.devices || []).find((d) => d.mac.toUpperCase() === upperMac);
  const wifiDev = (state.wifiClients || []).find((w) => w.mac.toUpperCase() === upperMac);
  const clientName = (meta.name || knownDev?.name || wifiDev?.hostname || upperMac || ssidInstId || "Client") as string;

  // Update payment status to paid in meta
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
  if (ssidInstId) {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "set_ssid_config",
      mac: ssidInstId,
      name: `تشغيل SSID: ${clientName}`,
      interface: ssidInstId,
      enable: true,
      createdAt: nowIso,
    });
    queuedCommands.push(`set_ssid_config (${ssidInstId} -> Enabled)`);
  }

  if (upperMac) {
    // 2. Unblock from Router Firewall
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

    // 3. Unblock from Wi-Fi ACL
    const existingWifiAcl = (state.wlanAclRules || []).find(
      (r) => r.mac.toUpperCase() === upperMac
    );
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action: "wifi_acl_unblock",
      mac: upperMac,
      name: clientName,
      instId: existingWifiAcl?.instId,
      createdAt: nowIso,
    });
    queuedCommands.push(`wifi_acl_unblock (${upperMac})`);

    // 4. Unban from Identity Engine
    const existingBanned = (state.bannedIdentities || []).find(
      (b) => b.sourceMac.toUpperCase() === upperMac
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

    // Optimistic updates
    state.devices = (state.devices || []).map((d) =>
      d.mac.toUpperCase() === upperMac ? { ...d, blocked: false } : d
    );
    state.wifiClients = (state.wifiClients || []).map((w) =>
      w.mac.toUpperCase() === upperMac ? { ...w, blocked: false } : w
    );
    state.blockedRules = (state.blockedRules || []).filter(
      (r) => r.mac.toUpperCase() !== upperMac
    );
    state.wlanAclRules = (state.wlanAclRules || []).filter(
      (r) => r.mac.toUpperCase() !== upperMac
    );
    state.bannedIdentities = (state.bannedIdentities || []).filter(
      (b) => b.sourceMac.toUpperCase() !== upperMac
    );
  }

  // Add audit log alert in dashboard
  state.alerts.unshift({
    type: "billing_restore",
    mac: upperMac || ssidInstId || "ROUTER",
    name: clientName,
    message: `تم استرجاع الإنترنت بعد استلام الأداء. السبب: ${cleanReason}`,
    at: nowIso,
  });

  state.devicesDirty = true;
  await writeState(state);

  return {
    ok: true,
    status: "restored",
    client: {
      mac: upperMac,
      name: clientName,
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
  const ssidInstId = searchParams.get("ssidInstId") || undefined;

  const res = await executeRestore({ mac, reason, ssidInstId });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: Number(res.status) || 400 });
  }
  return NextResponse.json(res);
}
