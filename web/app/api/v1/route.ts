import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1
 * Returns complete interactive documentation for the External Billing & Automation API.
 */
export async function GET() {
  const baseUrl = "https://wifitrackere.vercel.app";

  return NextResponse.json({
    name: "ZTE Fiber Monitor — External Billing & Automation API (v1)",
    description: "API مخصصة لربط أنظمة الفوترة والأتمتة لقطع وإرجاع الإنترنت تلقائياً على المشتركين والروترات الفرعية.",
    authentication: {
      type: "API Key Header or Bearer Token",
      headersAllowed: [
        "x-api-key: <BILLING_API_KEY>",
        "Authorization: Bearer <BILLING_API_KEY>",
        "x-admin-password: <ADMIN_PASSWORD>",
      ],
      defaultMasterKey: "wifi_billing_sec_7a9f2e8d41b6c0e5",
    },
    endpoints: [
      {
        path: "/api/v1/subscribers",
        method: "GET",
        description: "جلب قائمة جميع المشتركين وروتراتهم وحالتهم (متصل، مقطوع، صبيب البيانات، نوع الكابل أو الويفي).",
        sampleResponse: {
          ok: true,
          count: 26,
          onlineCount: 23,
          cutCount: 2,
          subscribers: [
            {
              mac: "38:D5:7A:B9:D9:63",
              ip: "192.168.1.3",
              name: "روتر الطابق الأول (حسن)",
              connectionType: "cable",
              interface: "LAN1",
              isOnline: true,
              isBlocked: false,
            },
          ],
        },
      },
      {
        path: "/api/v1/access/cut",
        method: "POST",
        description: "قطع الإنترنت فورياً على مشترك أو روتر فرعي لعدم الأداء.",
        parameters: {
          mac: "string (مطلوب) — عنوان MAC للمشترك أو الروتر",
          reason: "string (اختياري) — سبب القطع (مثال: عدم أداء فاتورة شهر دجنبر)",
          method: "string (اختياري) — 'auto' (الافتراضي: حظر كامل ثلاثي الطبقات) أو 'firewall' أو 'wifi_acl' أو 'identity' أو 'ssid'",
          ssidInstId: "string (اختياري) — إذا كان المشترك يملك شبكة SSID مخصصة له (مثال: DEV.WLAN.SSID2) لإطفائها بالكامل",
        },
        samplePayload: {
          mac: "38:D5:7A:B9:D9:63",
          reason: "عدم أداء اشتراك شهر دجنبر",
          method: "auto",
        },
      },
      {
        path: "/api/v1/access/restore",
        method: "POST",
        description: "إرجاع الإنترنت فورياً للمشترك بعد استلام الأداء.",
        parameters: {
          mac: "string (مطلوب) — عنوان MAC للمشترك أو الروتر",
          reason: "string (اختياري) — سبب الإرجاع (مثال: تم استلام الأداء بنجاح)",
          ssidInstId: "string (اختياري) — لإعادة تشغيل SSID المخصص له إن وجد",
        },
        samplePayload: {
          mac: "38:D5:7A:B9:D9:63",
          reason: "تم استلام الأداء بنجاح",
        },
      },
      {
        path: "/api/v1/access/status",
        method: "GET",
        description: "التحقق من حالة اشتراك محدد (هل النت مقطوع عليه أم شغال، واستهلاك البيانات).",
        queryParameters: {
          mac: "AA:BB:CC:DD:EE:FF أو ip: 192.168.1.X",
        },
      },
    ],
    codeExamples: {
      curlCut: `curl -X POST "${baseUrl}/api/v1/access/cut" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: wifi_billing_sec_7a9f2e8d41b6c0e5" \\
  -d '{"mac": "38:D5:7A:B9:D9:63", "reason": "Unpaid bill", "method": "auto"}'`,
      curlRestore: `curl -X POST "${baseUrl}/api/v1/access/restore" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: wifi_billing_sec_7a9f2e8d41b6c0e5" \\
  -d '{"mac": "38:D5:7A:B9:D9:63", "reason": "Payment received"}'`,
      pythonExample: `import requests
API_KEY = "wifi_billing_sec_7a9f2e8d41b6c0e5"
BASE_URL = "${baseUrl}/api/v1"
headers = {"x-api-key": API_KEY, "Content-Type": "application/json"}

# 1. قطع الإنترنت
def cut_subscriber(mac, reason="Unpaid bill"):
    r = requests.post(f"{BASE_URL}/access/cut", json={"mac": mac, "reason": reason, "method": "auto"}, headers=headers)
    return r.json()

# 2. إرجاع الإنترنت بعد الأداء
def restore_subscriber(mac):
    r = requests.post(f"{BASE_URL}/access/restore", json={"mac": mac, "reason": "Paid"}, headers=headers)
    return r.json()`,
    },
  });
}
