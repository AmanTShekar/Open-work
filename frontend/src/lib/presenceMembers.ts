import type { MemberDTO, UserSummary } from "./types";

export type PresenceBucket = "online" | "away_busy" | "offline";

export interface RosterEntry {
  user: UserSummary;
  member?: MemberDTO;
  isSelf: boolean;
  isConnected: boolean;
  effectiveStatus: UserSummary["status"];
  bucket: PresenceBucket;
  rolePosition: number;
}

const VALID_STATUSES = new Set<UserSummary["status"]>(["online", "idle", "dnd", "offline"]);

function resolveEffectiveMemberStatus(
  rawStatus: string | undefined,
  isConnected: boolean
): UserSummary["status"] {
  const chosen: UserSummary["status"] = VALID_STATUSES.has(rawStatus as UserSummary["status"])
    ? (rawStatus as UserSummary["status"])
    : "offline";
  if (!isConnected) return "offline";
  return chosen === "offline" ? "offline" : chosen;
}

function classifyPresenceBucket(status: UserSummary["status"]): PresenceBucket {
  if (status === "online") return "online";
  if (status === "idle" || status === "dnd") return "away_busy";
  return "offline";
}

function statusOrderRank(status: UserSummary["status"]): number {
  switch (status) {
    case "online":
      return 0;
    case "dnd":
      return 1;
    case "idle":
      return 2;
    default:
      return 3;
  }
}

/**
 * Builds and sorts Discord-style active (`online`), away/busy (`dnd`/`idle`), and `offline`
 * roster sections ordered by effective status, role hierarchy position, and display name.
 */
export function buildGroupedMemberRoster(params: {
  allUsers: ReadonlyArray<UserSummary>;
  members?: ReadonlyArray<MemberDTO>;
  onlineUserIds: ReadonlySet<string>;
  currentUserId: string;
  currentUserStatus?: UserSummary["status"];
  query?: string;
}): {
  online: RosterEntry[];
  awayBusy: RosterEntry[];
  offline: RosterEntry[];
  totalActiveCount: number;
} {
  const memberByUserId = new Map((params.members || []).map((m) => [m.user_id, m]));
  const userById = new Map(params.allUsers.filter((u) => u.is_active).map((u) => [u.id, u]));

  const scopedUsers: UserSummary[] =
    params.members && params.members.length > 0
      ? params.members
          .map((m) => userById.get(m.user_id))
          .filter((u): u is UserSummary => Boolean(u))
      : Array.from(userById.values());

  const q = (params.query || "").trim().toLowerCase().replace(/^@/, "");
  const entries: RosterEntry[] = [];

  for (const u of scopedUsers) {
    const member = memberByUserId.get(u.id);
    if (q) {
      const tag = `${u.username}#${u.user_tag || ""}`.toLowerCase();
      const role = (member?.role_name || "").toLowerCase();
      const hit =
        u.display_name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.user_tag || "").toLowerCase().includes(q.replace(/^#/, "")) ||
        tag.includes(q) ||
        role.includes(q);
      if (!hit) continue;
    }

    const isSelf = u.id === params.currentUserId;
    const rawStatus = isSelf && params.currentUserStatus ? params.currentUserStatus : u.status;
    const isConnected = isSelf ? rawStatus !== "offline" : params.onlineUserIds.has(u.id);
    const effectiveStatus = resolveEffectiveMemberStatus(rawStatus, isConnected);
    const rolePosition = member?.role_position ?? (u.is_org_owner ? 999 : 0);

    entries.push({
      user: isSelf && params.currentUserStatus ? { ...u, status: params.currentUserStatus } : u,
      member,
      isSelf,
      isConnected,
      effectiveStatus,
      bucket: classifyPresenceBucket(effectiveStatus),
      rolePosition,
    });
  }

  entries.sort((a, b) => {
    const statusDiff = statusOrderRank(a.effectiveStatus) - statusOrderRank(b.effectiveStatus);
    if (statusDiff !== 0) return statusDiff;
    const ownerDiff = Number(b.user.is_org_owner) - Number(a.user.is_org_owner);
    if (ownerDiff !== 0) return ownerDiff;
    const posDiff = b.rolePosition - a.rolePosition;
    if (posDiff !== 0) return posDiff;
    return a.user.display_name.localeCompare(b.user.display_name);
  });

  const online: RosterEntry[] = [];
  const awayBusy: RosterEntry[] = [];
  const offline: RosterEntry[] = [];
  for (const entry of entries) {
    if (entry.bucket === "online") online.push(entry);
    else if (entry.bucket === "away_busy") awayBusy.push(entry);
    else offline.push(entry);
  }

  return {
    online,
    awayBusy,
    offline,
    totalActiveCount: online.length + awayBusy.length,
  };
}
