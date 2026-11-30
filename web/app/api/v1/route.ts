import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1
 * Returns complete interactive documentation for the External Billing & Automation API.
 */
export async function GET() {
  const baseUrl = "https://wifitrackere.vercel.app";
  const masterKey = "wifi_billing_sec_7a9f2e8d41b6c0e5";

  return NextResponse.json({
    name: "ZTE Fiber Monitor — External Billing & Automation API (v1)",
    description: "API مخصصة لربط أنظمة الفوترة والأتمتة لقطع وإرجاع الإنترنت تلقائياً على المشتركين والروترات الفرعية.",
    authentication: {
      type: "API Key (URL Query Param, Request Body, or HTTP Header)",
      methods: [
        "1. في الرابط مباشرة (الأسهل للبوتات والـ Webhooks): ?api_key=" + masterKey,
        "2. في رأس الطلب (Header): x-api-key: " + masterKey,
        "3. كرمز Bearer: Authorization: Bearer " + masterKey,
        "4. في جسم الطلب (JSON Body): {\"api_key\": \"" + masterKey + "\"}",
      ],
      masterApiKey: masterKey,
    },
    quickUrls: {
      cutSubscriberGet: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&api_key=${masterKey}&reason=Unpaid`,
      restoreSubscriberGet: `${baseUrl}/api/v1/access/restore?mac=AA:BB:CC:DD:EE:FF&api_key=${masterKey}&reason=Paid`,
      listSubscribers: `${baseUrl}/api/v1/subscribers?api_key=${masterKey}`,
      checkSubscriberStatus: `${baseUrl}/api/v1/access/status?mac=AA:BB:CC:DD:EE:FF&api_key=${masterKey}`,
    },
    endpoints: [
      {
        path: "/api/v1/subscribers",
        methods: ["GET", "POST"],
        description: "جلب قائمة جميع المشتركين وروتراتهم وحالتهم (متصل، مقطوع، كابل/ويفي، المنفذ).",
      },
      {
        path: "/api/v1/access/cut",
        methods: ["POST", "GET"],
        description: "قطع الإنترنت فورياً على مشترك أو روتر فرعي لعدم الأداء (يدعم GET برابط مباشر أو POST بـ JSON).",
        parameters: {
          mac: "string (مطلوب) — عنوان MAC للمشترك أو الروتر",
          reason: "string (اختياري) — سبب القطع (مثال: عدم أداء فاتورة شهر دجنبر)",
          method: "string (اختياري) — 'auto' (حظر شامل) أو 'firewall' أو 'wifi_acl' أو 'identity' أو 'ssid'",
          ssidInstId: "string (اختياري) — لإطفاء SSID محدد مخصص للروتر الفرعي",
          api_key: "string (مطلوب إن لم يرسل في الـ Header)",
        },
      },
      {
        path: "/api/v1/access/restore",
        methods: ["POST", "GET"],
        description: "إرجاع الإنترنت فورياً للمشترك بعد استلام الأداء.",
        parameters: {
          mac: "string (مطلوب) — عنوان MAC للمشترك أو الروتر",
          reason: "string (اختياري) — سبب الإرجاع (مثال: تم استلام الأداء بنجاح)",
          ssidInstId: "string (اختياري) — لإعادة تشغيل SSID المخصص له",
          api_key: "string (مطلوب إن لم يرسل في الـ Header)",
        },
      },
      {
        path: "/api/v1/access/status",
        methods: ["GET"],
        description: "التحقق من حالة اشتراك محدد (هل النت مقطوع عليه أم شغال، واستهلاك البيانات).",
        parameters: {
          mac: "string — عنوان MAC",
          ip: "string — أو عنوان IP",
          api_key: "string (مطلوب)",
        },
      },
    ],
  });
}
