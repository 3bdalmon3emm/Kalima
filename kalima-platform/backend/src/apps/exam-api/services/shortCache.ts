// A few seconds of memory for what every student of an exam reads alike (the
// link, the exam's questions, media links), so a crowd starting at the same
// minute costs one read instead of one per student. Requests arriving
// together share the same pending read. Callers must not change what they
// get back. Edits show up once the entry runs out.

type Entry = { until: number; value: Promise<unknown> };

const entries = new Map<string, Entry>();
const MAX_ENTRIES = 2000;

export function remember<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && hit.until > now) return hit.value as Promise<T>;
  if (entries.size >= MAX_ENTRIES) {
    for (const [k, e] of entries) if (e.until <= now) entries.delete(k);
    if (entries.size >= MAX_ENTRIES) entries.clear();
  }
  const value = load();
  entries.set(key, { until: now + ttlMs, value });
  // A failed read is not kept.
  value.catch(() => { if (entries.get(key)?.value === value) entries.delete(key); });
  return value;
}
