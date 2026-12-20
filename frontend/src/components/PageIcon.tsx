"use client";

import React from "react";
import {
  BookOpen,
  Bug,
  FileSpreadsheet,
  FileText,
  Film,
  Palette,
  Rocket,
  Wrench,
} from "lucide-react";

export const PAGE_ICON_OPTIONS = [
  { key: "doc", label: "Document" },
  { key: "sheet", label: "Grid / Table" },
  { key: "overview", label: "Overview" },
  { key: "rocket", label: "Sprint" },
  { key: "bug", label: "Bug / Incident" },
  { key: "film", label: "Media / Video" },
  { key: "palette", label: "Brand / Design" },
  { key: "wrench", label: "Engineering" },
] as const;

export function normalizePageIconKey(icon?: string | null, docType?: string): string {
  const raw = (icon || "").trim();
  switch (raw) {
    case "sheet":
    case "📊":
      return "sheet";
    case "overview":
    case "👋":
      return "overview";
    case "rocket":
    case "🚀":
      return "rocket";
    case "bug":
    case "🐞":
      return "bug";
    case "film":
    case "🎬":
      return "film";
    case "palette":
    case "🎨":
      return "palette";
    case "wrench":
    case "🛠️":
    case "🛠":
      return "wrench";
    case "doc":
    case "📄":
    case "📑":
    case "📝":
      return "doc";
    default:
      return docType === "sheet" ? "sheet" : "doc";
  }
}

export function PageIcon({
  icon,
  docType,
  className = "w-3.5 h-3.5 shrink-0",
}: {
  icon?: string | null;
  docType?: string;
  className?: string;
}) {
  const key = normalizePageIconKey(icon, docType);
  switch (key) {
    case "sheet":
      return <FileSpreadsheet className={`${className} text-emerald-400`} />;
    case "overview":
      return <BookOpen className={`${className} text-indigo-400`} />;
    case "rocket":
      return <Rocket className={`${className} text-indigo-400`} />;
    case "bug":
      return <Bug className={`${className} text-amber-400`} />;
    case "film":
      return <Film className={`${className} text-pink-400`} />;
    case "palette":
      return <Palette className={`${className} text-violet-400`} />;
    case "wrench":
      return <Wrench className={`${className} text-sky-400`} />;
    default:
      return <FileText className={`${className} text-zinc-400`} />;
  }
}
