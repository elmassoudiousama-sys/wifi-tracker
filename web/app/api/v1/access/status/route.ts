import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState } from "@/lib/store";
import {
  getAgentStatus,
  isIpDnsBlocked,
  normalizeMac,
  resolveSubscriber,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/access/status?mac=AA:BB:CC:DD:EE:FF
 * Checks current connection, router category, and cutoff status for a specific subscriber.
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
  const resolved = resolveSubscriber(state, targetMac, targetIp);
  const upperMac = resolved.mac;
  const clientIp = resolved.ip;

  const isFirewallBlocked =
    (state.blockedRules || []).some((r) => normalizeMac(r.mac) === upperMac) ||
    Boolean(resolved.knownDev?.blocked) ||
    Boolean(resolved.wifiInfo?.blocked) ||
    Boolean(resolved.unknownDev?.blocked);
  const isWifiAclBlocked = (state.wlanAclRules || []).some(
    (r) => normalizeMac(r.mac) === upperMac
  );
  const isIdentityBanned = (state.bannedIdentities || []).some(
    (b) => normalizeMac(b.sourceMac) === upperMac
  );
  const isDnsBlocked = isIpDnsBlocked(state, clientIp);
  const hasTimeRule = (state.timeRules || []).some(
    (t) => t.enabled && normalizeMac(t.mac) === upperMac
  );
  const dhcpPinned = (state.dhcpStaticRules || []).some(
    (r) => normalizeMac(r.mac) === upperMac
  );

  const isCut = isFirewallBlocked || isWifiAclBlocked || isIdentityBanned || isDnsBlocked;
  const isOnline = Boolean(resolved.knownDev?.online || resolved.wifiInfo || resolved.unknownDev);
  const meta = (state.deviceMeta || {})[upperMac] || {};

  return NextResponse.json({
    ok: true,
    agentStatus: getAgentStatus(state),
    subscriber: {
      mac: upperMac,
      ip: clientIp || "0.0.0.0",
      name: resolved.name,
      isSubRouter: resolved.isSubRouter,
      isRegistered: resolved.isRegistered,
      paymentStatus: meta.paymentStatus || (isCut ? "late" : "paid"),
      isOnline,
      isCut,
      status: isCut ? "cut" : isOnline ? "online" : "offline",
      dhcpPinned,
      blockDetails: {
        firewallBlocked: isFirewallBlocked,
        wifiAclBlocked: isWifiAclBlocked,
        identityBanned: isIdentityBanned,
        dnsBlocked: isDnsBlocked,
        timeRuleActive: hasTimeRule,
      },
      connection: {
        type: resolved.connectionType,
        portOrSsid: resolved.interfaceLabel,
        ssidInstId: resolved.ssidInstId || null,
        rssi: resolved.wifiInfo?.rssi || null,
        txRate: resolved.wifiInfo?.txRate || null,
        rxRate: resolved.wifiInfo?.rxRate || null,
      },
      linkTime: resolved.knownDev?.linkTime || resolved.wifiInfo?.linkTime || null,
    },
  });
}
