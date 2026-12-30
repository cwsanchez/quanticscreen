import { NextRequest, NextResponse } from 'next/server';
import { searchTickers } from '@/lib/yahoo';

export const dynamic = 'force-dynamic';

const MAX_QUERY_LENGTH = 64;

export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  if (!query) {
    return NextResponse.json([]);
  }

  try {
    const results = await searchTickers(query);
    return NextResponse.json(results);
  } catch (err) {
    console.error('Search error:', err);
    return NextResponse.json([], { status: 500 });
  }
}
