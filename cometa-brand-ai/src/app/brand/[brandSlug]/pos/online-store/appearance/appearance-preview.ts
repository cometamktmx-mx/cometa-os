import type { AppearanceRecord } from "./use-appearance-draft";

// Keep the two revisions distinct; a missing public revision is never replaced
// by the draft because that would make comparison misleading.
export function previewDocument(record: AppearanceRecord, published: boolean) {
  return published ? record.published ?? null : record.draft;
}
export function canEditPreview(published: boolean) {
  return !published;
}
