import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";
import {
  buildSubscribers,
  extractApiKeyForUrls,
  getAgentStatus,
  getRequestBaseUrl,
  isValidMac,
  normalizeMac,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/subscribers
 * Returns all active subscribers, sub-routers, and connected devices
 * with their connection type, router capabilities, IP, MAC, friendly name, and block/active status.
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const state = await readState();
  const baseUrl = getRequestBaseUrl(req);
  const apiKey = extractApiKeyForUrls(req);
  const subscribers = buildSubscribers(state, baseUrl, apiKey);

  const ssids = (state.wlanSsids || []).map((s) => ({
    instId: s.instId,
    alias: s.alias,
    essid: s.essid,
    band: s.band,
    enable: s.enable,
    hidden: s.hidden,
    isolation: s.isolation,
    maxUsers: s.maxUsers,
    aclPolicy: s.aclPolicy || "Disabled",
  }));

  return NextResponse.json({
    ok: true,
    agentStatus: getAgentStatus(state),
    count: subscribers.length,
    subRouterCount: subscribers.filter((s) => s.isSubRouter).length,
    onlineCount: subscribers.filter((s) => s.isOnline).length,
    cutCount: subscribers.filter((s) => s.isBlocked).length,
    rogueDhcp: state.rogueDhcp || null,
    ssids,
    radios: state.wlanRadios || [],
    subscribers,
  });
}

/**
 * POST /api/v1/subscribers
 * Update subscriber metadata (friendly name, note, paymentStatus, group, category).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = authorizeApiKey(req, body?.api_key || body?.apiKey || body?.key);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const { mac, name, note, paymentStatus, group, category } = body;
    const upperMac = normalizeMac(mac);
    if (!upperMac || !isValidMac(upperMac)) {
      return NextResponse.json(
        { error: "Valid MAC address is required (e.g. AA:BB:CC:DD:EE:FF)" },
        { status: 400 }
      );
    }

    const state = await readState();
    state.deviceMeta = state.deviceMeta || {};

    const existing = state.deviceMeta[upperMac] || {};
    const validPayment =
      paymentStatus === "paid" || paymentStatus === "late" ? paymentStatus : existing.paymentStatus;

    state.deviceMeta[upperMac] = {
      ...existing,
      ...(name !== undefined ? { name: String(name).trim() } : {}),
      ...(note !== undefined ? { note: String(note).trim() } : {}),
      ...(group !== undefined ? { group: String(group).trim() } : {}),
      ...(category !== undefined ? { category: String(category).trim() } : {}),
      ...(validPayment ? { paymentStatus: validPayment } : {}),
    };

    state.devicesDirty = true;
    await writeState(state);

    return NextResponse.json({
      ok: true,
      message: `تم تحديث بيانات المشترك ${upperMac} بنجاح`,
      subscriber: {
        mac: upperMac,
        name: state.deviceMeta[upperMac].name || null,
        note: state.deviceMeta[upperMac].note || "",
        group: state.deviceMeta[upperMac].group || "",
        category: state.deviceMeta[upperMac].category || null,
        paymentStatus: state.deviceMeta[upperMac].paymentStatus || "paid",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Invalid request payload", details: msg }, { status: 400 });
  }
}
