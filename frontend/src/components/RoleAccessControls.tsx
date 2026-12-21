"use client";

import React from "react";
import { Check } from "lucide-react";
import type { RoleDTO } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";

interface RoleAccessPickerProps {
  roles: RoleDTO[];
  minRolePosition: number;
  allowedRoleIds: string[];
  disabled?: boolean;
  compact?: boolean;
  onChange: (next: { min_role_position: number; allowed_role_ids: string[] }) => void;
}

export function RoleAccessPicker({
  roles,
  minRolePosition,
  allowedRoleIds,
  disabled = false,
  compact = false,
  onChange,
}: RoleAccessPickerProps) {
  function toggleRole(roleId: string) {
    const exists = allowedRoleIds.includes(roleId);
    const nextIds = exists
      ? allowedRoleIds.filter((id) => id !== roleId)
      : [...allowedRoleIds, roleId];
    onChange({
      min_role_position: minRolePosition,
      allowed_role_ids: nextIds,
    });
  }

  return (
    <div className="space-y-2">
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-[11px] font-medium text-zinc-300">Allowed Roles</span>
          {allowedRoleIds.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange({ min_role_position: minRolePosition, allowed_role_ids: [] })}
              className="text-[10px] text-zinc-400 hover:text-zinc-200 transition"
            >
              Clear
            </button>
          )}
        </div>
        {roles.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {roles.map((r) => {
              const picked = allowedRoleIds.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleRole(r.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                    picked
                      ? "border-indigo-500/70 bg-indigo-500/20 text-white"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: r.color || "#6366f1" }}
                  />
                  <span>{r.name}</span>
                  {picked && <Check className="w-3 h-3 text-indigo-300 shrink-0" />}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-zinc-500">No custom roles configured in this group yet.</p>
        )}
      </div>

      <div className={compact ? "flex items-center justify-between gap-2" : ""}>
        <label className={compact ? "text-[11px] text-zinc-400 shrink-0" : "block text-[11px] text-zinc-400 mb-1"}>
          {compact ? "Or Role & Senior" : "Or Include Role Hierarchy (optional)"}
        </label>
        <CustomSelect
          disabled={disabled}
          size="xs"
          ariaLabel="Role hierarchy minimum"
          value={String(minRolePosition)}
          onChange={(val) =>
            onChange({
              min_role_position: Number(val),
              allowed_role_ids: allowedRoleIds,
            })
          }
          options={[
            { value: "0", label: "Selected roles only" },
            ...roles.map((r) => ({
              value: String(r.position),
              label: `${r.name} & senior`,
              dotColor: r.color || undefined,
            })),
          ]}
          className={compact ? "max-w-[195px] flex-1" : "w-full"}
        />
      </div>
    </div>
  );
}

export function EditRoleSelect({
  roles,
  value,
  disabled = false,
  compact = false,
  onChange,
}: {
  roles: RoleDTO[];
  value: number;
  disabled?: boolean;
  compact?: boolean;
  onChange: (nextPos: number) => void;
}) {
  return (
    <div className={compact ? "flex items-center justify-between gap-2" : ""}>
      <label className={compact ? "text-[11px] text-zinc-400 shrink-0" : "block text-[11px] text-zinc-300 mb-1"}>
        Edit Access
      </label>
      <CustomSelect
        disabled={disabled}
        size="xs"
        ariaLabel="Minimum role for edit access"
        value={String(value)}
        onChange={(val) => onChange(Number(val))}
        options={[
          { value: "0", label: "Creator & Editors" },
          ...roles.map((r) => ({
            value: String(r.position),
            label: `${r.name} & senior`,
            dotColor: r.color || undefined,
          })),
        ]}
        className={compact ? "max-w-[195px] flex-1" : "w-full"}
      />
    </div>
  );
}
