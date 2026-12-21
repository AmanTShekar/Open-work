"use client";

import React, { useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, Download, Link2, RefreshCw, Unplug, X } from "lucide-react";
import { api } from "@/lib/api";
import type { JiraConnectionDTO, SprintDTO } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { PasswordInput } from "./PasswordInput";

export function JiraSyncModal({
  groupId,
  connection,
  sprints,
  onChanged,
  onClose,
}: {
  groupId: string;
  connection: JiraConnectionDTO | null;
  sprints: SprintDTO[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [siteUrl, setSiteUrl] = useState(connection?.site_url || "");
  const [email, setEmail] = useState(connection?.account_email || "");
  const [apiToken, setApiToken] = useState("");
  const [projectKey, setProjectKey] = useState(connection?.project_key || "");
  const [jqlFilter, setJqlFilter] = useState(connection?.jql_filter || "");
  const [autoPush, setAutoPush] = useState(Boolean(connection?.auto_push));
  const [targetSprintId, setTargetSprintId] = useState("");

  const [saving, setSaving] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedHook, setCopiedHook] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    setSiteUrl(connection?.site_url || "");
    setEmail(connection?.account_email || "");
    setProjectKey(connection?.project_key || "");
    setJqlFilter(connection?.jql_filter || "");
    setAutoPush(Boolean(connection?.auto_push));
  }, [connection]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    setSaving(true);
    try {
      const res = await api.saveJiraConnection(groupId, {
        site_url: siteUrl.trim(),
        account_email: email.trim(),
        ...(apiToken.trim() ? { api_token: apiToken.trim() } : {}),
        project_key: projectKey.trim().toUpperCase(),
        jql_filter: jqlFilter.trim(),
        auto_push: autoPush,
      });
      setApiToken("");
      setMsg(
        `Connected to ${res.project_name || res.project_key}${res.account_name ? ` as ${res.account_name}` : ""}.`
      );
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed to connect to Jira");
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setErr("");
    setMsg("");
    setTesting(true);
    try {
      const res = await api.testJiraConnection(groupId);
      setMsg(`Verified live Jira auth: ${res.account_name} · Project ${res.project_name || projectKey}`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Jira connection check failed");
    } finally {
      setTesting(false);
    }
  }

  async function handlePull() {
    setErr("");
    setMsg("");
    setPulling(true);
    try {
      const res = await api.pullJiraIssues(groupId, {
        jql: jqlFilter.trim(),
        sprint_id: targetSprintId || null,
      });
      setMsg(`Synced from Jira: ${res.created_count} imported, ${res.updated_count} updated.`);
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed pulling issues from Jira");
    } finally {
      setPulling(false);
    }
  }

  async function handleDisconnect() {
    setErr("");
    setMsg("");
    try {
      await api.disconnectJiraConnection(groupId);
      setMsg("Disconnected Atlassian Jira sync.");
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed disconnecting");
    }
  }

  function copyWebhook() {
    if (!connection?.webhook_url || typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(connection.webhook_url).catch(() => {});
    setCopiedHook(true);
    setTimeout(() => setCopiedHook(false), 1800);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Atlassian Jira Live Sync"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-5 text-zinc-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Link2 className="w-5 h-5 text-sky-400" />
            <div>
              <h3 className="text-base font-semibold text-white">Atlassian Jira Cloud Live Sync</h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Encrypt &amp; store API credentials to pull issues by JQL, push status changes, and receive webhooks.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900">
            <X className="w-4 h-4" />
          </button>
        </div>

        {err && <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">{err}</div>}
        {msg && <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">{msg}</div>}

        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-zinc-400 mb-1">Jira Site URL</label>
              <input
                type="url"
                required
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://company.atlassian.net"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Project Key</label>
              <input
                type="text"
                required
                value={projectKey}
                onChange={(e) => setProjectKey(e.target.value.toUpperCase())}
                placeholder="PROJ"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-zinc-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-zinc-400 mb-1">Atlassian Account Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">
                Atlassian API Token {connection?.connected ? "(leave blank to keep)" : ""}
              </label>
              <PasswordInput
                required={!connection?.connected}
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder={connection?.has_token ? "••••••••••••••••" : "ATATT3x..."}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-zinc-400 mb-1">Custom JQL Filter (Optional)</label>
            <input
              type="text"
              value={jqlFilter}
              onChange={(e) => setJqlFilter(e.target.value)}
              placeholder={`project = ${projectKey || "PROJ"} ORDER BY updated DESC`}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-zinc-100"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5">
            <div>
              <p className="font-medium text-zinc-200">Auto-push linked issue updates to Jira</p>
              <p className="text-[11px] text-zinc-500">
                When you move cards or edit issues in OpenWork, automatically sync linked Jira tickets.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoPush}
              aria-label="Auto-push linked issue updates to Jira"
              onClick={() => setAutoPush((v) => !v)}
              style={{ backgroundColor: autoPush ? "#10b981" : "#3f3f46" }}
              className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  autoPush ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {connection?.connected ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={testing}
                  onClick={handleTest}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs text-zinc-200"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> {testing ? "Testing..." : "Test Connection"}
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 px-3 py-2 text-xs text-red-300"
                >
                  <Unplug className="w-3.5 h-3.5" /> Disconnect
                </button>
              </div>
            ) : (
              <span className="text-[11px] text-zinc-500">Stored encrypted with AES-256-GCM</span>
            )}

            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950"
            >
              {saving ? "Verifying & Saving..." : connection?.connected ? "Update & Verify" : "Connect Jira"}
            </button>
          </div>
        </form>

        {/* Pull Now & Webhook Section */}
        {connection?.connected && (
          <div className="pt-4 border-t border-zinc-800 space-y-3 text-xs">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 text-sky-400" /> Sync Issues from Jira
                </span>
                {connection.last_synced_at && (
                  <span className="text-[10px] text-zinc-500">
                    Last synced {new Date(connection.last_synced_at).toLocaleString()}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CustomSelect
                  size="sm"
                  ariaLabel="Target sprint for synced Jira pulls"
                  value={targetSprintId}
                  onChange={setTargetSprintId}
                  options={[
                    { value: "", label: "Assign new pulls to: Product Backlog" },
                    ...sprints
                      .filter((s) => s.status !== "completed")
                      .map((s) => ({
                        value: s.id,
                        label: `Assign new pulls to: ${s.name}`,
                        badge: s.status,
                      })),
                  ]}
                  className="flex-1 min-w-[200px]"
                />
                <button
                  type="button"
                  disabled={pulling}
                  onClick={handlePull}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-medium text-white"
                >
                  <Download className="w-3.5 h-3.5" /> {pulling ? "Pulling..." : "Pull Now"}
                </button>
              </div>
            </div>

            {connection.webhook_url && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-1.5">
                <p className="text-[11px] font-medium text-zinc-300">
                  Inbound Jira Webhook URL (for real-time Jira → OpenWork updates)
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={connection.webhook_url}
                    className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[10px] text-zinc-400"
                  />
                  <button
                    type="button"
                    onClick={copyWebhook}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200"
                  >
                    {copiedHook ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />} Copy
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
