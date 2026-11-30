import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, mergeDevicesWithMeta } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/access/status?mac=AA:BB:CC:DD:EE:FF
 * Checks current connection and cutoff status for a specific subscriber.
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const targetMac = searchParams.get("mac")?.trim().toUpperCase();
  const targetIp = searchParams.get("ip")?.trim();

  if (!targetMac && !targetIp) {
    return NextResponse.json(
      { error: "Query parameter 'mac' or 'ip' is required" },
      { status: 400 }
    );
  }

  const state = await readState();
  const metaMap = state.deviceMeta || {};
  const knownDevices = mergeDevicesWithMeta(state.devices || [], metaMap);

  const matched = knownDevices.find((d) => {
    if (targetMac && d.mac.toUpperCase() === targetMac) return true;
    if (targetIp && (d.ip === targetIp || d.expectedIp === targetIp)) return true;
    return false;
  });

  const wifiInfo = (state.wifiClients || []).find((w) => {
    if (targetMac && w.mac.toUpperCase() === targetMac) return true;
    if (targetIp && w.ip === targetIp) return true;
    return false;
  });

  const upperMac = targetMac || matched?.mac.toUpperCase() || wifiInfo?.mac.toUpperCase() || "";

  const isFirewallBlocked = (state.blockedRules || []).some((r) => r.mac.toUpperCase() === upperMac);
  const isWifiAclBlocked = (state.wlanAclRules || []).some((r) => r.mac.toUpperCase() === upperMac);
  const isIdentityBanned = (state.bannedIdentities || []).some((b) => b.sourceMac.toUpperCase() === upperMac);
  const isCut = isFirewallBlocked || isWifiAclBlocked || isIdentityBanned;

  const isOnline = Boolean(matched?.online || wifiInfo);
  const meta = metaMap[upperMac] || {};
  const name = meta.name || matched?.name || wifiInfo?.hostname || "مشترك";

  return NextResponse.json({
    ok: true,
    subscriber: {
      mac: upperMac,
      ip: wifiInfo?.ip || matched?.ip || matched?.expectedIp || "0.0.0.0",
      name,
      paymentStatus: meta.paymentStatus || "paid",
      isOnline,
      isCut,
      status: isCut ? "cut" : isOnline ? "online" : "offline",
      blockDetails: {
        firewallBlocked: isFirewallBlocked,
        wifiAclBlocked: isWifiAclBlocked,
        identityBanned: isIdentityBanned,
      },
      connection: {
        type: wifiInfo ? "wifi" : "cable",
        portOrSsid: wifiInfo ? `SSID (${wifiInfo.band || "Wi-Fi"})` : (matched?.port || "LAN"),
        rssi: wifiInfo?.rssi || null,
        txRate: wifiInfo?.txRate || null,
        rxRate: wifiInfo?.rxRate || null,
      },
      linkTime: matched?.linkTime || null,
    },
  });
}
