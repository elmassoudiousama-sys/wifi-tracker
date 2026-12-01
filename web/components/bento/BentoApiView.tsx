"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useDashboard } from "@/features/dashboard/DashboardContext";

interface ApiSubscriber {
  mac: string;
  ip: string;
  name: string;
  vendor: string;
  category: string;
  isSubRouter: boolean;
  isRegistered: boolean;
  connectionType: "cable" | "wifi";
  interface: string;
  ssidInstId: string | null;
  isOnline: boolean;
  isBlocked: boolean;
  paymentStatus: "paid" | "late";
  blockMethods: string[];
  supportedCutMethods: string[];
  dhcpPinned: boolean;
  quickUrls: {
    cut: string;
    restore: string;
    status: string;
  };
}

type CutMethodOption =
  | "auto"
  | "firewall"
  | "wifi_acl"
  | "identity"
  | "ssid"
  | "dns_block"
  | "schedule"
  | "full";

const CUT_METHOD_LABELS: Record<CutMethodOption, string> = {
  auto: "تلقائي ذكي (Firewall + Wi-Fi + DNA)",
  firewall: "جدار حماية ZTE (أفضل للروترات بالكابل)",
  wifi_acl: "حظر الواي فاي المباشر (L2 ACL)",
  identity: "حظر دائم بالبصمة (ضد تغيير MAC)",
  ssid: "إطفاء SSID مخصص",
  dns_block: "حظر DNS كامل (AdGuard)",
  schedule: "قطع تلقائي مجدول (23:00-07:00)",
  full: "قطع شامل بجميع الطبقات",
};

export function BentoApiView() {
  const { password, showToast } = useDashboard();
  const [apiKey, setApiKey] = useState<string>("");
  const [showKey, setShowKey] = useState(false);
  const [subscribers, setSubscribers] = useState<ApiSubscriber[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "routers" | "late" | "cut">("all");
  const [selectedMethod, setSelectedMethod] = useState<CutMethodOption>("auto");
  const [targetSsidId, setTargetSsidId] = useState<string>("DEV.WIFI.AP2");
  const [ssids, setSsids] = useState<Array<{ instId: string; essid: string; band: string; enable: boolean }>>([]);
  const [testResult, setTestResult] = useState<string>("");

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://wifitrackere.vercel.app";

  const loadApiData = useCallback(async () => {
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (password) headers["x-admin-password"] = password;
      const [docsRes, subsRes] = await Promise.all([
        fetch("/api/v1", { headers, cache: "no-store" }),
        fetch("/api/v1/subscribers", { headers, cache: "no-store" }),
      ]);
      if (docsRes.ok) {
        const docs = await docsRes.json();
        if (docs?.authentication?.masterApiKey) {
          setApiKey(docs.authentication.masterApiKey);
        }
        if (Array.isArray(docs?.ssids)) {
          setSsids(docs.ssids);
        }
      }
      if (subsRes.ok) {
        const subsData = await subsRes.json();
        setSubscribers(subsData?.subscribers || []);
        if (Array.isArray(subsData?.ssids) && subsData.ssids.length > 0) {
          setSsids(subsData.ssids);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [password]);

  useEffect(() => {
    loadApiData();
  }, [loadApiData]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`تم نسخ ${label} ✓`);
    } catch {
      showToast("تعذر النسخ التلقائي — انسخ النص يدوياً");
    }
  };

  const buildCutUrl = (mac: string) => {
    const keyPart = apiKey || "YOUR_API_KEY";
    const extraSsid =
      selectedMethod === "ssid" ? `&ssidInstId=${encodeURIComponent(targetSsidId)}` : "";
    const extraSched = selectedMethod === "schedule" ? "&start=23:00&end=07:00" : "";
    return `${origin}/api/v1/access/cut?mac=${encodeURIComponent(mac)}&method=${selectedMethod}${extraSsid}${extraSched}&api_key=${encodeURIComponent(keyPart)}&reason=Unpaid`;
  };

  const buildRestoreUrl = (mac: string) => {
    const keyPart = apiKey || "YOUR_API_KEY";
    const extraSsid =
      selectedMethod === "ssid" ? `&ssidInstId=${encodeURIComponent(targetSsidId)}` : "";
    return `${origin}/api/v1/access/restore?mac=${encodeURIComponent(mac)}${extraSsid}&api_key=${encodeURIComponent(keyPart)}&reason=Paid`;
  };

  const testEndpoint = async (url: string) => {
    setTestResult("جاري اختبار الطلب...");
    try {
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      setTestResult(JSON.stringify(data, null, 2));
    } catch (err: unknown) {
      setTestResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const filteredSubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subscribers.filter((s) => {
      if (filterMode === "routers" && !s.isSubRouter) return false;
      if (filterMode === "late" && s.paymentStatus !== "late") return false;
      if (filterMode === "cut" && !s.isBlocked) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.mac.toLowerCase().includes(q) ||
        s.ip.toLowerCase().includes(q) ||
        s.vendor.toLowerCase().includes(q)
      );
    });
  }, [subscribers, search, filterMode]);

  const routerCount = useMemo(
    () => subscribers.filter((s) => s.isSubRouter).length,
    [subscribers]
  );

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Master API Key & Quick Integration Card */}
      <div className="bento-card bg-[#14121F] text-white flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="bg-[#D7F25C] text-[#14121F] text-[11px] font-[900] px-3 py-0.5 rounded-[999px]">
                API v1 جاهز
              </span>
              <h2 className="text-[20px] font-[900]">
                نظام الـ API لربط الفوترة والأتمتة الخارجية
              </h2>
            </div>
            <p className="text-[12.5px] font-[600] text-white/75 mt-1">
              اعطِ هاد الـ API Key لأي أداة خارجية (برنامج الفوترة، بوت تيليجرام، n8n، Make) باش تقطع وترجع الإنترنت أوتوماتيكياً على أي مشترك أو روتر فرعي.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => testEndpoint(`${origin}/api/v1?api_key=${encodeURIComponent(apiKey)}`)}
              className="bg-[#5B3DF5] hover:bg-[#492ed4] text-white text-[12px] font-[800] px-4 py-2 rounded-[999px] cursor-pointer"
            >
              فحص وثائق API
            </button>
            <button
              type="button"
              onClick={loadApiData}
              className="bg-white/15 hover:bg-white/25 text-white text-[12px] font-[800] px-4 py-2 rounded-[999px] cursor-pointer"
            >
              تحديث ↻
            </button>
          </div>
        </div>

        {/* API Key Box */}
        <div className="p-3.5 rounded-[18px] bg-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] font-[800] text-[#D7F25C]">
              مفتاح الـ API السري (Master API Key)
            </span>
            <code className="text-[13.5px] font-[900] ltr-num break-all text-white">
              {apiKey
                ? showKey
                  ? apiKey
                  : `${apiKey.slice(0, 12)}••••••••••••${apiKey.slice(-4)}`
                : "جاري التحميل..."}
            </code>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="bg-white/15 hover:bg-white/25 text-white text-[11.5px] font-[800] px-3.5 py-2 rounded-[999px] cursor-pointer"
            >
              {showKey ? "إخفاء" : "إظهار 👁"}
            </button>
            <button
              type="button"
              disabled={!apiKey}
              onClick={() => copyText(apiKey, "API Key")}
              className="bg-[#D7F25C] hover:bg-[#cbf03e] text-[#14121F] text-[12px] font-[900] px-4 py-2 rounded-[999px] cursor-pointer"
            >
              نسخ المفتاح 📋
            </button>
          </div>
        </div>

        {/* Endpoints Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11.5px]">
          {[
            {
              title: "1. لائحة المشتركين والروترات",
              method: "GET / POST",
              url: `${origin}/api/v1/subscribers?api_key=${apiKey || "..."}`,
            },
            {
              title: "2. قطع الإنترنت (تلقائي)",
              method: "GET / POST",
              url: `${origin}/api/v1/access/cut?mac=MAC&method=auto&api_key=${apiKey || "..."}`,
            },
            {
              title: "3. إرجاع الإنترنت بعد الأداء",
              method: "GET / POST",
              url: `${origin}/api/v1/access/restore?mac=MAC&api_key=${apiKey || "..."}`,
            },
            {
              title: "4. تحكم كامل في الروتر (SSID/DNS/IP)",
              method: "GET / POST",
              url: `${origin}/api/v1/router?api_key=${apiKey || "..."}`,
            },
          ].map((ep) => (
            <div key={ep.title} className="bg-white/5 border border-white/10 rounded-[14px] p-3 flex flex-col justify-between gap-2">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="font-[800] text-white">{ep.title}</span>
                  <span className="text-[10px] font-[900] bg-white/15 px-2 py-0.5 rounded-[999px] ltr-num">
                    {ep.method}
                  </span>
                </div>
                <p className="text-[10.5px] text-white/65 ltr-num break-all">{ep.url}</p>
              </div>
              <button
                type="button"
                onClick={() => copyText(ep.url, ep.title)}
                className="self-start text-[10.5px] font-[800] text-[#D7F25C] hover:underline cursor-pointer"
              >
                نسخ الرابط ↗
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Cut Method Configuration + Subscribers Quick Copy Table */}
      <div className="bento-card bg-white text-[#14121F] flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-[18px] font-[900]">
              روابط القطع والإرجاع الجاهزة لكل مشترك وروتر ({subscribers.length})
            </h3>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              اختر طريقة القطع المناسبة لروترات الناس ثم انسخ رابط القطع أو الإرجاع الجاهز لاستعماله في نظامك الخارجي
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedMethod}
              onChange={(e) => setSelectedMethod(e.target.value as CutMethodOption)}
              className="h-9 px-3 rounded-[999px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[800]"
            >
              {(Object.keys(CUT_METHOD_LABELS) as CutMethodOption[]).map((m) => (
                <option key={m} value={m}>
                  {CUT_METHOD_LABELS[m]}
                </option>
              ))}
            </select>

            {selectedMethod === "ssid" && (
              <select
                value={targetSsidId}
                onChange={(e) => setTargetSsidId(e.target.value)}
                className="h-9 px-3 rounded-[999px] bg-[#F6F6FA] border border-[#E2E0EE] text-[12px] font-[800] ltr-num"
              >
                {(ssids.length > 0
                  ? ssids
                  : [
                      { instId: "DEV.WIFI.AP1", essid: "SSID1", band: "2.4GHz" },
                      { instId: "DEV.WIFI.AP2", essid: "SSID2", band: "2.4GHz" },
                    ]
                ).map((s) => (
                  <option key={s.instId} value={s.instId}>
                    {s.essid} ({s.instId})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Filters + Search */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-2 border-t border-[#EEF0F5]">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: "all", label: `الكل (${subscribers.length})` },
              { id: "routers", label: `الروترات الفرعية (${routerCount})` },
              { id: "late", label: `متأخر عن الأداء (${subscribers.filter((s) => s.paymentStatus === "late").length})` },
              { id: "cut", label: `مقطوع حالياً (${subscribers.filter((s) => s.isBlocked).length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id as typeof filterMode)}
                className={`px-3 py-1.5 rounded-[999px] text-[11.5px] font-[800] cursor-pointer ${
                  filterMode === tab.id
                    ? "bg-[#14121F] text-white"
                    : "bg-[#F6F6FA] text-[#14121F] hover:bg-[#EEF0F5]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث بالاسم، IP، MAC أو نوع الروتر..."
            className="h-9 px-3.5 rounded-[999px] bg-[#F6F6FA] border border-[#EEF0F5] text-[12px] font-[700] min-w-[220px]"
          />
        </div>

        {/* Subscribers Table */}
        {loading ? (
          <div className="py-8 text-center text-[13px] font-[700] text-[#6B6880]">
            جاري تحميل قائمة المشتركين والروترات...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[#EEF0F5] text-[#6B6880] font-[800]">
                  <th className="py-2.5 px-2">المشترك / الروتر</th>
                  <th className="py-2.5 px-2">الاتصال والمنفذ</th>
                  <th className="py-2.5 px-2">IP & MAC</th>
                  <th className="py-2.5 px-2">الحالة والأداء</th>
                  <th className="py-2.5 px-2">روابط الـ API الجاهزة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F5]">
                {filteredSubs.map((s) => (
                  <tr key={s.mac} className="hover:bg-[#F6F6FA]">
                    <td className="py-2.5 px-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-[900] text-[13px] text-[#14121F]">{s.name}</span>
                        {s.isSubRouter && (
                          <span className="bg-[#F0EFF8] text-[#5B3DF5] text-[10px] font-[900] px-2 py-0.5 rounded-[999px]">
                            روتر فرعي
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-[600] text-[#6B6880] block">{s.vendor}</span>
                    </td>
                    <td className="py-2.5 px-2 ltr-num">
                      <span className="bg-[#F6F6FA] text-[#14121F] text-[11px] font-[800] px-2.5 py-0.5 rounded-[999px]">
                        {s.connectionType === "wifi" ? "📶 " : "🔌 "}
                        {s.interface}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 ltr-num">
                      <div className="font-[800] text-[#14121F]">{s.ip}</div>
                      <div className="text-[10.5px] text-[#6B6880]">{s.mac}</div>
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10.5px] font-[900] px-2.5 py-0.5 rounded-[999px] ${
                            s.isBlocked
                              ? "bg-[#FFF1EA] text-[#FF7A45]"
                              : s.isOnline
                              ? "bg-[#E5F8D0] text-[#2F6B0F]"
                              : "bg-[#F6F6FA] text-[#6B6880]"
                          }`}
                        >
                          {s.isBlocked ? "مقطوع 🚫" : s.isOnline ? "متصل ●" : "منقطع"}
                        </span>
                        <span
                          className={`text-[10px] font-[800] px-2 py-0.5 rounded-[999px] ${
                            s.paymentStatus === "late"
                              ? "bg-[#FEF2F2] text-[#DC2626]"
                              : "bg-[#F6F6FA] text-[#6B6880]"
                          }`}
                        >
                          {s.paymentStatus === "late" ? "غير مؤدى" : "مؤدى ✓"}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => copyText(buildCutUrl(s.mac), `رابط قطع ${s.name}`)}
                          className="bg-[#FF7A45] hover:bg-[#e66835] text-white text-[10.5px] font-[800] px-2.5 py-1 rounded-[999px] cursor-pointer"
                        >
                          نسخ رابط القطع ✂️
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(buildRestoreUrl(s.mac), `رابط إرجاع ${s.name}`)}
                          className="bg-[#14121F] hover:bg-[#2A2740] text-white text-[10.5px] font-[800] px-2.5 py-1 rounded-[999px] cursor-pointer"
                        >
                          نسخ الإرجاع ✓
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            testEndpoint(
                              `${origin}/api/v1/access/status?mac=${encodeURIComponent(s.mac)}&api_key=${encodeURIComponent(apiKey)}`
                            )
                          }
                          className="bg-[#F6F6FA] hover:bg-[#EEF0F5] text-[#14121F] text-[10.5px] font-[800] px-2.5 py-1 rounded-[999px] cursor-pointer"
                        >
                          فحص الحالة
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Live API Response Inspector */}
      {testResult && (
        <div className="bento-card bg-[#14121F] text-[#D7F25C] flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-[900]">نتيجة اختبار الـ API المباشر:</span>
            <button
              type="button"
              onClick={() => setTestResult("")}
              className="text-[11px] font-[800] bg-white/15 text-white px-3 py-1 rounded-[999px] cursor-pointer"
            >
              إغلاق ✕
            </button>
          </div>
          <pre className="text-[11.5px] ltr-num overflow-x-auto max-h-72 bg-black/30 p-3 rounded-[14px] text-white/90">
            {testResult}
          </pre>
        </div>
      )}
    </div>
  );
}
