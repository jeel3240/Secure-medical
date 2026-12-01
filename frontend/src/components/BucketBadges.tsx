import type { LeadBucket } from '../api/workspace';
import { namesBuckets } from '../lib/buckets';
import { Badge } from './Badge';

/** A bucket as its badge says it: its name, and "held" when the person was held there. */
export function bucketBadgeLabel(bucket: LeadBucket): string {
  return bucket.held ? `${bucket.name} · held` : bucket.name;
}

/**
 * The buckets a person has been in (B30), as small badges: the current one -
 * their newest conversation's - first and plain, the others quieter, a held one
 * marked "held" in the warning colour (BUCKETS.md: active in another bucket, so
 * nothing started there). With one bucket there is nothing - every lead would
 * say the same (`namesBuckets`).
 */
export function BucketBadges({ buckets, bucketCount }: { buckets: LeadBucket[]; bucketCount: number }) {
  if (!namesBuckets(bucketCount) || buckets.length === 0) return null;
  return (
    <span className="bucket-badges">
      {buckets.map((bucket) => (
        <Badge key={bucket.key} tone={bucket.held ? 'warning' : bucket.current ? 'neutral' : 'muted'}>
          {bucketBadgeLabel(bucket)}
        </Badge>
      ))}
    </span>
  );
}
