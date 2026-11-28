import { NextRequest, NextResponse } from "next/server";
import { authorizeAdmin, readHistoryArchive } from "@/lib/store";

export async function GET(req: NextRequest) {
  const auth = await authorizeAdmin(req);
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const archive = await readHistoryArchive();
  return NextResponse.json({
    ok: true,
    dailyPorts: archive.dailyPorts || [],
    monthlyBlackouts: archive.monthlyBlackouts || [],
    lastRecordedAt: archive.lastRecordedAt || null,
  });
}
