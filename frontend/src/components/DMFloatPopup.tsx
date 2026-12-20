"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, CheckCheck, Maximize2, Minus, PhoneCall, Send, X } from "lucide-react";
import { api } from "@/lib/api";
import {
  findLastOutgoingMessageIndex,
  mergeReadReceiptsIntoMap,
  resolveMessageReadReceipt,
} from "@/lib/dmReadReceipts";
import type { ChannelDTO, MessageDTO, UserSummary } from "@/lib/types";
import {
  PersonalizedAvatar,
  StatusIndicatorGlyph,
  formatSpecialTag,
  getStatusMeta,
  resolveEffectiveStatus,
} from "./UserProfileUI";

interface DMFloatPopupProps {
  channel: ChannelDTO;
  currentUser: UserSummary;
  allUsers: UserSummary[];
  onlineUserIds: Set<string>;
  bottomOffsetClass?: string;
  minimized: boolean;
  onToggleMinimize: () => void;
  onExpandFull: () => void;
  onStartCall?: (ch: ChannelDTO) => void;
  onClose: () => void;
  onDMRead?: (channelId: string) => void;
  wsEvents: {
    subscribe: (channelId: string) => void;
    sendTyping: (channelId: string) => void;
    stopTyping?: (channelId: string) => void;
    lastEvent: { type: string; channel_id?: string; payload?: unknown; seq: number } | null;
  };
}

interface PopupTyper {
  userId: string;
  displayName: string;
  expiresAt: number;
}

function formatShortTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Floating WhatsApp-Desktop-style DM popup window usable over any workspace tab. */
export function DMFloatPopup({
  channel,
  currentUser,
  allUsers,
  onlineUserIds,
  bottomOffsetClass = "bottom-4",
  minimized,
  onToggleMinimize,
  onExpandFull,
  onStartCall,
  onClose,
  onDMRead,
  wsEvents,
}: DMFloatPopupProps) {
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [typers, setTypers] = useState<Record<string, PopupTyper>>({});
  const [readByUsers, setReadByUsers] = useState<Record<string, string>>({});
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const userMap = new Map(allUsers.map((u) => [u.id, u]));
  const otherIds = (channel.dm_user_ids || []).filter((id) => id !== currentUser.id);
  const is1on1 = otherIds.length <= 1;
  const peer = is1on1 && otherIds[0] ? userMap.get(otherIds[0]) : undefined;
  const peerOnline = otherIds.some((id) => onlineUserIds.has(id));
  const peerEffectiveStatus = resolveEffectiveStatus(peer?.status, peerOnline);
  const peerStatusMeta = getStatusMeta(peerEffectiveStatus, peer?.presence_settings);
  const title =
    channel.name && channel.name !== "Direct Message"
      ? channel.name
      : otherIds.map((id) => userMap.get(id)?.display_name || "Teammate").join(", ") || "Saved Notes";

  function isTabVisible(): boolean {
    return typeof document === "undefined" || document.visibilityState === "visible";
  }

  function markReadIfVisible() {
    if (minimized || !isTabVisible()) return;
    api.markChannelRead(channel.id).catch(() => {});
    onDMRead?.(channel.id);
  }

  useEffect(() => {
    wsEvents.subscribe(channel.id);
    setLoading(true);
    setTypers({});
    setReadByUsers(mergeReadReceiptsIntoMap(undefined, channel.read_receipts, currentUser.id));
    api
      .listMessages(channel.id)
      .then((res) => {
        setMessages(res.messages);
        if (res.read_receipts) {
          setReadByUsers((prev) => mergeReadReceiptsIntoMap(prev, res.read_receipts, currentUser.id));
        }
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "auto" }), 30);
      })
      .catch(() => {})
      .finally(() => setLoading(false));

    markReadIfVisible();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id]);

  useEffect(() => {
    if (!minimized) {
      markReadIfVisible();
      setTimeout(() => {
        bottomRef.current?.scrollIntoView({ behavior: "auto" });
        inputRef.current?.focus();
      }, 40);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minimized]);

  useEffect(() => {
    if (minimized || typeof document === "undefined") return;
    const onFocusOrVisible = () => {
      markReadIfVisible();
    };
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("focus", onFocusOrVisible);
    return () => {
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("focus", onFocusOrVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id, minimized]);

  useEffect(() => {
    const ev = wsEvents.lastEvent;
    if (!ev) return;

    if (
      (ev.type === "message.created" || ev.type === "dm.message") &&
      ev.payload &&
      ((ev.payload as MessageDTO).channel_id === channel.id || ev.channel_id === channel.id)
    ) {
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
      if (!minimized && msg.author_id !== currentUser.id) {
        markReadIfVisible();
      }
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 40);
    } else if (ev.type === "dm.read" && ev.payload) {
      const p = ev.payload as { channel_id: string; user_id: string; last_read_at: string };
      if (p.channel_id === channel.id && p.user_id && p.user_id !== currentUser.id && p.last_read_at) {
        setReadByUsers((prev) => ({ ...prev, [p.user_id]: p.last_read_at }));
      }
    } else if (ev.type === "message.deleted" && ev.channel_id === channel.id && ev.payload) {
      const p = ev.payload as { id: string };
      setMessages((prev) => prev.filter((m) => m.id !== p.id));
    } else if (ev.type === "message.updated" && ev.channel_id === channel.id && ev.payload) {
      const p = ev.payload as { id: string; body: string; edited_at: string };
      setMessages((prev) => prev.map((m) => (m.id === p.id ? { ...m, body: p.body, edited_at: p.edited_at } : m)));
    } else if ((ev.type === "typing" || ev.type === "dm.typing") && ev.payload) {
      const p = ev.payload as {
        channel_id?: string;
        user_id: string;
        username?: string;
        display_name?: string;
        is_typing?: boolean;
      };
      const targetCh = p.channel_id || ev.channel_id || "";
      if (targetCh === channel.id && p.user_id && p.user_id !== currentUser.id) {
        setTypers((prev) => {
          if (p.is_typing === false) {
            if (!prev[p.user_id]) return prev;
            const next = { ...prev };
            delete next[p.user_id];
            return next;
          }
          const displayName =
            p.display_name || userMap.get(p.user_id)?.display_name || p.username || "Teammate";
          return {
            ...prev,
            [p.user_id]: { userId: p.user_id, displayName, expiresAt: Date.now() + 3500 },
          };
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsEvents.lastEvent]);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setTypers((prev) => {
        const next: Record<string, PopupTyper> = {};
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
    if (!text || sending) return;
    setDraft("");
    setSending(true);
    wsEvents.stopTyping?.(channel.id);
    try {
      await api.sendMessage(channel.id, { body: text, kind: "text" });
    } catch {
      setDraft(text);
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className={`fixed right-3 left-3 sm:left-auto sm:right-4 ${bottomOffsetClass} z-40 sm:w-[372px] max-h-[80dvh] rounded-2xl border border-zinc-700/90 bg-[#0b0b0e] shadow-2xl shadow-black/80 overflow-hidden flex flex-col backdrop-blur`}
      role="dialog"
      aria-label={`Direct message with ${title}`}
    >
      {/* Popup Header */}
      <div
        className="px-4 py-3 bg-[#141418] border-b border-zinc-800 flex items-center justify-between gap-2 cursor-pointer select-none"
        onClick={onToggleMinimize}
      >
        <div className="flex items-center gap-3 min-w-0">
          {peer ? (
            <PersonalizedAvatar
              user={peer}
              sizeClass="w-9 h-9"
              onlineOverride={peerOnline}
              showStatusDot
            />
          ) : (
            <span className="w-9 h-9 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-100 shrink-0">
              {title.slice(0, 2).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-white truncate">{title}</p>
            {activeTypers.length > 0 ? (
              <p className="text-xs text-emerald-400 font-medium inline-flex items-center gap-1">
                <span>typing</span>
                <span className="inline-flex gap-0.5">
                  <span className="w-1 h-1 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "0ms" }} />
                  <span className="w-1 h-1 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "160ms" }} />
                  <span className="w-1 h-1 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "320ms" }} />
                </span>
              </p>
            ) : (
              <p
                style={is1on1 && peer ? { color: peerStatusMeta.hexColor } : undefined}
                className={`text-[11px] truncate inline-flex items-center gap-1.5 ${
                  !is1on1 && peerOnline ? "text-emerald-400" : !is1on1 ? "text-zinc-400" : ""
                }`}
              >
                {is1on1 && peer ? (
                  <>
                    <StatusIndicatorGlyph
                      status={peerEffectiveStatus}
                      settings={peer.presence_settings}
                      sizeClass="w-2.5 h-2.5"
                    />
                    <span className="truncate">
                      {peerStatusMeta.label} · {formatSpecialTag(peer)}
                    </span>
                  </>
                ) : (
                  <span>{`${otherIds.length + 1} members`}</span>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
          {onStartCall && (
            <button
              type="button"
              onClick={() => onStartCall({ ...channel, name: title })}
              title="Start voice/video call"
              className="p-1.5 rounded-lg hover:bg-emerald-600/20 text-zinc-300 hover:text-emerald-300 transition"
            >
              <PhoneCall className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onExpandFull}
            title="Expand to full DM window"
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleMinimize}
            title={minimized ? "Open chat popup" : "Minimize chat popup"}
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close popup"
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-red-300 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* Messages */}
          <div className="h-[min(360px,46dvh)] overflow-y-auto px-3.5 py-3.5 space-y-2 bg-[#0b0b0e]">
            {loading && <p className="text-[13px] text-zinc-400 text-center py-8">Loading messages...</p>}
            {!loading && messages.length === 0 && activeTypers.length === 0 && (
              <p className="text-[13px] text-zinc-400 text-center py-8">
                Say hi to {title}!
              </p>
            )}
            {(() => {
              const lastOutgoingIdx = findLastOutgoingMessageIndex(messages, currentUser.id);
              return messages.map((m, idx) => {
                const isMine = m.author_id === currentUser.id;
                const { isSeen, readers, latestSeenAt } = isMine
                  ? resolveMessageReadReceipt({
                      messageCreatedAt: m.created_at,
                      peerIds: otherIds,
                      readByUser: readByUsers,
                      userMap,
                    })
                  : { isSeen: false, readers: [], latestSeenAt: "" };
                return (
                  <div key={m.id} className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}>
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-[13.5px] border ${
                        isMine
                          ? "bg-[#064e3b] border-emerald-500/30 text-white rounded-tr-sm"
                          : "bg-[#141418] border-zinc-800 text-zinc-100 rounded-tl-sm"
                      }`}
                    >
                      {!isMine && !is1on1 && (
                        <p className="text-[11px] font-semibold text-sky-300 mb-0.5">{m.author_name}</p>
                      )}
                      <p className="whitespace-pre-wrap break-words leading-relaxed">{m.body}</p>
                      <p
                        className={`text-[10px] text-right mt-0.5 inline-flex items-center justify-end gap-1 w-full ${
                          isMine ? "text-emerald-200/80" : "text-zinc-400"
                        }`}
                      >
                        <span>{formatShortTime(m.created_at)}</span>
                        {isMine && (
                          <span
                            title={
                              isSeen
                                ? is1on1
                                  ? `Seen at ${formatShortTime(latestSeenAt)}`
                                  : `Seen by ${readers.map((r) => r.displayName).join(", ")}`
                                : "Delivered"
                            }
                            className={isSeen ? "text-sky-300" : "text-emerald-200/60"}
                          >
                            {isSeen ? (
                              <CheckCheck className="w-3.5 h-3.5 inline" />
                            ) : (
                              <Check className="w-3 h-3 inline" />
                            )}
                          </span>
                        )}
                      </p>
                    </div>
                    {isMine && idx === lastOutgoingIdx && isSeen && (
                      <span className="text-[10px] text-sky-300/90 mt-0.5 pr-1 font-medium">
                        {is1on1
                          ? `Seen ${formatShortTime(latestSeenAt)}`
                          : `Seen by ${readers.length}/${otherIds.length}`}
                      </span>
                    )}
                  </div>
                );
              });
            })()}

            {activeTypers.length > 0 && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-900 px-3 py-2 inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "0ms" }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "160ms" }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "320ms" }} />
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <form onSubmit={handleSend} className="p-3 border-t border-zinc-800 bg-[#141418] flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => {
                const v = e.target.value;
                setDraft(v);
                if (v.trim().length > 0) wsEvents.sendTyping(channel.id);
                else wsEvents.stopTyping?.(channel.id);
              }}
              onBlur={() => wsEvents.stopTyping?.(channel.id)}
              placeholder={`Message ${title}...`}
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-[13.5px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none min-w-0"
            />
            <button
              type="submit"
              disabled={!draft.trim() || sending}
              aria-label="Send DM"
              className="p-2.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 transition shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </>
      )}
    </div>
  );
}
