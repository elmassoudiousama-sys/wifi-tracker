import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState, mergeDevicesWithMeta, WifiClient } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/subscribers
 * Returns all active subscribers, sub-routers, and connected devices
 * with their connection type, IP, MAC, friendly name, and block/active status.
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const state = await readState();
  const metaMap = state.deviceMeta || {};
  const knownDevices = mergeDevicesWithMeta(state.devices || [], metaMap);

  // Group blocked MACs
  const firewallBlockedMacs = new Set(
    (state.blockedRules || []).map((r) => r.mac.toUpperCase())
  );
  const wifiAclBlockedMacs = new Set(
    (state.wlanAclRules || []).map((r) => r.mac.toUpperCase())
  );
  const identityBannedMacs = new Set(
    (state.bannedIdentities || []).map((b) => b.sourceMac.toUpperCase())
  );

  // Map of online wifi clients
  const wifiMap = new Map<string, WifiClient>();
  for (const w of state.wifiClients || []) {
    wifiMap.set(w.mac.toUpperCase(), w);
  }

  // Combine cable and wifi clients
  const subscribers = knownDevices.map((d) => {
    const upperMac = d.mac.toUpperCase();
    const wifiInfo = wifiMap.get(upperMac);
    const meta = metaMap[upperMac] || {};

    const isFirewallBlocked = firewallBlockedMacs.has(upperMac) || Boolean(d.blocked);
    const isWifiAclBlocked = wifiAclBlockedMacs.has(upperMac);
    const isIdentityBanned = identityBannedMacs.has(upperMac);
    const isBlocked = isFirewallBlocked || isWifiAclBlocked || isIdentityBanned;

    const blockMethods: string[] = [];
    if (isFirewallBlocked) blockMethods.push("firewall");
    if (isWifiAclBlocked) blockMethods.push("wifi_acl");
    if (isIdentityBanned) blockMethods.push("identity_engine");

    const isWifi = Boolean(wifiInfo) || d.medium === "wifi";
    const portOrSsid = wifiInfo ? `SSID: ${wifiInfo.band || "Wi-Fi"}` : (d.port || "LAN");

    return {
      mac: upperMac,
      ip: wifiInfo?.ip || d.ip || d.expectedIp || "0.0.0.0",
      name: meta.name || d.name || wifiInfo?.hostname || "مشترك",
      vendor: d.vendor || "Unknown Vendor",
      connectionType: isWifi ? "wifi" : "cable",
      interface: portOrSsid,
      isOnline: Boolean(d.online || wifiInfo),
      isBlocked,
      paymentStatus: meta.paymentStatus || "paid",
      blockMethods,
      customNote: meta.note || "",
      linkTime: d.linkTime || null,
      txRate: wifiInfo?.txRate || null,
      rxRate: wifiInfo?.rxRate || null,
    };
  });

  return NextResponse.json({
    ok: true,
    count: subscribers.length,
    onlineCount: subscribers.filter((s) => s.isOnline).length,
    cutCount: subscribers.filter((s) => s.isBlocked).length,
    subscribers,
  });
}

/**
 * POST /api/v1/subscribers
 * Update subscriber metadata (friendly name, note, contact).
 */
export async function POST(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { mac, name, note } = body;
    if (!mac || typeof mac !== "string") {
      return NextResponse.json({ error: "MAC address is required" }, { status: 400 });
    }

    const upperMac = mac.trim().toUpperCase();
    const state = await readState();
    state.deviceMeta = state.deviceMeta || {};

    const existing = state.deviceMeta[upperMac] || {};
    state.deviceMeta[upperMac] = {
      ...existing,
      name: name ? String(name).trim() : existing.name,
      note: note !== undefined ? String(note).trim() : existing.note,
    };

    state.devicesDirty = true;
    await writeState(state);

    return NextResponse.json({
      ok: true,
      message: `تم تحديث بيانات المشترك ${upperMac} بنجاح`,
      subscriber: {
        mac: upperMac,
        name: state.deviceMeta[upperMac].name,
        note: state.deviceMeta[upperMac].note,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Invalid request payload", details: msg }, { status: 400 });
  }
}
