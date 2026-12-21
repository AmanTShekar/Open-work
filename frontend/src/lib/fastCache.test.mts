import test from "node:test";
import assert from "node:assert/strict";
import {
  applyTaskOptimisticPatches,
  capCachedMessages,
  getFastCacheSync,
  isCacheEntryFresh,
  markOptimisticMessageState,
  omitTaskPatch,
  reconcileServerMessage,
  setFastCache,
  clearAllFastCache,
  upsertOptimisticMessage,
} from "./fastCache.ts";
import type { MessageDTO, TaskDTO } from "./types.ts";

function makeMessage(overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id: overrides.id || "m1",
    channel_id: overrides.channel_id || "ch1",
    author_id: "author_id" in overrides ? overrides.author_id ?? null : "u1",
    author_username: overrides.author_username || "aman",
    author_name: overrides.author_name || "Aman",
    parent_message_id: overrides.parent_message_id || null,
    kind: overrides.kind || "text",
    body: overrides.body || "hello",
    metadata: overrides.metadata || {},
    reply_count: overrides.reply_count ?? 0,
    reactions: overrides.reactions || [],
    edited_at: overrides.edited_at || null,
    created_at: overrides.created_at || "2026-12-21T10:00:00Z",
  };
}

function makeTask(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: overrides.id || "t1",
    work_group_id: "wg1",
    code: "ENG-1",
    title: overrides.title || "Build fast cache",
    description: "",
    issue_type: "task",
    status: overrides.status || "todo",
    priority: overrides.priority || "medium",
    story_points: 2,
    sprint_id: null,
    position: 0,
    parent_task_id: null,
    reporter_id: "u1",
    external_jira_key: "",
    external_jira_url: "",
    due_at: null,
    recurrence_rule: "",
    tags: [],
    assignee_ids: [],
    blocked_by_ids: [],
    comment_count: 0,
    subtask_count: 0,
    subtask_done_count: 0,
    created_at: "2026-12-21T10:00:00Z",
    updated_at: "2026-12-21T10:00:00Z",
  };
}

test("capCachedMessages strips optimistic placeholders, deduplicates, and trims tail cleanly", () => {
  const list = [
    makeMessage({ id: "m1" }),
    makeMessage({ id: "m2" }),
    makeMessage({ id: "__opt__123", metadata: { client_nonce: "123", _optimistic_state: "sending" } }),
    makeMessage({ id: "m2", body: "m2 updated" }),
    makeMessage({ id: "m3" }),
    makeMessage({ id: "m4" }),
  ];

  const capped = capCachedMessages(list, 3);
  assert.deepEqual(
    capped.map((m) => [m.id, m.body]),
    [
      ["m2", "m2 updated"],
      ["m3", "hello"],
      ["m4", "hello"],
    ]
  );
});

test("reconcileServerMessage replaces optimistic placeholder via client_nonce without duplication", () => {
  const opt = makeMessage({
    id: "__opt__nonce-42",
    body: "Ship it!",
    metadata: { client_nonce: "nonce-42", _optimistic_state: "sending" },
  });
  let list = upsertOptimisticMessage([makeMessage({ id: "m1" })], opt);
  list = markOptimisticMessageState(list, "__opt__nonce-42", "failed");
  assert.equal(list[1].metadata._optimistic_state, "failed");

  const real = makeMessage({
    id: "m-real-99",
    body: "Ship it!",
    metadata: { client_nonce: "nonce-42" },
  });

  // First arrival (e.g. WebSocket broadcast) replaces temp item cleanly
  const afterWs = reconcileServerMessage(list, real);
  assert.deepEqual(afterWs.map((m) => m.id), ["m1", "m-real-99"]);

  // Second arrival (HTTP POST response) stays idempotent
  const afterHttp = reconcileServerMessage(afterWs, real);
  assert.deepEqual(afterHttp.map((m) => m.id), ["m1", "m-real-99"]);
});

test("applyTaskOptimisticPatches and omitTaskPatch overlay status/priority without mutating inputs", () => {
  const initial = [makeTask({ id: "t1", status: "todo" }), makeTask({ id: "t2", status: "in_progress" })];
  const patches = { t1: { status: "done" as const, priority: "high" as const } };

  const patched = applyTaskOptimisticPatches(initial, patches);
  assert.equal(patched[0].status, "done");
  assert.equal(patched[0].priority, "high");
  assert.equal(patched[1].status, "in_progress");
  assert.equal(initial[0].status, "todo");

  const cleared = omitTaskPatch(patches, "t1");
  assert.deepEqual(cleared, {});
  assert.equal(applyTaskOptimisticPatches(initial, cleared), initial);
});

test("memory fast cache enforces freshness and clean purge", () => {
  clearAllFastCache();
  assert.equal(isCacheEntryFresh(1000, 500, 1400), true);
  assert.equal(isCacheEntryFresh(1000, 500, 1600), false);

  setFastCache("ws:u1", { ok: true });
  assert.deepEqual(getFastCacheSync<{ ok: boolean }>("ws:u1"), { ok: true });
  clearAllFastCache();
  assert.equal(getFastCacheSync("ws:u1"), null);
});
