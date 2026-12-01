import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";
import {
  buildRouterSubscribers,
  extractApiKeyForUrls,
  getAgentStatus,
  getRequestBaseUrl,
  isValidIp,
  isValidMac,
  normalizeMac,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/router
 * Returns ZTE F680 health, LAN ports, DHCP static rules, rogue DHCP status, and sub-routers only (Wi-Fi excluded).
 */
export async function GET(req: NextRequest) {
  const auth = authorizeApiKey(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const state = await readState();
  const baseUrl = getRequestBaseUrl(req);
  const apiKey = extractApiKeyForUrls(req);
  const subRouters = buildRouterSubscribers(state, baseUrl, apiKey);

  return NextResponse.json({
    ok: true,
    scope: "sub_routers_only",
    agentStatus: getAgentStatus(state),
    routerHealth: state.routerHealth || null,
    diagnostics: state.diagnostics || null,
    rogueDhcp: state.rogueDhcp || null,
    lanPorts: state.lanPorts || [],
    lanPortRates: state.lanPortRates || [],
    dhcpStaticRules: state.dhcpStaticRules || [],
    dnsFilter: state.dnsFilter
      ? {
          running: state.dnsFilter.running,
          protectionEnabled: state.dnsFilter.protectionEnabled,
          adblockEnabled: state.dnsFilter.adblockEnabled,
          parentalEnabled: state.dnsFilter.parentalEnabled,
          safeSearchEnabled: state.dnsFilter.safeSearchEnabled,
          dhcpDns: state.dnsFilter.dhcpDns,
          userRules: state.dnsFilter.userRules || [],
        }
      : null,
    timeRules: state.timeRules || [],
    subRouters,
  });
}

/**
 * POST /api/v1/router
 * Execute ZTE router / sub-router control actions via API Key (Wi-Fi client management excluded).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const auth = authorizeApiKey(req, body?.api_key || body?.apiKey || body?.key);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const action = String(body?.action || "").trim();
    if (!action) {
      return NextResponse.json({ error: "Missing 'action' field" }, { status: 400 });
    }

    const state = await readState();
    state.commands = state.commands || [];
    const nowIso = new Date().toISOString();
    const id = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (action === "pin_ip") {
      const upperMac = normalizeMac(body.mac);
      const cleanIp = String(body.ip || "").trim();
      const label = String(body.name || cleanIp).trim();
      if (!isValidMac(upperMac) || !isValidIp(cleanIp)) {
        return NextResponse.json({ error: "Valid mac and ip required" }, { status: 400 });
      }
      state.commands.push({
        id: id(),
        action: "add_dhcp_static",
        mac: upperMac,
        name: label,
        ip: cleanIp,
        createdAt: nowIso,
      });
      state.dhcpStaticRules = state.dhcpStaticRules || [];
      if (!state.dhcpStaticRules.some((r) => normalizeMac(r.mac) === upperMac)) {
        state.dhcpStaticRules.push({ instId: "pending", name: label, ip: cleanIp, mac: upperMac });
      }
      await writeState(state);
      return NextResponse.json({ ok: true, action, mac: upperMac, ip: cleanIp });
    }

    if (action === "unpin_ip") {
      const upperMac = normalizeMac(body.mac);
      const existing = (state.dhcpStaticRules || []).find(
        (r) => r.instId === body.instId || (upperMac && normalizeMac(r.mac) === upperMac)
      );
      const targetId = String(body.instId || existing?.instId || "").trim();
      if (!targetId) {
        return NextResponse.json({ error: "Matching DHCP static rule instId or mac required" }, { status: 404 });
      }
      state.commands.push({
        id: id(),
        action: "delete_dhcp_static",
        mac: upperMac || targetId,
        name: existing?.name || targetId,
        instId: targetId,
        createdAt: nowIso,
      });
      state.dhcpStaticRules = (state.dhcpStaticRules || []).filter((r) => r.instId !== targetId);
      await writeState(state);
      return NextResponse.json({ ok: true, action, instId: targetId });
    }

    if (action === "set_dns") {
      const dns1 = String(body.dns1 || "192.168.1.1").trim();
      const dns2 = String(body.dns2 || "0.0.0.0").trim();
      const dnsSource = body.dnsSource === "0" ? "0" : "1";
      if (!isValidIp(dns1) || !isValidIp(dns2)) {
        return NextResponse.json({ error: "Invalid DNS IP" }, { status: 400 });
      }
      state.commands.push({
        id: id(),
        action: "set_dhcp_dns",
        mac: "ZTE_DNS",
        name: `DNS -> ${dns1}`,
        dns1,
        dns2,
        dnsSource,
        createdAt: nowIso,
      });
      if (state.dnsFilter) {
        state.dnsFilter = { ...state.dnsFilter, dhcpDns: { source: dnsSource, dns1, dns2 } };
      }
      await writeState(state);
      return NextResponse.json({ ok: true, action, dns1, dns2, dnsSource });
    }

    if (action === "agh_toggles") {
      state.commands.push({
        id: id(),
        action: "agh_set_toggles",
        mac: "AGH_TOGGLES",
        name: "AdGuard Toggles",
        ...(typeof body.protectionEnabled === "boolean" ? { protectionEnabled: body.protectionEnabled } : {}),
        ...(typeof body.safeSearchEnabled === "boolean" ? { safeSearchEnabled: body.safeSearchEnabled } : {}),
        ...(typeof body.parentalEnabled === "boolean" ? { parentalEnabled: body.parentalEnabled } : {}),
        ...(typeof body.adblockEnabled === "boolean" ? { adblockEnabled: body.adblockEnabled } : {}),
        createdAt: nowIso,
      });
      await writeState(state);
      return NextResponse.json({ ok: true, action });
    }

    if (action === "agh_rules") {
      let nextRules = Array.isArray(body.rules)
        ? body.rules.map((r: unknown) => String(r || "").trim()).filter(Boolean)
        : [...(state.dnsFilter?.userRules || [])];
      if (body.addRule) {
        nextRules = Array.from(new Set([...nextRules, String(body.addRule).trim()]));
      }
      if (body.removeRule) {
        const rem = String(body.removeRule).trim();
        nextRules = nextRules.filter((r: string) => r !== rem);
      }
      nextRules = nextRules.slice(0, 500);
      state.commands.push({
        id: id(),
        action: "agh_set_rules",
        mac: "AGH_RULES",
        name: `AdGuard Rules (${nextRules.length})`,
        rules: nextRules,
        createdAt: nowIso,
      });
      if (state.dnsFilter) {
        state.dnsFilter = { ...state.dnsFilter, userRules: nextRules };
      }
      await writeState(state);
      return NextResponse.json({ ok: true, action, rulesCount: nextRules.length });
    }

    if (action === "run_diagnostics" || action === "rescan_network" || action === "reboot_router") {
      state.commands.push({
        id: id(),
        action,
        mac: action === "reboot_router" ? "ROUTER" : action === "rescan_network" ? "ALL" : "WAN",
        name: action,
        createdAt: nowIso,
      });
      await writeState(state);
      return NextResponse.json({ ok: true, action, queued: state.commands.length });
    }

    return NextResponse.json(
      {
        error: `Unsupported router action '${action}'`,
        supportedActions: [
          "pin_ip",
          "unpin_ip",
          "set_dns",
          "agh_toggles",
          "agh_rules",
          "run_diagnostics",
          "rescan_network",
          "reboot_router",
        ],
      },
      { status: 400 }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Failed to process router command", details: msg }, { status: 400 });
  }
}
