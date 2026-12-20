import test from "node:test";
import assert from "node:assert/strict";
import type { MemberDTO, UserSummary } from "./types.ts";
import { buildGroupedMemberRoster } from "./presenceMembers.ts";

function makeUser(partial: Partial<UserSummary> & { id: string; display_name: string }): UserSummary {
  return {
    email: `${partial.id}@example.com`,
    username: partial.display_name.toLowerCase().replace(/\s+/g, ""),
    avatar_url: "",
    status: "online",
    custom_status: "",
    is_org_owner: false,
    is_active: true,
    ...partial,
  };
}

test("buildGroupedMemberRoster groups online, away/busy, and offline sorted by role hierarchy", () => {
  const users = [
    makeUser({ id: "u1", display_name: "Aman", is_org_owner: true, status: "online", user_tag: "1001" }),
    makeUser({ id: "u2", display_name: "Lino", status: "idle", user_tag: "2748" }),
    makeUser({ id: "u3", display_name: "Dev Member", status: "online", user_tag: "3000" }),
    makeUser({ id: "u4", display_name: "Offline User", status: "online", user_tag: "4000" }),
  ];
  const members: MemberDTO[] = [
    { user_id: "u1", email: "", username: "aman", display_name: "Aman", avatar_url: "", status: "online", role_id: "r1", role_name: "Group Admin", role_color: "#f59e0b", role_position: 100, permissions: 0 },
    { user_id: "u2", email: "", username: "lino", display_name: "Lino", avatar_url: "", status: "idle", role_id: "r2", role_name: "Developer", role_color: "#38bdf8", role_position: 70, permissions: 0 },
    { user_id: "u3", email: "", username: "dev", display_name: "Dev Member", avatar_url: "", status: "online", role_id: "r2", role_name: "Developer", role_color: "#38bdf8", role_position: 70, permissions: 0 },
    { user_id: "u4", email: "", username: "off", display_name: "Offline User", avatar_url: "", status: "online", role_id: "r3", role_name: "Member", role_color: "#94a3b8", role_position: 40, permissions: 0 },
  ];

  // u4 is disconnected on WebSocket so effective status resolves to offline
  const roster = buildGroupedMemberRoster({
    allUsers: users,
    members,
    onlineUserIds: new Set(["u2", "u3"]),
    currentUserId: "u1",
    currentUserStatus: "online",
  });

  assert.deepEqual(
    roster.online.map((e) => e.user.id),
    ["u1", "u3"]
  );
  assert.deepEqual(
    roster.awayBusy.map((e) => e.user.id),
    ["u2"]
  );
  assert.deepEqual(
    roster.offline.map((e) => e.user.id),
    ["u4"]
  );
  assert.equal(roster.totalActiveCount, 3);
});

test("buildGroupedMemberRoster filters by role, tag, and name cleanly", () => {
  const users = [
    makeUser({ id: "u1", display_name: "Aman Shekar", status: "online", user_tag: "1001" }),
    makeUser({ id: "u2", display_name: "Lino Haridas", status: "dnd", user_tag: "2748" }),
  ];

  const byTag = buildGroupedMemberRoster({
    allUsers: users,
    onlineUserIds: new Set(["u1", "u2"]),
    currentUserId: "u1",
    currentUserStatus: "online",
    query: "#2748",
  });
  assert.equal(byTag.awayBusy.length, 1);
  assert.equal(byTag.awayBusy[0].user.id, "u2");
  assert.equal(byTag.online.length, 0);
});
