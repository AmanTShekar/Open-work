"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Code2,
  Copy,
  Edit3,
  FileCode2,
  Folder,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  History,
  KeyRound,
  Lock,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { CustomSelect } from "./CustomSelect";
import type {
  ChannelDTO,
  CodeRemarkDTO,
  GitBranchDTO,
  GitCommitDTO,
  GitFileContentDTO,
  GitPullRequestDTO,
  GitTreeEntryDTO,
  PushEventDTO,
  RepoAccessDTO,
  RepoDTO,
  UserSummary,
} from "@/lib/types";

interface CodeRemarksBoxProps {
  remarks: CodeRemarkDTO[];
  remarkFile: string;
  remarkLine: number;
  remarkBody: string;
  emptyHint?: string;
  onChangeFile: (val: string) => void;
  onChangeLine: (val: number) => void;
  onChangeBody: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onToggleResolve: (remarkId: string) => Promise<void>;
}

function CodeRemarksBox({
  remarks,
  remarkFile,
  remarkLine,
  remarkBody,
  emptyHint = "No remarks yet. Click any line number above to target a line.",
  onChangeFile,
  onChangeLine,
  onChangeBody,
  onSubmit,
  onToggleResolve,
}: CodeRemarksBoxProps) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
        <MessageSquarePlus className="w-4 h-4 text-indigo-400" /> Code Review Remarks ({remarks.length})
      </div>
      <div className="space-y-2 max-h-48 overflow-y-auto">
        {remarks.map((r) => (
          <div
            key={r.id}
            className={`rounded-lg border p-2.5 text-xs space-y-1 ${
              r.resolved ? "border-zinc-800/60 opacity-60" : "border-zinc-800 bg-zinc-950/60"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-200">
                @{r.author_username} · <span className="font-mono text-indigo-300">{r.file_path}:{r.line_number}</span>
              </span>
              <button
                type="button"
                onClick={() => onToggleResolve(r.id)}
                title={r.resolved ? "Reopen remark" : "Mark resolved"}
                className={r.resolved ? "text-emerald-400" : "text-zinc-500 hover:text-emerald-400"}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-zinc-300">{r.body}</p>
          </div>
        ))}
        {remarks.length === 0 && <p className="text-xs text-zinc-500">{emptyHint}</p>}
      </div>
      <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
        <input
          type="text"
          value={remarkFile}
          onChange={(e) => onChangeFile(e.target.value)}
          placeholder="File path"
          className="w-36 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs font-mono"
        />
        <input
          type="number"
          min={0}
          value={remarkLine}
          onChange={(e) => onChangeLine(Math.max(0, Number(e.target.value)))}
          placeholder="Line"
          className="w-20 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs font-mono"
        />
        <input
          type="text"
          required
          value={remarkBody}
          onChange={(e) => onChangeBody(e.target.value)}
          placeholder="Leave a code review remark..."
          className="flex-1 min-w-[180px] rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs"
        />
        <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white">
          Remark
        </button>
      </form>
    </div>
  );
}

interface GitHubPanelProps {
  groupId: string;
  allUsers: UserSummary[];
  canMaintain: boolean;
  lastWsEvent?: { type: string; channel_id?: string; payload?: unknown; seq: number } | null;
}

type GitSubTab = "tree" | "commits" | "pulls" | "access" | "pushes";

export function GitHubPanel({ groupId, allUsers, canMaintain, lastWsEvent }: GitHubPanelProps) {
  const [repos, setRepos] = useState<RepoDTO[]>([]);
  const [giteaConfigured, setGiteaConfigured] = useState(false);
  const [channels, setChannels] = useState<ChannelDTO[]>([]);
  const [activeRepoId, setActiveRepoId] = useState("");
  const [subTab, setSubTab] = useState<GitSubTab>("tree");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  // Create Repo modal
  const [showNewRepo, setShowNewRepo] = useState(false);
  const [repoName, setRepoName] = useState("");
  const [repoDesc, setRepoDesc] = useState("");
  const [repoPrivate, setRepoPrivate] = useState(true);
  const [repoFeedChId, setRepoFeedChId] = useState("");

  // SSH Key modal
  const [showSSHModal, setShowSSHModal] = useState(false);
  const [gitProfile, setGitProfile] = useState<{ gitea_username: string; ssh_public_key: string; gitea_url: string } | null>(null);
  const [sshKeyInput, setSshKeyInput] = useState("");

  // Worktree & Code Editor state
  const [branches, setBranches] = useState<GitBranchDTO[]>([]);
  const [branch, setBranch] = useState("main");
  const [treePath, setTreePath] = useState("");
  const [entries, setEntries] = useState<GitTreeEntryDTO[]>([]);
  const [openFile, setOpenFile] = useState<GitFileContentDTO | null>(null);
  const [editingCode, setEditingCode] = useState(false);
  const [codeDraft, setCodeDraft] = useState("");
  const [commitMsg, setCommitMsg] = useState("");
  const [showNewFile, setShowNewFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState("");
  const [newFileContent, setNewFileContent] = useState("");
  const [newFileMsg, setNewFileMsg] = useState("");

  // Commits, Diffs & Remarks
  const [commits, setCommits] = useState<GitCommitDTO[]>([]);
  const [selectedCommitSha, setSelectedCommitSha] = useState("");
  const [diffText, setDiffText] = useState("");
  const [remarks, setRemarks] = useState<CodeRemarkDTO[]>([]);
  const [remarkLine, setRemarkLine] = useState<number>(0);
  const [remarkFile, setRemarkFile] = useState<string>("");
  const [remarkBody, setRemarkBody] = useState("");

  // Pull Requests
  const [pulls, setPulls] = useState<GitPullRequestDTO[]>([]);
  const [prState, setPrState] = useState<"open" | "closed">("open");
  const [showNewPR, setShowNewPR] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prHead, setPrHead] = useState("");
  const [prBase, setPrBase] = useState("main");
  const [prBody, setPrBody] = useState("");

  // Access & Push Audit
  const [accessList, setAccessList] = useState<RepoAccessDTO[]>([]);
  const [grantUserId, setGrantUserId] = useState("");
  const [grantPerm, setGrantPerm] = useState<"read" | "write" | "maintain">("write");
  const [pushEvents, setPushEvents] = useState<PushEventDTO[]>([]);

  const loadedRepoIdRef = useRef("");

  async function loadRepos() {
    const [rRes, chRes] = await Promise.all([api.listRepos(groupId), api.listChannels(groupId)]);
    setRepos(rRes.repos);
    setGiteaConfigured(rRes.gitea_configured);
    setChannels(chRes.channels.filter((c) => c.kind === "text" || c.kind === "git_feed"));
    if (!activeRepoId && rRes.repos.length > 0) {
      setActiveRepoId(rRes.repos[0].id);
    }
  }

  useEffect(() => {
    loadedRepoIdRef.current = "";
    setActiveRepoId("");
    loadRepos().catch((e) => setError(e instanceof Error ? e.message : "Failed to load repositories"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  const activeRepo = repos.find((r) => r.id === activeRepoId);
  const activeRepoID = activeRepo?.id || "";
  const activeDefaultBranch = activeRepo?.default_branch || "main";

  // Reset worktree/diff state ONLY when switching to a different repo (not when loadRepos refreshes metadata)
  useEffect(() => {
    if (!activeRepoID) return;
    if (loadedRepoIdRef.current === activeRepoID) return;
    loadedRepoIdRef.current = activeRepoID;
    setBranch(activeDefaultBranch);
    setPrBase(activeDefaultBranch);
    setTreePath("");
    setOpenFile(null);
    setEditingCode(false);
    setShowNewFile(false);
    setSelectedCommitSha("");
    setDiffText("");
    api
      .getRepoBranches(groupId, activeRepoID)
      .then((res) => {
        setBranches(res.branches);
        const nonDefault = res.branches.find((b) => b.name !== activeDefaultBranch);
        setPrHead(nonDefault ? nonDefault.name : activeDefaultBranch);
      })
      .catch(() => {
        setBranches([{ name: activeDefaultBranch, protected: true }]);
        setPrHead("");
      });
  }, [groupId, activeRepoID, activeDefaultBranch]);

  useEffect(() => {
    if (!activeRepoID) return;
    if (subTab === "tree") {
      api.getRepoTree(groupId, activeRepoID, branch, treePath)
        .then((res) => setEntries(res.entries))
        .catch(() => setEntries([]));
    } else if (subTab === "commits") {
      api.getRepoCommits(groupId, activeRepoID, branch).then((r) => setCommits(r.commits)).catch(() => setCommits([]));
      api.listCodeRemarks(groupId, activeRepoID).then((r) => setRemarks(r.remarks)).catch(() => {});
    } else if (subTab === "pulls") {
      api.listPullRequests(groupId, activeRepoID, prState).then((r) => setPulls(r.pull_requests)).catch(() => setPulls([]));
    } else if (subTab === "access") {
      api.listRepoAccess(groupId, activeRepoID).then((r) => setAccessList(r.access_list)).catch(() => {});
    } else if (subTab === "pushes") {
      api.listRepoPushEvents(groupId, activeRepoID).then((r) => setPushEvents(r.push_events)).catch(() => {});
    }
  }, [groupId, activeRepoID, subTab, branch, treePath, prState]);

  // Live WebSocket auto-refresh when Git webhook cards arrive for the active repository or feed channel
  useEffect(() => {
    if (!activeRepoID || !lastWsEvent || lastWsEvent.type !== "message.created") return;
    const payload = lastWsEvent.payload as { kind?: string; channel_id?: string; metadata?: { repo_id?: string } } | undefined;
    if (!payload || payload.kind !== "git_event") return;
    const matchesRepo = payload.metadata?.repo_id === activeRepoID;
    const matchesFeed =
      Boolean(activeRepo?.feed_channel_id) &&
      (payload.channel_id === activeRepo?.feed_channel_id || lastWsEvent.channel_id === activeRepo?.feed_channel_id);
    if (!matchesRepo && !matchesFeed) return;

    api.getRepoBranches(groupId, activeRepoID).then((res) => setBranches(res.branches)).catch(() => {});
    if (subTab === "pushes") {
      api.listRepoPushEvents(groupId, activeRepoID).then((r) => setPushEvents(r.push_events)).catch(() => {});
    } else if (subTab === "commits") {
      api.getRepoCommits(groupId, activeRepoID, branch).then((r) => setCommits(r.commits)).catch(() => {});
    } else if (subTab === "pulls") {
      api.listPullRequests(groupId, activeRepoID, prState).then((r) => setPulls(r.pull_requests)).catch(() => {});
    }
  }, [lastWsEvent, groupId, activeRepoID, activeRepo?.feed_channel_id, subTab, branch, prState]);

  async function handleCreateRepo(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await api.createRepo(groupId, {
        name: repoName.trim(),
        description: repoDesc.trim(),
        is_private: repoPrivate,
        feed_channel_id: repoFeedChId || null,
      });
      setRepoName("");
      setRepoDesc("");
      setShowNewRepo(false);
      await loadRepos();
      setActiveRepoId(res.repo.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create repo");
    }
  }

  async function openSSHSettings() {
    const p = await api.getMyGitProfile();
    setGitProfile(p);
    setSshKeyInput(p.ssh_public_key || "");
    setShowSSHModal(true);
  }

  async function saveSSHKey(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.addMySSHKey("OpenWork Workstation", sshKeyInput);
      setShowSSHModal(false);
      setInfoMsg("SSH public key synced to Gitea.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save SSH key");
    }
  }

  async function viewFile(filePath: string) {
    if (!activeRepo) return;
    setError("");
    try {
      const res = await api.getRepoFile(groupId, activeRepo.id, branch, filePath);
      setOpenFile(res.file);
      setCodeDraft(res.file.content);
      setEditingCode(false);
      setRemarkFile(res.file.path);
      setRemarkLine(0);
      const rRes = await api.listCodeRemarks(groupId, activeRepo.id, "file", branch);
      setRemarks(rRes.remarks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load file");
    }
  }

  async function handleCommitFile(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRepo || !openFile) return;
    setError("");
    try {
      await api.commitRepoFile(groupId, activeRepo.id, {
        branch,
        path: openFile.path,
        content: codeDraft,
        message: commitMsg.trim(),
        sha: openFile.sha,
      });
      setEditingCode(false);
      setCommitMsg("");
      setInfoMsg(`Committed changes to ${openFile.path} on ${branch}`);
      await viewFile(openFile.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Commit failed");
    }
  }

  async function handleCreateFile(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRepo) return;
    const cleanPath = newFilePath.trim().replace(/^\/+/, "");
    if (!cleanPath) {
      setError("File path is required");
      return;
    }
    setError("");
    try {
      await api.commitRepoFile(groupId, activeRepo.id, {
        branch,
        path: cleanPath,
        content: newFileContent,
        message: newFileMsg.trim() || `Add ${cleanPath}`,
        sha: "",
      });
      setShowNewFile(false);
      setNewFilePath("");
      setNewFileContent("");
      setNewFileMsg("");
      setInfoMsg(`Created ${cleanPath} on ${branch}`);
      api.getRepoTree(groupId, activeRepo.id, branch, treePath).then((res) => setEntries(res.entries)).catch(() => {});
      await viewFile(cleanPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create file");
    }
  }

  async function openCommitDiff(sha: string) {
    if (!activeRepo) return;
    setSelectedCommitSha(sha);
    setDiffText("");
    setRemarkFile("commit-diff");
    setRemarkLine(0);
    try {
      const [dRes, rRes] = await Promise.all([
        api.getCommitDiff(groupId, activeRepo.id, sha),
        api.listCodeRemarks(groupId, activeRepo.id, "commit", sha),
      ]);
      setDiffText(dRes.diff);
      setRemarks(rRes.remarks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch diff");
    }
  }

  async function submitRemark(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRepo || !remarkBody.trim()) return;
    setError("");
    try {
      const refType = subTab === "commits" && selectedCommitSha ? "commit" : "file";
      const refId = refType === "commit" ? selectedCommitSha : branch;
      const filePath = remarkFile || openFile?.path || "diff";
      const res = await api.createCodeRemark(groupId, activeRepo.id, {
        ref_type: refType,
        ref_id: refId,
        file_path: filePath,
        line_number: remarkLine,
        body: remarkBody.trim(),
      });
      setRemarks((prev) => [...prev, res.remark]);
      setRemarkBody("");
      setRemarkLine(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post code remark");
    }
  }

  async function toggleRemarkResolve(remarkId: string) {
    if (!activeRepo) return;
    try {
      const res = await api.toggleCodeRemarkResolve(groupId, activeRepo.id, remarkId);
      setRemarks((prev) => prev.map((x) => (x.id === remarkId ? { ...x, resolved: res.resolved } : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update remark");
    }
  }

  async function handleCreatePR(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRepo) return;
    setError("");
    try {
      await api.createPullRequest(groupId, activeRepo.id, {
        title: prTitle.trim(),
        body: prBody.trim(),
        head: prHead.trim(),
        base: prBase.trim() || activeRepo.default_branch,
      });
      setPrTitle("");
      setPrBody("");
      setShowNewPR(false);
      setPrState("open");
      const r = await api.listPullRequests(groupId, activeRepo.id, "open");
      setPulls(r.pull_requests);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open Pull Request");
    }
  }

  async function handleMergePR(prNumber: number) {
    if (!activeRepo) return;
    setError("");
    try {
      await api.mergePullRequest(groupId, activeRepo.id, prNumber);
      setInfoMsg(`PR #${prNumber} squash-merged!`);
      const r = await api.listPullRequests(groupId, activeRepo.id, prState);
      setPulls(r.pull_requests);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to merge PR");
    }
  }

  async function handleGrantRepoAccess(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRepo) return;
    if (!grantUserId) {
      setError("Select a team member before granting repo access.");
      return;
    }
    await api.setRepoUserAccess(groupId, activeRepo.id, grantUserId, grantPerm);
    setGrantUserId("");
    const r = await api.listRepoAccess(groupId, activeRepo.id);
    setAccessList(r.access_list);
  }

  useEffect(() => {
    if (!isFullscreen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !showNewRepo && !showSSHModal) {
        setIsFullscreen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, showNewRepo, showSSHModal]);

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-40 bg-[#09090b] overflow-y-auto ow-scroll-gutter px-4 sm:p-7 pt-[calc(1.25rem+env(safe-area-inset-top,0px))] pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] ow-safe-x space-y-6"
          : "p-4 sm:p-6 space-y-6 w-full max-w-none"
      }
    >
      {error && <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">{error}</div>}
      {infoMsg && <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-[13px] text-emerald-200">{infoMsg}</div>}

      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-zinc-800/80">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white">Active Git Hub</h2>
          <p className="text-sm text-zinc-400 mt-1">
            Browse worktrees, edit &amp; commit in-browser, inspect diffs, drop line remarks, sync scoped repo access, and stream pushes to channels.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            aria-pressed={isFullscreen}
            title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Code Hub"}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
              isFullscreen
                ? "border-indigo-400/60 bg-indigo-500/20 text-white"
                : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span className="hidden sm:inline">{isFullscreen ? "Exit Fullscreen" : "Fullscreen"}</span>
          </button>
          <button
            onClick={openSSHSettings}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-[13px] font-medium text-zinc-100 transition"
          >
            <KeyRound className="w-4 h-4 text-amber-400" /> Git &amp; SSH Keys
          </button>
          {canMaintain && (
            <button
              onClick={() => setShowNewRepo(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition"
            >
              <Plus className="w-4 h-4" /> New Repository
            </button>
          )}
        </div>
      </div>

      {!giteaConfigured && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          <strong>Gitea Offline / Unconfigured Mode:</strong> Repo access rules, push audit history, and inline code remarks are active in PostgreSQL. Set <code>GITEA_ADMIN_TOKEN</code> in <code>.env</code> and start <code>docker compose --profile git up -d</code> for live Gitea code browsing, diffs, and webhooks.
        </div>
      )}

      {/* Repo Selector Bar */}
      {repos.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-3.5">
          <div className="flex items-center gap-3 flex-wrap">
            <CustomSelect
              ariaLabel="Select repository"
              size="sm"
              searchable="auto"
              value={activeRepoId}
              onChange={setActiveRepoId}
              options={repos.map((r) => ({
                value: r.id,
                label: `${r.owner_name}/${r.name}`,
                badge: `${r.is_private ? "Private" : "Open"} · ${r.my_permission}`,
              }))}
              className="w-full sm:w-auto sm:min-w-[230px]"
            />

            {activeRepo && (
              <button
                onClick={() => {
                  navigator.clipboard.writeText(activeRepo.clone_http_url);
                  setInfoMsg(`Copied ${activeRepo.clone_http_url}`);
                }}
                className="max-w-full min-w-0 inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-300 hover:text-white transition"
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">git clone {activeRepo.clone_http_url}</span>
              </button>
            )}
          </div>

          <div className="inline-flex flex-wrap max-w-full rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-[13px]">
            {(
              [
                ["tree", "Worktree & Code", Code2],
                ["commits", "Commits & Diffs", GitCommit],
                ["pulls", "Pull Requests", GitPullRequest],
                ["access", "Access & Feed", Shield],
                ["pushes", "Push History", History],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                onClick={() => setSubTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  subTab === key ? "bg-white text-zinc-950 font-semibold" : "text-zinc-300 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4" /> <span className="hidden md:inline">{label}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-12 text-center text-sm text-zinc-400">
          No repositories linked to this Work Group yet.
        </div>
      )}

      {/* Sub-Tab 1: Active Worktree & In-Browser Code Editor */}
      {activeRepo && subTab === "tree" && (() => {
        const branchProtected = Boolean(branches.find((b) => b.name === branch)?.protected);
        const canDirectCommit =
          activeRepo.my_permission === "maintain" ||
          (activeRepo.my_permission === "write" && !branchProtected);
        const fileRemarks = openFile ? remarks.filter((r) => r.file_path === openFile.path) : [];

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 pl-2.5 pr-1 py-0.5 text-xs">
                  <GitBranch className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <CustomSelect
                    ariaLabel="Active git branch"
                    variant="ghost"
                    size="xs"
                    searchable="auto"
                    value={branch}
                    onChange={(val) => {
                      setBranch(val);
                      setTreePath("");
                      setOpenFile(null);
                      setShowNewFile(false);
                    }}
                    options={branches.map((b) => ({
                      value: b.name,
                      label: b.name,
                      badge: b.protected ? "protected" : undefined,
                    }))}
                    minMenuWidth={180}
                  />
                </div>
                <div className="flex items-center gap-1 text-xs font-mono text-zinc-400">
                  <button onClick={() => { setTreePath(""); setOpenFile(null); }} className="hover:text-white">{activeRepo.name}</button>
                  {treePath && treePath.split("/").map((seg, i, arr) => (
                    <React.Fragment key={i}>
                      <span>/</span>
                      <button
                        onClick={() => { setTreePath(arr.slice(0, i + 1).join("/")); setOpenFile(null); }}
                        className="hover:text-white"
                      >
                        {seg}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {canDirectCommit && (
                <button
                  onClick={() => {
                    setShowNewFile((v) => !v);
                    setNewFilePath(treePath ? `${treePath}/` : "");
                    setEditingCode(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-indigo-600 px-2.5 py-1 text-xs text-zinc-200 hover:text-white"
                >
                  <Plus className="w-3.5 h-3.5" /> {showNewFile ? "Cancel New File" : "New File"}
                </button>
              )}
            </div>

            {branchProtected && activeRepo.my_permission === "write" && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
                Branch <code className="font-mono">{branch}</code> is protected — direct commits require Maintainer permission; commit to a feature branch and open a Pull Request.
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
              {/* File Tree */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-2 space-y-1 max-h-[65vh] overflow-y-auto">
                {treePath && (
                  <button
                    onClick={() => {
                      const parts = treePath.split("/");
                      parts.pop();
                      setTreePath(parts.join("/"));
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-xs font-mono text-zinc-400"
                  >
                    ..
                  </button>
                )}
                {entries.map((e) => (
                  <button
                    key={e.path}
                    onClick={() => (e.type === "dir" ? setTreePath(e.path) : (setShowNewFile(false), viewFile(e.path)))}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-xs text-zinc-200 text-left"
                  >
                    {e.type === "dir" ? <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" /> : <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    <span className="truncate">{e.name}</span>
                  </button>
                ))}
                {entries.length === 0 && <p className="p-3 text-xs text-zinc-500">Worktree empty or Gitea offline.</p>}
              </div>

              {/* File Viewer / In-Browser Editor / New File */}
              <div className="lg:col-span-3 space-y-4">
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden">
                  {showNewFile ? (
                    <form onSubmit={handleCreateFile} className="p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                        <span className="text-xs font-semibold text-zinc-200">Create New File on <span className="font-mono text-indigo-300">{branch}</span></span>
                      </div>
                      <input
                        type="text"
                        required
                        value={newFilePath}
                        onChange={(e) => setNewFilePath(e.target.value)}
                        placeholder="path/to/file.ts"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-100"
                      />
                      <textarea
                        rows={14}
                        value={newFileContent}
                        onChange={(e) => setNewFileContent(e.target.value)}
                        placeholder="File contents..."
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={newFileMsg}
                          onChange={(e) => setNewFileMsg(e.target.value)}
                          placeholder="Commit message (e.g. feat: init handler #ENG-12)"
                          className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs"
                        />
                        <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white">
                          Create & Commit
                        </button>
                      </div>
                    </form>
                  ) : openFile ? (
                    <div>
                      <div className="px-4 py-2.5 border-b border-zinc-800 bg-zinc-900/60 flex items-center justify-between gap-2">
                        <span className="text-xs font-mono text-zinc-200">{openFile.path}</span>
                        {canDirectCommit && (
                          <button
                            onClick={() => setEditingCode((v) => !v)}
                            className="inline-flex items-center gap-1 rounded bg-zinc-800 hover:bg-indigo-600 px-2.5 py-1 text-xs text-zinc-200 hover:text-white"
                          >
                            <Edit3 className="w-3 h-3" /> {editingCode ? "Cancel Edit" : "Edit & Commit"}
                          </button>
                        )}
                      </div>

                      {editingCode ? (
                        <form onSubmit={handleCommitFile} className="p-4 space-y-3">
                          <textarea
                            rows={18}
                            value={codeDraft}
                            onChange={(e) => setCodeDraft(e.target.value)}
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                          />
                          <div className="flex gap-2">
                            <input
                              type="text"
                              required
                              value={commitMsg}
                              onChange={(e) => setCommitMsg(e.target.value)}
                              placeholder="Commit message (e.g. fix login #ENG-12)"
                              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs"
                            />
                            <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white">
                              Commit to {branch}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="overflow-x-auto max-h-[65vh] font-mono text-xs">
                          {openFile.content.split("\n").map((line, idx) => (
                            <div key={idx} className="group flex hover:bg-zinc-900/60 px-3 py-0.5">
                              <button
                                onClick={() => { setRemarkFile(openFile.path); setRemarkLine(idx + 1); }}
                                title="Add code remark on this line"
                                className="w-10 shrink-0 text-right pr-3 text-zinc-600 group-hover:text-indigo-400 select-none"
                              >
                                {idx + 1}
                              </button>
                              <pre className="whitespace-pre text-zinc-200">{line}</pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-12 text-center text-xs text-zinc-500">Select a file from the worktree to view or edit, or click + New File.</div>
                  )}
                </div>

                {openFile && !showNewFile && (
                  <CodeRemarksBox
                    remarks={fileRemarks}
                    remarkFile={remarkFile || openFile.path}
                    remarkLine={remarkLine}
                    remarkBody={remarkBody}
                    emptyHint="No remarks on this file yet. Click any line number above to add one."
                    onChangeFile={setRemarkFile}
                    onChangeLine={setRemarkLine}
                    onChangeBody={setRemarkBody}
                    onSubmit={submitRemark}
                    onToggleResolve={toggleRemarkResolve}
                  />
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Sub-Tab 2: Commits, Colorized Diffs & Line Remarks */}
      {activeRepo && subTab === "commits" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-2 max-h-[70vh] overflow-y-auto">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 px-1">Commit History ({branch})</h3>
            {commits.map((cm) => (
              <button
                key={cm.sha}
                onClick={() => openCommitDiff(cm.sha)}
                className={`w-full text-left rounded-lg border p-2.5 text-xs space-y-1 transition ${
                  selectedCommitSha === cm.sha ? "border-indigo-500 bg-indigo-500/10" : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
                }`}
              >
                <p className="font-medium text-zinc-100 line-clamp-2">{cm.commit.message}</p>
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>{cm.commit.author.name}</span>
                  <span className="font-mono">{cm.sha.slice(0, 7)}</span>
                </div>
              </button>
            ))}
            {commits.length === 0 && <p className="text-xs text-zinc-500 p-2">No commits fetched (check Gitea).</p>}
          </div>

          <div className="lg:col-span-2 space-y-4">
            {/* Diff Viewer */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-zinc-800 bg-zinc-900/60 flex items-center justify-between text-xs">
                <span className="font-mono text-zinc-300">{selectedCommitSha ? `Diff ${selectedCommitSha.slice(0, 8)}` : "Select a commit to inspect diff"}</span>
              </div>
              <div className="max-h-[42vh] overflow-auto font-mono text-[11px]">
                {diffText ? (
                  diffText.split("\n").map((line, i) => {
                    const cls = line.startsWith("+")
                      ? "bg-emerald-500/10 text-emerald-300"
                      : line.startsWith("-")
                      ? "bg-red-500/10 text-red-300"
                      : line.startsWith("@@")
                      ? "bg-sky-500/10 text-sky-300"
                      : "text-zinc-300";
                    return (
                      <div key={i} className={`group flex px-3 py-0.5 ${cls}`}>
                        <button
                          onClick={() => { setRemarkFile("commit-diff"); setRemarkLine(i + 1); }}
                          className="w-9 shrink-0 text-right pr-2 text-zinc-600 group-hover:text-indigo-400"
                          title="Remark on line"
                        >
                          {i + 1}
                        </button>
                        <pre className="whitespace-pre">{line}</pre>
                      </div>
                    );
                  })
                ) : (
                  <p className="p-6 text-zinc-500">Click any commit on the left to inspect its diff and drop line remarks.</p>
                )}
              </div>
            </div>

            {/* Inline Code Remarks */}
            <CodeRemarksBox
              remarks={remarks}
              remarkFile={remarkFile}
              remarkLine={remarkLine}
              remarkBody={remarkBody}
              onChangeFile={setRemarkFile}
              onChangeLine={setRemarkLine}
              onChangeBody={setRemarkBody}
              onSubmit={submitRemark}
              onToggleResolve={toggleRemarkResolve}
            />
          </div>
        </div>
      )}

      {/* Sub-Tab 3: Pull Requests */}
      {activeRepo && subTab === "pulls" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-semibold text-zinc-200">Pull Requests ({pulls.length})</h3>
              <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
                {(["open", "closed"] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setPrState(st)}
                    className={`rounded-md px-2.5 py-1 capitalize ${
                      prState === st ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
            {(activeRepo.my_permission === "write" || activeRepo.my_permission === "maintain") && (
              <button onClick={() => setShowNewPR((v) => !v)} className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white">
                {showNewPR ? "Cancel" : "+ New Pull Request"}
              </button>
            )}
          </div>

          {showNewPR && (
            <form onSubmit={handleCreatePR} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
              <input type="text" required value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder="PR Title (include #TASK-12 to link)" className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs" />
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Head Branch</label>
                  <CustomSelect
                    ariaLabel="Head Branch"
                    size="xs"
                    searchable="auto"
                    value={branches.some((b) => b.name === prHead) ? prHead : "__custom__"}
                    onChange={(val) => setPrHead(val === "__custom__" ? "" : val)}
                    options={[
                      ...branches.map((b) => ({ value: b.name, label: b.name })),
                      { value: "__custom__", label: "Custom branch..." },
                    ]}
                    triggerClassName="font-mono"
                  />
                  {!branches.some((b) => b.name === prHead) && (
                    <input
                      type="text"
                      required
                      value={prHead}
                      onChange={(e) => setPrHead(e.target.value)}
                      placeholder="Head branch (e.g. feat/auth)"
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-mono"
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Base Branch</label>
                  <CustomSelect
                    ariaLabel="Base Branch"
                    size="xs"
                    searchable="auto"
                    value={branches.some((b) => b.name === prBase) ? prBase : "__custom__"}
                    onChange={(val) => setPrBase(val === "__custom__" ? "" : val)}
                    options={[
                      ...branches.map((b) => ({ value: b.name, label: b.name })),
                      { value: "__custom__", label: "Custom branch..." },
                    ]}
                    triggerClassName="font-mono"
                  />
                  {!branches.some((b) => b.name === prBase) && (
                    <input
                      type="text"
                      required
                      value={prBase}
                      onChange={(e) => setPrBase(e.target.value)}
                      placeholder="Base branch (main)"
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-mono"
                    />
                  )}
                </div>
              </div>
              <textarea rows={2} value={prBody} onChange={(e) => setPrBody(e.target.value)} placeholder="Summary of changes..." className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs" />
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white">Create PR</button>
            </form>
          )}

          <div className="space-y-2.5">
            {pulls.map((pr) => (
              <div key={pr.number} className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-zinc-100">#{pr.number} {pr.title}</p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${
                        pr.merged
                          ? "bg-purple-500/20 text-purple-300"
                          : pr.state === "closed"
                          ? "bg-zinc-700 text-zinc-300"
                          : "bg-emerald-500/20 text-emerald-300"
                      }`}
                    >
                      {pr.merged ? "Merged" : pr.state}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    @{pr.user.login} wants to merge <span className="font-mono text-indigo-300">{pr.head.ref}</span> → <span className="font-mono text-emerald-300">{pr.base.ref}</span>
                  </p>
                </div>
                {activeRepo.my_permission === "maintain" && !pr.merged && pr.state === "open" && (
                  <button onClick={() => handleMergePR(pr.number)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white">
                    <GitMerge className="w-3.5 h-3.5" /> Squash & Merge
                  </button>
                )}
              </div>
            ))}
            {pulls.length === 0 && <p className="text-xs text-zinc-500">No {prState} Pull Requests.</p>}
          </div>
        </div>
      )}

      {/* Sub-Tab 4: Scoped Repo Access & Linked Feed Channel */}
      {activeRepo && subTab === "access" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-zinc-100">Live Git Activity Channel</p>
              <p className="text-xs text-zinc-400">Every push, PR, merge, and access change posts live into this channel.</p>
            </div>
            <CustomSelect
              disabled={activeRepo.my_permission !== "maintain"}
              ariaLabel="Live Git activity feed channel"
              size="xs"
              align="right"
              value={activeRepo.feed_channel_id || ""}
              onChange={async (val) => {
                setError("");
                try {
                  await api.updateRepo(
                    groupId,
                    activeRepo.id,
                    val === "" ? { clear_feed_channel: true } : { feed_channel_id: val }
                  );
                  await loadRepos();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to update feed channel");
                }
              }}
              options={[
                { value: "", label: "None" },
                ...channels.map((c) => ({ value: c.id, label: `#${c.name}` })),
              ]}
              className="min-w-[165px]"
            />
          </div>

          {activeRepo.my_permission === "maintain" && (
            <form onSubmit={handleGrantRepoAccess} className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              <CustomSelect
                ariaLabel="Select user to grant repo access"
                size="xs"
                searchable="auto"
                value={grantUserId}
                onChange={setGrantUserId}
                placeholder="Grant specific repo access to a user..."
                options={[
                  { value: "", label: "Grant specific repo access to a user..." },
                  ...allUsers.map((u) => ({
                    value: u.id,
                    label: `${u.display_name} (@${u.username})`,
                  })),
                ]}
                className="w-full sm:flex-1 sm:min-w-[200px]"
              />
              <CustomSelect
                ariaLabel="Repo access permission level"
                size="xs"
                value={grantPerm}
                onChange={(val) => setGrantPerm(val as "read" | "write" | "maintain")}
                options={[
                  { value: "read", label: "Read" },
                  { value: "write", label: "Write / Push" },
                  { value: "maintain", label: "Maintainer (Merge)" },
                ]}
                className="w-full sm:w-auto sm:min-w-[155px]"
              />
              <button
                type="submit"
                disabled={!grantUserId}
                className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 px-3 py-1.5 text-xs font-medium text-white transition"
              >
                Grant &amp; Sync
              </button>
            </form>
          )}

          <div className="rounded-xl border border-zinc-800 overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-900 text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="px-4 py-2.5">User</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Git Permission</th>
                  <th className="px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800 bg-zinc-950/60">
                {accessList.map((a) => (
                  <tr key={a.user_id}>
                    <td className="px-4 py-2.5 font-medium text-zinc-100">{a.display_name} <span className="text-zinc-500">@{a.username}</span></td>
                    <td className="px-4 py-2.5 text-zinc-400">{a.source === "explicit" ? "Explicit Repo Grant" : `Auto (${a.role_name})`}</td>
                    <td className="px-4 py-2.5 font-mono text-indigo-300 uppercase">{a.permission}</td>
                    <td className="px-4 py-2.5">
                      {a.source === "explicit" && activeRepo.my_permission === "maintain" && (
                        <button
                          onClick={async () => {
                            await api.removeRepoUserAccess(groupId, activeRepo.id, a.user_id);
                            const r = await api.listRepoAccess(groupId, activeRepo.id);
                            setAccessList(r.access_list);
                          }}
                          className="text-red-400 hover:text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-Tab 5: Immutable Push Audit */}
      {activeRepo && subTab === "pushes" && (
        <div className="space-y-2.5">
          {pushEvents.map((ev) => (
            <div key={ev.id} className="rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-3 text-xs flex items-center justify-between gap-3">
              <div>
                <p className="font-medium text-zinc-100">
                  @{ev.actor_username} <span className="text-indigo-300 font-mono">{ev.event_type}</span> on <span className="font-mono">{ev.branch}</span>
                </p>
                <p className="text-zinc-400 mt-0.5">
                  {ev.pr_title ? `PR #${ev.pr_number}: ${ev.pr_title}` : `${ev.commit_count} commit(s) · ${ev.after_sha.slice(0, 8)}`}
                </p>
              </div>
              <span className="text-zinc-500 shrink-0">{new Date(ev.created_at).toLocaleString()}</span>
            </div>
          ))}
          {pushEvents.length === 0 && <p className="text-xs text-zinc-500">No push or PR webhook events recorded yet.</p>}
        </div>
      )}

      {/* New Repo Modal */}
      {showNewRepo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleCreateRepo} className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <h3 className="text-sm font-semibold">Create Git Repository</h3>
              <button type="button" onClick={() => setShowNewRepo(false)} className="text-zinc-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <input type="text" required value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="repo-name (e.g. core-api)" className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono" />
            <input type="text" value={repoDesc} onChange={(e) => setRepoDesc(e.target.value)} placeholder="Description..." className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs" />
            <div className="grid grid-cols-2 gap-2">
              <CustomSelect
                ariaLabel="Repository visibility"
                size="xs"
                value={repoPrivate ? "private" : "open"}
                onChange={(val) => setRepoPrivate(val === "private")}
                options={[
                  { value: "private", label: "Private Repo" },
                  { value: "open", label: "Internal Open" },
                ]}
              />
              <CustomSelect
                ariaLabel="Git feed channel"
                size="xs"
                value={repoFeedChId}
                onChange={setRepoFeedChId}
                options={[
                  { value: "", label: "Auto-create #repo-git feed" },
                  ...channels.map((c) => ({ value: c.id, label: `Feed: #${c.name}` })),
                ]}
              />
            </div>
            <p className="text-[11px] text-zinc-400 flex items-center gap-1"><Lock className="w-3 h-3" /> All Work Group members with Git roles auto-sync immediately.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewRepo(false)} className="px-3 py-1.5 text-xs text-zinc-400">Cancel</button>
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white">Create & Sync</button>
            </div>
          </form>
        </div>
      )}

      {/* SSH Key Modal */}
      {showSSHModal && gitProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={saveSSHKey} className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <h3 className="text-sm font-semibold">Your Git Credentials & SSH Key</h3>
              <button type="button" onClick={() => setShowSSHModal(false)} className="text-zinc-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-zinc-400">Provisioned Gitea username: <span className="font-mono text-indigo-300">{gitProfile.gitea_username}</span></p>
            <textarea
              rows={3}
              required
              value={sshKeyInput}
              onChange={(e) => setSshKeyInput(e.target.value)}
              placeholder="ssh-ed25519 AAAA... user@machine"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowSSHModal(false)} className="px-3 py-1.5 text-xs text-zinc-400">Close</button>
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white">Sync SSH Key to Gitea</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
