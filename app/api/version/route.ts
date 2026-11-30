import { NextResponse } from 'next/server';

// Never cached: the whole point is to report the build that is live right now.
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json(
    { buildId: process.env.NEXT_PUBLIC_APP_BUILD_ID ?? null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
