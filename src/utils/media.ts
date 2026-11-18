// Type-only imports: erased at runtime, so node --test needs no alias resolution.
import type { RejectCode, Rejected } from "@/domain/dataset/apis/dataset.dto";

/** `vcmedia` address of an image (or its thumbnail). Windows webviews only load the http form. */
export function mediaUrl(
  session: string,
  imageId: string,
  { thumb = false, windows = false } = {},
): string {
  const base = windows ? "http://vcmedia.localhost" : "vcmedia://localhost";
  return `${base}/${session}/${imageId}${thumb ? "/thumb" : ""}`;
}

/** Reject reasons with how many files each, most common first. */
export function countRejects(rejected: Rejected[]): [RejectCode, number][] {
  const counts = new Map<RejectCode, number>();
  for (const r of rejected) {
    counts.set(r.code, (counts.get(r.code) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}
