const CHUNK_RELOAD_KEY = "ow_chunk_reload_at";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function extractErrorMessage(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || err.name || "";
  if (typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "";
}

export function isChunkLoadError(err: unknown): boolean {
  const msg = extractErrorMessage(err).toLowerCase();
  if (!msg) return false;
  return (
    msg.includes("chunkloaderror") ||
    msg.includes("failed to load chunk") ||
    msg.includes("loading chunk") ||
    msg.includes("importing a module script failed") ||
    msg.includes("dynamically imported module")
  );
}

export async function purgeCachesAndReload(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    if ("caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith("openwork-")).map((k) => window.caches.delete(k))
      );
    }
  } catch {
    // ignore cache clear issues
  }
  window.location.reload();
}

/** Triggers at most one automatic hard reload per 15s when a stale JS chunk fails to load. */
export function recoverFromChunkError(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_KEY);
    const lastAt = raw ? Number(raw) : 0;
    const now = Date.now();
    if (!Number.isFinite(lastAt) || now - lastAt > CHUNK_RELOAD_COOLDOWN_MS) {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
      void purgeCachesAndReload();
      return true;
    }
  } catch {
    void purgeCachesAndReload();
    return true;
  }
  return false;
}
