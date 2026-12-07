/**
 * Whether a screen names buckets (B27, B30). Only with more than one: with one,
 * every lead would say the same, and the screen stays exactly as it was - the
 * queue's Bucket column, the lead page's badges, the SMS box's note.
 */
export function namesBuckets(bucketCount: number): boolean {
  return bucketCount > 1;
}
