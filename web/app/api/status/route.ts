import { NextRequest, NextResponse } from "next/server";
import { authorizeAdmin, readState } from "@/lib/store";
import { sanitizeStatePrivacy } from "@/lib/privacy";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (!auth.ok) {
    return NextResponse.json(auth.body, {
      status: auth.status,
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  }
  const state = sanitizeStatePrivacy(await readState());
  const safeState = {
    ...state,
    commands: (state.commands || []).map((c) => {
      if (!c.keyPassphrase) return c;
      const { keyPassphrase: _redacted, ...rest } = c;
      return rest;
    }),
  };
  return NextResponse.json(safeState, {
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}
