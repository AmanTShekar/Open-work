"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  GitMerge,
  Plus,
  Sparkles,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import type { AutomationRuleDTO, AutomationRunDTO, ChannelDTO } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";

interface AutomationHubProps {
  groupId: string;
  canManage: boolean;
}

const TRIGGER_LABELS: Record<AutomationRuleDTO["trigger_event"], string> = {
  "git.pr_merged": "Git PR Merged",
  "git.push": "Git Push",
  "asset.approved": "Creative Asset Approved",
  "asset.in_review": "Asset Ready for Review",
  "task.created": "Task Created",
  "task.status_changed": "Task Status Changed",
};

const ACTION_LABELS: Record<AutomationRuleDTO["action_type"], string> = {
  post_channel_message: "Post Card to Channel",
  move_linked_tasks_status: "Move Linked #TASK Status",
  notify_members: "Notify Group Members",
};

export function AutomationHub({ groupId, canManage }: AutomationHubProps) {
  const [rules, setRules] = useState<AutomationRuleDTO[]>([]);
  const [runs, setRuns] = useState<AutomationRunDTO[]>([]);
  const [channels, setChannels] = useState<ChannelDTO[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  // Rule builder form
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [triggerEvent, setTriggerEvent] = useState<AutomationRuleDTO["trigger_event"]>("git.pr_merged");
  const [condBranch, setCondBranch] = useState("");
  const [condPriority, setCondPriority] = useState("");
  const [condStatus, setCondStatus] = useState("");
  const [actionType, setActionType] = useState<AutomationRuleDTO["action_type"]>("move_linked_tasks_status");
  const [channelId, setChannelId] = useState("");
  const [targetStatus, setTargetStatus] = useState("done");
  const [messageTemplate, setMessageTemplate] = useState("{{title}} ({{event}})");

  async function loadAll() {
    const [aRes, chRes] = await Promise.all([api.listAutomations(groupId), api.listChannels(groupId)]);
    setRules(aRes.rules);
    setRuns(aRes.runs);
    const textChannels = chRes.channels.filter((c) => c.kind === "text" || c.kind === "git_feed");
    setChannels(textChannels);
    setChannelId((prev) => (textChannels.some((c) => c.id === prev) ? prev : textChannels[0]?.id || ""));
  }

  useEffect(() => {
    loadAll().catch((e) => setError(e instanceof Error ? e.message : "Failed to load automations"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");

    const condition: Record<string, string> = {};
    if (triggerEvent === "git.push" || triggerEvent === "git.pr_merged") {
      if (condBranch.trim()) condition.branch = condBranch.trim();
    }
    if (triggerEvent === "task.created" || triggerEvent === "task.status_changed") {
      if (condPriority.trim()) condition.priority = condPriority.trim();
      if (triggerEvent === "task.status_changed" && condStatus.trim()) condition.status = condStatus.trim();
    }

    const actionConfig: Record<string, string> = {};
    if (actionType === "post_channel_message") {
      if (!channelId) {
        setError("Select a target channel for posting notifications.");
        return;
      }
      actionConfig.channel_id = channelId;
      actionConfig.message_template = messageTemplate.trim();
    } else if (actionType === "move_linked_tasks_status") {
      actionConfig.target_status = targetStatus;
    } else {
      actionConfig.message_template = messageTemplate.trim();
    }

    try {
      await api.createAutomation(groupId, {
        name: name.trim(),
        trigger_event: triggerEvent,
        condition,
        action_type: actionType,
        action_config: actionConfig,
      });
      setName("");
      setShowForm(false);
      setInfo("Automation rule created.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create rule");
    }
  }

  async function applyStarterRecipe(preset: "pr_done" | "asset_channel" | "urgent_notify") {
    setError("");
    setInfo("");
    try {
      if (preset === "pr_done") {
        await api.createAutomation(groupId, {
          name: "PR Merged -> Move Linked #TASK to Done",
          trigger_event: "git.pr_merged",
          action_type: "move_linked_tasks_status",
          action_config: { target_status: "done" },
        });
      } else if (preset === "asset_channel") {
        if (channels.length === 0) {
          setError("Create a text channel first before enabling channel notifications.");
          return;
        }
        await api.createAutomation(groupId, {
          name: "Creative Asset Approved -> Notify Channel",
          trigger_event: "asset.approved",
          action_type: "post_channel_message",
          action_config: {
            channel_id: channels[0].id,
            message_template: "Creative asset approved for publish: {{asset_name}}",
          },
        });
      } else {
        await api.createAutomation(groupId, {
          name: "Urgent Task Created -> Notify Team",
          trigger_event: "task.created",
          condition: { priority: "urgent" },
          action_type: "notify_members",
          action_config: { message_template: "Urgent task raised: {{title}}" },
        });
      }
      setInfo("Starter workflow rule added.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply starter recipe");
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-6 w-full max-w-none">
      {error && <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">{error}</div>}
      {info && <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-[13px] text-emerald-200">{info}</div>}

      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-zinc-800/80">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <Zap className="w-6 h-6 text-amber-400" /> Workflow Automations
          </h2>
          <p className="text-sm text-zinc-400 mt-1">
            Automate cross-module triggers: move linked #TASK cards when PRs merge, alert channels when assets are approved, and ping members on urgent work.
          </p>
        </div>

        {canManage && (
          <button
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition"
          >
            <Plus className="w-4 h-4" /> {showForm ? "Cancel" : "New Automation"}
          </button>
        )}
      </div>

      {/* 1-Click Starter Recipes */}
      {canManage && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            onClick={() => applyStarterRecipe("pr_done")}
            className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] hover:border-sky-500/50 p-5 text-left space-y-2 transition"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
              <GitMerge className="w-4 h-4" /> Engineering Recipe
            </div>
            <p className="text-[15px] font-semibold text-white">PR Merged → Move #TASK Done</p>
            <p className="text-[13px] text-zinc-400 leading-relaxed">Auto-completes linked tasks when pull requests squash-merge.</p>
          </button>

          <button
            onClick={() => applyStarterRecipe("asset_channel")}
            className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] hover:border-emerald-500/50 p-5 text-left space-y-2 transition"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Sparkles className="w-4 h-4" /> Creative Recipe
            </div>
            <p className="text-[15px] font-semibold text-white">Asset Approved → Post to Channel</p>
            <p className="text-[13px] text-zinc-400 leading-relaxed">Notifies team chat when a cut or design reaches Approved.</p>
          </button>

          <button
            onClick={() => applyStarterRecipe("urgent_notify")}
            className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] hover:border-amber-500/50 p-5 text-left space-y-2 transition"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Zap className="w-4 h-4" /> Priority Alert Recipe
            </div>
            <p className="text-[15px] font-semibold text-white">Urgent Task → Alert Group</p>
            <p className="text-[13px] text-zinc-400 leading-relaxed">Instantly pings all members via Inbox &amp; WebSocket push.</p>
          </button>
        </div>
      )}

      {/* Custom Rule Builder */}
      {showForm && canManage && (
        <form onSubmit={handleCreate} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Rule Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Deploy notification on main push"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">When Trigger Fires</label>
              <CustomSelect
                ariaLabel="Automation trigger event"
                size="xs"
                value={triggerEvent}
                onChange={(val) => setTriggerEvent(val as AutomationRuleDTO["trigger_event"])}
                options={Object.entries(TRIGGER_LABELS).map(([k, label]) => ({
                  value: k,
                  label,
                }))}
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Then Run Action</label>
              <CustomSelect
                ariaLabel="Automation action"
                size="xs"
                value={actionType}
                onChange={(val) => setActionType(val as AutomationRuleDTO["action_type"])}
                options={Object.entries(ACTION_LABELS).map(([k, label]) => ({
                  value: k,
                  label,
                }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(triggerEvent === "git.push" || triggerEvent === "git.pr_merged") && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Filter Branch (optional)</label>
                <input
                  type="text"
                  value={condBranch}
                  onChange={(e) => setCondBranch(e.target.value)}
                  placeholder="main (leave blank for any branch)"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-mono"
                />
              </div>
            )}

            {(triggerEvent === "task.created" || triggerEvent === "task.status_changed") && (
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] text-zinc-400 mb-1">Priority Filter</label>
                  <CustomSelect
                    ariaLabel="Priority filter"
                    size="xs"
                    value={condPriority}
                    onChange={setCondPriority}
                    options={[
                      { value: "", label: "Any priority" },
                      { value: "urgent", label: "Urgent only", dotClass: "bg-red-400" },
                      { value: "high", label: "High only", dotClass: "bg-amber-400" },
                    ]}
                  />
                </div>
                {triggerEvent === "task.status_changed" && (
                  <div className="flex-1">
                    <label className="block text-[11px] text-zinc-400 mb-1">New Status Filter</label>
                    <CustomSelect
                      ariaLabel="New status filter"
                      size="xs"
                      value={condStatus}
                      onChange={setCondStatus}
                      options={[
                        { value: "", label: "Any status" },
                        { value: "in_review", label: "In Review" },
                        { value: "done", label: "Done" },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}

            {actionType === "post_channel_message" && (
              <div className="flex gap-2">
                <div className="w-48">
                  <label className="block text-[11px] text-zinc-400 mb-1">Target Channel</label>
                  <CustomSelect
                    ariaLabel="Target channel"
                    size="xs"
                    value={channelId}
                    onChange={setChannelId}
                    disabled={channels.length === 0}
                    placeholder="No text channels"
                    options={
                      channels.length > 0
                        ? channels.map((ch) => ({ value: ch.id, label: `#${ch.name}` }))
                        : [{ value: "", label: "No text channels" }]
                    }
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-[11px] text-zinc-400 mb-1">Message Template</label>
                  <input
                    type="text"
                    value={messageTemplate}
                    onChange={(e) => setMessageTemplate(e.target.value)}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}

            {actionType === "move_linked_tasks_status" && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Target Task Status</label>
                <CustomSelect
                  ariaLabel="Target task status"
                  size="xs"
                  value={targetStatus}
                  onChange={setTargetStatus}
                  options={[
                    { value: "in_review", label: "In Review" },
                    { value: "done", label: "Done" },
                    { value: "todo", label: "To Do" },
                  ]}
                />
              </div>
            )}

            {actionType === "notify_members" && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Notification Template</label>
                <input
                  type="text"
                  value={messageTemplate}
                  onChange={(e) => setMessageTemplate(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white">
              Save Rule
            </button>
          </div>
        </form>
      )}

      {/* Active Rules + Recent Runs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Configured Rules ({rules.length})</h3>
          {rules.map((r) => (
            <div key={r.id} className={`rounded-2xl border p-5 space-y-2.5 ${r.enabled ? "border-zinc-800 bg-[#0d0d11]" : "border-zinc-800/50 bg-zinc-950/40 opacity-60"}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[15px] font-semibold text-white">{r.name}</p>
                  <p className="text-xs text-zinc-400 mt-1">
                    <span className="font-mono text-amber-300">{TRIGGER_LABELS[r.trigger_event]}</span> →{" "}
                    <span className="font-mono text-sky-300">{ACTION_LABELS[r.action_type]}</span>
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={async () => {
                        const res = await api.toggleAutomation(groupId, r.id);
                        setRules((prev) => prev.map((x) => (x.id === r.id ? { ...x, enabled: res.enabled } : x)));
                      }}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        r.enabled ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {r.enabled ? "ON" : "PAUSED"}
                    </button>
                    <button
                      aria-label={`Delete rule ${r.name}`}
                      onClick={async () => {
                        await api.deleteAutomation(groupId, r.id);
                        setRules((prev) => prev.filter((x) => x.id !== r.id));
                      }}
                      className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400 transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
                <span>Runs: {r.run_count}</span>
                <span>{r.last_triggered_at ? `Last fired ${new Date(r.last_triggered_at).toLocaleString()}` : "Never triggered yet"}</span>
              </div>
            </div>
          ))}
          {rules.length === 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-8 text-center text-[13px] text-zinc-400">
              No automation rules configured in this Work Group yet.
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <Activity className="w-4 h-4" /> Recent Executions ({runs.length})
          </h3>
          <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] divide-y divide-zinc-800/80 max-h-[60vh] overflow-y-auto">
            {runs.map((run) => (
              <div key={run.id} className="px-4 py-3.5 text-[13px] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-zinc-100 flex items-center gap-2">
                    {run.status === "ok" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-400" />
                    )}
                    {run.rule_name}
                  </span>
                  <span className="text-xs text-zinc-400">{new Date(run.created_at).toLocaleTimeString()}</span>
                </div>
                <p className="text-zinc-400">{run.summary}</p>
              </div>
            ))}
            {runs.length === 0 && (
              <p className="p-8 text-center text-[13px] text-zinc-400">Execution logs appear here automatically as triggers fire.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
