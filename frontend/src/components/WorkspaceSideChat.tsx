"use client";

import React, { useEffect, useRef, useState } from "react";
import { Columns2, Hash, Lock, MessageSquare, Send, X } from "lucide-react";
import { api } from "@/lib/api";
import { useResizableWidth } from "@/hooks/useResizableWidth";
import type { ChannelDTO, MessageDTO, UserSummary } from "@/lib/types";
import { SplitResizeHandle } from "./SplitResizeHandle";

interface WorkspaceSideChatProps {
  channels: ChannelDTO[];
  initialChannelId?: string;
  currentUser: UserSummary;
  canSendMessages?: boolean;
  onClose: () => void;
  wsEvents: {
    subscribe: (channelId: string) => void;
    sendTyping: (channelId: string) => void;
    stopTyping?: (channelId: string) => void;
    lastEvent: { type: string; channel_id?: string; payload?: unknown; seq: number } | null;
  };
  title?: string;
}

interface SideTyper {
  userId: string;
  displayName: string;
  expiresAt: number;
}

function formatCompactTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Discord-style right-hand Side Chat Drawer usable alongside Voice calls, Docs, Sheets, or Tasks. */
export function WorkspaceSideChat({
  channels,
  initialChannelId = "",
  currentUser,
  canSendMessages = true,
  onClose,
  wsEvents,
  title = "Channel Chat",
}: WorkspaceSideChatProps) {
  const textChannels = channels.filter((c) => c.kind === "text" || c.kind === "git_feed");
  const [selectedId, setSelectedId] = useState<string>("");
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const sideResize = useResizableWidth({
    storageKey: "ow_side_chat_w",
    defaultWidth: 360,
    minWidth: 280,
    maxWidth: 640,
    edge: "left",
  });
  const isWide = sideResize.width >= 420;
  const [typers, setTypers] = useState<Record<string, SideTyper>>({});
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (textChannels.length === 0) {
      setSelectedId("");
      return;
    }
    if (selectedId && textChannels.some((c) => c.id === selectedId)) return;
    const preferred =
      (initialChannelId && textChannels.find((c) => c.id === initialChannelId)) ||
      textChannels.find((c) => c.name.toLowerCase() === "general") ||
      textChannels[0];
    setSelectedId(preferred?.id || "");
  }, [textChannels, initialChannelId, selectedId]);

  const activeChannel = textChannels.find((c) => c.id === selectedId);

  useEffect(() => {
    if (!selectedId) return;
    wsEvents.subscribe(selectedId);
    setLoading(true);
    setTypers({});
    api
      .listMessages(selectedId)
      .then((res) => {
        setMessages(res.messages);
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "auto" }), 30);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => {
    const ev = wsEvents.lastEvent;
    if (!ev || ev.channel_id !== selectedId) return;

    if (ev.type === "message.created" && ev.payload) {
      const msg = ev.payload as MessageDTO;
      if (msg.parent_message_id) return;
      if (msg.author_id) {
        setTypers((prev) => {
          if (!prev[msg.author_id!]) return prev;
          const next = { ...prev };
          delete next[msg.author_id!];
          return next;
        });
      }
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 40);
    } else if (ev.type === "message.deleted" && ev.payload) {
      const p = ev.payload as { id: string };
      setMessages((prev) => prev.filter((m) => m.id !== p.id));
    } else if (ev.type === "message.updated" && ev.payload) {
      const p = ev.payload as { id: string; body: string; edited_at: string };
      setMessages((prev) => prev.map((m) => (m.id === p.id ? { ...m, body: p.body, edited_at: p.edited_at } : m)));
    } else if (ev.type === "typing" && ev.payload) {
      const p = ev.payload as { user_id: string; username?: string; display_name?: string; is_typing?: boolean };
      if (p.user_id && p.user_id !== currentUser.id) {
        setTypers((prev) => {
          if (p.is_typing === false) {
            if (!prev[p.user_id]) return prev;
            const next = { ...prev };
            delete next[p.user_id];
            return next;
          }
          return {
            ...prev,
            [p.user_id]: {
              userId: p.user_id,
              displayName: p.display_name || p.username || "Teammate",
              expiresAt: Date.now() + 3500,
            },
          };
        });
      }
    }
  }, [wsEvents.lastEvent, selectedId, currentUser.id]);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setTypers((prev) => {
        const next: Record<string, SideTyper> = {};
        let changed = false;
        for (const [k, v] of Object.entries(prev)) {
          if (v.expiresAt > now) next[k] = v;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const activeTypers = Object.values(typers);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !selectedId || sending) return;
    setDraft("");
    setSending(true);
    wsEvents.stopTyping?.(selectedId);
    try {
      await api.sendMessage(selectedId, { body: text, kind: "text" });
    } catch {
      setDraft(text);
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      style={{ "--ow-sidechat-w": `${sideResize.width}px` } as React.CSSProperties}
      className="fixed inset-0 z-[55] flex w-full bg-[#0c0c10] ow-safe-top ow-safe-bottom md:static md:z-auto md:shrink-0 md:h-full md:w-[var(--ow-sidechat-w)] md:bg-transparent md:pt-0 md:pb-0"
    >
      <SplitResizeHandle
        onPointerDown={sideResize.startResize}
        onDoubleClick={sideResize.resetWidth}
        onStep={sideResize.stepWidth}
        label="Resize side channel chat"
      />
      <aside
        aria-label="Side Channel Chat"
        className={`flex-1 min-w-0 md:border-l border-zinc-800/80 bg-[#0c0c10] flex flex-col h-full ${
          sideResize.isResizing ? "" : "transition-all duration-200"
        }`}
      >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-zinc-800/80 bg-[#121216] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <MessageSquare className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-white truncate">{title}</p>
            {activeChannel && (
              <p className="text-xs text-zinc-300 truncate">
                #{activeChannel.name}
                {activeTypers.length > 0 && (
                  <span className="text-emerald-400 font-medium ml-1.5">
                    · {activeTypers[0].displayName.split(" ")[0]} typing...
                  </span>
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => sideResize.setWidth(isWide ? 360 : 460)}
            aria-label={isWide ? "Use compact side chat width" : "Use wider side chat width"}
            aria-pressed={isWide}
            title={isWide ? "Compact width (or drag border)" : "Wider view (or drag border)"}
            className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <Columns2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Hide side chat"
            title="Hide side chat"
            className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Quick Channel Switcher */}
      {textChannels.length > 1 && (
        <div className="px-3 py-2.5 border-b border-zinc-800/80 flex items-center gap-1.5 overflow-x-auto bg-zinc-900/30">
          {textChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setSelectedId(ch.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs shrink-0 transition ${
                ch.id === selectedId
                  ? "bg-white text-zinc-950 font-semibold"
                  : "border border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white"
              }`}
            >
              {ch.visibility === "private" ? <Lock className="w-3 h-3 text-amber-400" /> : <Hash className="w-3 h-3" />}
              <span>{ch.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto ow-scroll-gutter px-3.5 py-3.5 space-y-2.5">
        {loading && <p className="text-[13px] text-zinc-400 text-center py-6">Loading channel messages...</p>}
        {!loading && messages.length === 0 && (
          <p className="text-[13px] text-zinc-400 text-center py-6">
            No messages in #{activeChannel?.name || "channel"} yet.
          </p>
        )}
        {messages.map((m) => {
          const isMine = m.author_id === currentUser.id;
          return (
            <div key={m.id} className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[13.5px] border ${
                  isMine
                    ? "bg-[#064e3b] border-emerald-500/30 text-white rounded-tr-sm"
                    : "bg-[#141418] border-zinc-800 text-zinc-100 rounded-tl-sm"
                }`}
              >
                {!isMine && <p className="text-[11px] font-semibold text-sky-300 mb-0.5">{m.author_name}</p>}
                <p className="whitespace-pre-wrap break-words leading-relaxed">{m.body}</p>
                <p
                  className={`text-[10px] text-right mt-0.5 ${
                    isMine ? "text-emerald-200/80" : "text-zinc-400"
                  }`}
                >
                  {formatCompactTime(m.created_at)}
                </p>
              </div>
            </div>
          );
        })}

        {activeTypers.length > 0 && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-900 px-3 py-2 inline-flex items-center gap-1.5">
              <span className="text-[10px] text-emerald-400 font-medium">
                {activeTypers[0].displayName.split(" ")[0]}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "0ms" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "160ms" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "320ms" }} />
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      {canSendMessages && activeChannel ? (
        <form onSubmit={handleSend} className="p-3 border-t border-zinc-800/80 bg-[#121216] flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => {
              const v = e.target.value;
              setDraft(v);
              if (v.trim().length > 0) wsEvents.sendTyping(activeChannel.id);
              else wsEvents.stopTyping?.(activeChannel.id);
            }}
            onBlur={() => wsEvents.stopTyping?.(activeChannel.id)}
            placeholder={`Message #${activeChannel.name}...`}
            className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-[13.5px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none min-w-0"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            aria-label="Send side message"
            className="p-2.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 transition shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      ) : (
        <p className="px-3.5 py-2.5 text-xs text-zinc-400 border-t border-zinc-800">
          Read-only access in this channel.
        </p>
      )}
      </aside>
    </div>
  );
}
