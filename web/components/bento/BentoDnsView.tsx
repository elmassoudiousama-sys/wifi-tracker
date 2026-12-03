"use client";

import React, { useMemo, useState } from "react";
import { useDashboard } from "@/features/dashboard/DashboardContext";
import { PRIVACY_EXCLUDED_MACS, resolvePrivacyExcludedIps } from "@/lib/privacy";

export function BentoDnsView() {
  const { state, sendCommand } = useDashboard();
  const dns = state?.dnsFilter;
  const agentIp = state?.agentHealth?.localIp || "192.168.1.33";
  const dhcpDns = dns?.dhcpDns;
  const isRoutedThroughAgent = dhcpDns?.dns1 === agentIp;

  const userRules = useMemo(() => dns?.userRules || [], [dns?.userRules]);
  const privacyExcludedIps = useMemo(() => resolvePrivacyExcludedIps(state), [state]);
  const queryLog = useMemo(
    () =>
      (dns?.queryLog || []).filter(
        (item) => !privacyExcludedIps.has(String(item.client || "").trim())
      ),
    [dns?.queryLog, privacyExcludedIps]
  );

  const [ruleInput, setRuleInput] = useState("");
  const [ruleMode, setRuleMode] = useState<"block_domain" | "block_word" | "allow_domain">("block_domain");
  const [targetClientIp, setTargetClientIp] = useState<string>("");
  const [clientMode, setClientMode] = useState<"blacklist" | "whitelist" | "open">("blacklist");
  const [clientDomains, setClientDomains] = useState("");
  const [logSearch, setLogSearch] = useState("");
  const [logClientFilter, setLogClientFilter] = useState("ALL");

  const uniqueClients = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of state?.wifiClients || []) {
      const mac = String(w.mac || "").trim().toUpperCase();
      if (PRIVACY_EXCLUDED_MACS.has(mac)) continue;
      if (w.ip) map.set(w.ip, w.hostname || w.ip);
    }
    for (const d of state?.devices || []) {
      const mac = String(d.mac || "").trim().toUpperCase();
      if (PRIVACY_EXCLUDED_MACS.has(mac)) continue;
      const clientIp = d.ip || d.expectedIp;
      if (clientIp) map.set(clientIp, d.name || clientIp);
    }
    for (const q of queryLog) {
      if (q.client && !map.has(q.client)) map.set(q.client, q.clientName || q.client);
    }
    return Array.from(map.entries()).map(([ip, label]) => ({ ip, label }));
  }, [state?.wifiClients, state?.devices, queryLog]);

  const filteredLog = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return queryLog.filter((item) => {
      if (logClientFilter !== "ALL" && item.client !== logClientFilter) return false;
      if (!q) return true;
      return (
        item.domain.toLowerCase().includes(q) ||
        item.client.toLowerCase().includes(q) ||
        item.clientName.toLowerCase().includes(q)
      );
    });
  }, [queryLog, logSearch, logClientFilter]);

  const addGlobalRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = ruleInput.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!clean) return;
    let formatted = clean;
    if (ruleMode === "block_domain") formatted = `||${clean}^`;
    else if (ruleMode === "block_word") formatted = `*${clean}*`;
    else if (ruleMode === "allow_domain") formatted = `@@||${clean}^`;

    if (targetClientIp) formatted = `${formatted}$client=${targetClientIp}`;
    const next = Array.from(new Set([...userRules, formatted]));
    await sendCommand("agh_set_rules", "AGH_RULES", formatted, undefined, { rules: next });
    setRuleInput("");
  };

  const applyClientPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetClientIp) return;
    // Remove old rules scoped specifically to this client IP
    const cleaned = userRules.filter((r) => !r.includes(`$client=${targetClientIp}`));
    const items = clientDomains
      .split(/[\s,،]+/)
      .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
      .filter(Boolean);

    const added: string[] = [];
    if (clientMode === "open") {
      added.push(`@@||*^$client=${targetClientIp}`);
    } else if (clientMode === "whitelist") {
      added.push(`||*^$important,client=${targetClientIp}`);
      for (const dom of items) {
        added.push(`@@||${dom}^$client=${targetClientIp}`);
      }
    } else {
      for (const dom of items) {
        if (dom.includes(".")) added.push(`||${dom}^$client=${targetClientIp}`);
        else added.push(`*${dom}*$client=${targetClientIp}`);
      }
    }
    const next = Array.from(new Set([...cleaned, ...added]));
    await sendCommand("agh_set_rules", "AGH_RULES", targetClientIp, undefined, { rules: next });
    setClientDomains("");
  };

  const removeRule = async (ruleToRemove: string) => {
    const next = userRules.filter((r) => r !== ruleToRemove);
    await sendCommand("agh_set_rules", "AGH_RULES", "Remove Rule", undefined, { rules: next });
  };

  const quickBlockFromLog = async (domain: string, clientIp?: string) => {
    const clean = domain.replace(/\.$/, "").toLowerCase();
    if (!clean) return;
    const rule = clientIp ? `||${clean}^$client=${clientIp}` : `||${clean}^`;
    const next = Array.from(new Set([...userRules, rule]));
    await sendCommand("agh_set_rules", "AGH_RULES", clean, undefined, { rules: next });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. ZTE DHCP DNS & AdGuard Toggles */}
      <div className="bento-card bg-[#14121F] text-white flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  dns?.running ? "bg-[#22C55E] animate-live-dot" : "bg-[#EF4444]"
                }`}
              />
              <h2 className="text-[20px] font-[900]">فلترة المواقع والـ DNS (AdGuard Home)</h2>
              <span
                className={`text-[11px] font-[900] px-3 py-0.5 rounded-[999px] ${
                  isRoutedThroughAgent
                    ? "bg-[#D7F25C] text-[#14121F]"
                    : "bg-white/15 text-white"
                }`}
              >
                {isRoutedThroughAgent
                  ? `الشبكة مفلترة عبر ${agentIp} ✓`
                  : `DNS الراوتر: ${dhcpDns?.dns1 || "الافتراضي"}`}
              </span>
            </div>
            <p className="text-[12px] font-[600] text-white/70 mt-1">
              مراقبة مواقع كل هاتف، الحظر بالكلمة أو الموقع، وضع القائمة البيضاء، وحظر الإعلانات والإباحية
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() =>
                sendCommand("set_dhcp_dns", "ZTE_DNS", agentIp, undefined, {
                  dns1: agentIp,
                  dns2: "192.168.1.1",
                  dnsSource: "0",
                })
              }
              className="bg-[#D7F25C] hover:bg-[#cbf03e] text-[#14121F] text-[12px] font-[900] px-4 py-2 rounded-[999px] cursor-pointer"
            >
              تفعيل فلترة الشبكة ({agentIp})
            </button>
            <button
              type="button"
              onClick={() =>
                sendCommand("set_dhcp_dns", "ZTE_DNS", "192.168.1.1", undefined, {
                  dns1: "192.168.1.1",
                  dns2: "0.0.0.0",
                  dnsSource: "0",
                })
              }
              className="bg-white/15 hover:bg-white/25 text-white text-[12px] font-[800] px-4 py-2 rounded-[999px] cursor-pointer"
            >
              إرجاع DNS الراوتر للوضع العادي ↺
            </button>
          </div>
        </div>

        {/* Protection Toggles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            {
              key: "protectionEnabled" as const,
              label: "حماية DNS الكاملة",
              val: Boolean(dns?.protectionEnabled),
            },
            {
              key: "adblockEnabled" as const,
              label: "حظر الإعلانات (AdBlock)",
              val: Boolean(dns?.adblockEnabled),
            },
            {
              key: "parentalEnabled" as const,
              label: "حظر المواقع الإباحية",
              val: Boolean(dns?.parentalEnabled),
            },
            {
              key: "safeSearchEnabled" as const,
              label: "تقييد البحث (SafeSearch)",
              val: Boolean(dns?.safeSearchEnabled),
            },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() =>
                sendCommand("agh_set_toggles", "AGH_TOGGLES", item.label, undefined, {
                  [item.key]: !item.val,
                })
              }
              className={`p-3 rounded-[14px] text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                item.val ? "bg-[#5B3DF5] text-white" : "bg-white/10 text-white/75 hover:bg-white/15"
              }`}
            >
              <span className="text-[12px] font-[800]">{item.label}</span>
              <span
                className={`text-[10.5px] font-[900] px-2 py-0.5 rounded-[999px] ${
                  item.val ? "bg-[#D7F25C] text-[#14121F]" : "bg-black/30 text-white/70"
                }`}
              >
                {item.val ? "مفعل ✓" : "موقوف"}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 2. Global + Per-Client Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Global / Quick Rule Card */}
        <div className="bento-card bg-white text-[#14121F] flex flex-col gap-3">
          <div>
            <h3 className="text-[18px] font-[900]">الحظر والسماح الحر (كلمات ومواقع)</h3>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              اكتب أي كلمة (مثلاً: tiktok، bet) أو موقع (facebook.com) وحظره أو اسمح بيه فوراً
            </p>
          </div>

          <form onSubmit={addGlobalRule} className="p-3 rounded-[16px] bg-[#F6F6FA] border border-[#EEF0F5] flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={ruleInput}
                onChange={(e) => setRuleInput(e.target.value)}
                placeholder="مثال: tiktok.com أو كلمة bet..."
                className="h-9 px-3 rounded-[10px] bg-white border border-[#E2E0EE] text-[12px] font-[700] flex-1 min-w-[160px]"
              />
              <select
                value={ruleMode}
                onChange={(e) =>
                  setRuleMode(e.target.value as "block_domain" | "block_word" | "allow_domain")
                }
                className="h-9 px-2.5 rounded-[10px] bg-white border border-[#E2E0EE] text-[11.5px] font-[800]"
              >
                <option value="block_domain">🚫 حظر موقع كامل</option>
                <option value="block_word">🔤 حظر أي رابط فيه الكلمة</option>
                <option value="allow_domain">✅ سماح استثنائي (Whitelist)</option>
              </select>
              <button
                type="submit"
                className="h-9 px-4 rounded-[999px] bg-[#5B3DF5] hover:bg-[#492ed4] text-white text-[12px] font-[800] cursor-pointer"
              >
                + تطبيق
              </button>
            </div>
          </form>

          {/* Active Rules List */}
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-[800] text-[#6B6880]">
              القواعد النشطة ({userRules.length})
            </span>
          </div>
          {userRules.length === 0 ? (
            <div className="py-5 text-center text-[12px] font-[700] text-[#6B6880] bg-[#F6F6FA] rounded-[14px]">
              ما كاينا حتى قاعدة مخصصة حالياً
            </div>
          ) : (
            <div className="divide-y divide-[#EEF0F5] max-h-56 overflow-y-auto">
              {userRules.map((rule) => (
                <div key={rule} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[12px] font-[800] ltr-num text-[#14121F] break-all">
                    {rule}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeRule(rule)}
                    className="bg-[#14121F] text-white text-[10.5px] font-[800] px-2.5 py-1 rounded-[999px] cursor-pointer flex-shrink-0"
                  >
                    حذف
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Per-Device / Per-Router Policy Card */}
        <div className="bento-card bg-white text-[#14121F] flex flex-col gap-3">
          <div>
            <h3 className="text-[18px] font-[900]">قواعد كل هاتف أو روتر بوحدو</h3>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              تحكّم مستقل: جهاز مفتوح، جهاز ممنوع فيه مواقع معينة، أو جهاز خدام غير بـ Whitelist
            </p>
          </div>

          <form onSubmit={applyClientPolicy} className="p-3 rounded-[16px] bg-[#F6F6FA] border border-[#EEF0F5] flex flex-col gap-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={targetClientIp}
                onChange={(e) => setTargetClientIp(e.target.value)}
                className="h-9 px-2.5 rounded-[10px] bg-white border border-[#E2E0EE] text-[12px] font-[800]"
              >
                <option value="">اختر هاتف أو روتر...</option>
                {uniqueClients.map((c) => (
                  <option key={c.ip} value={c.ip}>
                    {c.label} ({c.ip})
                  </option>
                ))}
              </select>

              <select
                value={clientMode}
                onChange={(e) => setClientMode(e.target.value as "blacklist" | "whitelist" | "open")}
                className="h-9 px-2.5 rounded-[10px] bg-white border border-[#E2E0EE] text-[12px] font-[800]"
              >
                <option value="blacklist">🚫 قائمة سوداء (حظر هاد المواقع)</option>
                <option value="whitelist">✅ قائمة بيضاء (يخدمو غير هادو فقط)</option>
                <option value="open">🔓 مفتوح بالكامل لهاد الجهاز</option>
              </select>
            </div>

            {clientMode !== "open" && (
              <input
                type="text"
                value={clientDomains}
                onChange={(e) => setClientDomains(e.target.value)}
                placeholder={
                  clientMode === "whitelist"
                    ? "المواقع المسموحة فقط (مثال: whatsapp.com, google.com)..."
                    : "المواقع أو الكلمات الممنوعة (مثال: tiktok.com, youtube.com, bet)..."
                }
                className="h-9 px-3 rounded-[10px] bg-white border border-[#E2E0EE] text-[12px] font-[700]"
              />
            )}

            <button
              type="submit"
              disabled={!targetClientIp}
              className="h-9 px-4 rounded-[999px] bg-[#14121F] disabled:opacity-40 text-white text-[12px] font-[800] cursor-pointer self-end"
            >
              حفظ سياسة الجهاز ✓
            </button>
          </form>

          <div className="text-[11.5px] font-[700] text-[#6B6880] bg-[#F6F6FA] p-3 rounded-[14px]">
            ملاحظة: باش ما يتبدلش IP ديال شي روتر أو هاتف فـ القواعد، ثبّت ليه IP ثابت من تبويب <strong>البوابة</strong> (DHCP Static).
          </div>
        </div>
      </div>

      {/* 3. Live Per-Phone DNS Query Log */}
      <div className="bento-card bg-white text-[#14121F] overflow-x-auto flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-[18px] font-[900]">سجل المواقع المباشر لكل هاتف (Query Log)</h3>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              آخر 60 طلب DNS في الشبكة — شوف كل هاتف شنو زار وحظر أي موقع بضغطة واحدة
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={logClientFilter}
              onChange={(e) => setLogClientFilter(e.target.value)}
              className="h-8 px-2.5 rounded-[10px] bg-[#F6F6FA] border border-[#EEF0F5] text-[11.5px] font-[800]"
            >
              <option value="ALL">كل الأجهزة</option>
              {uniqueClients.map((c) => (
                <option key={c.ip} value={c.ip}>
                  {c.label} ({c.ip})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="بحث في المواقع..."
              className="h-8 px-3 rounded-[10px] bg-[#F6F6FA] border border-[#EEF0F5] text-[11.5px] font-[700]"
            />
          </div>
        </div>

        {filteredLog.length === 0 ? (
          <div className="py-6 text-center text-[12px] font-[700] text-[#6B6880] bg-[#F6F6FA] rounded-[14px]">
            لا توجد طلبات DNS مسجلة بعد — فعّل DNS الشبكة أعلاه لبدء التسجيل
          </div>
        ) : (
          <table className="w-full text-right border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-[#EEF0F5] text-[#6B6880] font-[800]">
                <th className="py-2 px-2">الوقت</th>
                <th className="py-2 px-2">الجهاز (IP)</th>
                <th className="py-2 px-2">الموقع (Domain)</th>
                <th className="py-2 px-2">الحالة</th>
                <th className="py-2 px-2">إجراء سريع</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF0F5]">
              {filteredLog.map((q, idx) => (
                <tr key={`${q.time}-${q.client}-${q.domain}-${idx}`} className="hover:bg-[#F6F6FA]">
                  <td className="py-2 px-2 ltr-num text-[#6B6880] whitespace-nowrap">
                    {q.time ? q.time.slice(11, 19) : "--"}
                  </td>
                  <td className="py-2 px-2 font-[800] ltr-num">
                    {q.clientName ? `${q.clientName} (${q.client})` : q.client}
                  </td>
                  <td className="py-2 px-2 ltr-num font-[800] text-[#14121F]">{q.domain}</td>
                  <td className="py-2 px-2">
                    <span
                      className={`text-[10.5px] font-[900] px-2.5 py-0.5 rounded-[999px] ${
                        q.blocked ? "bg-[#FFF1EA] text-[#FF7A45]" : "bg-[#E5F8D0] text-[#2F6B0F]"
                      }`}
                    >
                      {q.blocked ? "محظور 🚫" : "مسموح ✓"}
                    </span>
                  </td>
                  <td className="py-2 px-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => quickBlockFromLog(q.domain)}
                      className="text-[10.5px] font-[800] bg-[#14121F] text-white px-2.5 py-1 rounded-[999px] cursor-pointer"
                    >
                      حظر للكل
                    </button>
                    <button
                      type="button"
                      onClick={() => quickBlockFromLog(q.domain, q.client)}
                      className="text-[10.5px] font-[800] bg-[#FFF1EA] text-[#FF7A45] px-2.5 py-1 rounded-[999px] cursor-pointer"
                    >
                      حظر لهاد الهاتف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
