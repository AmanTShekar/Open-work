import type { ChannelDTO, ChannelReadReceiptDTO, UserSummary } from "./types";

export interface DMReaderInfo {
  userId: string;
  displayName: string;
  lastReadAt: string;
}

/** Merges server read receipts into a channel->user->ISO timestamp map, keeping the newest timestamp per peer. */
export function mergeReadReceiptsIntoMap(
  existing: Record<string, string> | undefined,
  receipts: ChannelReadReceiptDTO[] | undefined,
  currentUserId: string
): Record<string, string> {
  const next: Record<string, string> = { ...(existing || {}) };
  if (!receipts) return next;
  for (const r of receipts) {
    if (!r.user_id || r.user_id === currentUserId || !r.last_read_at) continue;
    const incomingMs = Date.parse(r.last_read_at);
    const prevMs = next[r.user_id] ? Date.parse(next[r.user_id]) : 0;
    if (!Number.isNaN(incomingMs) && incomingMs >= prevMs) {
      next[r.user_id] = r.last_read_at;
    }
  }
  return next;
}

/** Resolves which DM peers have read up to at least `messageCreatedAt`, plus the newest seen timestamp. */
export function resolveMessageReadReceipt(params: {
  messageCreatedAt: string;
  peerIds: string[];
  readByUser: Record<string, string> | undefined;
  fallbackReceipts?: ChannelReadReceiptDTO[];
  userMap: Map<string, Pick<UserSummary, "id" | "display_name">>;
}): { isSeen: boolean; readers: DMReaderInfo[]; latestSeenAt: string } {
  const msgMs = Date.parse(params.messageCreatedAt);
  if (Number.isNaN(msgMs) || params.peerIds.length === 0) {
    return { isSeen: false, readers: [], latestSeenAt: "" };
  }
  const readers: DMReaderInfo[] = [];
  for (const pid of params.peerIds) {
    const iso =
      params.readByUser?.[pid] ||
      params.fallbackReceipts?.find((r) => r.user_id === pid)?.last_read_at;
    if (!iso) continue;
    const readMs = Date.parse(iso);
    if (!Number.isNaN(readMs) && readMs >= msgMs) {
      readers.push({
        userId: pid,
        displayName: params.userMap.get(pid)?.display_name || "Teammate",
        lastReadAt: iso,
      });
    }
  }
  if (readers.length === 0) {
    return { isSeen: false, readers: [], latestSeenAt: "" };
  }
  const latestSeenAt = readers.reduce(
    (best, r) => (Date.parse(r.lastReadAt) > Date.parse(best) ? r.lastReadAt : best),
    readers[0].lastReadAt
  );
  return { isSeen: true, readers, latestSeenAt };
}

/** Checks whether a DM conversation's latest message was sent by `currentUserId` and whether any peer has read it. */
export function resolveDMPreviewReceipt(
  dm: Pick<ChannelDTO, "dm_user_ids" | "last_message_author_id" | "last_message_at" | "read_receipts">,
  currentUserId: string,
  channelReadMap?: Record<string, string>
): { lastFromSelf: boolean; isLastSeen: boolean } {
  const lastFromSelf = Boolean(
    dm.last_message_author_id && dm.last_message_author_id === currentUserId && dm.last_message_at
  );
  if (!lastFromSelf || !dm.last_message_at) {
    return { lastFromSelf: false, isLastSeen: false };
  }
  const lastAtMs = Date.parse(dm.last_message_at);
  if (Number.isNaN(lastAtMs)) {
    return { lastFromSelf: true, isLastSeen: false };
  }
  const otherIds = (dm.dm_user_ids || []).filter((id) => id !== currentUserId);
  const seenViaMap = otherIds.some((id) => {
    const iso = channelReadMap?.[id];
    return iso ? Date.parse(iso) >= lastAtMs : false;
  });
  const seenViaDTO = (dm.read_receipts || []).some(
    (r) => r.user_id !== currentUserId && Date.parse(r.last_read_at) >= lastAtMs
  );
  return { lastFromSelf: true, isLastSeen: seenViaMap || seenViaDTO };
}

/** Returns the index of the latest message authored by `currentUserId`, or -1 when none exist. */
export function findLastOutgoingMessageIndex(
  messages: ReadonlyArray<{ author_id: string | null }>,
  currentUserId: string
): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].author_id === currentUserId) {
      return i;
    }
  }
  return -1;
}
