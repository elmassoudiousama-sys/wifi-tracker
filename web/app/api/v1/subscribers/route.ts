import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";
import {
  buildRouterSubscribers,
  extractApiKeyForUrls,
  getAgentStatus,
  getRequestBaseUrl,
  isValidMac,
  normalizeMac,
  resolveSubscriber,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/subscribers
 * Returns ONLY sub-router subscribers (cable LAN routers). Wi-Fi clients are excluded.
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const state = await readState();
  const baseUrl = getRequestBaseUrl(req);
  const apiKey = extractApiKeyForUrls(req);
  const subscribers = buildRouterSubscribers(state, baseUrl, apiKey);

  return NextResponse.json({
    ok: true,
    scope: "sub_routers_only",
    agentStatus: getAgentStatus(state),
    count: subscribers.length,
    onlineCount: subscribers.filter((s) => s.isOnline).length,
    cutCount: subscribers.filter((s) => s.isBlocked).length,
    rogueDhcp: state.rogueDhcp || null,
    subscribers,
  });
}

/**
 * POST /api/v1/subscribers
 * Update sub-router subscriber metadata (friendly name, note, paymentStatus, group).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = authorizeApiKey(req, body?.api_key || body?.apiKey || body?.key);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const { mac, name, note, paymentStatus, group } = body;
    const upperMac = normalizeMac(mac);
    if (!upperMac || !isValidMac(upperMac)) {
      return NextResponse.json(
        { error: "Valid MAC address is required (e.g. AA:BB:CC:DD:EE:FF)" },
        { status: 400 }
      );
    }

    const state = await readState();
    const resolved = resolveSubscriber(state, upperMac);
    if (resolved.connectionType === "wifi") {
      return NextResponse.json(
        {
          error:
            "هذا الـ API مخصص لأصحاب الروترات الموصولة بالكابل فقط؛ تم استبعاد الأجهزة المتصلة بالواي فاي.",
        },
        { status: 403 }
      );
    }

    state.deviceMeta = state.deviceMeta || {};
    const existing = state.deviceMeta[upperMac] || {};
    const validPayment =
      paymentStatus === "paid" || paymentStatus === "late" ? paymentStatus : existing.paymentStatus;

    state.deviceMeta[upperMac] = {
      ...existing,
      ...(name !== undefined ? { name: String(name).trim() } : {}),
      ...(note !== undefined ? { note: String(note).trim() } : {}),
      ...(group !== undefined ? { group: String(group).trim() } : {}),
      ...(validPayment ? { paymentStatus: validPayment } : {}),
    };

    state.devicesDirty = true;
    await writeState(state);

    return NextResponse.json({
      ok: true,
      message: `تم تحديث بيانات صاحب الروتر ${upperMac} بنجاح`,
      subscriber: {
        mac: upperMac,
        name: state.deviceMeta[upperMac].name || resolved.name,
        note: state.deviceMeta[upperMac].note || "",
        group: state.deviceMeta[upperMac].group || "",
        paymentStatus: state.deviceMeta[upperMac].paymentStatus || "paid",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Invalid request payload", details: msg }, { status: 400 });
  }
}
