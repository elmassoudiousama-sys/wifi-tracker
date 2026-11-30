import { NextRequest, NextResponse } from "next/server";
import { authorizeAdmin, readState, writeState } from "@/lib/store";

export async function POST(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }

  const body = await req.json();
  const {
    action,
    mac,
    name,
    instId,
    interface: iface,
    enable,
    isolation,
    hidden,
    essid,
    maxUsers,
    keyPassphrase,
    txPower,
    channel,
    autoChannel,
    radioStatus,
    bandWidth,
    ip,
    schedule,
    scheduleId,
    dns1,
    dns2,
    dnsSource,
    rules,
    protectionEnabled,
    safeSearchEnabled,
    parentalEnabled,
    adblockEnabled,
    aclPolicy,
    preservePolicy,
    mirrorSrc,
    mirrorDest,
  } = body;
  const allowedActions = [
    "block",
    "unblock",
    "reboot_router",
    "run_diagnostics",
    "rescan_network",
    "wifi_acl_block",
    "wifi_acl_unblock",
    "auto_track_ban",
    "unban_identity",
    "set_ssid_config",
    "set_wlan_acl_policy",
    "set_port_mirror",
    "set_radio_config",
    "add_dhcp_static",
    "delete_dhcp_static",
    "restart_agent",
    "save_wifi_schedule",
    "delete_wifi_schedule",
    "save_time_rule",
    "delete_time_rule",
    "set_dhcp_dns",
    "agh_set_rules",
    "agh_set_toggles",
  ];
  if (!allowedActions.includes(action)) {
    return NextResponse.json({ error: "Invalid command" }, { status: 400 });
  }

  const upperMac = String(mac || "").trim().toUpperCase();
  const state = await readState();
  state.commands = state.commands || [];

  const isUniqueName = (rawName: string) => {
    const clean = (rawName || "").trim();
    if (clean.length < 4) return false;
    const low = clean.toLowerCase();
    const generic = new Set([
      "unknown", "client", "wi-fi device", "wifi device", "wi-fi_device",
      "android", "iphone", "ipad", "macbook", "pc", "laptop", "desktop",
      "phone", "smartphone", "device", "xiaomi", "redmi", "samsung", "huawei",
      "oppo", "vivo", "realme", "poco", "oneplus", "zte", "tp-link", "tenda", "d-link",
    ]);
    if (generic.has(low)) return false;
    if (/^([0-9a-f]{2}[:\-]){5}[0-9a-f]{2}$/i.test(clean)) return false;
    return true;
  };

  const upsertBannedIdentity = (blockTypesToAdd: string[], ifaceName = "DEV.WIFI.AP1") => {
    state.bannedIdentities = state.bannedIdentities || [];
    const wifiMatch = (state.wifiClients || []).find((w) => w.mac.toUpperCase() === upperMac);
    const devMatch = (state.devices || []).find((d) => d.mac.toUpperCase() === upperMac);
    const unkMatch = (state.unknownDevices || []).find((u) => u.mac.toUpperCase() === upperMac);
    const stableIds =
      wifiMatch?.identity?.stableIds ||
      devMatch?.identity?.stableIds ||
      unkMatch?.identity?.stableIds ||
      [];
    const candidateHost =
      (wifiMatch?.hostname || devMatch?.hostname || unkMatch?.hostname || name || "").trim();
    const uniqueHostname = isUniqueName(candidateHost) ? candidateHost : "";
    const existing = state.bannedIdentities.find(
      (b) => b.sourceMac.toUpperCase() === upperMac || b.bannedMacs.some((m) => m.toUpperCase() === upperMac)
    );
    if (existing) {
      if (!existing.bannedMacs.some((m) => m.toUpperCase() === upperMac)) {
        existing.bannedMacs.push(upperMac);
      }
      for (const bt of blockTypesToAdd) {
        if (!existing.blockTypes.includes(bt)) existing.blockTypes.push(bt);
      }
      if (uniqueHostname && !existing.uniqueHostname) existing.uniqueHostname = uniqueHostname;
      if (stableIds.length > 0) {
        existing.stableIds = Array.from(new Set([...(existing.stableIds || []), ...stableIds]));
      }
      existing.autoProtected = Boolean(existing.uniqueHostname || (existing.stableIds && existing.stableIds.length > 0));
    } else {
      state.bannedIdentities.push({
        id: `ban-${upperMac.replace(/:/g, "").toLowerCase()}`,
        name: name || candidateHost || upperMac,
        sourceMac: upperMac,
        bannedMacs: [upperMac],
        blockTypes: [...blockTypesToAdd],
        interface: ifaceName,
        uniqueHostname,
        stableIds: [...stableIds],
        autoProtected: Boolean(uniqueHostname || stableIds.length > 0),
        createdAt: new Date().toISOString(),
        reblockCount: 0,
      });
    }
  };

  const removeBannedType = (blockType: string) => {
    if (!state.bannedIdentities) return;
    state.bannedIdentities = state.bannedIdentities
      .map((b) => {
        const matches =
          b.sourceMac.toUpperCase() === upperMac ||
          b.bannedMacs.some((m) => m.toUpperCase() === upperMac);
        if (!matches) return b;
        const remaining = (b.blockTypes || []).filter((bt) => bt !== blockType);
        return remaining.length > 0 ? { ...b, blockTypes: remaining } : null;
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);
  };

  if (action === "reboot_router" || action === "run_diagnostics" || action === "rescan_network") {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: action === "reboot_router" ? "ROUTER" : action === "rescan_network" ? "ALL" : "WAN",
      name: action === "reboot_router" ? "ZTE F680" : action === "rescan_network" ? "Deep Rescan" : "Diagnostics",
      createdAt: new Date().toISOString(),
    });
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "set_ssid_config") {
    const cleanInstId = String(instId || "").trim();
    if (!/^DEV\.WIFI\.AP\d+$/.test(cleanInstId)) {
      return NextResponse.json({ error: "Invalid SSID instId" }, { status: 400 });
    }
    const stripCtrl = (v: string) => v.replace(/[\x00-\x1F\x7F]/g, "");
    const cleanEssid =
      typeof essid === "string" && stripCtrl(essid).trim()
        ? stripCtrl(essid).trim().slice(0, 32)
        : undefined;
    const cleanMax =
      typeof maxUsers === "number" && Number.isFinite(maxUsers)
        ? Math.max(1, Math.min(64, Math.round(maxUsers)))
        : undefined;
    const cleanPsk =
      typeof keyPassphrase === "string" && stripCtrl(keyPassphrase).trim().length > 0
        ? stripCtrl(keyPassphrase).trim()
        : undefined;
    if (cleanPsk !== undefined && (cleanPsk.length < 8 || cleanPsk.length > 63)) {
      return NextResponse.json(
        { error: "كلمة سر الويفي يجب أن تكون بين 8 و 63 حرفاً" },
        { status: 400 }
      );
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: String(instId),
      name: cleanEssid || name || String(instId),
      instId: String(instId),
      enable,
      isolation,
      hidden,
      ...(cleanEssid ? { essid: cleanEssid } : {}),
      ...(cleanMax !== undefined ? { maxUsers: cleanMax } : {}),
      ...(cleanPsk !== undefined ? { keyPassphrase: cleanPsk } : {}),
      createdAt: new Date().toISOString(),
    });
    state.wlanSsids = (state.wlanSsids || []).map((s) =>
      s.instId === instId
        ? {
            ...s,
            enable: typeof enable === "boolean" ? enable : s.enable,
            isolation: typeof isolation === "boolean" ? isolation : s.isolation,
            hidden: typeof hidden === "boolean" ? hidden : s.hidden,
            essid: cleanEssid ?? s.essid,
            maxUsers: cleanMax ?? s.maxUsers,
          }
        : s
    );
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "set_wlan_acl_policy") {
    const targetIface = String(iface || instId || "").trim();
    const validPolicy =
      aclPolicy === "Ban" || aclPolicy === "Allow" || aclPolicy === "Disabled" ? aclPolicy : null;
    if (!targetIface || !validPolicy) {
      return NextResponse.json({ error: "Invalid SSID interface or aclPolicy" }, { status: 400 });
    }
    if (validPolicy === "Allow") {
      const hasRules = (state.wlanAclRules || []).some(
        (r) => (r.interface || "DEV.WIFI.AP1") === targetIface
      );
      if (!hasRules) {
        return NextResponse.json(
          { error: "لا يمكن تفعيل القائمة البيضاء وهي فارغة! أضف الأجهزة المسموح لها أولاً." },
          { status: 400 }
        );
      }
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: targetIface,
      name: name || targetIface,
      instId: targetIface,
      interface: targetIface,
      aclPolicy: validPolicy,
      createdAt: new Date().toISOString(),
    });
    state.wlanSsids = (state.wlanSsids || []).map((s) =>
      s.instId === targetIface ? { ...s, aclPolicy: validPolicy } : s
    );
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "set_port_mirror") {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: "MIRROR",
      name: mirrorDest || "Port Mirror",
      enable: Boolean(enable),
      mirrorSrc: mirrorSrc || "IGD.WANALL",
      mirrorDest: mirrorDest || "",
      createdAt: new Date().toISOString(),
    });
    state.portMirror = {
      enable: Boolean(enable),
      src: mirrorSrc || "IGD.WANALL",
      dest: enable ? mirrorDest || "" : "",
    };
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "set_radio_config") {
    const targetId = String(instId || iface || "").trim();
    if (!/^DEV\.WIFI\.RD\d+$/.test(targetId)) {
      return NextResponse.json({ error: "Invalid radio instId" }, { status: 400 });
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: targetId,
      name: name || targetId,
      instId: targetId,
      ...(txPower !== undefined ? { txPower: String(txPower) } : {}),
      ...(channel !== undefined ? { channel: String(channel) } : {}),
      ...(typeof autoChannel === "boolean" ? { autoChannel } : {}),
      ...(typeof radioStatus === "boolean" ? { radioStatus } : {}),
      ...(bandWidth !== undefined ? { bandWidth: String(bandWidth) } : {}),
      createdAt: new Date().toISOString(),
    });
    state.wlanRadios = (state.wlanRadios || []).map((r) =>
      r.instId === targetId
        ? {
            ...r,
            txPower: txPower !== undefined ? String(txPower) : r.txPower,
            channel: channel !== undefined ? String(channel) : r.channel,
            autoChannel: typeof autoChannel === "boolean" ? autoChannel : r.autoChannel,
            radioStatus: typeof radioStatus === "boolean" ? radioStatus : r.radioStatus,
            bandWidth: bandWidth !== undefined ? String(bandWidth) : r.bandWidth,
          }
        : r
    );
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "add_dhcp_static") {
    const cleanIp = String(ip || "").trim();
    const parts = cleanIp.split(".");
    const validIp =
      parts.length === 4 &&
      parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
    if (!upperMac || !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(upperMac) || !validIp) {
      return NextResponse.json({ error: "Invalid IP or MAC address" }, { status: 400 });
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: upperMac,
      name: name || cleanIp,
      ip: cleanIp,
      createdAt: new Date().toISOString(),
    });
    state.dhcpStaticRules = state.dhcpStaticRules || [];
    if (!state.dhcpStaticRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.dhcpStaticRules.push({
        instId: "pending",
        name: name || cleanIp,
        ip: cleanIp,
        mac: upperMac,
      });
    }
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "delete_dhcp_static") {
    const targetId = String(instId || "").trim();
    if (!targetId) {
      return NextResponse.json({ error: "Missing DHCP static instId" }, { status: 400 });
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: upperMac || targetId,
      name: name || targetId,
      instId: targetId,
      createdAt: new Date().toISOString(),
    });
    state.dhcpStaticRules = (state.dhcpStaticRules || []).filter((r) => r.instId !== targetId);
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "restart_agent") {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: "AGENT",
      name: "Agent Restart",
      createdAt: new Date().toISOString(),
    });
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "set_dhcp_dns") {
    const cleanDns1 = String(dns1 || "192.168.1.1").trim();
    const cleanDns2 = String(dns2 || "0.0.0.0").trim();
    const cleanSrc = dnsSource === "0" ? "0" : "1";
    const validIp = (v: string) => {
      const p = v.split(".");
      return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255);
    };
    if (!validIp(cleanDns1) || !validIp(cleanDns2)) {
      return NextResponse.json({ error: "Invalid DNS IP" }, { status: 400 });
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: "ZTE_DNS",
      name: `DNS -> ${cleanDns1}`,
      dns1: cleanDns1,
      dns2: cleanDns2,
      dnsSource: cleanSrc,
      createdAt: new Date().toISOString(),
    });
    if (state.dnsFilter) {
      state.dnsFilter = {
        ...state.dnsFilter,
        dhcpDns: { source: cleanSrc, dns1: cleanDns1, dns2: cleanDns2 },
      };
    }
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "agh_set_rules") {
    if (!Array.isArray(rules)) {
      return NextResponse.json({ error: "rules must be an array" }, { status: 400 });
    }
    const cleanRules = rules
      .map((r: unknown) => String(r || "").replace(/[\x00-\x1F\x7F]/g, "").trim())
      .filter(Boolean)
      .slice(0, 500);
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: "AGH_RULES",
      name: `AdGuard Rules (${cleanRules.length})`,
      rules: cleanRules,
      createdAt: new Date().toISOString(),
    });
    if (state.dnsFilter) {
      state.dnsFilter = { ...state.dnsFilter, userRules: cleanRules };
    }
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "agh_set_toggles") {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: "AGH_TOGGLES",
      name: "AdGuard Toggles",
      ...(typeof protectionEnabled === "boolean" ? { protectionEnabled } : {}),
      ...(typeof safeSearchEnabled === "boolean" ? { safeSearchEnabled } : {}),
      ...(typeof parentalEnabled === "boolean" ? { parentalEnabled } : {}),
      ...(typeof adblockEnabled === "boolean" ? { adblockEnabled } : {}),
      createdAt: new Date().toISOString(),
    });
    if (state.dnsFilter) {
      state.dnsFilter = {
        ...state.dnsFilter,
        ...(typeof protectionEnabled === "boolean" ? { protectionEnabled } : {}),
        ...(typeof safeSearchEnabled === "boolean" ? { safeSearchEnabled } : {}),
        ...(typeof parentalEnabled === "boolean" ? { parentalEnabled } : {}),
        ...(typeof adblockEnabled === "boolean" ? { adblockEnabled } : {}),
      };
    }
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "save_wifi_schedule" && schedule && typeof schedule === "object") {
    const startVal = String(schedule.start || "23:00");
    const endVal = String(schedule.end || "07:00");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startVal) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endVal)) {
      return NextResponse.json({ error: "Invalid time format (HH:MM)" }, { status: 400 });
    }
    const list = state.wifiSchedules || [];
    const id = String(schedule.id || `ws-${Date.now()}`);
    const entry = {
      id,
      ssidId: String(schedule.ssidId || "DEV.WIFI.AP1"),
      ssidName: String(schedule.ssidName || ""),
      start: startVal,
      end: endVal,
      days: Array.isArray(schedule.days) ? schedule.days : undefined,
      mode: schedule.mode === "on_during_window" ? ("on_during_window" as const) : ("off_during_window" as const),
      enabled: schedule.enabled !== false,
    };
    const idx = list.findIndex((s) => s.id === id);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    state.wifiSchedules = list;
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "delete_wifi_schedule") {
    const targetId = String(scheduleId || instId || "").trim();
    state.wifiSchedules = (state.wifiSchedules || []).filter((s) => s.id !== targetId);
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "save_time_rule" && schedule && typeof schedule === "object") {
    const list = state.timeRules || [];
    const ruleMac = String(schedule.mac || upperMac || "").trim().toUpperCase();
    const startVal = String(schedule.start || "23:00");
    const endVal = String(schedule.end || "07:00");
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(ruleMac)) {
      return NextResponse.json({ error: "Invalid MAC for time rule" }, { status: 400 });
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startVal) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endVal)) {
      return NextResponse.json({ error: "Invalid time format (HH:MM)" }, { status: 400 });
    }
    const id = String(schedule.id || `tr-${Date.now()}`);
    const entry = {
      id,
      mac: ruleMac,
      name: String(schedule.name || name || ruleMac),
      start: startVal,
      end: endVal,
      days: Array.isArray(schedule.days) ? schedule.days : undefined,
      enabled: schedule.enabled !== false,
    };
    const idx = list.findIndex((r) => r.id === id);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    state.timeRules = list;
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "delete_time_rule") {
    const targetId = String(scheduleId || instId || "").trim();
    state.timeRules = (state.timeRules || []).filter((r) => r.id !== targetId);
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "auto_track_ban") {
    if (!mac) {
      return NextResponse.json({ error: "Missing MAC for auto track ban" }, { status: 400 });
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: upperMac,
      name: name || "Wi-Fi Client",
      instId: instId || "",
      interface: iface || "DEV.WIFI.AP1",
      createdAt: new Date().toISOString(),
    });
    state.wlanAclRules = state.wlanAclRules || [];
    if (!state.wlanAclRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.wlanAclRules.push({
        instId: instId || "pending",
        name: name || "Wi-Fi Client",
        mac: upperMac,
        interface: iface || "DEV.WIFI.AP1",
      });
    }
    state.blockedRules = state.blockedRules || [];
    if (!state.blockedRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.blockedRules.push({
        instId: "pending",
        name: name || "Wi-Fi Client",
        mac: upperMac,
      });
    }
    state.wifiClients = (state.wifiClients || []).map((w) =>
      w.mac.toUpperCase() === upperMac ? { ...w, blocked: true } : w
    );
    upsertBannedIdentity(["wifi_acl", "firewall"], iface || "DEV.WIFI.AP1");
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "wifi_acl_block" || action === "wifi_acl_unblock") {
    const targetIface = String(iface || "DEV.WIFI.AP1");
    if (action === "wifi_acl_block" && !mac) {
      return NextResponse.json({ error: "Missing MAC for Wi-Fi ACL" }, { status: 400 });
    }
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: upperMac,
      name: name || "Wi-Fi Client",
      instId: instId || "",
      interface: targetIface,
      ...(typeof preservePolicy === "boolean" ? { preservePolicy } : {}),
      createdAt: new Date().toISOString(),
    });
    if (action === "wifi_acl_block") {
      state.wlanAclRules = state.wlanAclRules || [];
      if (!state.wlanAclRules.some((r) => r.mac.toUpperCase() === upperMac && r.interface === targetIface)) {
        state.wlanAclRules.push({
          instId: instId || "pending",
          name: name || "Wi-Fi Client",
          mac: upperMac,
          interface: targetIface,
        });
      }
      const targetSsid = (state.wlanSsids || []).find((s) => s.instId === targetIface);
      if (targetSsid?.aclPolicy !== "Allow" && !preservePolicy) {
        upsertBannedIdentity(["wifi_acl"], targetIface);
      }
    } else {
      if (instId && instId !== "pending") {
        state.wlanAclRules = (state.wlanAclRules || []).filter((r) => r.instId !== instId);
      } else if (upperMac) {
        state.wlanAclRules = (state.wlanAclRules || []).filter(
          (r) => !(r.mac.toUpperCase() === upperMac && (!iface || r.interface === targetIface))
        );
      }
      removeBannedType("wifi_acl");
    }
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (action === "unban_identity") {
    state.commands.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      mac: upperMac,
      name: name || "Banned Identity",
      instId: instId || "",
      createdAt: new Date().toISOString(),
    });
    const removedIdentity = (state.bannedIdentities || []).find(
      (b) => b.id === instId || b.sourceMac.toUpperCase() === upperMac
    );
    const macsToClear = new Set<string>(
      [upperMac, ...(removedIdentity?.bannedMacs || [])].map((m) => m.toUpperCase()).filter(Boolean)
    );
    state.bannedIdentities = (state.bannedIdentities || []).filter(
      (b) => b.id !== instId && b.sourceMac.toUpperCase() !== upperMac
    );
    state.wlanAclRules = (state.wlanAclRules || []).filter(
      (r) => !macsToClear.has(r.mac.toUpperCase())
    );
    state.blockedRules = (state.blockedRules || []).filter(
      (r) => !macsToClear.has(r.mac.toUpperCase())
    );
    await writeState(state);
    return NextResponse.json({ ok: true, queued: state.commands.length, state });
  }

  if (!mac) {
    return NextResponse.json({ error: "Missing MAC for block/unblock" }, { status: 400 });
  }

  state.commands.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    action,
    mac: upperMac,
    name: name || "Client",
    instId: instId || "",
    createdAt: new Date().toISOString(),
  });

  // Optimistically persist blocked state so 8s status polls do not revert the UI
  const isBlk = action === "block";
  state.devices = (state.devices || []).map((d) =>
    d.mac.toUpperCase() === upperMac ? { ...d, blocked: isBlk } : d
  );
  state.wifiClients = (state.wifiClients || []).map((w) =>
    w.mac.toUpperCase() === upperMac ? { ...w, blocked: isBlk } : w
  );
  state.unknownDevices = (state.unknownDevices || []).map((u) =>
    u.mac.toUpperCase() === upperMac ? { ...u, blocked: isBlk } : u
  );
  if (isBlk) {
    state.blockedRules = state.blockedRules || [];
    if (!state.blockedRules.some((r) => r.mac.toUpperCase() === upperMac)) {
      state.blockedRules.push({
        instId: instId || "pending",
        name: name || "Client",
        mac: upperMac,
      });
    }
    upsertBannedIdentity(["firewall"]);
  } else {
    state.blockedRules = (state.blockedRules || []).filter(
      (r) => r.mac.toUpperCase() !== upperMac
    );
    removeBannedType("firewall");
  }

  await writeState(state);
  return NextResponse.json({ ok: true, queued: state.commands.length, state });
}
