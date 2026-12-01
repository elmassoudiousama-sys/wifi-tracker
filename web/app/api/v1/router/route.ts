import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey, readState, writeState } from "@/lib/store";
import {
  buildSubscribers,
  extractApiKeyForUrls,
  getAgentStatus,
  getRequestBaseUrl,
  isValidIp,
  isValidMac,
  isValidRadioId,
  isValidSsidId,
  normalizeMac,
} from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/router
 * Returns complete ZTE F680 router state, sub-routers, SSIDs, Radios, DHCP, DNS, and Schedules.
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

  return NextResponse.json({
    ok: true,
    agentStatus: getAgentStatus(state),
    routerHealth: state.routerHealth || null,
    diagnostics: state.diagnostics || null,
    rogueDhcp: state.rogueDhcp || null,
    lanPorts: state.lanPorts || [],
    lanPortRates: state.lanPortRates || [],
    ssids: state.wlanSsids || [],
    radios: state.wlanRadios || [],
    wlanAclRules: state.wlanAclRules || [],
    dhcpStaticRules: state.dhcpStaticRules || [],
    dhcpLeases: state.dhcpLeases || [],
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
    wifiSchedules: state.wifiSchedules || [],
    timeRules: state.timeRules || [],
    portMirror: state.portMirror || null,
    subRouters: subscribers.filter((s) => s.isSubRouter),
  });
}

/**
 * POST /api/v1/router
 * Execute any router / sub-router configuration action via API Key.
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

    if (action === "set_ssid") {
      const targetId = String(body.instId || body.ssidInstId || "").trim();
      if (!isValidSsidId(targetId)) {
        return NextResponse.json({ error: "Valid instId required (e.g. DEV.WIFI.AP1)" }, { status: 400 });
      }
      const psk = typeof body.keyPassphrase === "string" ? body.keyPassphrase.trim() : undefined;
      if (psk !== undefined && psk.length > 0 && (psk.length < 8 || psk.length > 63)) {
        return NextResponse.json({ error: "WPA keyPassphrase must be 8-63 characters" }, { status: 400 });
      }
      const essid = typeof body.essid === "string" ? body.essid.trim().slice(0, 32) : undefined;
      const maxUsers =
        typeof body.maxUsers === "number"
          ? Math.max(1, Math.min(64, Math.round(body.maxUsers)))
          : undefined;

      state.commands.push({
        id: id(),
        action: "set_ssid_config",
        mac: targetId,
        name: essid || targetId,
        instId: targetId,
        ...(typeof body.enable === "boolean" ? { enable: body.enable } : {}),
        ...(typeof body.isolation === "boolean" ? { isolation: body.isolation } : {}),
        ...(typeof body.hidden === "boolean" ? { hidden: body.hidden } : {}),
        ...(essid ? { essid } : {}),
        ...(maxUsers !== undefined ? { maxUsers } : {}),
        ...(psk && psk.length >= 8 ? { keyPassphrase: psk } : {}),
        createdAt: nowIso,
      });

      state.wlanSsids = (state.wlanSsids || []).map((s) =>
        s.instId === targetId
          ? {
              ...s,
              enable: typeof body.enable === "boolean" ? body.enable : s.enable,
              isolation: typeof body.isolation === "boolean" ? body.isolation : s.isolation,
              hidden: typeof body.hidden === "boolean" ? body.hidden : s.hidden,
              essid: essid ?? s.essid,
              maxUsers: maxUsers ?? s.maxUsers,
            }
          : s
      );
      await writeState(state);
      return NextResponse.json({ ok: true, action, instId: targetId, queued: state.commands.length });
    }

    if (action === "set_wlan_acl_policy") {
      const targetIface = String(body.instId || body.interface || "DEV.WIFI.AP1").trim();
      const policy = body.aclPolicy;
      if (!isValidSsidId(targetIface) || !["Disabled", "Ban", "Allow"].includes(policy)) {
        return NextResponse.json({ error: "Invalid instId or aclPolicy (Disabled|Ban|Allow)" }, { status: 400 });
      }
      if (policy === "Allow") {
        const hasRules = (state.wlanAclRules || []).some(
          (r) => (r.interface || "DEV.WIFI.AP1") === targetIface
        );
        if (!hasRules) {
          return NextResponse.json(
            { error: "Cannot enable empty Whitelist (Allow); add allowed MACs first." },
            { status: 400 }
          );
        }
      }
      state.commands.push({
        id: id(),
        action: "set_wlan_acl_policy",
        mac: targetIface,
        name: targetIface,
        instId: targetIface,
        interface: targetIface,
        aclPolicy: policy,
        createdAt: nowIso,
      });
      state.wlanSsids = (state.wlanSsids || []).map((s) =>
        s.instId === targetIface ? { ...s, aclPolicy: policy } : s
      );
      await writeState(state);
      return NextResponse.json({ ok: true, action, instId: targetIface, aclPolicy: policy });
    }

    if (action === "set_radio") {
      const targetId = String(body.instId || body.interface || "").trim();
      if (!isValidRadioId(targetId)) {
        return NextResponse.json({ error: "Valid radio instId required (e.g. DEV.WIFI.RD1)" }, { status: 400 });
      }
      state.commands.push({
        id: id(),
        action: "set_radio_config",
        mac: targetId,
        name: targetId,
        instId: targetId,
        ...(body.txPower !== undefined ? { txPower: String(body.txPower) } : {}),
        ...(body.channel !== undefined ? { channel: String(body.channel) } : {}),
        ...(typeof body.autoChannel === "boolean" ? { autoChannel: body.autoChannel } : {}),
        ...(typeof body.radioStatus === "boolean" ? { radioStatus: body.radioStatus } : {}),
        ...(body.bandWidth !== undefined ? { bandWidth: String(body.bandWidth) } : {}),
        createdAt: nowIso,
      });
      await writeState(state);
      return NextResponse.json({ ok: true, action, instId: targetId });
    }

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

    if (action === "save_wifi_schedule") {
      const startVal = String(body.start || "23:00");
      const endVal = String(body.end || "07:00");
      const ssidId = String(body.ssidId || "DEV.WIFI.AP1").trim();
      if (!isValidSsidId(ssidId)) {
        return NextResponse.json({ error: "Invalid ssidId" }, { status: 400 });
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startVal) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endVal)) {
        return NextResponse.json({ error: "Invalid time format (HH:MM)" }, { status: 400 });
      }
      state.wifiSchedules = state.wifiSchedules || [];
      const schedId = String(body.id || `ws-${Date.now()}`);
      const entry = {
        id: schedId,
        ssidId,
        ssidName: String(body.ssidName || ""),
        start: startVal,
        end: endVal,
        ...(Array.isArray(body.days) ? { days: body.days } : {}),
        mode: body.mode === "on_during_window" ? ("on_during_window" as const) : ("off_during_window" as const),
        enabled: body.enabled !== false,
      };
      const idx = state.wifiSchedules.findIndex((s) => s.id === schedId);
      if (idx >= 0) state.wifiSchedules[idx] = entry;
      else state.wifiSchedules.push(entry);
      await writeState(state);
      return NextResponse.json({ ok: true, action, schedule: entry });
    }

    if (action === "delete_wifi_schedule") {
      const targetId = String(body.id || body.scheduleId || "").trim();
      state.wifiSchedules = (state.wifiSchedules || []).filter((s) => s.id !== targetId);
      await writeState(state);
      return NextResponse.json({ ok: true, action, deletedId: targetId });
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
          "set_ssid",
          "set_wlan_acl_policy",
          "set_radio",
          "pin_ip",
          "unpin_ip",
          "set_dns",
          "agh_toggles",
          "agh_rules",
          "save_wifi_schedule",
          "delete_wifi_schedule",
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
