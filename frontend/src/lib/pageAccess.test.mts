import test from "node:test";
import assert from "node:assert/strict";
import { PERM, type PageDTO, type RoleDTO } from "./types.ts";
import {
  accessConfigFromPage,
  describePagePlacement,
  findGroupDocEditorRoles,
  summarizePageEditRights,
  summarizePageVisibility,
} from "./pageAccess.ts";

const ROLES: RoleDTO[] = [
  { id: "r1", work_group_id: "wg1", name: "Group Admin", color: "#f59e0b", permissions: PERM.ADMINISTRATOR, position: 100, is_default: false },
  { id: "r2", work_group_id: "wg1", name: "Editor", color: "#38bdf8", permissions: PERM.VIEW_DOCS | PERM.EDIT_DOCS, position: 70, is_default: false },
  { id: "r3", work_group_id: "wg1", name: "Guest Viewer", color: "#94a3b8", permissions: PERM.VIEW_DOCS, position: 20, is_default: true },
];

test("summarizePageVisibility and summarizePageEditRights describe group, role, and author_only cleanly", () => {
  const authorSummary = summarizePageEditRights(
    { editScope: "author_only", editMinRolePosition: 0, editRoleIDs: [] },
    ROLES,
    "aman"
  );
  assert.equal(authorSummary.tone, "author");
  assert.ok(authorSummary.label.includes("@aman"));

  const visRoles = summarizePageVisibility(
    { accessScope: "role_level", minRolePosition: 0, allowedRoleIDs: ["r2"] },
    ROLES
  );
  assert.equal(visRoles.tone, "roles");
  assert.equal(visRoles.shortLabel, "Editor");

  const editGroup = summarizePageEditRights(
    { editScope: "group", minRolePosition: 0, editMinRolePosition: 0, editRoleIDs: [] } as never,
    ROLES
  );
  assert.equal(editGroup.tone, "open");
  assert.ok(editGroup.label.includes("Group Admin, Editor"));
  assert.deepEqual(
    findGroupDocEditorRoles(ROLES).map((r) => r.name),
    ["Group Admin", "Editor"]
  );
});

test("describePagePlacement and accessConfigFromPage extract defaults safely", () => {
  const parent: PageDTO = {
    id: "p1",
    work_group_id: "wg1",
    parent_id: null,
    title: "Handbook",
    icon: "overview",
    doc_type: "doc",
    position: 0,
    updated_at: "2026-12-20T00:00:00Z",
  };
  assert.equal(describePagePlacement(null, [parent]), "Top-level (Docs & Sheets)");
  assert.equal(describePagePlacement("p1", [parent]), 'Under "Handbook"');

  const cfg = accessConfigFromPage(parent);
  assert.equal(cfg.accessScope, "group");
  assert.equal(cfg.editScope, "group");
  assert.deepEqual(cfg.allowedRoleIDs, []);
  assert.deepEqual(cfg.editRoleIDs, []);
});
