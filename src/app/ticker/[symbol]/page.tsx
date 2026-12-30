'use client';

import { use } from 'react';
import { useRouter } from 'next/navigation';
import StockDetail from '@/components/StockDetail';

export default function TickerPage({ params }: { params: Promise<{ symbol: string }> }) {
  // Index symbols such as ^GSPC arrive percent-encoded.
  const symbol = decodeURIComponent(use(params).symbol).toUpperCase();
  const router = useRouter();

  return <StockDetail key={symbol} symbol={symbol} onBack={() => router.back()} />;
}
