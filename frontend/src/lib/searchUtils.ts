import type { SearchResultDTO } from "./types";

export interface SnippetPart {
  text: string;
  highlight: boolean;
}

/** Splits server `[[match]]` headline markers into safe React text runs without HTML injection. */
export function parseSnippetHighlights(raw?: string): SnippetPart[] {
  if (!raw) return [];
  const parts: SnippetPart[] = [];
  let cursor = 0;

  while (cursor < raw.length) {
    const start = raw.indexOf("[[", cursor);
    if (start === -1) {
      parts.push({ text: raw.slice(cursor), highlight: false });
      break;
    }
    if (start > cursor) {
      parts.push({ text: raw.slice(cursor, start), highlight: false });
    }
    const end = raw.indexOf("]]", start + 2);
    if (end === -1) {
      parts.push({ text: raw.slice(start + 2), highlight: false });
      break;
    }
    const inner = raw.slice(start + 2, end);
    if (inner.length > 0) {
      parts.push({ text: inner, highlight: true });
    }
    cursor = end + 2;
  }

  return parts.filter((p) => p.text.length > 0);
}

export function getSearchKindMeta(kind: SearchResultDTO["kind"]): {
  label: string;
  badgeClass: string;
} {
  switch (kind) {
    case "message":
      return {
        label: "Message",
        badgeClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-200",
      };
    case "page":
      return {
        label: "Doc / Sheet",
        badgeClass: "border-sky-500/35 bg-sky-500/15 text-sky-200",
      };
    case "task":
      return {
        label: "Issue",
        badgeClass: "border-indigo-500/35 bg-indigo-500/15 text-indigo-200",
      };
    case "asset":
      return {
        label: "Media",
        badgeClass: "border-pink-500/35 bg-pink-500/15 text-pink-200",
      };
    case "user":
      return {
        label: "Person",
        badgeClass: "border-cyan-500/35 bg-cyan-500/15 text-cyan-200",
      };
    case "channel":
      return {
        label: "Channel",
        badgeClass: "border-zinc-700 bg-zinc-900 text-zinc-200",
      };
    case "git_repo":
      return {
        label: "Git Repo",
        badgeClass: "border-amber-500/35 bg-amber-500/15 text-amber-200",
      };
    case "work_group":
    default:
      return {
        label: "Group",
        badgeClass: "border-zinc-700 bg-zinc-900 text-zinc-200",
      };
  }
}
