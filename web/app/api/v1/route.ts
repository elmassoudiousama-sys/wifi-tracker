import { NextRequest, NextResponse } from "next/server";
import { getBillingApiKey, isAuthorizedApiKey, readState } from "@/lib/store";
import { getAgentStatus, getRequestBaseUrl } from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1
 * Returns complete interactive documentation & live router capabilities for External Billing & Automation API.
 * Only reveals the live API Key and populated URLs if authenticated via API Key or Admin session.
 */
export async function GET(req: NextRequest) {
  const authorized = isAuthorizedApiKey(req);
  const baseUrl = getRequestBaseUrl(req);
  const activeKey = authorized ? getBillingApiKey() : "YOUR_API_KEY";

  const state = authorized ? await readState() : null;
  const ssids = (state?.wlanSsids || []).map((s) => ({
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

  const radios = (state?.wlanRadios || []).map((r) => ({
    instId: r.instId,
    band: r.band,
    radioStatus: r.radioStatus,
    txPower: r.txPower,
    channel: r.channel,
    autoChannel: r.autoChannel,
    bandWidth: r.bandWidth,
  }));

  return NextResponse.json({
    name: "ZTE Fiber Monitor — External Billing & Automation API (v1)",
    authorized,
    description:
      "API شاملة لربط أنظمة الفوترة والأتمتة لقطع وإرجاع الإنترنت تلقائياً والتحكم الكامل في الروتر الرئيسي ZTE F680 والروترات الفرعية والمشتركين.",
    authentication: {
      type: "API Key (URL Query Param, HTTP Header, Bearer Token, or JSON Body)",
      methods: [
        `1. في الرابط مباشرة: ?api_key=${activeKey}`,
        `2. في رأس الطلب (Header): x-api-key: ${activeKey}`,
        `3. كرمز Bearer: Authorization: Bearer ${activeKey}`,
        `4. في جسم الطلب (JSON Body): {"api_key": "${activeKey}"}`,
      ],
      ...(authorized ? { masterApiKey: activeKey } : { hint: "أرسل api_key الصحيح لعرض المفتاح والروابط الجاهزة." }),
    },
    ...(authorized && state ? { agentStatus: getAgentStatus(state), ssids, radios } : {}),
    quickUrls: {
      listSubscribersAndRouters: `${baseUrl}/api/v1/subscribers?api_key=${activeKey}`,
      cutSubscriberAuto: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=auto&api_key=${activeKey}&reason=Unpaid`,
      cutCableRouterFirewall: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=firewall&api_key=${activeKey}&reason=Unpaid`,
      cutWifiClientAcl: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=wifi_acl&api_key=${activeKey}&reason=Unpaid`,
      cutDedicatedSsid: `${baseUrl}/api/v1/access/cut?ssidInstId=DEV.WIFI.AP2&method=ssid&api_key=${activeKey}&reason=Unpaid`,
      cutDnsOnly: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=dns_block&api_key=${activeKey}&reason=Unpaid`,
      cutNightlySchedule: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=schedule&start=23:00&end=07:00&api_key=${activeKey}`,
      restoreSubscriber: `${baseUrl}/api/v1/access/restore?mac=AA:BB:CC:DD:EE:FF&api_key=${activeKey}&reason=Paid`,
      checkSubscriberStatus: `${baseUrl}/api/v1/access/status?mac=AA:BB:CC:DD:EE:FF&api_key=${activeKey}`,
      routerOverview: `${baseUrl}/api/v1/router?api_key=${activeKey}`,
    },
    cutMethods: {
      auto: "حظر ذكي تلقائي (Firewall للمنزل/الروتر الفرعي + Wi-Fi ACL إذا كان عبر الويفي + تتبع DNA ضد تغيير الماك).",
      firewall: "قطع عبر جدار حماية ZTE (أفضل خيار للروترات الفرعية الموصولة بالكابل مثل TP-Link / Tenda / Belkin).",
      wifi_acl: "طرد ومنع فوري من شبكة الويفي L2 على مستوى SSID (يدعم تحديد DEV.WIFI.AP1..AP8).",
      identity: "حظر دائم بالبصمة (Identity Engine) يعيد الحظر تلقائياً إذا غيّر الهاتف عنوان MAC.",
      ssid: "إطفاء شبكة ويفي مخصصة (SSID) في ZTE F680 عبر ssidInstId (مثال: DEV.WIFI.AP2).",
      dns_block: "حظر جميع أسماء النطاقات عبر AdGuard Home لعنوان IP المشترك (يتطلب تفعيل DNS الوكيل).",
      schedule: "قطع تلقائي مجدول حسب التوقيت (start & end مثال 23:00 إلى 07:00).",
      full: "قطع شامل بجميع الطبقات دفعة واحدة (Firewall + Wi-Fi ACL + Identity + DNS Block + SSID).",
    },
    endpoints: [
      {
        path: "/api/v1/subscribers",
        methods: ["GET", "POST"],
        description:
          "جلب جميع المشتركين والروترات الفرعية (كابل وويفي والمسجلين وغير المسجلين) مع خيارات القطع المناسبة لكل روتر، وتحديث بيانات أي مشترك.",
      },
      {
        path: "/api/v1/access/cut",
        methods: ["GET", "POST"],
        description:
          "قطع الإنترنت على مشترك أو روتر فرعي عبر MAC أو IP أو SSID بجميع الوسائل المتاحة.",
        parameters: {
          mac: "عنوان MAC للمشترك أو الروتر (اختياري إذا أرسلت ip أو ssidInstId)",
          ip: "عنوان IP للمشترك (اختياري — يتم استخراج الـ MAC تلقائياً)",
          method: "auto | firewall | wifi_acl | identity | ssid | dns_block | schedule | full",
          ssidInstId: "معرّف SSID في ZTE مثل DEV.WIFI.AP1 أو DEV.WIFI.AP2",
          start: "وقت بداية القطع المجدول (مثال 23:00 عند method=schedule)",
          end: "وقت نهاية القطع المجدول (مثال 07:00 عند method=schedule)",
          reason: "سبب القطع (مثال: عدم أداء فاتورة الشهر)",
          api_key: "مفتاح الـ API",
        },
      },
      {
        path: "/api/v1/access/restore",
        methods: ["GET", "POST"],
        description: "إرجاع الإنترنت فوراً وفك جميع أنواع الحظر (Firewall + Wi-Fi ACL + DNA + DNS + SSID + Schedule).",
        parameters: {
          mac: "عنوان MAC للمشترك أو الروتر",
          ip: "أو عنوان IP",
          ssidInstId: "اختياري — إعادة تشغيل SSID مخصص",
          clearSchedule: "boolean (افتراضي true) — حذف قواعد القطع المجدولة للمشترك",
          reason: "سبب الإرجاع (مثال: تم الأداء)",
          api_key: "مفتاح الـ API",
        },
      },
      {
        path: "/api/v1/access/status",
        methods: ["GET"],
        description: "التحقق من حالة اتصال المشترك، هل الإنترنت مقطوع، ونوع الحظر المفعّل.",
        parameters: { mac: "عنوان MAC", ip: "أو عنوان IP", api_key: "مفتاح الـ API" },
      },
      {
        path: "/api/v1/router",
        methods: ["GET", "POST"],
        description:
          "قراءة والتحكم في جميع خيارات الراوتر والروترات الفرعية عبر API Key (إعدادات SSID، كلمة سر الويفي، القوائم البيضاء/السوداء، الراديو، تثبيت IP، DNS، قواعد AdGuard، الجداول الزمنية، التشخيص، وإعادة التشغيل).",
      },
    ],
  });
}
