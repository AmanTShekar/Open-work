import type {
  PageAccessScope,
  PageDTO,
  PageEditScope,
  RoleDTO,
} from "./types";

const PERM_EDIT_DOCS = BigInt(1) << BigInt(5);
const PERM_ADMINISTRATOR = BigInt(1) << BigInt(50);

function roleCanEditDocs(permissions: number): boolean {
  const mask = BigInt(permissions);
  return (mask & PERM_ADMINISTRATOR) !== BigInt(0) || (mask & PERM_EDIT_DOCS) !== BigInt(0);
}

export interface PageAccessConfig {
  parentId: string | null;
  accessScope: PageAccessScope;
  minRolePosition: number;
  allowedRoleIDs: string[];
  editScope: PageEditScope;
  editMinRolePosition: number;
  editRoleIDs: string[];
}

export function findGroupDocEditorRoles(roles: RoleDTO[]): RoleDTO[] {
  return [...roles]
    .filter((r) => roleCanEditDocs(r.permissions))
    .sort((a, b) => b.position - a.position);
}

export function resolveRoleNames(roleIds: string[] | undefined, roles: RoleDTO[]): string[] {
  if (!roleIds || roleIds.length === 0) return [];
  const map = new Map(roles.map((r) => [r.id, r.name]));
  return roleIds.map((id) => map.get(id)).filter((n): n is string => Boolean(n));
}

export function summarizePageVisibility(
  config: Pick<PageAccessConfig, "accessScope" | "minRolePosition" | "allowedRoleIDs">,
  roles: RoleDTO[]
): { label: string; shortLabel: string; tone: "group" | "roles" | "private" } {
  if (config.accessScope === "author_only") {
    return {
      label: "Private to Author Only",
      shortLabel: "Author Only",
      tone: "private",
    };
  }
  if (config.accessScope === "role_level") {
    const names = resolveRoleNames(config.allowedRoleIDs, roles);
    if (names.length > 0) {
      return {
        label: `Visible to roles: ${names.join(", ")}`,
        shortLabel: names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : ""),
        tone: "roles",
      };
    }
    if (config.minRolePosition > 0) {
      const floor = roles
        .filter((r) => r.position >= config.minRolePosition)
        .sort((a, b) => a.position - b.position)[0];
      const lbl = floor ? `${floor.name}+` : `Level ${config.minRolePosition}+`;
      return {
        label: `Visible to ${lbl}`,
        shortLabel: lbl,
        tone: "roles",
      };
    }
    return { label: "Visible to Selected Roles", shortLabel: "Roles Only", tone: "roles" };
  }
  return {
    label: "Shows in Docs & Sheets for Group Members",
    shortLabel: "All Group",
    tone: "group",
  };
}

export function summarizePageEditRights(
  config: Pick<PageAccessConfig, "editScope" | "editMinRolePosition" | "editRoleIDs">,
  roles: RoleDTO[],
  authorHandle?: string
): { label: string; shortLabel: string; tone: "open" | "roles" | "author" } {
  if (config.editScope === "author_only") {
    return {
      label: authorHandle
        ? `Author Only (@${authorHandle}) — others view Read-Only`
        : "Author Only — others view Read-Only",
      shortLabel: "Author Only",
      tone: "author",
    };
  }
  if (config.editScope === "roles") {
    const names = resolveRoleNames(config.editRoleIDs, roles);
    if (names.length > 0) {
      return {
        label: `Editable by Author + ${names.join(", ")}`,
        shortLabel: `Edit: ${names.slice(0, 2).join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}`,
        tone: "roles",
      };
    }
    if (config.editMinRolePosition > 0) {
      return {
        label: `Editable by role level ${config.editMinRolePosition}+`,
        shortLabel: `Edit Lv.${config.editMinRolePosition}+`,
        tone: "roles",
      };
    }
    return { label: "Editable by Selected Roles", shortLabel: "Edit: Roles", tone: "roles" };
  }

  const editorRoleNames = findGroupDocEditorRoles(roles).map((r) => r.name);
  return {
    label:
      editorRoleNames.length > 0
        ? `Editable by Group Editors (${editorRoleNames.join(", ")})`
        : "Editable by Group Editors",
    shortLabel: "Group Editors",
    tone: "open",
  };
}

export function describePagePlacement(parentId: string | null | undefined, pages: PageDTO[]): string {
  if (!parentId) return "Top-level (Docs & Sheets)";
  const parent = pages.find((p) => p.id === parentId);
  return parent ? `Under "${parent.title}"` : "Sub-page";
}

export function accessConfigFromPage(page: PageDTO): PageAccessConfig {
  return {
    parentId: page.parent_id ?? null,
    accessScope: page.access_scope || "group",
    minRolePosition: page.min_role_position || 0,
    allowedRoleIDs: page.allowed_role_ids || [],
    editScope: page.edit_scope || "group",
    editMinRolePosition: page.edit_min_role_position || 0,
    editRoleIDs: page.edit_role_ids || [],
  };
}
