"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";

export interface CustomSelectOption {
  value: string;
  label: string;
  description?: string;
  dotClass?: string;
  dotColor?: string;
  badge?: string;
  disabled?: boolean;
}

export interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  variant?: "default" | "pill" | "ghost";
  searchable?: boolean | "auto";
  searchPlaceholder?: string;
  align?: "left" | "right";
  minMenuWidth?: number;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  stopPropagation?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
}

const SIZE_CLASSES: Record<"xs" | "sm" | "md", string> = {
  xs: "min-h-[28px] px-2.5 py-1 text-xs rounded-lg gap-1.5",
  sm: "min-h-[36px] px-3 py-1.5 text-xs sm:text-[13px] rounded-xl gap-2",
  md: "min-h-[42px] px-3.5 py-2 text-sm rounded-xl gap-2",
};

const VARIANT_CLASSES: Record<"default" | "pill" | "ghost", string> = {
  default:
    "border border-zinc-800 bg-zinc-950 text-zinc-100 hover:border-zinc-700 hover:bg-zinc-900",
  pill: "border border-zinc-700 bg-zinc-900 text-zinc-100 rounded-full hover:border-zinc-500",
  ghost:
    "border border-transparent bg-transparent text-zinc-200 hover:bg-zinc-800/70",
};

/**
 * Unified portal-based accessible custom dropdown used across OpenWork so menus
 * never clip inside scrollable tables/cards and keyboard navigation works everywhere.
 */
export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "Select...",
  ariaLabel,
  id,
  disabled = false,
  size = "sm",
  variant = "default",
  searchable = "auto",
  searchPlaceholder = "Filter options...",
  align = "left",
  minMenuWidth = 176,
  className = "",
  triggerClassName = "",
  menuClassName = "",
  stopPropagation = false,
}: CustomSelectProps) {
  const autoId = useId();
  const controlId = id || autoId;
  const listboxId = `${controlId}-listbox`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const showSearch = searchable === true || (searchable === "auto" && options.length > 7);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q)) ||
        (opt.badge && opt.badge.toLowerCase().includes(q))
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;

    function updatePosition() {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const pad = 8;
      const gap = 6;
      const maxViewportWidth = Math.max(140, window.innerWidth - pad * 2);
      const width = Math.min(maxViewportWidth, Math.max(rect.width, minMenuWidth));
      const desiredLeft = align === "right" ? rect.right - width : rect.left;
      const left = Math.min(Math.max(pad, desiredLeft), Math.max(pad, window.innerWidth - width - pad));
      const estimatedHeight = Math.min(300, (showSearch ? 44 : 12) + Math.max(1, filteredOptions.length) * 36);
      const actualHeight = menuRef.current?.offsetHeight || estimatedHeight;
      const spaceBelow = window.innerHeight - rect.bottom;
      const openAbove = spaceBelow < actualHeight + gap + pad && rect.top > actualHeight + gap + pad;
      const rawTop = openAbove ? rect.top - actualHeight - gap : rect.bottom + gap;
      const top = Math.min(
        Math.max(pad, rawTop),
        Math.max(pad, window.innerHeight - actualHeight - pad)
      );
      setCoords({ top, left, width });
    }

    const raf1 = window.requestAnimationFrame(updatePosition);
    const raf2 = window.requestAnimationFrame(() => {
      updatePosition();
      if (showSearch) {
        searchRef.current?.focus();
      }
    });

    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, align, minMenuWidth, showSearch, filteredOptions.length]);

  function openMenu() {
    if (disabled) return;
    setQuery("");
    const idx = Math.max(
      0,
      options.findIndex((o) => o.value === value && !o.disabled)
    );
    setActiveIndex(idx);
    setOpen(true);
  }

  function selectOption(opt: CustomSelectOption) {
    if (opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    setOpen(false);
    setQuery("");
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function moveActive(delta: number) {
    if (filteredOptions.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < filteredOptions.length; step++) {
      next = (next + delta + filteredOptions.length) % filteredOptions.length;
      if (!filteredOptions[next]?.disabled) break;
    }
    setActiveIndex(next);
    itemRefs.current[next]?.scrollIntoView({ block: "nearest" });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      const first = filteredOptions.findIndex((o) => !o.disabled);
      if (first >= 0) {
        setActiveIndex(first);
        itemRefs.current[first]?.scrollIntoView({ block: "nearest" });
      }
    } else if (e.key === "End") {
      e.preventDefault();
      for (let i = filteredOptions.length - 1; i >= 0; i--) {
        if (!filteredOptions[i]?.disabled) {
          setActiveIndex(i);
          itemRefs.current[i]?.scrollIntoView({ block: "nearest" });
          break;
        }
      }
    } else if (e.key === "Enter") {
      const picked = filteredOptions[activeIndex];
      if (picked && !picked.disabled) {
        e.preventDefault();
        selectOption(picked);
      }
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div
      className={`relative inline-block min-w-0 ${className}`}
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
    >
      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onKeyDown={handleKeyDown}
        onClick={(e) => {
          if (stopPropagation) e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        className={`w-full inline-flex items-center justify-between text-left font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-55 disabled:cursor-not-allowed ${
          SIZE_CLASSES[size]
        } ${VARIANT_CLASSES[variant]} ${triggerClassName}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1 truncate">
          {selectedOption?.dotColor ? (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: selectedOption.dotColor }}
            />
          ) : selectedOption?.dotClass ? (
            <span className={`w-2 h-2 rounded-full shrink-0 ${selectedOption.dotClass}`} />
          ) : null}
          <span className={`truncate ${selectedOption ? "" : "text-zinc-400"}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-75 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && !disabled && coords && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
            onKeyDown={handleKeyDown}
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className={`fixed z-[95] rounded-xl border border-zinc-700/90 bg-[#101016] shadow-2xl shadow-black/80 overflow-hidden ${menuClassName}`}
          >
            {showSearch && (
              <div className="p-1.5 border-b border-zinc-800/80 bg-zinc-950/70">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setActiveIndex(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-900 pl-7 pr-2.5 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel || placeholder}
              className="max-h-60 overflow-y-auto ow-scroll-gutter p-1 space-y-0.5"
            >
              {filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIndex;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={(e) => {
                      if (stopPropagation) e.stopPropagation();
                      selectOption(opt);
                    }}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      opt.disabled
                        ? "opacity-45 cursor-not-allowed text-zinc-500"
                        : isSelected
                          ? "bg-white/12 text-white font-semibold"
                          : isHighlighted
                            ? "bg-zinc-800 text-white"
                            : "text-zinc-300 hover:bg-zinc-800/80 hover:text-white"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                      {opt.dotColor ? (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: opt.dotColor }}
                        />
                      ) : opt.dotClass ? (
                        <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
                      ) : null}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{opt.label}</span>
                        {opt.description && (
                          <span className="block text-[10.5px] text-zinc-400 truncate font-normal">
                            {opt.description}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      {opt.badge && (
                        <span className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                          {opt.badge}
                        </span>
                      )}
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    </span>
                  </button>
                );
              })}

              {filteredOptions.length === 0 && (
                <p className="px-3 py-3 text-center text-xs text-zinc-500">
                  No matching options
                </p>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
