"use client";

import React, { useMemo, useState } from "react";
import { useDashboard } from "@/features/dashboard/DashboardContext";
import type { WlanSsidConfig } from "@/lib/store";

type SsidFilter = "all" | "2.4G" | "5G" | "active";

export function BentoWifiView() {
  const { state, wifiClients, blockedRules, sendCommand, setInspectItem, busyMac } = useDashboard();

  const [ssidFilter, setSsidFilter] = useState<SsidFilter>("all");
  const [editingSsidId, setEditingSsidId] = useState<string | null>(null);
  const [editEssid, setEditEssid] = useState<string>("");
  const [editMaxUsers, setEditMaxUsers] = useState<number>(32);
  const [editPassphrase, setEditPassphrase] = useState<string>("");
  const [pskError, setPskError] = useState<string>("");

  const [schedSsidId, setSchedSsidId] = useState<string>("DEV.WIFI.AP1");
  const [schedStart, setSchedStart] = useState<string>("23:00");
  const [schedEnd, setSchedEnd] = useState<string>("07:00");
  const [schedMode, setSchedMode] = useState<"off_during_window" | "on_during_window">("off_during_window");

  const [managedSsidId, setManagedSsidId] = useState<string | null>(null);
  const [pendingWhitelistSsidId, setPendingWhitelistSsidId] = useState<string | null>(null);
  const [manualName, setManualName] = useState<string>("");
  const [manualMac, setManualMac] = useState<string>("");
  const [macError, setMacError] = useState<string>("");

  const totalWifi = wifiClients.length;
  const band5G = useMemo(
    () => wifiClients.filter((w) => (w.band || w.port || "").includes("5G")).length,
    [wifiClients]
  );
  const band24G = totalWifi - band5G;
  const avgRssi = useMemo(() => {
    const vals = wifiClients
      .map((w) => (w.rssi ? parseInt(w.rssi, 10) : NaN))
      .filter((n) => !Number.isNaN(n));
    if (vals.length === 0) return null;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  }, [wifiClients]);

  const wlanSsids = state?.wlanSsids || [];
  const wlanRadios = state?.wlanRadios || [];
  const wifiSchedules = state?.wifiSchedules || [];
  const wlanAclRules = state?.wlanAclRules || [];
  const bannedIdentities = state?.bannedIdentities || [];

  const ssidById = useMemo(() => {
    const map = new Map<string, WlanSsidConfig>();
    for (const s of wlanSsids) map.set(s.instId, s);
    return map;
  }, [wlanSsids]);

  const aclByMacAndIface = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of wlanAclRules) {
      if (r.mac) {
        const iface = r.interface || "DEV.WIFI.AP1";
        map.set(`${r.mac.toUpperCase()}|${iface}`, r.instId);
      }
    }
    return map;
  }, [wlanAclRules]);

  const filteredSsids = useMemo(() => {
    return wlanSsids.filter((s) => {
      if (ssidFilter === "2.4G") return (s.band || "").includes("2.4");
      if (ssidFilter === "5G") return (s.band || "").includes("5G");
      if (ssidFilter === "active") return s.enable;
      return true;
    });
  }, [wlanSsids, ssidFilter]);

  const activeManagedSsid = useMemo(() => {
    if (!managedSsidId) return null;
    return wlanSsids.find((s) => s.instId === managedSsidId) || null;
  }, [managedSsidId, wlanSsids]);

  const managedSsidRules = useMemo(() => {
    if (!activeManagedSsid) return [];
    return wlanAclRules.filter((r) => (r.interface || "DEV.WIFI.AP1") === activeManagedSsid.instId);
  }, [activeManagedSsid, wlanAclRules]);

  // Split router ACL rules between Blacklist/Ban rules and Whitelist/Allow rules
  const banAclRules = useMemo(() => {
    return wlanAclRules.filter((r) => {
      const s = ssidById.get(r.interface || "DEV.WIFI.AP1");
      return (s?.aclPolicy || "Ban") !== "Allow";
    });
  }, [wlanAclRules, ssidById]);

  const knownPoolForAdd = useMemo(() => {
    const existingMacs = new Set(managedSsidRules.map((r) => r.mac.toUpperCase()));
    const pool: Array<{ mac: string; name: string; sub: string }> = [];
    const seen = new Set<string>();
    for (const w of wifiClients) {
      const m = w.mac.toUpperCase();
      if (!existingMacs.has(m) && !seen.has(m)) {
        seen.add(m);
        pool.push({
          mac: m,
          name: w.friendlyName || w.hostname || w.vendor || m,
          sub: `${w.ip || "Wi-Fi"} · ${w.ssidName || w.port || "Wi-Fi"}`,
        });
      }
    }
    for (const d of state?.devices || []) {
      const m = d.mac.toUpperCase();
      if (!existingMacs.has(m) && !seen.has(m)) {
        seen.add(m);
        pool.push({
          mac: m,
          name: d.name || d.hostname || m,
          sub: `${d.ip || "-"} · ${d.port || "LAN"}`,
        });
      }
    }
    return pool;
  }, [managedSsidRules, wifiClients, state?.devices]);

  const formatRate = (raw?: string) => {
    if (!raw) return "-";
    const num = parseInt(raw, 10);
    if (Number.isNaN(num)) return raw;
    return num >= 1000 ? `${Math.round(num / 1000)}M` : `${num}K`;
  };

  const openSsidEdit = (s: WlanSsidConfig) => {
    if (editingSsidId === s.instId) {
      setEditingSsidId(null);
      return;
    }
    setEditingSsidId(s.instId);
    setEditEssid(s.essid || s.alias);
    setEditMaxUsers(s.maxUsers || 32);
    setEditPassphrase("");
    setPskError("");
  };

  const handleSaveSsidEdit = async (s: WlanSsidConfig) => {
    const cleanName = editEssid.trim();
    if (!cleanName) return;
    const cleanPsk = editPassphrase.trim();
    if (cleanPsk.length > 0 && (cleanPsk.length < 8 || cleanPsk.length > 63)) {
      setPskError("كلمة السر يجب أن تكون بين 8 و 63 حرفاً");
      return;
    }
    setPskError("");
    await sendCommand("set_ssid_config", s.instId, cleanName, s.instId, {
      essid: cleanName,
      maxUsers: editMaxUsers,
      ...(cleanPsk.length >= 8 ? { keyPassphrase: cleanPsk } : {}),
    });
    setEditingSsidId(null);
    setEditPassphrase("");
  };

  const handleAddManualAcl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeManagedSsid) return;
    const cleanMac = manualMac.trim().toUpperCase().replace(/-/g, ":");
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleanMac)) {
      setMacError("صيغة الـ MAC غير صحيحة (مثال: AA:BB:CC:DD:EE:FF)");
      return;
    }
    setMacError("");
    const label = manualName.trim() || `Device_${cleanMac.slice(-5).replace(":", "")}`;
    await sendCommand("wifi_acl_block", cleanMac, label, undefined, {
      interface: activeManagedSsid.instId,
      preservePolicy: true,
    });
    setManualName("");
    setManualMac("");
  };

  const handleAddAllWifiToWhitelist = async () => {
    if (!activeManagedSsid) return;
    const existingMacs = new Set(managedSsidRules.map((r) => r.mac.toUpperCase()));
    const targets = wifiClients.filter((w) => !existingMacs.has(w.mac.toUpperCase()));
    for (const w of targets) {
      await sendCommand(
        "wifi_acl_block",
        w.mac.toUpperCase(),
        w.friendlyName || w.hostname || "MyDevice",
        undefined,
        {
          interface: activeManagedSsid.instId,
          preservePolicy: true,
        }
      );
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Top Bento KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-[22px]">
        <div className="bento-card bg-[#5B3DF5] text-white flex flex-col justify-between">
          <span className="text-[14px] font-[700] text-white/80">أجهزة الويفي النشطة</span>
          <div className="my-2">
            <span className="text-[56px] font-[900] leading-none ltr-num tracking-tight">
              {totalWifi}
            </span>
          </div>
          <p className="text-[12px] font-[600] text-white/80">
            أجهزة متصلة بالشبكات اللاسلكية 2.4G و 5G
          </p>
        </div>

        <div className="bento-card bg-[#D7F25C] text-[#14121F] flex flex-col justify-between">
          <span className="text-[14px] font-[800]">توزيع الترددات (Bands)</span>
          <div className="flex items-baseline gap-4 my-2">
            <div>
              <span className="text-[36px] font-[900] ltr-num">{band5G}</span>
              <span className="text-[12px] font-[800] mr-1 block">نطاق 5GHz</span>
            </div>
            <div className="h-8 w-px bg-[#14121F]/20" />
            <div>
              <span className="text-[36px] font-[900] ltr-num">{band24G}</span>
              <span className="text-[12px] font-[800] mr-1 block">نطاق 2.4GHz</span>
            </div>
          </div>
          <p className="text-[12px] font-[700] opacity-80">
            توزيع متوازن لسرعة قصوى وتقليل التشويش
          </p>
        </div>

        <div className="bento-card bg-white text-[#14121F] flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-[800]">جودة الإشارة اللاسلكية</span>
            <span
              className={`text-[11px] font-[800] px-2.5 py-1 rounded-[999px] ${
                avgRssi !== null && avgRssi < -72
                  ? "bg-[#FFF1EA] text-[#FF7A45]"
                  : "bg-[#E5F8D0] text-[#2F6B0F]"
              }`}
            >
              {avgRssi === null
                ? "بانتظار القياس"
                : avgRssi >= -65
                ? "تغطية ممتازة"
                : avgRssi >= -75
                ? "تغطية متوسطة"
                : "إشارة ضعيفة"}
            </span>
          </div>
          <div className="my-2">
            <span className="text-[40px] font-[900] leading-none ltr-num">
              {avgRssi !== null ? avgRssi : "--"}{" "}
              <span className="text-[16px] font-[700] text-[#6B6880]">dBm</span>
            </span>
          </div>
          <p className="text-[12px] font-[600] text-[#6B6880]">
            متوسط قوة الإشارة الحقيقي (RSSI) للأجهزة المتصلة الآن
          </p>
        </div>
      </div>

      {/* 1.5 SSIDs Broadcast, Security & Per-SSID Blacklist / Whitelist Controls */}
      {wlanSsids.length > 0 && (
        <div className="bento-card bg-white text-[#14121F] flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-[18px] font-[900]">
                التحكم في إطلاق الويفي والقائمة البيضاء / السوداء لكل شبكة
              </h2>
              <p className="text-[12px] font-[600] text-[#6B6880]">
                تشغيل/إطفاء، إخفاء الاسم، العزل، وتحديد وضع القائمة البيضاء (Whitelist) أو السوداء (Blacklist) لكل شبكة بوحدها
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="bg-[#F6F6FA] p-1 rounded-[999px] flex items-center gap-1 border border-[#EEF0F5]">
                {(
                  [
                    { id: "all", label: `الكل (${wlanSsids.length})` },
                    { id: "active", label: `الشغالين (${wlanSsids.filter((s) => s.enable).length})` },
                    { id: "2.4G", label: "2.4GHz" },
                    { id: "5G", label: "5GHz" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSsidFilter(tab.id)}
                    className={`px-3 py-1 rounded-[999px] text-[11px] font-[800] transition-colors cursor-pointer ${
                      ssidFilter === tab.id
                        ? "bg-[#14121F] text-white"
                        : "text-[#6B6880] hover:text-[#14121F]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {filteredSsids.map((s) => {
              const policy = s.aclPolicy || "Disabled";
              const rulesForSsid = wlanAclRules.filter(
                (r) => (r.interface || "DEV.WIFI.AP1") === s.instId
              );
              const connectedOnSsid = wifiClients.filter((w) => w.port === s.instId).length;
              const isManaging = managedSsidId === s.instId;
              const isEditing = editingSsidId === s.instId;

              return (
                <div
                  key={s.instId}
                  className={`p-3.5 rounded-[20px] border transition-all flex flex-col justify-between gap-3 ${
                    isManaging
                      ? "bg-[#F4F2FF] border-[#5B3DF5] ring-2 ring-[#5B3DF5]/15"
                      : s.enable
                      ? "bg-[#F6F6FA] border-[#5B3DF5]/25"
                      : "bg-[#FAFAFC] border-[#EEF0F5]"
                  }`}
                >
                  <div>
                    {/* Title + Band */}
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-[900] text-[14.5px] text-[#14121F] truncate">
                        {s.essid || s.alias}
                      </span>
                      <span
                        className={`text-[10px] font-[900] px-2 py-0.5 rounded-[999px] ltr-num flex-shrink-0 ${
                          (s.band || "").includes("5G")
                            ? "bg-[#5B3DF5] text-white"
                            : "bg-white text-[#5B3DF5] border border-[#E2E0EE]"
                        }`}
                      >
                        {s.band || s.alias}
                      </span>
                    </div>

                    {/* Meta */}
                    <div className="flex items-center justify-between text-[11px] font-[600] text-[#6B6880] mb-2.5 ltr-num">
                      <span>
                        {s.alias} · متصل {connectedOnSsid}/{s.maxUsers}
                      </span>
                      <span>{s.hidden ? "مخفي 🙈" : "ظاهر 👁"}</span>
                    </div>

                    {/* Broadcast Quick Toggles */}
                    <div className="flex items-center gap-1.5 flex-wrap mb-3">
                      <button
                        type="button"
                        onClick={() =>
                          sendCommand("set_ssid_config", s.instId, s.essid || s.alias, s.instId, {
                            enable: !s.enable,
                          })
                        }
                        className={`text-[11px] font-[800] px-2.5 py-1 rounded-[999px] transition-colors cursor-pointer ${
                          s.enable
                            ? "bg-[#E5F8D0] text-[#2F6B0F] hover:bg-[#d5f3b6]"
                            : "bg-[#14121F] text-white hover:bg-[#2A2740]"
                        }`}
                      >
                        {s.enable ? "شغال ✓" : "مطفي"}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          sendCommand("set_ssid_config", s.instId, s.essid || s.alias, s.instId, {
                            hidden: !s.hidden,
                          })
                        }
                        className={`text-[11px] font-[800] px-2.5 py-1 rounded-[999px] transition-colors cursor-pointer ${
                          s.hidden
                            ? "bg-[#14121F] text-[#D7F25C]"
                            : "bg-white text-[#6B6880] border border-[#E2E0EE] hover:text-[#14121F]"
                        }`}
                        title="إخفاء أو إظهار اسم الويفي"
                      >
                        {s.hidden ? "مخفي 🙈" : "إخفاء"}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          sendCommand("set_ssid_config", s.instId, s.essid || s.alias, s.instId, {
                            isolation: !s.isolation,
                          })
                        }
                        className={`text-[11px] font-[800] px-2.5 py-1 rounded-[999px] transition-colors cursor-pointer ${
                          s.isolation
                            ? "bg-[#5B3DF5] text-white"
                            : "bg-white text-[#6B6880] border border-[#E2E0EE] hover:text-[#14121F]"
                        }`}
                        title="منع الأجهزة المتصلة من رؤية بعضها البعض"
                      >
                        {s.isolation ? "معزول 🔒" : "عزل"}
                      </button>

                      <button
                        type="button"
                        onClick={() => openSsidEdit(s)}
                        className={`text-[11px] font-[800] px-2.5 py-1 rounded-[999px] transition-colors cursor-pointer ${
                          isEditing
                            ? "bg-[#5B3DF5] text-white"
                            : "bg-white text-[#6B6880] border border-[#E2E0EE] hover:text-[#14121F]"
                        }`}
                        title="تعديل الاسم والحد الأقصى للأجهزة"
                      >
                        ⚙️ تعديل
                      </button>
                    </div>

                    {/* Inline Edit ESSID, MaxUsers & Wi-Fi Password */}
                    {isEditing && (
                      <div className="mb-3 p-2.5 rounded-[14px] bg-white border border-[#E2E0EE] flex flex-col gap-2">
                        <input
                          type="text"
                          value={editEssid}
                          onChange={(e) => setEditEssid(e.target.value)}
                          placeholder="اسم الشبكة (SSID)..."
                          maxLength={32}
                          className="w-full h-8 px-2.5 rounded-[10px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[700] outline-none focus:border-[#5B3DF5]"
                        />
                        <input
                          type="password"
                          value={editPassphrase}
                          onChange={(e) => {
                            setEditPassphrase(e.target.value);
                            if (pskError) setPskError("");
                          }}
                          placeholder="كلمة سر جديدة (اختياري، 8+ أحرف)..."
                          maxLength={63}
                          className="w-full h-8 px-2.5 rounded-[10px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[700] outline-none focus:border-[#5B3DF5]"
                        />
                        {pskError && (
                          <span className="text-[10.5px] font-[800] text-[#FF7A45]">{pskError}</span>
                        )}
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] font-[700] text-[#6B6880] whitespace-nowrap">
                            أقصى عدد:
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={64}
                            value={editMaxUsers}
                            onChange={(e) =>
                              setEditMaxUsers(Math.max(1, Math.min(64, Number(e.target.value) || 1)))
                            }
                            className="w-16 h-8 px-2 rounded-[10px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[800] ltr-num outline-none focus:border-[#5B3DF5]"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveSsidEdit(s)}
                            className="mr-auto bg-[#5B3DF5] hover:bg-[#492ed4] text-white text-[11px] font-[800] px-3 h-8 rounded-[10px] cursor-pointer"
                          >
                            حفظ
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Per-SSID Filter Mode (Disabled / Blacklist / Whitelist) */}
                  <div className="pt-2.5 border-t border-[#E6E4F0] flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-[800] text-[#6B6880]">وضع التصفية:</span>
                      <span
                        className={`text-[10px] font-[900] px-2 py-0.5 rounded-[999px] ${
                          policy === "Allow"
                            ? "bg-[#E5F8D0] text-[#2F6B0F]"
                            : policy === "Ban"
                            ? "bg-[#FFF1EA] text-[#FF7A45]"
                            : "bg-white text-[#6B6880] border border-[#E2E0EE]"
                        }`}
                      >
                        {policy === "Allow"
                          ? "✅ قائمة بيضاء"
                          : policy === "Ban"
                          ? "🚫 قائمة سوداء"
                          : "🔓 مفتوح"}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1 bg-white p-1 rounded-[12px] border border-[#E2E0EE]">
                      <button
                        type="button"
                        onClick={() =>
                          sendCommand("set_wlan_acl_policy", s.instId, s.essid || s.alias, s.instId, {
                            interface: s.instId,
                            aclPolicy: "Disabled",
                          })
                        }
                        className={`py-1 rounded-[8px] text-[10px] font-[800] transition-colors cursor-pointer ${
                          policy === "Disabled"
                            ? "bg-[#14121F] text-white"
                            : "text-[#6B6880] hover:bg-[#F6F6FA]"
                        }`}
                      >
                        مفتوح
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          sendCommand("set_wlan_acl_policy", s.instId, s.essid || s.alias, s.instId, {
                            interface: s.instId,
                            aclPolicy: "Ban",
                          })
                        }
                        className={`py-1 rounded-[8px] text-[10px] font-[800] transition-colors cursor-pointer ${
                          policy === "Ban"
                            ? "bg-[#FF7A45] text-white"
                            : "text-[#6B6880] hover:bg-[#FFF1EA] hover:text-[#FF7A45]"
                        }`}
                      >
                        سوداء
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (rulesForSsid.length === 0) {
                            setManagedSsidId(s.instId);
                            setPendingWhitelistSsidId(s.instId);
                            return;
                          }
                          setPendingWhitelistSsidId(null);
                          sendCommand("set_wlan_acl_policy", s.instId, s.essid || s.alias, s.instId, {
                            interface: s.instId,
                            aclPolicy: "Allow",
                          });
                        }}
                        className={`py-1 rounded-[8px] text-[10px] font-[800] transition-colors cursor-pointer ${
                          policy === "Allow"
                            ? "bg-[#22C55E] text-white"
                            : pendingWhitelistSsidId === s.instId
                            ? "bg-[#E5F8D0] text-[#2F6B0F] ring-1 ring-[#22C55E]"
                            : "text-[#6B6880] hover:bg-[#E5F8D0] hover:text-[#2F6B0F]"
                        }`}
                      >
                        بيضاء
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setManagedSsidId(isManaging ? null : s.instId)}
                      className={`w-full py-1.5 rounded-[12px] text-[11px] font-[800] transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                        isManaging
                          ? "bg-[#5B3DF5] text-white"
                          : "bg-white text-[#14121F] border border-[#E2E0EE] hover:border-[#5B3DF5]"
                      }`}
                    >
                      <span>{isManaging ? "إخفاء القائمة ▲" : "إدارة القائمة"}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] ltr-num ${
                          isManaging ? "bg-white/20 text-white" : "bg-[#F6F6FA] text-[#5B3DF5]"
                        }`}
                      >
                        {rulesForSsid.length}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Per-SSID Whitelist / Blacklist Management Drawer */}
          {activeManagedSsid && (
            <div className="mt-1 p-4 rounded-[20px] bg-[#F8F8FC] border-2 border-[#5B3DF5]/30 flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#E6E4F0]">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-[16px] font-[900] text-[#14121F]">
                      {activeManagedSsid.aclPolicy === "Allow"
                        ? `✅ القائمة البيضاء (Whitelist) لـ ${activeManagedSsid.essid || activeManagedSsid.alias}`
                        : activeManagedSsid.aclPolicy === "Ban"
                        ? `🚫 القائمة السوداء (Blacklist) لـ ${activeManagedSsid.essid || activeManagedSsid.alias}`
                        : `🔓 قائمة التصفية لـ ${activeManagedSsid.essid || activeManagedSsid.alias} (متوقفة حالياً)`}
                    </h3>
                    <span className="bg-white text-[#5B3DF5] text-[11px] font-[800] px-2.5 py-0.5 rounded-[999px] border border-[#E2E0EE] ltr-num">
                      {activeManagedSsid.instId} · {activeManagedSsid.band}
                    </span>
                  </div>
                  <p className="text-[12px] font-[600] text-[#6B6880] mt-0.5">
                    {activeManagedSsid.aclPolicy === "Allow"
                      ? "غير هاد الأجهزة المسجلة هنا فقط هي اللي تقدر تتصل بهاد الويفي."
                      : activeManagedSsid.aclPolicy === "Ban"
                      ? "هاد الأجهزة المسجلة هنا ممنوعة من الاتصال بهاد الويفي."
                      : "القائمة محفوظة ولكن التصفية مطفية — بدّل الوضع لـ «سوداء» أو «بيضاء» باش تتفعل."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setManagedSsidId(null)}
                  className="self-start bg-white hover:bg-[#EEF0F5] text-[#14121F] text-[11px] font-[800] px-3 py-1.5 rounded-[999px] border border-[#E2E0EE] cursor-pointer"
                >
                  إغلاق ✕
                </button>
              </div>

              {/* Whitelist Setup / Empty Safety Banner */}
              {(pendingWhitelistSsidId === activeManagedSsid.instId ||
                (activeManagedSsid.aclPolicy === "Allow" && managedSsidRules.length === 0)) && (
                <div className="p-3.5 rounded-[14px] bg-[#FFF4D5] border border-[#E2B120] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-[12px] font-[800] text-[#7A5900]">
                  <span>
                    {managedSsidRules.length === 0
                      ? "🛡️ الخطوة 1: أضف الأجهزة المسموح لها بالاتصال أسفله أولاً (باش ما ينقطعش الويفي على حتى واحد)، عاد فعّل القائمة البيضاء!"
                      : `✅ تمت إضافة ${managedSsidRules.length} جهاز! تقدر دابا تضيف أجهزة أخرى أو تضغط على تفعيل القائمة البيضاء.`}
                  </span>
                  <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                    {wifiClients.length > 0 && (
                      <button
                        type="button"
                        onClick={handleAddAllWifiToWhitelist}
                        className="bg-[#14121F] text-[#D7F25C] text-[11px] font-[800] px-3 py-1.5 rounded-[999px] cursor-pointer"
                      >
                        ➕ أضف المتصلين الآن ({wifiClients.length})
                      </button>
                    )}
                    {managedSsidRules.length > 0 && activeManagedSsid.aclPolicy !== "Allow" && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingWhitelistSsidId(null);
                          sendCommand(
                            "set_wlan_acl_policy",
                            activeManagedSsid.instId,
                            activeManagedSsid.essid || activeManagedSsid.alias,
                            activeManagedSsid.instId,
                            { interface: activeManagedSsid.instId, aclPolicy: "Allow" }
                          );
                        }}
                        className="bg-[#22C55E] hover:bg-[#19a84d] text-white text-[11px] font-[900] px-3.5 py-1.5 rounded-[999px] cursor-pointer shadow-xs"
                      >
                        ✅ تفعيل القائمة البيضاء الآن
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Add device manually or pick from connected/known */}
                <div className="bg-white p-3.5 rounded-[16px] border border-[#EEF0F5] flex flex-col gap-3">
                  <h4 className="text-[13px] font-[900] text-[#14121F]">
                    {activeManagedSsid.aclPolicy === "Allow"
                      ? "➕ سماح لجهاز جديد (إضافة للقائمة البيضاء)"
                      : "➕ إضافة MAC للقائمة"}
                  </h4>

                  <form onSubmit={handleAddManualAcl} className="flex flex-col gap-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="الاسم (مثال: iPhone_Me)"
                        className="h-9 px-3 rounded-[10px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[700] outline-none focus:border-[#5B3DF5]"
                      />
                      <input
                        type="text"
                        value={manualMac}
                        onChange={(e) => setManualMac(e.target.value)}
                        placeholder="MAC: AA:BB:CC:DD:EE:FF"
                        className="h-9 px-3 rounded-[10px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[700] ltr-num outline-none focus:border-[#5B3DF5]"
                      />
                    </div>
                    {macError && (
                      <span className="text-[11px] font-[700] text-[#FF7A45]">{macError}</span>
                    )}
                    <button
                      type="submit"
                      className={`h-9 rounded-[10px] text-[12px] font-[800] text-white cursor-pointer transition-colors ${
                        activeManagedSsid.aclPolicy === "Allow"
                          ? "bg-[#22C55E] hover:bg-[#19a84d]"
                          : "bg-[#5B3DF5] hover:bg-[#492ed4]"
                      }`}
                    >
                      {activeManagedSsid.aclPolicy === "Allow"
                        ? "إضافة إلى القائمة البيضاء ✓"
                        : "إضافة إلى القائمة"}
                    </button>
                  </form>

                  {knownPoolForAdd.length > 0 && (
                    <div className="pt-2 border-t border-[#EEF0F5]">
                      <span className="text-[11px] font-[800] text-[#6B6880] block mb-1.5">
                        أو اختر مباشرة من الأجهزة المكتشفة:
                      </span>
                      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                        {knownPoolForAdd.slice(0, 14).map((item) => (
                          <button
                            key={item.mac}
                            type="button"
                            onClick={() =>
                              sendCommand("wifi_acl_block", item.mac, item.name, undefined, {
                                interface: activeManagedSsid.instId,
                                preservePolicy: true,
                              })
                            }
                            title={`${item.mac} · ${item.sub}`}
                            className="bg-[#F6F6FA] hover:bg-[#EFEBFF] hover:text-[#5B3DF5] text-[#14121F] text-[11px] font-[800] px-2.5 py-1 rounded-[999px] border border-[#E2E0EE] transition-colors cursor-pointer"
                          >
                            + {item.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Current rules on THIS SSID */}
                <div className="bg-white p-3.5 rounded-[16px] border border-[#EEF0F5] flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[13px] font-[900] text-[#14121F]">
                      الأجهزة المسجلة في {activeManagedSsid.essid || activeManagedSsid.alias}
                    </h4>
                    <span className="text-[11px] font-[800] text-[#6B6880] ltr-num">
                      {managedSsidRules.length} جهاز
                    </span>
                  </div>

                  {managedSsidRules.length === 0 ? (
                    <div className="py-6 text-center text-[12px] font-[700] text-[#6B6880] bg-[#F6F6FA] rounded-[12px]">
                      لا يوجد أي جهاز مسجل في قائمة هذا الويفي بعد.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EEF0F5] max-h-56 overflow-y-auto">
                      {managedSsidRules.map((r) => {
                        const isAllow = activeManagedSsid.aclPolicy === "Allow";
                        const isRowBusy = busyMac === r.mac;
                        return (
                          <div
                            key={`${r.instId}-${r.mac}-${r.interface}`}
                            className="py-2 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12.5px] font-[800] text-[#14121F]">
                                  {r.name || "Device"}
                                </span>
                                <span
                                  className={`text-[10px] font-[900] px-2 py-0.5 rounded-[999px] ${
                                    isAllow
                                      ? "bg-[#E5F8D0] text-[#2F6B0F]"
                                      : "bg-[#FFF1EA] text-[#FF7A45]"
                                  }`}
                                >
                                  {isAllow ? "مسموح ✓" : "محظور 🚫"}
                                </span>
                              </div>
                              <span className="text-[11px] font-[600] text-[#6B6880] ltr-num">
                                {r.mac}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() =>
                                sendCommand("wifi_acl_unblock", r.mac, r.name, r.instId, {
                                  interface: activeManagedSsid.instId,
                                })
                              }
                              className="bg-[#14121F] hover:bg-[#2A2740] text-white text-[11px] font-[800] px-3 py-1 rounded-[999px] cursor-pointer"
                            >
                              {isRowBusy ? "..." : "حذف"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 1.7 Radio Control (TX Power & Channel) + Wi-Fi Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Radio Control Card */}
        <div className="bento-card bg-white text-[#14121F] flex flex-col gap-3">
          <div>
            <h2 className="text-[18px] font-[900]">إعدادات الراديو وقوة الإشارة (TX Power & Channel)</h2>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              تخفيض قوة الإشارة لتقليص مدى الويفي أو تغيير القناة لتفادي التشويش
            </p>
          </div>
          {wlanRadios.length === 0 ? (
            <div className="py-6 text-center text-[12px] font-[700] text-[#6B6880] bg-[#F6F6FA] rounded-[14px]">
              في انتظار بيانات الراديو من هاتف المراقبة...
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {wlanRadios.map((rad) => {
                const is5G = (rad.band || "").includes("5G");
                const cleanPower = String(rad.txPower || "100").replace("%", "");
                const channels = is5G
                  ? ["36", "40", "44", "48", "52", "56", "60", "64", "100", "149", "153", "157", "161"]
                  : ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"];
                return (
                  <div
                    key={rad.instId}
                    className="p-3.5 rounded-[16px] bg-[#F6F6FA] border border-[#EEF0F5] flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-[900] px-2.5 py-0.5 rounded-[999px] ${
                            is5G ? "bg-[#5B3DF5] text-white" : "bg-[#14121F] text-white"
                          }`}
                        >
                          {rad.band || rad.instId}
                        </span>
                        <span className="text-[11.5px] font-[700] text-[#6B6880] ltr-num">
                          {rad.autoChannel ? "Auto" : `Ch ${rad.channel}`} · {cleanPower}% · {rad.bandWidth || "Auto"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          sendCommand("set_radio_config", rad.instId, rad.band || rad.instId, rad.instId, {
                            radioStatus: !rad.radioStatus,
                          })
                        }
                        className={`text-[11px] font-[800] px-3 py-1 rounded-[999px] cursor-pointer ${
                          rad.radioStatus
                            ? "bg-[#E5F8D0] text-[#2F6B0F]"
                            : "bg-[#14121F] text-white"
                        }`}
                      >
                        {rad.radioStatus ? "الراديو شغال ✓" : "الراديو مطفي"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {/* TX Power Pills */}
                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px] font-[800] text-[#6B6880]">قوة البث (TX Power):</span>
                        <div className="flex items-center gap-1 flex-wrap">
                          {["20", "40", "60", "80", "100"].map((pwr) => (
                            <button
                              key={pwr}
                              type="button"
                              onClick={() =>
                                sendCommand("set_radio_config", rad.instId, rad.band || rad.instId, rad.instId, {
                                  txPower: `${pwr}%`,
                                })
                              }
                              className={`px-2 py-1 rounded-[8px] text-[10.5px] font-[900] ltr-num cursor-pointer ${
                                cleanPower === pwr
                                  ? "bg-[#5B3DF5] text-white"
                                  : "bg-white text-[#14121F] border border-[#E2E0EE]"
                              }`}
                            >
                              {pwr}%
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Channel Selector */}
                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px] font-[800] text-[#6B6880]">القناة (Channel):</span>
                        <select
                          value={rad.autoChannel ? "auto" : String(rad.channel || "1")}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === "auto") {
                              sendCommand("set_radio_config", rad.instId, rad.band || rad.instId, rad.instId, {
                                autoChannel: true,
                              });
                            } else {
                              sendCommand("set_radio_config", rad.instId, rad.band || rad.instId, rad.instId, {
                                autoChannel: false,
                                channel: v,
                              });
                            }
                          }}
                          className="h-8 px-2.5 rounded-[10px] bg-white border border-[#E2E0EE] text-[11.5px] font-[800] ltr-num outline-none"
                        >
                          <option value="auto">تلقائي (Auto)</option>
                          {channels.map((ch) => (
                            <option key={ch} value={ch}>
                              Channel {ch}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Wi-Fi Schedule Card */}
        <div className="bento-card bg-white text-[#14121F] flex flex-col gap-3">
          <div>
            <h2 className="text-[18px] font-[900]">جدولة الويفي التلقائية (Wi-Fi Schedule)</h2>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              برمجة أي شبكة ويفي (الضيوف أو الدراري) باش تطفى وتشعل بوحدها يومياً
            </p>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const targetSsid = wlanSsids.find((s) => s.instId === schedSsidId);
              await sendCommand("save_wifi_schedule", schedSsidId, targetSsid?.essid || schedSsidId, undefined, {
                schedule: {
                  ssidId: schedSsidId,
                  ssidName: targetSsid?.essid || targetSsid?.alias || schedSsidId,
                  start: schedStart,
                  end: schedEnd,
                  mode: schedMode,
                  enabled: true,
                },
              });
            }}
            className="p-3 rounded-[16px] bg-[#F6F6FA] border border-[#EEF0F5] flex flex-col gap-2"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={schedSsidId}
                onChange={(e) => setSchedSsidId(e.target.value)}
                className="h-8 px-2.5 rounded-[10px] bg-white border border-[#E2E0EE] text-[11.5px] font-[800] outline-none"
              >
                {(wlanSsids.length > 0
                  ? wlanSsids
                  : [{ instId: "DEV.WIFI.AP1", essid: "Wi-Fi 1", alias: "SSID1" }]
                ).map((s) => (
                  <option key={s.instId} value={s.instId}>
                    {s.essid || s.alias} ({s.instId})
                  </option>
                ))}
              </select>
              <select
                value={schedMode}
                onChange={(e) =>
                  setSchedMode(e.target.value === "on_during_window" ? "on_during_window" : "off_during_window")
                }
                className="h-8 px-2.5 rounded-[10px] bg-white border border-[#E2E0EE] text-[11.5px] font-[800] outline-none"
              >
                <option value="off_during_window">إطفاء الشبكة في هاد الوقت</option>
                <option value="on_during_window">تشغيل الشبكة فقط في هاد الوقت</option>
              </select>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-[800] text-[#6B6880]">من:</span>
              <input
                type="time"
                value={schedStart}
                onChange={(e) => setSchedStart(e.target.value)}
                className="h-8 px-2 rounded-[10px] bg-white border border-[#E2E0EE] text-[11.5px] font-[800] ltr-num"
              />
              <span className="text-[11px] font-[800] text-[#6B6880]">إلى:</span>
              <input
                type="time"
                value={schedEnd}
                onChange={(e) => setSchedEnd(e.target.value)}
                className="h-8 px-2 rounded-[10px] bg-white border border-[#E2E0EE] text-[11.5px] font-[800] ltr-num"
              />
              <button
                type="submit"
                className="mr-auto h-8 px-4 rounded-[999px] bg-[#5B3DF5] hover:bg-[#492ed4] text-white text-[11.5px] font-[800] cursor-pointer"
              >
                + إضافة جدولة
              </button>
            </div>
          </form>

          {wifiSchedules.length === 0 ? (
            <div className="py-5 text-center text-[12px] font-[700] text-[#6B6880] bg-[#F6F6FA] rounded-[14px]">
              ما كاينا حتى جدولة مفعلة حالياً
            </div>
          ) : (
            <div className="divide-y divide-[#EEF0F5] max-h-56 overflow-y-auto">
              {wifiSchedules.map((ws) => (
                <div key={ws.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12.5px] font-[900]">{ws.ssidName || ws.ssidId}</span>
                      <span
                        className={`text-[10px] font-[900] px-2 py-0.5 rounded-[999px] ${
                          ws.mode === "off_during_window"
                            ? "bg-[#FFF1EA] text-[#FF7A45]"
                            : "bg-[#E5F8D0] text-[#2F6B0F]"
                        }`}
                      >
                        {ws.mode === "off_during_window" ? "إطفاء" : "تشغيل"}
                      </span>
                    </div>
                    <span className="text-[11px] font-[700] text-[#6B6880] ltr-num">
                      {ws.start} → {ws.end}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        sendCommand("save_wifi_schedule", ws.ssidId, ws.ssidName || ws.ssidId, undefined, {
                          schedule: { ...ws, enabled: !ws.enabled },
                        })
                      }
                      className={`text-[10.5px] font-[800] px-2.5 py-1 rounded-[999px] cursor-pointer ${
                        ws.enabled ? "bg-[#E5F8D0] text-[#2F6B0F]" : "bg-[#F6F6FA] text-[#6B6880]"
                      }`}
                    >
                      {ws.enabled ? "مفعل" : "موقوف"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendCommand("delete_wifi_schedule", ws.ssidId, ws.ssidName || ws.ssidId, undefined, {
                          scheduleId: ws.id,
                        })
                      }
                      className="text-[10.5px] font-[800] px-2.5 py-1 rounded-[999px] bg-[#14121F] text-white cursor-pointer"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 2. Wifi Clients Table */}
      <div className="bento-card bg-white text-[#14121F] overflow-x-auto">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-[20px] font-[900]">لائحة عملاء الويفي</h2>
            <p className="text-[13px] font-[600] text-[#6B6880] mt-0.5">
              قياس قوة الإشارة (RSSI)، معدلات البث وسرعة الاتصال
            </p>
          </div>
          <span className="bg-[#F6F6FA] text-[#14121F] text-[12px] font-[800] px-3.5 py-1.5 rounded-[999px]">
            {totalWifi} جهاز
          </span>
        </div>

        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-[#EEF0F5] text-[12px] font-[800] text-[#6B6880]">
              <th className="py-3 px-3">الجهاز</th>
              <th className="py-3 px-3">العنوان (IP & MAC)</th>
              <th className="py-3 px-3">التردد</th>
              <th className="py-3 px-3">قوة الإشارة (RSSI)</th>
              <th className="py-3 px-3">السرعة (TX / RX)</th>
              <th className="py-3 px-3">مدة الاتصال</th>
              <th className="py-3 px-3 text-left">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EEF0F5]">
            {wifiClients.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-[#6B6880] font-[700]">
                  لا توجد أجهزة متصلة بالويفي حالياً.
                </td>
              </tr>
            ) : (
              wifiClients.map((client) => {
                const isBusy = busyMac === client.mac;
                const rssiNum = client.rssi ? parseInt(client.rssi, 10) : -60;
                const isSignalGood = rssiNum >= -65;
                const clientIface = client.port || "DEV.WIFI.AP1";
                const clientSsid = ssidById.get(clientIface);
                const isAllowMode = clientSsid?.aclPolicy === "Allow";
                const aclInst = aclByMacAndIface.get(`${client.mac.toUpperCase()}|${clientIface}`);

                return (
                  <tr key={client.mac} className="hover:bg-[#F6F6FA] transition-colors">
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#22C55E] animate-live-dot flex-shrink-0" />
                        <span
                          className="w-8 h-8 rounded-[12px] bg-[#F6F6FA] flex items-center justify-center text-[17px] flex-shrink-0 border border-[#EEF0F5]"
                          title={client.catName || "هاتف ذكي"}
                        >
                          {client.catIcon || "📱"}
                        </span>
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-[800] text-[14px] text-[#14121F]">
                              {client.hostname || "جهاز ويفي"}
                            </span>
                            {client.catName && (
                              <span className="bg-[#F0EFF8] text-[#5B3DF5] text-[10px] font-[800] px-2 py-0.5 rounded-[999px]">
                                {client.catName}
                              </span>
                            )}
                            <span className="bg-[#E5F8D0] text-[#2F6B0F] text-[10px] font-[800] px-2 py-0.5 rounded-[999px]">
                              ويفي ZTE مباشر
                            </span>
                            {client.blocked && (
                              <span className="bg-[#14121F] text-[#D7F25C] text-[10px] font-[900] px-2 py-0.5 rounded-[999px]">
                                محظور
                              </span>
                            )}
                            {client.identity?.likelySameAsName && (
                              <span
                                className="bg-[#D7F25C] text-[#14121F] text-[10px] font-[900] px-2 py-0.5 rounded-[999px]"
                                title={client.identity.matchReason}
                              >
                                نفس الجهاز؟ ← {client.identity.likelySameAsName} (
                                {client.identity.matchConfidence}%)
                              </span>
                            )}
                            {client.identity?.sameNameConflict && (
                              <span className="bg-[#FFF1EA] text-[#FF7A45] text-[10px] font-[800] px-2 py-0.5 rounded-[999px]">
                                اسم متشابه
                              </span>
                            )}
                          </div>
                          <span className="text-[12px] font-[600] text-[#6B6880] block">
                            {client.vendor || "هاتف / حاسوب لاسلكي"}
                          </span>
                          {client.identity?.dnaTag && (
                            <span className="text-[10px] font-[700] text-[#5B3DF5] ltr-num block mt-0.5">
                              DNA: {client.identity.dnaTag}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex flex-col">
                        <span className="text-[13px] font-[700] text-[#14121F] ltr-num">
                          {client.ip}
                        </span>
                        <span className="text-[11px] font-[600] text-[#6B6880] ltr-num">
                          {client.mac}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex flex-col gap-1 items-start">
                        <span className="bg-[#F6F6FA] text-[#14121F] text-[11px] font-[800] px-2.5 py-1 rounded-[999px] ltr-num">
                          {client.ssidName || client.port || "Wi-Fi"}
                        </span>
                        {(client.band || client.mode) && (
                          <span className="text-[10px] font-[700] text-[#6B6880] ltr-num">
                            {[client.band, client.mode, client.mcs ? `MCS${client.mcs}` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[11px] font-[800] px-2.5 py-1 rounded-[999px] ltr-num ${
                            isSignalGood
                              ? "bg-[#E5F8D0] text-[#2F6B0F]"
                              : "bg-[#FFF1EA] text-[#FF7A45]"
                          }`}
                        >
                          {client.rssi ? `${client.rssi} dBm` : "--"}
                        </span>
                        {client.snr && (
                          <span className="text-[10px] font-[700] text-[#6B6880] ltr-num">
                            SNR {client.snr}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      <span className="text-[12px] font-[700] text-[#14121F] ltr-num">
                        {formatRate(client.txRate)} / {formatRate(client.rxRate)}
                      </span>
                    </td>

                    <td className="py-3.5 px-3">
                      <span className="text-[12px] font-[600] text-[#6B6880] ltr-num">
                        {client.linkTime ? `${client.linkTime}s` : "متصل الآن"}
                      </span>
                    </td>

                    <td className="py-3.5 px-3 text-left">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectItem(client as unknown as Record<string, unknown>)}
                          className="bg-[#F6F6FA] hover:bg-[#EEF0F5] text-[#14121F] text-[11px] font-[800] px-3 py-1.5 rounded-[999px] transition-colors"
                        >
                          فحص
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            aclInst
                              ? sendCommand("wifi_acl_unblock", client.mac, client.hostname, aclInst, {
                                  interface: clientIface,
                                })
                              : sendCommand("wifi_acl_block", client.mac, client.hostname, undefined, {
                                  interface: clientIface,
                                })
                          }
                          className={`text-[11px] font-[800] px-2.5 py-1.5 rounded-[999px] transition-colors ${
                            aclInst
                              ? isAllowMode
                                ? "bg-[#22C55E] text-white"
                                : "bg-[#5B3DF5] text-white"
                              : isAllowMode
                              ? "bg-[#E5F8D0] text-[#2F6B0F] hover:bg-[#d5f3b6]"
                              : "bg-[#F0EFF8] text-[#5B3DF5] hover:bg-[#e4e1f6]"
                          }`}
                          title={
                            isAllowMode
                              ? "إضافة أو إزالة من القائمة البيضاء لهذا الويفي"
                              : "حظر على مستوى Wi-Fi L2 ACL مباشرة"
                          }
                        >
                          {aclInst
                            ? isAllowMode
                              ? "في البيضاء ✓"
                              : "فك ACL"
                            : isAllowMode
                            ? "+ بيضاء"
                            : "طرد L2"}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            sendCommand(
                              client.blocked ? "unblock" : "block",
                              client.mac,
                              client.hostname,
                              client.blockInstId
                            )
                          }
                          className={`text-[11px] font-[800] px-3 py-1.5 rounded-[999px] transition-colors ${
                            client.blocked
                              ? "bg-[#14121F] text-white hover:bg-[#2A2740]"
                              : "bg-[#FF7A45] text-white hover:bg-[#e66835]"
                          }`}
                        >
                          {isBusy ? "..." : client.blocked ? "تشغيل" : "إيقاف"}
                        </button>
                        {(() => {
                          const tracked = bannedIdentities.find(
                            (b) =>
                              b.sourceMac.toUpperCase() === client.mac.toUpperCase() ||
                              b.bannedMacs.some((m) => m.toUpperCase() === client.mac.toUpperCase())
                          );
                          return (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                tracked
                                  ? sendCommand("unban_identity", tracked.sourceMac, tracked.name, tracked.id)
                                  : sendCommand("auto_track_ban", client.mac, client.hostname, undefined, {
                                      interface: clientIface,
                                    })
                              }
                              className={`text-[11px] font-[800] px-2.5 py-1.5 rounded-[999px] transition-colors ${
                                tracked
                                  ? "bg-[#14121F] text-[#D7F25C]"
                                  : "bg-[#D7F25C] text-[#14121F] hover:bg-[#cbe849]"
                              }`}
                              title="طرد نهائي + تتبع تلقائي لإعادة حظر أي MAC جديد"
                            >
                              {isBusy ? "..." : tracked ? "متعقَّب ⚡" : "حظر تلقائي ⚡"}
                            </button>
                          );
                        })()}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 4. Blocked Wi-Fi L2 ACL & Auto-Reblock Management */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bento-card bg-white text-[#14121F]">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[17px] font-[800]">قائمة المطرودين من الويفي (Blacklist / إيقاف)</h3>
              <p className="text-[12px] font-[600] text-[#6B6880]">
                الأجهزة المحظورة حالياً في الراوتر (القوائم البيضاء تدار من كل شبكة أعلاه)
              </p>
            </div>
            <span className="bg-[#F0EFF8] text-[#5B3DF5] text-[12px] font-[900] px-3 py-1 rounded-[999px] ltr-num">
              {banAclRules.length + blockedRules.length} محظور
            </span>
          </div>

          {banAclRules.length === 0 && blockedRules.length === 0 ? (
            <div className="py-6 text-center text-[#6B6880] text-[13px] font-[700] bg-[#F6F6FA] rounded-[18px]">
              لا يوجد أي جهاز مطرود أو محظور حالياً في الراوتر.
            </div>
          ) : (
            <div className="divide-y divide-[#EEF0F5]">
              {banAclRules.map((r) => {
                const isRowBusy = busyMac === r.mac;
                const ssid = ssidById.get(r.interface || "DEV.WIFI.AP1");
                return (
                  <div
                    key={`acl-${r.instId}-${r.mac}`}
                    className="py-2.5 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-[800] text-[13px]">{r.name || "Wi-Fi ACL"}</span>
                        <span className="bg-[#F0EFF8] text-[#5B3DF5] text-[10px] font-[900] px-2 py-0.5 rounded-[999px]">
                          طرد L2 ({ssid?.essid || r.interface})
                        </span>
                      </div>
                      <span className="text-[11px] font-[600] text-[#6B6880] ltr-num">
                        {r.mac} · {r.interface}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isRowBusy}
                      onClick={() =>
                        sendCommand("wifi_acl_unblock", r.mac, r.name, r.instId, {
                          interface: r.interface,
                        })
                      }
                      className="bg-[#14121F] hover:bg-[#2A2740] disabled:opacity-50 text-white text-[11px] font-[800] px-3.5 py-1.5 rounded-[999px]"
                    >
                      {isRowBusy ? "..." : "فك الطرد"}
                    </button>
                  </div>
                );
              })}
              {blockedRules.map((r) => {
                const isRowBusy = busyMac === r.mac;
                return (
                  <div
                    key={`fw-${r.instId}-${r.mac}`}
                    className="py-2.5 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-[800] text-[13px]">{r.name || "Firewall"}</span>
                        <span className="bg-[#FFF1EA] text-[#FF7A45] text-[10px] font-[900] px-2 py-0.5 rounded-[999px]">
                          إيقاف MAC
                        </span>
                      </div>
                      <span className="text-[11px] font-[600] text-[#6B6880] ltr-num">
                        {r.mac}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isRowBusy}
                      onClick={() => sendCommand("unblock", r.mac, r.name, r.instId)}
                      className="bg-[#14121F] hover:bg-[#2A2740] disabled:opacity-50 text-white text-[11px] font-[800] px-3.5 py-1.5 rounded-[999px]"
                    >
                      {isRowBusy ? "..." : "إلغاء الإيقاف"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bento-card bg-white text-[#14121F]">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[17px] font-[800]">التعقب الذكي (Auto-Reblock)</h3>
              <p className="text-[12px] font-[600] text-[#6B6880]">
                يتتبع الأجهزة المحظورة ويعيد حظر الـ MAC الجديد في نفس القاعدة تلقائياً
              </p>
            </div>
            <span className="bg-[#14121F] text-[#D7F25C] text-[12px] font-[900] px-3 py-1 rounded-[999px] ltr-num">
              {bannedIdentities.length} متعقَّب
            </span>
          </div>

          {bannedIdentities.length === 0 ? (
            <div className="py-6 text-center text-[#6B6880] text-[13px] font-[700] bg-[#F6F6FA] rounded-[18px]">
              لا توجد أجهزة متعقبة حالياً. أي جهاز تمنعه بـ «طرد L2» أو «إيقاف» يُحفظ هنا.
            </div>
          ) : (
            <div className="divide-y divide-[#EEF0F5]">
              {bannedIdentities.map((b) => {
                const isRowBusy = busyMac === b.sourceMac;
                return (
                  <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-[800] text-[13px]">{b.name}</span>
                        <span
                          className={`text-[10px] font-[900] px-2 py-0.5 rounded-[999px] ${
                            b.autoProtected
                              ? "bg-[#E5F8D0] text-[#2F6B0F]"
                              : "bg-[#FFF1EA] text-[#FF7A45]"
                          }`}
                        >
                          {b.autoProtected ? "حظر تلقائي مفعّل" : "اسم عام"}
                        </span>
                      </div>
                      <span className="text-[11px] font-[600] text-[#6B6880] ltr-num block mt-0.5">
                        MACs: {b.bannedMacs.join(", ")}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isRowBusy}
                      onClick={() => sendCommand("unban_identity", b.sourceMac, b.name, b.id)}
                      className="bg-[#14121F] hover:bg-[#2A2740] disabled:opacity-50 text-white text-[11px] font-[800] px-3.5 py-1.5 rounded-[999px] flex-shrink-0"
                    >
                      {isRowBusy ? "..." : "حذف نهائي"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
