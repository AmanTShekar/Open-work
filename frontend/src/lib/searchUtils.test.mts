import test from "node:test";
import assert from "node:assert/strict";
import { getSearchKindMeta, parseSnippetHighlights } from "./searchUtils.ts";

test("parseSnippetHighlights parses [[match]] tokens cleanly without HTML injection", () => {
  const parts = parseSnippetHighlights("Budget [[audit]] and [[profit spend]] report");
  assert.deepEqual(parts, [
    { text: "Budget ", highlight: false },
    { text: "audit", highlight: true },
    { text: " and ", highlight: false },
    { text: "profit spend", highlight: true },
    { text: " report", highlight: false },
  ]);

  assert.deepEqual(parseSnippetHighlights("unclosed [[token"), [
    { text: "unclosed ", highlight: false },
    { text: "token", highlight: false },
  ]);

  assert.deepEqual(parseSnippetHighlights(""), []);
});

test("getSearchKindMeta returns semantic labels for all global search entity types", () => {
  assert.equal(getSearchKindMeta("message").label, "Message");
  assert.equal(getSearchKindMeta("page").label, "Doc / Sheet");
  assert.equal(getSearchKindMeta("task").label, "Issue");
  assert.equal(getSearchKindMeta("asset").label, "Media");
  assert.equal(getSearchKindMeta("git_repo").label, "Git Repo");
});
