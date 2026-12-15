// Memory only: no protection against someone who controls the browser and no
// persistence across refresh. Never persist or log these drafts. Warn before a
// page unload while an author's unsaved work is held outside the visible view.
const drafts = new Map<string, unknown>();
const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
export function readPrivateDraft<T>(key: string): T | undefined { return drafts.get(key) as T | undefined; }
export function writePrivateDraft<T>(key: string, value: T): void {
  const first = drafts.size === 0;
  drafts.set(key, value);
  if (first && typeof window !== 'undefined') window.addEventListener('beforeunload', warn);
}
export function clearPrivateDraft(key: string): void {
  drafts.delete(key);
  if (drafts.size === 0 && typeof window !== 'undefined') window.removeEventListener('beforeunload', warn);
}
