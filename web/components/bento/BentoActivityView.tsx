"use client";

import React from "react";
import { useDashboard } from "@/features/dashboard/DashboardContext";

export function BentoActivityView() {
  const { state, clearAlerts, historyArchive, fetchHistoryArchive, password, sendCommand } =
    useDashboard();

  const blackouts = state?.blackoutHistory || [];
  const alerts = state?.alerts || [];
  const ah = state?.agentHealth;
  const syncAgeSec = state?.updatedAt
    ? Math.max(0, Math.floor((Date.now() - Date.parse(state.updatedAt)) / 1000))
    : null;
  const isAgentOnline = syncAgeSec !== null && syncAgeSec <= 45;
  const dailyPorts = historyArchive?.dailyPorts || [];
  const monthlyBlackouts = historyArchive?.monthlyBlackouts || [];
  const maxDailyGb = Math.max(0.01, ...dailyPorts.map((d) => d.totalGb || 0));

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Header Card */}
      <div className="bento-card bg-white text-[#14121F]">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-[22px] font-[900]">سجل الاستقرار والتنبيهات اللحظية</h2>
            <p className="text-[13px] font-[600] text-[#6B6880] mt-0.5">
              تتبع فترات الانقطاع (Outages)، أحداث انقطاع الكابلات، ورسائل النظام
            </p>
          </div>
          <button
            type="button"
            onClick={clearAlerts}
            className="btn-outline px-4 py-2 rounded-[999px] text-[12px] font-[800] transition-colors"
          >
            مسح كل التنبيهات
          </button>
        </div>
      </div>

      {/* 1.5 Phone Agent Health (itel) Card */}
      <div className="bento-card bg-[#14121F] text-white flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  isAgentOnline ? "bg-[#22C55E] animate-live-dot" : "bg-[#EF4444]"
                }`}
              />
              <h3 className="text-[18px] font-[900]">صحة هاتف المراقبة (itel Agent)</h3>
              <span
                className={`text-[10.5px] font-[900] px-2.5 py-0.5 rounded-[999px] ${
                  isAgentOnline
                    ? "bg-[#E5F8D0] text-[#2F6B0F]"
                    : "bg-[#FF7A45] text-white"
                }`}
              >
                {isAgentOnline
                  ? "متصل بالموقع الآن ✓"
                  : syncAgeSec === null
                  ? "غير متصل"
                  : `منقطع منذ ${syncAgeSec < 60 ? `${syncAgeSec}ث` : `${Math.floor(syncAgeSec / 60)}د`}`}
              </span>
            </div>
            <p className="text-[12px] font-[600] text-white/70 mt-0.5">
              مراقبة حالة السكربت، المساحة، اتصال الويفي، وإعادة التشغيل عن بُعد
            </p>
          </div>
          <button
            type="button"
            onClick={() => sendCommand("restart_agent", "AGENT", "itel Agent")}
            className="bg-[#D7F25C] hover:bg-[#cbf03e] text-[#14121F] text-[12px] font-[900] px-4 py-2 rounded-[999px] cursor-pointer flex-shrink-0"
          >
            🔄 إعادة تشغيل السكربت (Restart Agent)
          </button>
        </div>

        {!ah ? (
          <div className="py-4 text-center text-[12px] font-[700] text-white/60 bg-white/5 rounded-[14px]">
            في انتظار بيانات صحة الهاتف من أول مزامنة...
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="bg-white/10 p-3 rounded-[14px]">
              <span className="text-[10px] font-[700] text-white/60 block">مدة تشغيل السكربت</span>
              <span className="text-[14px] font-[900] ltr-num">
                {ah.uptimeSec >= 3600
                  ? `${Math.floor(ah.uptimeSec / 3600)}h ${Math.floor((ah.uptimeSec % 3600) / 60)}m`
                  : `${Math.floor(ah.uptimeSec / 60)}m ${ah.uptimeSec % 60}s`}
              </span>
            </div>
            <div className="bg-white/10 p-3 rounded-[14px]">
              <span className="text-[10px] font-[700] text-white/60 block">المساحة الحرة</span>
              <span className="text-[14px] font-[900] ltr-num">{ah.diskFreeMb} MB</span>
            </div>
            <div className="bg-white/10 p-3 rounded-[14px]">
              <span className="text-[10px] font-[700] text-white/60 block">IP الهاتف</span>
              <span className="text-[13px] font-[900] ltr-num">{ah.localIp || "--"}</span>
            </div>
            <div className="bg-white/10 p-3 rounded-[14px]">
              <span className="text-[10px] font-[700] text-white/60 block">إشارة Wi-Fi الهاتف</span>
              <span className="text-[13px] font-[900] ltr-num">
                {ah.wifi?.rssi ? `${ah.wifi.rssi} dBm` : "--"}
              </span>
            </div>
            <div className="bg-white/10 p-3 rounded-[14px]">
              <span className="text-[10px] font-[700] text-white/60 block">البطارية</span>
              <span className="text-[13px] font-[900] ltr-num">
                {ah.batteryPct !== null && ah.batteryPct !== undefined
                  ? `${ah.batteryPct}% ${ah.plugged ? "⚡" : ""}`
                  : "بدون صلاحية"}
              </span>
            </div>
            <div className="bg-white/10 p-3 rounded-[14px]">
              <span className="text-[10px] font-[700] text-white/60 block">آخر فحص</span>
              <span className="text-[13px] font-[900] ltr-num">{ah.checkedAt}</span>
            </div>
          </div>
        )}
      </div>

      {/* 2. Grid of 2 Cards: Blackouts & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-[22px]">
        {/* Blackout Outages History */}
        <div className="bento-card bg-white text-[#14121F] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-[18px] font-[800]">سجل الانقطاعات (Blackouts)</h3>
                <p className="text-[12px] font-[600] text-[#6B6880] mt-0.5">
                  أجهزة الكابل التي شهدت فترات انقطاع مؤقت
                </p>
              </div>
              <span className="bg-[#FFF1EA] text-[#FF7A45] text-[12px] font-[900] px-3 py-1 rounded-[999px] ltr-num">
                {blackouts.length} حدث
              </span>
            </div>

            {blackouts.length === 0 ? (
              <div className="py-8 text-center text-[#6B6880] text-[13px] font-[700] bg-[#F6F6FA] rounded-[18px]">
                استقرار ممتاز! لا توجد سجلات انقطاع مسجلة مؤخراً ✓
              </div>
            ) : (
              <div className="divide-y divide-[#EEF0F5]">
                {blackouts.slice(0, 10).map((b) => (
                  <div
                    key={b.id || `${b.mac}-${b.startedAt}`}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                          b.active ? "bg-[#FF7A45] animate-live-dot" : "bg-[#6B6880]"
                        }`}
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-[800] text-[14px] text-[#14121F]">
                            {b.name || "جهاز كابل"}
                          </span>
                          <span className="bg-[#F6F6FA] text-[#6B6880] text-[10px] font-[800] px-2 py-0.5 rounded-[999px] ltr-num">
                            {b.port || "LAN"}
                          </span>
                        </div>
                        <span className="text-[11px] font-[600] text-[#6B6880] ltr-num block mt-0.5">
                          بدأ: {b.startedAt}
                        </span>
                      </div>
                    </div>

                    <div className="text-left flex-shrink-0">
                      <span className="text-[12px] font-[800] text-[#FF7A45] ltr-num block">
                        {b.duration || "مستمر"}
                      </span>
                      <span className="text-[10px] font-[700] text-[#6B6880]">
                        {b.active ? "منقطع الآن" : "تمت الاستعادة"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* System Alerts */}
        <div className="bento-card bg-white text-[#14121F] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-[18px] font-[800]">تنبيهات النظام اللحظية</h3>
                <p className="text-[12px] font-[600] text-[#6B6880] mt-0.5">
                  إشعارات الاتصال، إعادة الفحص، وتغييرات الشبكة
                </p>
              </div>
              <span className="bg-[#14121F] text-white text-[12px] font-[800] px-3 py-1 rounded-[999px] ltr-num">
                {alerts.length} تنبيه
              </span>
            </div>

            {alerts.length === 0 ? (
              <div className="py-8 text-center text-[#6B6880] text-[13px] font-[700] bg-[#F6F6FA] rounded-[18px]">
                لا توجد تنبيهات جديدة معلقة.
              </div>
            ) : (
              <div className="divide-y divide-[#EEF0F5]">
                {alerts.slice(0, 10).map((a, i) => (
                  <div key={i} className="py-3 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#5B3DF5] mt-1.5 flex-shrink-0" />
                      <div>
                        <span className="font-[800] text-[13px] text-[#14121F] block">
                          {a.name || a.message}
                        </span>
                        <span className="text-[11px] font-[600] text-[#6B6880] block mt-0.5 ltr-num">
                          {a.message}
                        </span>
                      </div>
                    </div>

                    <span className="text-[11px] font-[700] text-[#6B6880] ltr-num flex-shrink-0">
                      {a.at || "الآن"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Neon 31-Day Port Usage & Monthly Outage Archive */}
      <div className="bento-card bg-white text-[#14121F] flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-[18px] font-[900]">أرشيف الاستهلاك والانقطاعات في Neon (31 يوماً)</h3>
            <p className="text-[12px] font-[600] text-[#6B6880]">
              الاستهلاك اليومي للمنافذ (GB) وسجل الانقطاعات الشهري المحفوظ في قاعدة البيانات
            </p>
          </div>
          <button
            type="button"
            onClick={() => fetchHistoryArchive(password)}
            className="btn-outline px-4 py-1.5 rounded-[999px] text-[11.5px] font-[800] cursor-pointer"
          >
            تحديث الأرشيف ↻
          </button>
        </div>

        {dailyPorts.length === 0 ? (
          <div className="py-6 text-center text-[12px] font-[700] text-[#6B6880] bg-[#F6F6FA] rounded-[14px]">
            يتم تجميع الاستهلاك اليومي للمنافذ كل 5 دقائق — سيظهر الرسم البياني هنا تلقائياً
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
            {dailyPorts.slice(-14).map((day) => {
              const pct = Math.max(8, Math.round(((day.totalGb || 0) / maxDailyGb) * 100));
              return (
                <div
                  key={day.date}
                  className="p-2.5 rounded-[14px] bg-[#F6F6FA] border border-[#EEF0F5] flex flex-col justify-between gap-2"
                >
                  <div className="h-16 flex items-end">
                    <div
                      style={{ height: `${pct}%` }}
                      className="w-full rounded-[8px] bg-[#5B3DF5] transition-all"
                      title={`${day.totalGb.toFixed(2)} GB`}
                    />
                  </div>
                  <div>
                    <span className="text-[12px] font-[900] text-[#14121F] ltr-num block">
                      {day.totalGb.toFixed(2)} GB
                    </span>
                    <span className="text-[10px] font-[700] text-[#6B6880] ltr-num block">
                      {day.date.slice(5)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {monthlyBlackouts.length > 0 && (
          <div className="pt-3 border-t border-[#EEF0F5]">
            <h4 className="text-[13px] font-[800] text-[#6B6880] mb-2">
              أرشيف الانقطاعات المحفوظ ({monthlyBlackouts.length})
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
              {monthlyBlackouts.slice(0, 12).map((b, idx) => (
                <div
                  key={`${b.mac}-${b.startedAt}-${idx}`}
                  className="p-2.5 rounded-[12px] bg-[#F6F6FA] flex items-center justify-between text-[11.5px]"
                >
                  <span className="font-[800]">{b.name || b.mac}</span>
                  <span className="ltr-num text-[#6B6880]">{b.startedAt}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
