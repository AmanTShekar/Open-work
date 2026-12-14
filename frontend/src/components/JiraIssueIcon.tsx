"use client";

import React from "react";
import { Bookmark, Bug, CheckSquare, GitCommitHorizontal, Zap } from "lucide-react";
import { getIssueTypeMeta } from "@/lib/jiraHelpers";
import type { IssueType } from "@/lib/types";

export function JiraIssueIcon({
  issueType = "task",
  className = "w-3.5 h-3.5",
}: {
  issueType?: IssueType | string;
  className?: string;
}) {
  switch (issueType) {
    case "epic":
      return <Zap className={`${className} text-purple-400 shrink-0`} aria-label="Epic" />;
    case "story":
      return <Bookmark className={`${className} text-emerald-400 shrink-0`} aria-label="Story" />;
    case "bug":
      return <Bug className={`${className} text-red-400 shrink-0`} aria-label="Bug" />;
    case "subtask":
      return <GitCommitHorizontal className={`${className} text-zinc-400 shrink-0`} aria-label="Subtask" />;
    default:
      return <CheckSquare className={`${className} text-sky-400 shrink-0`} aria-label="Task" />;
  }
}

export function IssueTypeBadge({ issueType = "task" }: { issueType?: IssueType | string }) {
  const meta = getIssueTypeMeta(issueType);
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}>
      <JiraIssueIcon issueType={issueType} className="w-3 h-3" />
      <span>{meta.label}</span>
    </span>
  );
}
