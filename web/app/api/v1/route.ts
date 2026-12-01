import { NextRequest, NextResponse } from "next/server";
import { getBillingApiKey, isAuthorizedApiKey, readState } from "@/lib/store";
import { getAgentStatus, getRequestBaseUrl } from "@/lib/apiV1";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1
 * Interactive API v1 reference focused exclusively on Sub-Router Subscribers (Wi-Fi clients excluded).
 */
export async function GET(req: NextRequest) {
  const authorized = isAuthorizedApiKey(req);
  const baseUrl = getRequestBaseUrl(req);
  const activeKey = authorized ? getBillingApiKey() : "YOUR_API_KEY";
  const state = authorized ? await readState() : null;

  return NextResponse.json({
    name: "ZTE Fiber Monitor — Sub-Routers Billing & Automation API (v1)",
    scope: "sub_routers_only",
    authorized,
    description:
      "API مخصصة لأصحاب الروترات الفرعية (TP-Link / Tenda / Belkin) الموصولة بالشبكة لأتمتة قطع وإرجاع الإنترنت تلقائياً (مستبعدة منها الهواتف المتصلة بالواي فاي).",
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
    ...(authorized && state ? { agentStatus: getAgentStatus(state) } : {}),
    quickUrls: {
      listRouters: `${baseUrl}/api/v1/subscribers?api_key=${activeKey}`,
      cutRouterAuto: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=auto&api_key=${activeKey}&reason=Unpaid`,
      cutRouterFirewall: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=firewall&api_key=${activeKey}&reason=Unpaid`,
      cutRouterDns: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=dns_block&api_key=${activeKey}&reason=Unpaid`,
      cutRouterSchedule: `${baseUrl}/api/v1/access/cut?mac=AA:BB:CC:DD:EE:FF&method=schedule&start=23:00&end=07:00&api_key=${activeKey}`,
      restoreRouter: `${baseUrl}/api/v1/access/restore?mac=AA:BB:CC:DD:EE:FF&api_key=${activeKey}&reason=Paid`,
      checkRouterStatus: `${baseUrl}/api/v1/access/status?mac=AA:BB:CC:DD:EE:FF&api_key=${activeKey}`,
      routerOverview: `${baseUrl}/api/v1/router?api_key=${activeKey}`,
    },
    cutMethods: {
      auto: "حظر الروتر الفرعي عبر جدار الحماية ZTE + بصمة DNA الدائمة.",
      firewall: "حظر MAC للروتر الفرعي فـ Firewall (يقطع الإنترنت على الروتر وكاع لي وراه).",
      identity: "حظر دائم ببصمة الروتر (Identity Engine).",
      dns_block: "حظر DNS كامل لعنوان IP الروتر عبر AdGuard.",
      schedule: "قطع تلقائي مجدول للروتر حسب التوقيت (start & end).",
      full: "قطع شامل للروتر بجميع الوسائل (Firewall + Identity + DNS Block).",
    },
    endpoints: [
      {
        path: "/api/v1/subscribers",
        methods: ["GET", "POST"],
        description: "جلب لائحة أصحاب الروترات الفرعية فقط (بدون المتصلين بالواي فاي) وتحديث بياناتهم.",
      },
      {
        path: "/api/v1/access/cut",
        methods: ["GET", "POST"],
        description: "قطع الإنترنت فورياً على روتر مشترك عبر MAC أو IP.",
      },
      {
        path: "/api/v1/access/restore",
        methods: ["GET", "POST"],
        description: "إرجاع الإنترنت فوراً لروتر مشترك بعد استلام الأداء.",
      },
      {
        path: "/api/v1/access/status",
        methods: ["GET"],
        description: "التحقق من حالة روتر مشترك (متصل / منقطع / مقطوع، واستقرار IP).",
      },
      {
        path: "/api/v1/router",
        methods: ["GET", "POST"],
        description: "قراءة حالة الراوتر الرئيسي والروترات الفرعية، تثبيت IP ثابت، وتدبير قواعد DNS والتشخيص.",
      },
    ],
  });
}
