export type DocTemplateType = "doc" | "sheet";

export type DocTemplateCategory =
  | "Blank"
  | "Product & Engineering"
  | "Team & Ops"
  | "Creative & Media"
  | "Finance & Ops";

export interface DocStarterTemplate {
  id: string;
  name: string;
  description: string;
  docType: DocTemplateType;
  category: DocTemplateCategory;
  defaultTitle: string;
  icon: string;
  isBlank?: boolean;
  tags: string[];
  createContent: () => Record<string, unknown>;
}

interface FortuneCellInput {
  v: string | number;
  m?: string;
  f?: string;
  bl?: number;
  it?: number;
  bg?: string;
  fc?: string;
}

interface FortuneCellDataEntry {
  r: number;
  c: number;
  v: FortuneCellInput;
}

function heading(level: 1 | 2 | 3, text: string) {
  return {
    type: "heading",
    attrs: { level },
    content: [{ type: "text", text }],
  };
}

function paragraph(text?: string) {
  return text
    ? { type: "paragraph", content: [{ type: "text", text }] }
    : { type: "paragraph" };
}

function bulletList(items: string[]) {
  return {
    type: "bulletList",
    content: items.map((item) => ({
      type: "listItem",
      content: [paragraph(item)],
    })),
  };
}

function taskList(items: { text: string; checked?: boolean }[]) {
  return {
    type: "taskList",
    content: items.map((item) => ({
      type: "taskItem",
      attrs: { checked: Boolean(item.checked) },
      content: [paragraph(item.text)],
    })),
  };
}

function buildFortuneSheet(
  name: string,
  headers: string[],
  rows: (string | number | FortuneCellInput)[][],
  columnWidths?: number[]
) {
  const celldata: FortuneCellDataEntry[] = [];

  headers.forEach((header, c) => {
    celldata.push({
      r: 0,
      c,
      v: {
        v: header,
        m: header,
        bl: 1,
        bg: "#18181b",
        fc: "#ffffff",
      },
    });
  });

  rows.forEach((row, rOffset) => {
    const r = rOffset + 1;
    row.forEach((cell, c) => {
      if (typeof cell === "object" && cell !== null) {
        celldata.push({
          r,
          c,
          v: {
            ...cell,
            m: cell.m ?? String(cell.v ?? ""),
          },
        });
      } else {
        celldata.push({
          r,
          c,
          v: {
            v: cell,
            m: String(cell),
          },
        });
      }
    });
  });

  const columnlen: Record<string, number> = {};
  (columnWidths || headers.map(() => 150)).forEach((w, idx) => {
    columnlen[String(idx)] = w;
  });

  return {
    sheets: [
      {
        name,
        celldata,
        config: { columnlen },
      },
    ],
  };
}

export const DOC_STARTER_TEMPLATES: DocStarterTemplate[] = [
  {
    id: "blank-doc",
    name: "Blank Document",
    description: "Clean Notion-style page for notes, specs, checklists, and links.",
    docType: "doc",
    category: "Blank",
    defaultTitle: "Untitled Page",
    icon: "doc",
    isBlank: true,
    tags: ["empty", "page", "notes"],
    createContent: () => ({
      type: "doc",
      content: [paragraph()],
    }),
  },
  {
    id: "blank-sheet",
    name: "Blank Excel Sheet",
    description: "Empty spreadsheet workbook with formulas and .xlsx import/export.",
    docType: "sheet",
    category: "Blank",
    defaultTitle: "Untitled Sheet",
    icon: "sheet",
    isBlank: true,
    tags: ["empty", "excel", "grid"],
    createContent: () => ({
      sheets: [{ name: "Sheet1", celldata: [] }],
    }),
  },
  {
    id: "meeting-notes",
    name: "Meeting Notes",
    description: "Capture attendees, agenda topics, key decisions, and assigned action items.",
    docType: "doc",
    category: "Team & Ops",
    defaultTitle: "Meeting Notes",
    icon: "overview",
    tags: ["sync", "standup", "agenda", "decisions"],
    createContent: () => ({
      type: "doc",
      content: [
        heading(2, "Meeting Notes"),
        paragraph("Date: YYYY-MM-DD  |  Facilitator: @owner  |  Attendees: "),
        heading(3, "Agenda"),
        bulletList([
          "Review progress & recent updates",
          "Discuss open blockers or tradeoffs",
          "Confirm next steps & owners",
        ]),
        heading(3, "Key Decisions"),
        bulletList(["Decision 1: ..."]),
        heading(3, "Action Items"),
        taskList([
          { text: "Share summary & follow-ups with the channel" },
          { text: "Link action items in Issues & Sprints" },
        ]),
      ],
    }),
  },
  {
    id: "project-prd",
    name: "Project Brief & PRD",
    description: "Structured product spec covering problem, scope, architecture, and launch criteria.",
    docType: "doc",
    category: "Product & Engineering",
    defaultTitle: "Project Brief & Spec",
    icon: "doc",
    tags: ["prd", "spec", "architecture", "design"],
    createContent: () => ({
      type: "doc",
      content: [
        heading(2, "Project Brief & Specification"),
        heading(3, "1. Problem & Context"),
        paragraph("What problem are we solving and why now?"),
        heading(3, "2. Goals & Non-Goals"),
        bulletList([
          "Goal: Deliver a reliable, simple workflow for the team",
          "Non-Goal: Out-of-scope edge cases deferred to follow-up",
        ]),
        heading(3, "3. Implementation Plan & Milestones"),
        taskList([
          { text: "Confirm API contract & schema changes" },
          { text: "Build frontend workflow & mobile verification" },
          { text: "Run tests & deploy to production" },
        ]),
      ],
    }),
  },
  {
    id: "sprint",
    name: "Sprint Planning Doc",
    description: "Set sprint objectives, deliverables, creative milestones, and QA sign-off.",
    docType: "doc",
    category: "Product & Engineering",
    defaultTitle: "Sprint Kickoff & Deliverables",
    icon: "rocket",
    tags: ["sprint", "roadmap", "engineering", "release"],
    createContent: () => ({
      type: "doc",
      content: [
        heading(2, "Sprint Kickoff & Deliverables"),
        paragraph("Objectives, assigned owners, and target launch dates for the current sprint."),
        heading(3, "Sprint Goals"),
        bulletList([
          "Primary shippable milestone:",
          "Reliability / latency target:",
        ]),
        heading(3, "Engineering & QA Tasks"),
        taskList([
          { text: "Ship core feature PR and pass integration tests" },
          { text: "Verify mobile responsive layout across viewports" },
          { text: "Upload demo clips & verification captures to Media Hub" },
        ]),
      ],
    }),
  },
  {
    id: "shoot",
    name: "Video Shoot Checklist",
    description: "Production run-of-show with gear setup, shot list, sound checks, and post hand-off.",
    docType: "doc",
    category: "Creative & Media",
    defaultTitle: "Video Shoot & Production Checklist",
    icon: "film",
    tags: ["video", "production", "camera", "creative"],
    createContent: () => ({
      type: "doc",
      content: [
        heading(2, "Video Shoot & Production Checklist"),
        paragraph("Location: Studio / Remote  |  Call Time: 09:00 AM  |  Producer: @owner"),
        heading(3, "Pre-Shoot Gear & Audio"),
        taskList([
          { text: "Check camera batteries, ND filters, and SD/SSD cards" },
          { text: "Test lav/boom audio levels and monitor room tone" },
          { text: "Set key light, fill light, and white balance card" },
        ]),
        heading(3, "Shot List & Post Hand-off"),
        taskList([
          { text: "Capture A-roll takes + 3 clean B-roll sequences" },
          { text: "Upload raw clips & proxies into Media Gallery" },
        ]),
      ],
    }),
  },
  {
    id: "postmortem",
    name: "Incident Postmortem",
    description: "Blameless incident timeline, root cause analysis, impact summary, and preventive fixes.",
    docType: "doc",
    category: "Product & Engineering",
    defaultTitle: "Incident Postmortem",
    icon: "bug",
    tags: ["incident", "rca", "outage", "reliability"],
    createContent: () => ({
      type: "doc",
      content: [
        heading(2, "Incident Postmortem"),
        heading(3, "Summary & User Impact"),
        paragraph("Severity: SEV-2  |  Duration: __ mins  |  Affected services: "),
        heading(3, "Timeline"),
        bulletList([
          "HH:MM UTC - Issue detected / alert triggered",
          "HH:MM UTC - Mitigation rolled out and verified",
        ]),
        heading(3, "Root Cause"),
        paragraph("Describe the underlying technical cause and contributing factors."),
        heading(3, "Remediation & Prevention"),
        taskList([
          { text: "Add regression test covering failure mode" },
          { text: "Document runbook / monitoring alert threshold" },
        ]),
      ],
    }),
  },
  {
    id: "sheet-budget",
    name: "Project Budget Tracker",
    description: "Track planned vs actual spend with live variance and total SUM formulas.",
    docType: "sheet",
    category: "Finance & Ops",
    defaultTitle: "Project Budget Tracker",
    icon: "sheet",
    tags: ["budget", "expenses", "finance", "formulas"],
    createContent: () =>
      buildFortuneSheet(
        "Budget",
        ["Category", "Line Item", "Owner", "Planned ($)", "Actual ($)", "Variance ($)", "Status"],
        [
          ["Infrastructure", "AWS Hosting & Storage", "Ops", 120, 95, { v: 25, f: "=D2-E2" }, "Under Budget"],
          ["Production", "Studio Equipment Rental", "Creative", 450, 450, { v: 0, f: "=D3-E3" }, "Paid"],
          ["Software", "Domain & TLS Tools", "Engineering", 60, 48, { v: 12, f: "=D4-E4" }, "Active"],
          [
            { v: "Total", bl: 1, bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
            { v: 630, f: "=SUM(D2:D4)", bl: 1, bg: "#f4f4f5" },
            { v: 593, f: "=SUM(E2:E4)", bl: 1, bg: "#f4f4f5" },
            { v: 37, f: "=SUM(F2:F4)", bl: 1, bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
          ],
        ],
        [140, 210, 120, 120, 120, 120, 130]
      ),
  },
  {
    id: "sheet-sprint-tracker",
    name: "Sprint & Task Matrix",
    description: "Structured task breakdown with priority, status, story points, and point rollup.",
    docType: "sheet",
    category: "Product & Engineering",
    defaultTitle: "Sprint Task Matrix",
    icon: "sheet",
    tags: ["sprint", "tasks", "matrix", "points"],
    createContent: () =>
      buildFortuneSheet(
        "Sprint Tasks",
        ["Key", "Deliverable", "Owner", "Priority", "Status", "Points", "Due Date"],
        [
          ["OW-101", "Docs & Sheets Template Gallery", "Frontend", "High", "In Progress", 3, "2026-12-22"],
          ["OW-102", "Mobile Drawer Quick Actions", "UI", "Medium", "To Do", 2, "2026-12-23"],
          ["OW-103", "Production Smoke & Build Check", "QA", "High", "To Do", 2, "2026-12-24"],
          [
            { v: "Total Points", bl: 1, bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
            { v: 7, f: "=SUM(F2:F4)", bl: 1, bg: "#f4f4f5" },
            { v: "", bg: "#f4f4f5" },
          ],
        ],
        [95, 250, 110, 100, 120, 90, 120]
      ),
  },
  {
    id: "sheet-content-calendar",
    name: "Content & Launch Calendar",
    description: "Plan campaigns, shoots, and launches across channels with due dates and owners.",
    docType: "sheet",
    category: "Creative & Media",
    defaultTitle: "Content & Launch Calendar",
    icon: "sheet",
    tags: ["calendar", "schedule", "content", "social"],
    createContent: () =>
      buildFortuneSheet(
        "Schedule",
        ["Target Date", "Channel", "Campaign / Asset", "Format", "Owner", "Status"],
        [
          ["2026-12-22", "YouTube", "Product Walkthrough Reel", "Video (4K)", "Creative", "Editing"],
          ["2026-12-24", "Blog / Docs", "Release Notes & Changelog", "Article", "Engineering", "Drafting"],
          ["2026-12-28", "Instagram", "Behind the Scenes Carousel", "Photos", "Media", "Scheduled"],
        ],
        [120, 120, 230, 120, 120, 120]
      ),
  },
];

export function filterDocTemplates(
  templates: DocStarterTemplate[],
  options: { typeFilter?: "all" | DocTemplateType; query?: string }
): DocStarterTemplate[] {
  const typeFilter = options.typeFilter ?? "all";
  const q = (options.query || "").trim().toLowerCase();

  return templates.filter((tpl) => {
    if (typeFilter !== "all" && tpl.docType !== typeFilter) return false;
    if (!q) return true;
    return (
      tpl.name.toLowerCase().includes(q) ||
      tpl.description.toLowerCase().includes(q) ||
      tpl.category.toLowerCase().includes(q) ||
      tpl.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
}

export function getDocTemplateById(id: string): DocStarterTemplate | undefined {
  return DOC_STARTER_TEMPLATES.find((tpl) => tpl.id === id);
}

function collectTipTapNodeText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const rec = node as { text?: unknown; content?: unknown[] };
  const parts: string[] = [];
  if (typeof rec.text === "string") parts.push(rec.text);
  if (Array.isArray(rec.content)) {
    for (const child of rec.content) {
      const sub = collectTipTapNodeText(child);
      if (sub) parts.push(sub);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Converts a TipTap document into an editable FortuneSheet workbook preserving existing lines as rows. */
export function convertTipTapDocToFortuneSheets(
  docJson?: Record<string, unknown>
): Record<string, unknown> {
  const blocks = Array.isArray((docJson as { content?: unknown[] } | undefined)?.content)
    ? ((docJson as { content: unknown[] }).content)
    : [];
  const lines = blocks
    .map((block) => collectTipTapNodeText(block))
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return {
      sheets: [{ name: "Sheet1", celldata: [] }],
    };
  }

  return buildFortuneSheet(
    "Sheet1",
    ["Notes / Items", "Owner", "Status"],
    lines.map((line) => [line, "", "Active"]),
    [320, 140, 130]
  );
}

/** Converts FortuneSheet workbook rows back into TipTap document paragraphs when converting Sheet -> Doc. */
export function convertFortuneSheetsToTipTapDoc(
  sheetsRaw?: unknown
): Record<string, unknown> {
  const sheets = Array.isArray(sheetsRaw) ? sheetsRaw : [];
  const blocks: Record<string, unknown>[] = [];

  for (const rawSheet of sheets) {
    if (!rawSheet || typeof rawSheet !== "object") continue;
    const sh = rawSheet as {
      name?: string;
      celldata?: { r: number; c: number; v?: { v?: unknown; m?: unknown } }[];
      data?: ({ v?: unknown; m?: unknown } | null)[][];
    };
    const rowMap = new Map<number, Map<number, string>>();

    if (Array.isArray(sh.data)) {
      sh.data.forEach((row, r) => {
        if (!Array.isArray(row)) return;
        row.forEach((cell, c) => {
          const text = String(cell?.m ?? cell?.v ?? "").trim();
          if (!text) return;
          const cols = rowMap.get(r) || new Map<number, string>();
          cols.set(c, text);
          rowMap.set(r, cols);
        });
      });
    } else if (Array.isArray(sh.celldata)) {
      for (const entry of sh.celldata) {
        const text = String(entry.v?.m ?? entry.v?.v ?? "").trim();
        if (!text) continue;
        const cols = rowMap.get(entry.r) || new Map<number, string>();
        cols.set(entry.c, text);
        rowMap.set(entry.r, cols);
      }
    }

    if (sh.name) {
      blocks.push(heading(2, sh.name));
    }
    const sortedRows = [...rowMap.entries()].sort((a, b) => a[0] - b[0]);
    for (const [, cols] of sortedRows) {
      const cells = [...cols.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, val]) => val);
      if (cells.length > 0) {
        blocks.push(paragraph(cells.join(" | ")));
      }
    }
  }

  return {
    type: "doc",
    content: blocks.length > 0 ? blocks : [paragraph()],
  };
}
