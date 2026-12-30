import { AlertTriangle, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatDateTime, formatRelativeTime } from '@/lib/format';

/** Shows when the metrics were fetched, plus a warning if a live refresh failed. */
export function DataFreshness({ timestamp, stale }: { timestamp?: string; stale: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="outline" className="gap-1 text-[10px] font-normal text-muted-foreground">
        <Clock className="h-3 w-3" />
        Data as of {formatDateTime(timestamp)} ({formatRelativeTime(timestamp)})
      </Badge>
      {stale && (
        <Badge variant="warning" className="gap-1 text-[10px] font-normal">
          <AlertTriangle className="h-3 w-3" />
          Showing cached data — live refresh unavailable
        </Badge>
      )}
    </div>
  );
}
