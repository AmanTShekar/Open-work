import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyAudioFile,
  classifyTextFile,
  classifyVideoFile,
  isImageAsset,
  isPdfAsset,
  isSvgAsset,
  parseCsvRows,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  readResponseTextLimited,
  sanitizeHref,
  tokenizeCodeLine,
  tryFormatJson,
} from "./filePreview.ts";

test("classifyTextFile recognizes txt, markdown, config, and code extensions + MIMEs", () => {
  assert.deepEqual(classifyTextFile("notes.txt", "text/plain; charset=utf-8"), {
    kind: "text",
    language: "plaintext",
    label: "Plain Text",
  });
  assert.deepEqual(classifyTextFile("README.md", "text/plain; charset=utf-8"), {
    kind: "markdown",
    language: "markdown",
    label: "Markdown",
  });
  assert.deepEqual(classifyTextFile("Component.tsx", "application/octet-stream"), {
    kind: "code",
    language: "tsx",
    label: "TypeScript JSX",
  });
  assert.deepEqual(classifyTextFile("server.go", "text/plain; charset=utf-8"), {
    kind: "code",
    language: "go",
    label: "Go",
  });
  assert.deepEqual(classifyTextFile("payload.json", "text/plain; charset=utf-8"), {
    kind: "json",
    language: "json",
    label: "JSON",
  });
  assert.deepEqual(classifyTextFile("report.csv", "text/plain"), {
    kind: "csv",
    language: "csv",
    label: "CSV",
  });
  assert.deepEqual(classifyTextFile("Dockerfile", "application/octet-stream"), {
    kind: "code",
    language: "bash",
    label: "Dockerfile",
  });
  assert.equal(classifyTextFile("archive.zip", "application/zip"), null);
  assert.equal(classifyTextFile("photo.png", "image/png"), null);
  assert.equal(isSvgAsset("logo.svg", "image/svg+xml"), true);
  assert.equal(isSvgAsset("photo.png", "image/png"), false);
  assert.equal(isPdfAsset("spec.pdf", "application/pdf; charset=utf-8"), true);
  assert.equal(isPdfAsset("SPEC.PDF", "application/octet-stream"), true);
  assert.equal(isPdfAsset("notes.txt", "text/plain"), false);

  assert.deepEqual(classifyVideoFile("clip.mkv", "application/octet-stream"), {
    mime: "video/x-matroska",
    label: "Matroska MKV",
  });
  assert.deepEqual(classifyVideoFile("demo.mov", "video/quicktime"), {
    mime: "video/quicktime",
    label: "QuickTime MOV",
  });
  assert.deepEqual(classifyVideoFile("stream.ts", "video/mp2t"), {
    mime: "video/mp2t",
    label: "MPEG-TS Video",
  });
  assert.equal(classifyVideoFile("component.ts", "text/plain; charset=utf-8"), null);
  assert.deepEqual(classifyAudioFile("track.flac", "audio/flac"), {
    mime: "audio/flac",
    label: "FLAC Audio",
  });
  assert.equal(isImageAsset("photo.avif", "image/avif"), true);
  assert.equal(isImageAsset("vector.svg", "image/svg+xml"), false);
});

test("tokenizeCodeLine highlights keywords, strings, numbers, and comments safely", () => {
  const tokens = tokenizeCodeLine('const count = 42; // items "quoted"', "typescript");
  assert.equal(tokens[0].type, "keyword");
  assert.equal(tokens[0].text, "const");
  assert.ok(tokens.some((t) => t.type === "number" && t.text === "42"));
  assert.ok(tokens.some((t) => t.type === "comment" && t.text.includes("// items")));

  const pyTokens = tokenizeCodeLine('def greet(): # hi', "python");
  assert.ok(pyTokens.some((t) => t.type === "keyword" && t.text === "def"));
  assert.ok(pyTokens.some((t) => t.type === "comment" && t.text === "# hi"));
});

test("parseMarkdownBlocks and sanitizeHref block unsafe links and parse blocks cleanly", () => {
  const blocks = parseMarkdownBlocks([
    "# Architecture",
    "",
    "- [x] Sync API",
    "- [ ] Review PR",
    "",
    "```ts",
    "export const ok = true;",
    "```",
    "",
    "| Service | Port |",
    "| --- | --- |",
    "| API | 8080 |",
  ].join("\n"));

  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[1].type, "list");
  assert.equal(blocks[2].type, "code");
  assert.equal(blocks[3].type, "table");

  assert.equal(sanitizeHref("https://example.com/docs"), "https://example.com/docs");
  assert.equal(sanitizeHref("javascript:alert(1)"), null);

  const inline = parseInlineMarkdown("Check [Docs](https://example.com) and [Bad](javascript:alert(1)) and **bold**");
  assert.ok(inline.some((t) => t.type === "link" && t.href === "https://example.com"));
  assert.ok(!inline.some((t) => t.type === "link" && t.href.includes("javascript:")));
  assert.ok(inline.some((t) => t.type === "bold" && t.text === "bold"));
});

test("tryFormatJson, parseCsvRows, and readResponseTextLimited behave cleanly", async () => {
  const formatted = tryFormatJson('{"a":1,"b":[2]}');
  assert.equal(formatted.valid, true);
  assert.ok(formatted.formatted.includes("\n"));

  const rows = parseCsvRows('Key,Summary\n"ENG-1","Hello, world"');
  assert.deepEqual(rows, [
    ["Key", "Summary"],
    ["ENG-1", "Hello, world"],
  ]);

  const big = new Response("a".repeat(2048));
  const res = await readResponseTextLimited(big, 1024);
  assert.equal(res.truncated, true);
  assert.equal(res.loadedBytes, 1024);
  assert.equal(res.text.length, 1024);
});
