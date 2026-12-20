import test from "node:test";
import assert from "node:assert/strict";
import {
  DOC_STARTER_TEMPLATES,
  convertFortuneSheetsToTipTapDoc,
  convertTipTapDocToFortuneSheets,
  filterDocTemplates,
  getDocTemplateById,
} from "./docTemplates.ts";

test("DOC_STARTER_TEMPLATES covers blank and starter presets for both docs and sheets", () => {
  const docs = DOC_STARTER_TEMPLATES.filter((t) => t.docType === "doc");
  const sheets = DOC_STARTER_TEMPLATES.filter((t) => t.docType === "sheet");

  assert.ok(docs.length >= 5, "Expected blank doc plus multiple document templates");
  assert.ok(sheets.length >= 4, "Expected blank sheet plus multiple spreadsheet templates");

  assert.ok(getDocTemplateById("blank-doc")?.isBlank);
  assert.ok(getDocTemplateById("blank-sheet")?.isBlank);
  assert.equal(getDocTemplateById("sprint")?.docType, "doc");
  assert.equal(getDocTemplateById("shoot")?.docType, "doc");
  assert.equal(getDocTemplateById("postmortem")?.docType, "doc");
  assert.equal(getDocTemplateById("sheet-budget")?.docType, "sheet");
});

test("Every template generates valid isolated content JSON", () => {
  for (const tpl of DOC_STARTER_TEMPLATES) {
    const first = tpl.createContent();
    const second = tpl.createContent();
    assert.notStrictEqual(first, second, `${tpl.id} should return a fresh content object`);

    if (tpl.docType === "doc") {
      assert.equal(first.type, "doc", `${tpl.id} doc content must have type="doc"`);
      assert.ok(Array.isArray(first.content) && first.content.length > 0, `${tpl.id} doc must have content blocks`);
    } else {
      assert.ok(Array.isArray(first.sheets) && first.sheets.length > 0, `${tpl.id} sheet must have sheets array`);
      const primary = first.sheets[0] as { name?: string; celldata?: unknown[] };
      assert.ok(typeof primary.name === "string" && primary.name.length > 0);
      assert.ok(Array.isArray(primary.celldata));
    }
  }
});

test("filterDocTemplates filters cleanly by docType and search query", () => {
  const onlySheets = filterDocTemplates(DOC_STARTER_TEMPLATES, { typeFilter: "sheet" });
  assert.ok(onlySheets.length > 0);
  assert.ok(onlySheets.every((t) => t.docType === "sheet"));

  const budgetHits = filterDocTemplates(DOC_STARTER_TEMPLATES, { query: "budget" });
  assert.equal(budgetHits.length, 1);
  assert.equal(budgetHits[0].id, "sheet-budget");

  const sprintDocs = filterDocTemplates(DOC_STARTER_TEMPLATES, { typeFilter: "doc", query: "sprint" });
  assert.ok(sprintDocs.some((t) => t.id === "sprint"));
  assert.ok(sprintDocs.every((t) => t.docType === "doc"));
});

test("convertTipTapDocToFortuneSheets and convertFortuneSheetsToTipTapDoc preserve content cleanly", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Overview Notes" }] },
      { type: "paragraph", content: [{ type: "text", text: "Q1 milestone target" }] },
    ],
  };
  const workbook = convertTipTapDocToFortuneSheets(doc);
  const sheets = workbook.sheets as { name: string; celldata: { r: number; c: number; v: { v: string } }[] }[];
  assert.equal(sheets[0].name, "Sheet1");
  assert.ok(sheets[0].celldata.some((cell) => cell.v.v === "Overview Notes"));
  assert.ok(sheets[0].celldata.some((cell) => cell.v.v === "Q1 milestone target"));

  const backToDoc = convertFortuneSheetsToTipTapDoc(sheets) as { type: string; content: unknown[] };
  assert.equal(backToDoc.type, "doc");
  assert.ok(backToDoc.content.length >= 2);
});
