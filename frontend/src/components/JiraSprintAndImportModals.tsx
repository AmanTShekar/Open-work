"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, FileSpreadsheet, Play, Upload, X } from "lucide-react";
import { api } from "@/lib/api";
import { previewJiraCsv } from "@/lib/jiraHelpers";
import type { SprintDTO, TaskDTO } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { IssueTypeBadge } from "./JiraIssueIcon";

export function StartSprintModal({
  groupId,
  sprint,
  onStarted,
  onClose,
}: {
  groupId: string;
  sprint: SprintDTO;
  onStarted: () => void;
  onClose: () => void;
}) {
  const [goal, setGoal] = useState(sprint.goal || "");
  const [startDate, setStartDate] = useState(
    sprint.start_date ? sprint.start_date.slice(0, 10) : new Date().toISOString().slice(0, 10)
  );
  const [endDate, setEndDate] = useState(
    sprint.end_date
      ? sprint.end_date.slice(0, 10)
      : new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10)
  );
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setSaving(true);
    try {
      await api.startSprint(groupId, sprint.id, {
        goal: goal.trim(),
        start_date: startDate ? new Date(`${startDate}T09:00:00Z`).toISOString() : null,
        end_date: endDate ? new Date(`${endDate}T18:00:00Z`).toISOString() : null,
      });
      onStarted();
      onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed to start sprint");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-4 shadow-2xl text-zinc-100"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold">Start {sprint.name}</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {err && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">{err}</p>}

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-zinc-400 mb-1">Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-zinc-400 mb-1">End Date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            />
          </div>
        </div>

        <div className="text-xs">
          <label className="block text-zinc-400 mb-1">Sprint Goal</label>
          <textarea
            rows={2}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Ship v2 onboarding & resolve payment edge cases..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 text-xs text-zinc-400 hover:text-white">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950"
          >
            {saving ? "Starting..." : "Start Sprint"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function CompleteSprintModal({
  groupId,
  sprint,
  sprintTasks,
  plannedSprints,
  onCompleted,
  onClose,
}: {
  groupId: string;
  sprint: SprintDTO;
  sprintTasks: TaskDTO[];
  plannedSprints: SprintDTO[];
  onCompleted: () => void;
  onClose: () => void;
}) {
  const doneCount = sprintTasks.filter((t) => t.status === "done").length;
  const incompleteCount = sprintTasks.length - doneCount;
  const [targetSprintId, setTargetSprintId] = useState(plannedSprints[0]?.id || "");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setSaving(true);
    try {
      await api.completeSprint(groupId, sprint.id, targetSprintId || null);
      onCompleted();
      onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed to complete sprint");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-4 shadow-2xl text-zinc-100"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold">Complete {sprint.name}</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {err && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">{err}</p>}

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
            <p className="text-lg font-bold text-emerald-300">{doneCount}</p>
            <p className="text-zinc-300">Completed issues</p>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
            <p className="text-lg font-bold text-amber-300">{incompleteCount}</p>
            <p className="text-zinc-300">Open issues to roll over</p>
          </div>
        </div>

        {incompleteCount > 0 && (
          <div className="text-xs">
            <label className="block text-zinc-400 mb-1">Move incomplete issues to</label>
            <CustomSelect
              size="sm"
              ariaLabel="Move incomplete issues to"
              value={targetSprintId}
              onChange={setTargetSprintId}
              options={[
                { value: "", label: "Product Backlog" },
                ...plannedSprints.map((sp) => ({
                  value: sp.id,
                  label: sp.name,
                  badge: sp.status,
                })),
              ]}
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 text-xs text-zinc-400 hover:text-white">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950"
          >
            {saving ? "Completing..." : "Complete Sprint"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ImportJiraCsvModal({
  groupId,
  sprints,
  onImported,
  onClose,
}: {
  groupId: string;
  sprints: SprintDTO[];
  onImported: () => void;
  onClose: () => void;
}) {
  const [csvText, setCsvText] = useState(
    `Issue key,Issue Type,Summary,Status,Priority,Story Points,Labels\nPROJ-101,Story,SSO login flow,To Do,High,5,"auth, security"\nPROJ-102,Bug,Fix mobile header overlap,In Progress,Urgent,3,ui`
  );
  const [sprintId, setSprintId] = useState("");
  const [err, setErr] = useState("");
  const [importing, setImporting] = useState(false);

  const preview = useMemo(() => previewJiraCsv(csvText), [csvText]);

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    f.text().then(setCsvText).catch(() => setErr("Could not read CSV file"));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setImporting(true);
    try {
      await api.importJiraCSV(groupId, csvText, sprintId || null);
      onImported();
      onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Import failed");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-4 shadow-2xl text-zinc-100"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-sky-400" />
            <h3 className="text-base font-semibold">Import Issues from Jira CSV</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {(err || preview.error) && (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">
            {err || preview.error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-zinc-300" />
            <span>Upload Jira .csv export</span>
            <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} className="hidden" />
          </label>
          <div className="flex items-center gap-2">
            <span className="text-zinc-400 shrink-0">Import into:</span>
            <CustomSelect
              size="xs"
              ariaLabel="Import CSV issues into sprint"
              value={sprintId}
              onChange={setSprintId}
              options={[
                { value: "", label: "Product Backlog" },
                ...sprints
                  .filter((s) => s.status !== "completed")
                  .map((s) => ({
                    value: s.id,
                    label: s.name,
                    badge: s.status,
                  })),
              ]}
              minMenuWidth={220}
            />
          </div>
        </div>

        <textarea
          rows={5}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100"
        />

        {preview.rows.length > 0 && (
          <div className="rounded-xl border border-zinc-800 overflow-hidden">
            <div className="bg-zinc-900 px-3 py-2 text-[11px] font-medium text-zinc-300">
              Preview ({preview.rows.length} issues ready to import)
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-zinc-800/80 text-xs">
              {preview.rows.slice(0, 12).map((row, idx) => (
                <div key={idx} className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <IssueTypeBadge issueType={row.issueType} />
                    {row.externalKey && (
                      <span className="font-mono text-[10px] text-sky-300 shrink-0">{row.externalKey}</span>
                    )}
                    <span className="truncate text-zinc-100">{row.title}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-[10px] text-zinc-400">
                    <span className="uppercase">{row.priority}</span>
                    {row.storyPoints !== null && (
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono">{row.storyPoints} pts</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 text-xs text-zinc-400 hover:text-white">
            Cancel
          </button>
          <button
            type="submit"
            disabled={importing || preview.rows.length === 0}
            className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950"
          >
            {importing ? "Importing..." : `Import ${preview.rows.length} Issues`}
          </button>
        </div>
      </form>
    </div>
  );
}
