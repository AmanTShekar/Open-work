"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Search,
  Table as TableIcon,
  WrapText,
} from "lucide-react";
import {
  classifyTextFile,
  parseCsvRows,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  readResponseTextLimited,
  tokenizeCodeLine,
  tryFormatJson,
  type CodeToken,
  type TextPreviewInfo,
} from "@/lib/filePreview";
import { MediaPreviewSkeleton } from "./MediaSkeletons";

interface TextCodePreviewProps {
  url: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: number;
  allowCopy?: boolean;
  onDownload?: () => void;
  bodyHeightClassName?: string;
  className?: string;
}

const TOKEN_CLASS: Record<CodeToken["type"], string> = {
  comment: "text-zinc-500 italic",
  string: "text-emerald-300",
  keyword: "text-violet-400 font-medium",
  number: "text-amber-300",
  type: "text-sky-300",
  punctuation: "text-zinc-400",
  plain: "text-zinc-100",
};

function renderHighlightedSubstring(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let idx = lower.indexOf(q, start);
  let key = 0;

  while (idx !== -1) {
    if (idx > start) {
      parts.push(text.slice(start, idx));
    }
    parts.push(
      <mark key={key++} className="rounded bg-amber-400/30 text-amber-100 px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    start = idx + q.length;
    idx = lower.indexOf(q, start);
  }
  if (start < text.length) {
    parts.push(text.slice(start));
  }
  return parts.length > 0 ? parts : text;
}

function renderInlineTokens(text: string, query: string) {
  const tokens = parseInlineMarkdown(text);
  return tokens.map((tok, idx) => {
    if (tok.type === "code") {
      return (
        <code
          key={idx}
          className="rounded bg-zinc-800/90 border border-zinc-700/60 px-1.5 py-0.5 font-mono text-[11px] text-sky-200"
        >
          {renderHighlightedSubstring(tok.text, query)}
        </code>
      );
    }
    if (tok.type === "bold") {
      return (
        <strong key={idx} className="font-semibold text-white">
          {renderHighlightedSubstring(tok.text, query)}
        </strong>
      );
    }
    if (tok.type === "italic") {
      return (
        <em key={idx} className="italic text-zinc-200">
          {renderHighlightedSubstring(tok.text, query)}
        </em>
      );
    }
    if (tok.type === "strike") {
      return (
        <del key={idx} className="line-through text-zinc-500">
          {renderHighlightedSubstring(tok.text, query)}
        </del>
      );
    }
    if (tok.type === "link") {
      return (
        <a
          key={idx}
          href={tok.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 hover:underline underline-offset-2"
        >
          {renderHighlightedSubstring(tok.text, query)}
        </a>
      );
    }
    return <React.Fragment key={idx}>{renderHighlightedSubstring(tok.text, query)}</React.Fragment>;
  });
}

function CodeLinesView({
  text,
  language,
  wrap,
  searchQuery,
  onlyMatches,
  fontSizePx,
}: {
  text: string;
  language: string;
  wrap: boolean;
  searchQuery: string;
  onlyMatches: boolean;
  fontSizePx: number;
}) {
  const normalized = useMemo(() => text.replace(/\r\n/g, "\n"), [text]);
  const lines = useMemo(() => normalized.split("\n"), [normalized]);
  const q = searchQuery.trim().toLowerCase();
  const isPlainText = language === "plaintext";

  const visibleEntries = useMemo(() => {
    const out: { lineNumber: number; content: string; matched: boolean }[] = [];
    for (let i = 0; i < lines.length; i++) {
      const content = lines[i];
      const matched = q ? content.toLowerCase().includes(q) : false;
      if (!onlyMatches || !q || matched) {
        out.push({ lineNumber: i + 1, content, matched });
      }
    }
    return out;
  }, [lines, q, onlyMatches]);

  if (visibleEntries.length === 0) {
    return (
      <p className="py-10 text-center text-xs text-zinc-500">
        No lines match &ldquo;{searchQuery}&rdquo;.
      </p>
    );
  }

  return (
    <div
      style={{ fontSize: `${fontSizePx}px` }}
      className={`font-mono leading-relaxed ${wrap ? "" : "min-w-max"}`}
    >
      {visibleEntries.map((entry) => {
        const tokens = isPlainText ? null : tokenizeCodeLine(entry.content, language);
        return (
          <div
            key={entry.lineNumber}
            className={`flex items-start px-3 py-0.5 hover:bg-zinc-900/70 ${
              entry.matched ? "bg-amber-500/10" : ""
            }`}
          >
            <span className="w-11 pr-3 text-right text-[11px] text-zinc-600 select-none shrink-0">
              {entry.lineNumber}
            </span>
            <span
              className={`flex-1 ${
                wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
              }`}
            >
              {entry.content.length === 0 ? (
                "\u00A0"
              ) : tokens ? (
                tokens.map((tok, tIdx) => (
                  <span key={tIdx} className={TOKEN_CLASS[tok.type]}>
                    {q ? renderHighlightedSubstring(tok.text, searchQuery.trim()) : tok.text}
                  </span>
                ))
              ) : (
                <span className="text-zinc-100">
                  {q ? renderHighlightedSubstring(entry.content, searchQuery.trim()) : entry.content}
                </span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function TextCodePreview({
  url,
  fileName,
  mimeType,
  sizeBytes,
  allowCopy = true,
  onDownload,
  bodyHeightClassName = "max-h-[62vh]",
  className = "",
}: TextCodePreviewProps) {
  const info: TextPreviewInfo = useMemo(
    () =>
      classifyTextFile(fileName, mimeType) || {
        kind: "text",
        language: "plaintext",
        label: "Plain Text",
      },
    [fileName, mimeType]
  );

  const [text, setText] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<"rendered" | "source">("rendered");
  const [wrap, setWrap] = useState(info.kind === "text" || info.kind === "markdown");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyMatches, setOnlyMatches] = useState(false);
  const [fontSizePx, setFontSizePx] = useState(14);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setViewMode(info.kind === "code" || info.kind === "text" ? "source" : "rendered");
    setWrap(info.kind === "text" || info.kind === "markdown");
    setSearchQuery("");
    setOnlyMatches(false);
  }, [info.kind, fileName, url]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setText("");
    setTruncated(false);

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} while loading file contents`);
        }
        const result = await readResponseTextLimited(res, 512 * 1024);
        if (!controller.signal.aborted) {
          setText(result.text);
          setTruncated(result.truncated);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to fetch text content");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [url]);

  const jsonFormatted = useMemo(
    () => (info.kind === "json" ? tryFormatJson(text) : null),
    [info.kind, text]
  );

  const markdownBlocks = useMemo(
    () => (info.kind === "markdown" && viewMode === "rendered" ? parseMarkdownBlocks(text) : []),
    [info.kind, viewMode, text]
  );

  const csvRows = useMemo(() => {
    if (info.kind !== "csv" || viewMode !== "rendered") return [];
    const delimiter = info.language === "tsv" ? "\t" : ",";
    return parseCsvRows(text, delimiter);
  }, [info.kind, info.language, viewMode, text]);

  const displayText =
    info.kind === "json" && viewMode === "rendered" && jsonFormatted?.valid
      ? jsonFormatted.formatted
      : text;

  const lineCount = useMemo(
    () => (displayText ? displayText.replace(/\r\n/g, "\n").split("\n").length : 0),
    [displayText]
  );

  const matchCount = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !displayText) return 0;
    return displayText
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((l) => l.toLowerCase().includes(q)).length;
  }, [displayText, searchQuery]);

  async function handleCopy() {
    if (!allowCopy || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  }

  const isSourceLike =
    viewMode === "source" || info.kind === "code" || info.kind === "text" || info.kind === "json";

  return (
    <div
      className={`w-full flex flex-col rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden text-zinc-100 ${className}`}
    >
      {/* Preview Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900/80 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
            {info.kind === "code" || info.kind === "json" ? (
              <Code2 className="w-3 h-3" />
            ) : info.kind === "csv" ? (
              <TableIcon className="w-3 h-3" />
            ) : (
              <FileText className="w-3 h-3" />
            )}
            {info.label}
          </span>
          {!loading && !error && (
            <span className="text-[11px] text-zinc-400">
              {lineCount} {lineCount === 1 ? "line" : "lines"}
              {typeof sizeBytes === "number" && sizeBytes > 0
                ? ` · ${sizeBytes < 1024 ? `${sizeBytes} B` : `${(sizeBytes / 1024).toFixed(1)} KB`}`
                : ""}
            </span>
          )}
          {truncated && (
            <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
              First 512 KB shown
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(info.kind === "markdown" || info.kind === "csv" || (info.kind === "json" && jsonFormatted?.valid)) && (
            <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("rendered")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition ${
                  viewMode === "rendered"
                    ? "bg-zinc-800 text-white font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Eye className="w-3 h-3" />
                {info.kind === "markdown" ? "Rendered" : info.kind === "csv" ? "Table" : "Pretty"}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("source")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition ${
                  viewMode === "source"
                    ? "bg-zinc-800 text-white font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Code2 className="w-3 h-3" />
                Raw
              </button>
            </div>
          )}

          {!loading && !error && (
            <div className="relative flex items-center">
              <Search className="w-3 h-3 text-zinc-500 absolute left-2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Find..."
                className="w-28 sm:w-36 rounded-lg border border-zinc-800 bg-zinc-950 pl-6 pr-2 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setOnlyMatches((v) => !v)}
                  title="Toggle showing only matching lines"
                  className={`ml-1 rounded-md border px-1.5 py-1 text-[10px] transition ${
                    onlyMatches
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {matchCount}
                </button>
              )}
            </div>
          )}

          {isSourceLike && (
            <button
              type="button"
              onClick={() => setWrap((v) => !v)}
              title="Toggle line wrapping"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                wrap
                  ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                  : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <WrapText className="w-3 h-3" />
              Wrap
            </button>
          )}

          {!loading && !error && (
            <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setFontSizePx((s) => Math.max(11, s - 1))}
                aria-label="Decrease text size"
                title="Zoom Out Text"
                className="px-1.5 py-0.5 text-zinc-300 hover:text-white rounded hover:bg-zinc-800"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setFontSizePx(14)}
                title="Reset text size"
                className="px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 hover:text-white"
              >
                {fontSizePx}px
              </button>
              <button
                type="button"
                onClick={() => setFontSizePx((s) => Math.min(22, s + 1))}
                aria-label="Increase text size"
                title="Zoom In Text"
                className="px-1.5 py-0.5 text-zinc-300 hover:text-white rounded hover:bg-zinc-800"
              >
                A+
              </button>
            </div>
          )}

          {allowCopy && !loading && !error && (
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1 text-[11px] text-zinc-200 transition"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copied ? "Copied" : "Copy"}
            </button>
          )}
        </div>
      </div>

      {/* Preview Body */}
      <div className={`w-full ${bodyHeightClassName} overflow-auto bg-zinc-950`}>
        {loading ? (
          <div className="p-5 flex justify-center">
            <MediaPreviewSkeleton kind="doc" className="max-w-4xl" />
          </div>
        ) : error ? (
          <div className="py-10 px-6 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
            <p className="text-xs font-medium text-zinc-200">Unable to load inline preview</p>
            <p className="text-[11px] text-zinc-400">{error}</p>
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white"
              >
                <Download className="w-3.5 h-3.5" /> Download File
              </button>
            )}
          </div>
        ) : text.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-500 italic">
            This file is empty (0 bytes).
          </div>
        ) : info.kind === "markdown" && viewMode === "rendered" ? (
          <div
            style={{ fontSize: `${fontSizePx + 1}px` }}
            className="p-5 sm:p-8 space-y-4 text-zinc-200 leading-relaxed max-w-4xl"
          >
            {markdownBlocks.map((block, idx) => {
              if (block.type === "heading") {
                const headingClass =
                  block.level === 1
                    ? "text-2xl font-bold text-white border-b border-zinc-800 pb-2"
                    : block.level === 2
                    ? "text-xl font-semibold text-white border-b border-zinc-800/70 pb-1.5 pt-2"
                    : block.level === 3
                    ? "text-base font-semibold text-zinc-100 pt-1"
                    : "text-sm font-semibold text-zinc-200";
                return (
                  <div key={idx} className={headingClass}>
                    {renderInlineTokens(block.text, searchQuery.trim())}
                  </div>
                );
              }
              if (block.type === "hr") {
                return <hr key={idx} className="border-zinc-800 my-4" />;
              }
              if (block.type === "blockquote") {
                return (
                  <blockquote
                    key={idx}
                    className="border-l-2 border-indigo-500/60 bg-indigo-500/5 pl-4 py-1.5 pr-3 rounded-r-lg text-zinc-300 space-y-1"
                  >
                    {block.lines.map((line, lIdx) => (
                      <p key={lIdx}>{renderInlineTokens(line, searchQuery.trim())}</p>
                    ))}
                  </blockquote>
                );
              }
              if (block.type === "code") {
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/70 overflow-x-auto py-2"
                  >
                    <div className="px-3 pb-1 mb-1 border-b border-zinc-800/80 text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                      {block.language}
                    </div>
                    <CodeLinesView
                      text={block.code}
                      language={block.language}
                      wrap={false}
                      searchQuery={searchQuery}
                      onlyMatches={false}
                      fontSizePx={Math.max(12, fontSizePx - 1)}
                    />
                  </div>
                );
              }
              if (block.type === "list") {
                return (
                  <div key={idx} className="space-y-1.5 pl-1">
                    {block.items.map((item, iIdx) => (
                      <div key={iIdx} className="flex items-start gap-2">
                        {item.checked !== null ? (
                          <span
                            className={`mt-1 w-3.5 h-3.5 rounded border inline-flex items-center justify-center shrink-0 ${
                              item.checked
                                ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                                : "border-zinc-600 bg-zinc-900"
                            }`}
                          >
                            {item.checked && <Check className="w-2.5 h-2.5" />}
                          </span>
                        ) : block.ordered ? (
                          <span className="text-xs font-mono text-zinc-500 mt-0.5 w-5 text-right shrink-0">
                            {iIdx + 1}.
                          </span>
                        ) : (
                          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                        )}
                        <span className={item.checked ? "line-through text-zinc-400" : "text-zinc-200"}>
                          {renderInlineTokens(item.text, searchQuery.trim())}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              }
              if (block.type === "table") {
                return (
                  <div key={idx} className="overflow-x-auto rounded-lg border border-zinc-800">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-zinc-900 text-zinc-300">
                        <tr>
                          {block.headers.map((h, hIdx) => (
                            <th key={hIdx} className="px-3 py-2 border-b border-zinc-800 font-semibold">
                              {renderInlineTokens(h, searchQuery.trim())}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/80">
                        {block.rows.map((r, rIdx) => (
                          <tr key={rIdx} className="hover:bg-zinc-900/40">
                            {block.headers.map((_, cIdx) => (
                              <td key={cIdx} className="px-3 py-2 text-zinc-300">
                                {renderInlineTokens(r[cIdx] || "", searchQuery.trim())}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }
              return (
                <p key={idx} className="text-zinc-200">
                  {renderInlineTokens(block.text, searchQuery.trim())}
                </p>
              );
            })}
          </div>
        ) : info.kind === "csv" && viewMode === "rendered" && csvRows.length > 0 ? (
          <div className="overflow-auto">
            <table
              style={{ fontSize: `${Math.max(11, fontSizePx - 1)}px` }}
              className="w-full text-left border-collapse font-mono"
            >
              <thead className="sticky top-0 bg-zinc-900 text-zinc-300 z-10">
                <tr>
                  <th className="px-3 py-2 border-b border-r border-zinc-800 text-zinc-500 w-10 text-right">#</th>
                  {csvRows[0].map((header, idx) => (
                    <th key={idx} className="px-3 py-2 border-b border-r border-zinc-800 font-semibold whitespace-nowrap">
                      {renderHighlightedSubstring(header, searchQuery.trim())}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {csvRows.slice(1).map((row, rIdx) => {
                  const rowText = row.join(" ").toLowerCase();
                  const q = searchQuery.trim().toLowerCase();
                  if (onlyMatches && q && !rowText.includes(q)) return null;
                  return (
                    <tr key={rIdx} className="hover:bg-zinc-900/50">
                      <td className="px-3 py-1.5 border-r border-zinc-800/70 text-zinc-600 text-right select-none">
                        {rIdx + 1}
                      </td>
                      {csvRows[0].map((_, cIdx) => (
                        <td key={cIdx} className="px-3 py-1.5 border-r border-zinc-800/50 text-zinc-200 whitespace-pre-wrap">
                          {renderHighlightedSubstring(row[cIdx] || "", searchQuery.trim())}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-2">
            <CodeLinesView
              text={displayText}
              language={info.language}
              wrap={wrap}
              searchQuery={searchQuery}
              onlyMatches={onlyMatches}
              fontSizePx={fontSizePx}
            />
          </div>
        )}
      </div>
    </div>
  );
}
