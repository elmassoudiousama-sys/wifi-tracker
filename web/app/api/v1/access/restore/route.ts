import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/access/restore
 * Restores internet access for a subscriber / router after payment.
 * 
 * Body:
 * {
 *   "mac": "AA:BB:CC:DD:EE:FF",             // Subscriber or sub-router MAC
 *   "reason": "تم أداء الاشتراك بنجاح",        // Optional reason
 *   "ssidInstId": "DEV.WLAN.SSID2"           // Optional, if restoring sub-router SSID
 * }
 */
export async function POST(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { mac, reason, ssidInstId } = body;

    if (!mac && !ssidInstId) {
      return NextResponse.json(
        { error: "Either 'mac' or 'ssidInstId' is required" },
        { status: 400 }
      );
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
    const clientName = meta.name || knownDev?.name || wifiDev?.hostname || upperMac || ssidInstId;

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

    return NextResponse.json({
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
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Failed to process restore request", details: msg }, { status: 400 });
  }
}
