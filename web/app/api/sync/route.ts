import { NextRequest, NextResponse } from "next/server";
import {
  mergeDevicesWithMeta,
  readHistoryArchive,
  readState,
  writeHistoryArchive,
  writeState,
} from "@/lib/store";
import { sanitizeStatePrivacy } from "@/lib/privacy";

export async function POST(req: NextRequest) {
  const secret =
    process.env.AGENT_SECRET ||
    (process.env.NODE_ENV !== "production" ? "dev-secret" : "");
  const auth = req.headers.get("authorization") || "";
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const prev = await readState();
  const pendingCommands = prev.commands || [];
  const metaMap = prev.deviceMeta || {};

  const now = new Date().toISOString();
  const newAlerts = (body.alerts || []).map((a: Record<string, string>) => ({ ...a, at: now }));
  const mergedAlerts = [...newAlerts, ...(prev.alerts || [])].slice(0, 60);
  const mergedDevices = mergeDevicesWithMeta(body.devices || [], metaMap);

  const responsePayload: Record<string, unknown> = {
    ok: true,
    commands: pendingCommands,
    wifiSchedules: prev.wifiSchedules || [],
    timeRules: prev.timeRules || [],
  };

  if (prev.devicesDirty || Object.keys(metaMap).length > 0) {
    responsePayload.deviceMeta = metaMap;
    responsePayload.addedDevices = prev.addedDevices || [];
  }

  await writeState(
    sanitizeStatePrivacy({
      ...prev,
      updatedAt: body.updatedAt || now,
      totalKnown: mergedDevices.length,
      onlineCount: mergedDevices.filter((d) => d.online).length,
      unknownCount: (body.unknownDevices || []).length,
      devices: mergedDevices,
      wifiClients: body.wifiClients || prev.wifiClients || [],
      unknownDevices: body.unknownDevices || [],
      blockedRules: body.blockedRules ?? [],
      wlanAclRules: body.wlanAclRules ?? prev.wlanAclRules ?? [],
      bannedIdentities: body.bannedIdentities ?? prev.bannedIdentities ?? [],
      wlanSsids: body.wlanSsids || prev.wlanSsids || [],
      wlanRadios: body.wlanRadios || prev.wlanRadios || [],
      dhcpStaticRules: body.dhcpStaticRules ?? prev.dhcpStaticRules ?? [],
      dhcpLeases: body.dhcpLeases || prev.dhcpLeases || [],
      routerHealth: body.routerHealth || prev.routerHealth || undefined,
      agentHealth: body.agentHealth || prev.agentHealth || undefined,
      dnsFilter: body.dnsFilter || prev.dnsFilter || undefined,
      portMirror: body.portMirror || prev.portMirror || undefined,
      lanPorts: body.lanPorts || prev.lanPorts || [],
      lanPortRates: body.lanPortRates || prev.lanPortRates || [],
      blackoutHistory: body.blackoutHistory || prev.blackoutHistory || [],
      rogueDhcp: body.rogueDhcp || prev.rogueDhcp || undefined,
      diagnostics: body.diagnostics || prev.diagnostics || undefined,
      correlationInsights: body.correlationInsights ?? prev.correlationInsights ?? [],
      alerts: mergedAlerts,
      commands: [],
      devicesDirty: false,
    })
  );

  // Throttled Neon History Archive (every ~5 minutes) for 31-day per-port GB & blackout history
  try {
    const lanPorts = Array.isArray(body.lanPorts) ? body.lanPorts : [];
    const blackouts = Array.isArray(body.blackoutHistory) ? body.blackoutHistory : [];
    if (lanPorts.length > 0 || blackouts.length > 0) {
      const archive = await readHistoryArchive();
      const lastMs = archive.lastRecordedAt ? Date.parse(archive.lastRecordedAt) : 0;
      if (!lastMs || Date.now() - lastMs >= 5 * 60 * 1000) {
        const today = now.slice(0, 10);
        const prevBytes = archive.lastPortBytes || {};
        const nextBytes: Record<string, { rx: number; tx: number }> = {};
        let dayEntry = archive.dailyPorts.find((d) => d.date === today);
        if (!dayEntry) {
          dayEntry = { date: today, ports: {}, totalGb: 0 };
          archive.dailyPorts.push(dayEntry);
        }
        for (const p of lanPorts) {
          const pname = String(p.port || p.name || "");
          if (!pname) continue;
          const rx = Number(p.outBytes ?? p.rxBytes ?? 0);
          const tx = Number(p.inBytes ?? p.txBytes ?? 0);
          nextBytes[pname] = { rx, tx };
          const old = prevBytes[pname];
          if (old) {
            const deltaRx = rx >= old.rx ? rx - old.rx : rx;
            const deltaTx = tx >= old.tx ? tx - old.tx : tx;
            const deltaGb = (deltaRx + deltaTx) / (1024 * 1024 * 1024);
            if (deltaGb > 0 && deltaGb < 200) {
              dayEntry.ports[pname] = Number(((dayEntry.ports[pname] || 0) + deltaGb).toFixed(4));
            }
          }
        }
        dayEntry.totalGb = Number(
          Object.values(dayEntry.ports).reduce((acc, v) => acc + v, 0).toFixed(4)
        );
        archive.dailyPorts = archive.dailyPorts
          .sort((a, b) => a.date.localeCompare(b.date))
          .slice(-31);
        archive.lastPortBytes = nextBytes;
        archive.lastRecordedAt = now;

        if (blackouts.length > 0) {
          const seenKeys = new Set(
            archive.monthlyBlackouts.map((b) => `${b.mac}|${b.startedAt}`)
          );
          for (const b of blackouts) {
            const key = `${b.mac}|${b.startedAt}`;
            if (!seenKeys.has(key)) {
              archive.monthlyBlackouts.unshift(b);
              seenKeys.add(key);
            }
          }
          archive.monthlyBlackouts = archive.monthlyBlackouts.slice(0, 200);
        }
        await writeHistoryArchive(archive);
      }
    }
  } catch {
    // Non-fatal: never break agent sync if history archive fails
  }

  return NextResponse.json(responsePayload);
}
