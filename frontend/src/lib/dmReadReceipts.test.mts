import test from "node:test";
import assert from "node:assert/strict";
import {
  findLastOutgoingMessageIndex,
  mergeReadReceiptsIntoMap,
  resolveDMPreviewReceipt,
  resolveMessageReadReceipt,
} from "./dmReadReceipts.ts";

test("mergeReadReceiptsIntoMap retains newer timestamp per peer and ignores self", () => {
  const merged = mergeReadReceiptsIntoMap(
    { peer1: "2026-12-20T10:05:00Z" },
    [
      { user_id: "self", last_read_at: "2026-12-20T10:20:00Z" },
      { user_id: "peer1", last_read_at: "2026-12-20T10:01:00Z" },
      { user_id: "peer2", last_read_at: "2026-12-20T10:12:00Z" },
    ],
    "self"
  );
  assert.equal(merged.self, undefined);
  assert.equal(merged.peer1, "2026-12-20T10:05:00Z");
  assert.equal(merged.peer2, "2026-12-20T10:12:00Z");
});

test("resolveMessageReadReceipt distinguishes delivered vs seen accurately", () => {
  const users = new Map([
    ["peer1", { id: "peer1", display_name: "Lino" }],
    ["peer2", { id: "peer2", display_name: "Aman" }],
  ]);

  const seenOne = resolveMessageReadReceipt({
    messageCreatedAt: "2026-12-20T10:05:00Z",
    peerIds: ["peer1", "peer2"],
    readByUser: { peer1: "2026-12-20T10:05:00Z", peer2: "2026-12-20T10:04:59Z" },
    userMap: users,
  });
  assert.equal(seenOne.isSeen, true);
  assert.equal(seenOne.readers.length, 1);
  assert.equal(seenOne.readers[0].displayName, "Lino");

  const unseenLater = resolveMessageReadReceipt({
    messageCreatedAt: "2026-12-20T10:06:00Z",
    peerIds: ["peer1", "peer2"],
    readByUser: { peer1: "2026-12-20T10:05:00Z", peer2: "2026-12-20T10:04:59Z" },
    userMap: users,
  });
  assert.equal(unseenLater.isSeen, false);
  assert.equal(unseenLater.readers.length, 0);
});

test("resolveDMPreviewReceipt and findLastOutgoingMessageIndex track sender and read state", () => {
  const previewSeen = resolveDMPreviewReceipt(
    {
      dm_user_ids: ["self", "peer1"],
      last_message_author_id: "self",
      last_message_at: "2026-12-20T10:10:00Z",
      read_receipts: [{ user_id: "peer1", last_read_at: "2026-12-20T10:11:00Z" }],
    },
    "self"
  );
  assert.deepEqual(previewSeen, { lastFromSelf: true, isLastSeen: true });

  const previewUnreadByOther = resolveDMPreviewReceipt(
    {
      dm_user_ids: ["self", "peer1"],
      last_message_author_id: "peer1",
      last_message_at: "2026-12-20T10:10:00Z",
      read_receipts: [{ user_id: "peer1", last_read_at: "2026-12-20T10:10:00Z" }],
    },
    "self"
  );
  assert.deepEqual(previewUnreadByOther, { lastFromSelf: false, isLastSeen: false });

  assert.equal(
    findLastOutgoingMessageIndex(
      [{ author_id: "self" }, { author_id: "peer1" }, { author_id: "self" }, { author_id: "peer1" }],
      "self"
    ),
    2
  );
});
