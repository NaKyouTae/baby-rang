import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:18080';

/** 이미 있는 방 옆에 빈 방(셀)을 붙인다. 새 방을 돌려받는다. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ childId: string }> }) {
  const { childId } = await params;
  const t = (await cookies()).get('access_token')?.value;
  if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const socketId = req.headers.get('x-socket-id');
  const res = await fetch(`${API_URL}/rooms/${childId}/cells`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${t}`,
      ...(socketId ? { 'x-socket-id': socketId } : {}),
    },
    body: JSON.stringify(await req.json()),
  });
  return NextResponse.json(await res.json(), { status: res.status });
}
