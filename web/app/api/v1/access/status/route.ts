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
 * Checks current connection and cutoff status for a Sub-Router subscriber.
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
  if (resolved.connectionType === "wifi" || (!resolved.isSubRouter && (resolved.knownDev || resolved.wifiInfo || resolved.unknownDev))) {
    return NextResponse.json(
      {
        error:
          "هاد الـ API مخصص لأصحاب الروترات فقط؛ الأجهزة المتصلة بالواي فاي أو الأجهزة الشخصية مستبعدة.",
      },
      { status: 403 }
    );
  }

  const upperMac = resolved.mac;
  const clientIp = resolved.ip;

  const isFirewallBlocked =
    (state.blockedRules || []).some((r) => normalizeMac(r.mac) === upperMac) ||
    Boolean(resolved.knownDev?.blocked) ||
    Boolean(resolved.unknownDev?.blocked);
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

  const isCut = isFirewallBlocked || isIdentityBanned || isDnsBlocked;
  const isOnline = Boolean(resolved.knownDev?.online || resolved.unknownDev);
  const meta = (state.deviceMeta || {})[upperMac] || {};

  return NextResponse.json({
    ok: true,
    scope: "sub_routers_only",
    agentStatus: getAgentStatus(state),
    subscriber: {
      mac: upperMac,
      ip: clientIp || "0.0.0.0",
      name: resolved.name,
      isSubRouter: true,
      isRegistered: resolved.isRegistered,
      paymentStatus: meta.paymentStatus || (isCut ? "late" : "paid"),
      isOnline,
      isCut,
      status: isCut ? "cut" : isOnline ? "online" : "offline",
      dhcpPinned,
      blockDetails: {
        firewallBlocked: isFirewallBlocked,
        identityBanned: isIdentityBanned,
        dnsBlocked: isDnsBlocked,
        timeRuleActive: hasTimeRule,
      },
      connection: {
        type: "cable",
        portOrSsid: resolved.interfaceLabel,
      },
      linkTime: resolved.knownDev?.linkTime || null,
    },
  });
}
