export type TextPreviewKind = "markdown" | "code" | "json" | "csv" | "text";

export interface TextPreviewInfo {
  kind: TextPreviewKind;
  language: string;
  label: string;
}

export interface CodeToken {
  type: "comment" | "string" | "keyword" | "number" | "type" | "punctuation" | "plain";
  text: string;
}

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; language: string; code: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "hr" }
  | { type: "list"; ordered: boolean; items: { text: string; checked: boolean | null }[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "paragraph"; text: string };

export type InlineMarkdownToken =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "strike"; text: string }
  | { type: "link"; text: string; href: string };

const EXT_MAP: Record<string, TextPreviewInfo> = {
  md: { kind: "markdown", language: "markdown", label: "Markdown" },
  mdx: { kind: "markdown", language: "markdown", label: "MDX" },
  markdown: { kind: "markdown", language: "markdown", label: "Markdown" },
  json: { kind: "json", language: "json", label: "JSON" },
  jsonc: { kind: "json", language: "json", label: "JSONC" },
  geojson: { kind: "json", language: "json", label: "GeoJSON" },
  csv: { kind: "csv", language: "csv", label: "CSV" },
  tsv: { kind: "csv", language: "tsv", label: "TSV" },
  txt: { kind: "text", language: "plaintext", label: "Plain Text" },
  log: { kind: "text", language: "plaintext", label: "Log File" },
  rst: { kind: "text", language: "plaintext", label: "reStructuredText" },
  tex: { kind: "code", language: "plaintext", label: "LaTeX" },
  diff: { kind: "code", language: "diff", label: "Diff / Patch" },
  patch: { kind: "code", language: "diff", label: "Diff / Patch" },
  srt: { kind: "text", language: "plaintext", label: "Subtitles" },
  vtt: { kind: "text", language: "plaintext", label: "WebVTT" },
  ts: { kind: "code", language: "typescript", label: "TypeScript" },
  mts: { kind: "code", language: "typescript", label: "TypeScript" },
  cts: { kind: "code", language: "typescript", label: "TypeScript" },
  tsx: { kind: "code", language: "tsx", label: "TypeScript JSX" },
  js: { kind: "code", language: "javascript", label: "JavaScript" },
  mjs: { kind: "code", language: "javascript", label: "JavaScript" },
  cjs: { kind: "code", language: "javascript", label: "JavaScript" },
  jsx: { kind: "code", language: "jsx", label: "JavaScript JSX" },
  py: { kind: "code", language: "python", label: "Python" },
  pyw: { kind: "code", language: "python", label: "Python" },
  go: { kind: "code", language: "go", label: "Go" },
  rs: { kind: "code", language: "rust", label: "Rust" },
  java: { kind: "code", language: "java", label: "Java" },
  kt: { kind: "code", language: "kotlin", label: "Kotlin" },
  kts: { kind: "code", language: "kotlin", label: "Kotlin" },
  c: { kind: "code", language: "c", label: "C" },
  h: { kind: "code", language: "c", label: "C Header" },
  cpp: { kind: "code", language: "cpp", label: "C++" },
  cc: { kind: "code", language: "cpp", label: "C++" },
  cxx: { kind: "code", language: "cpp", label: "C++" },
  hpp: { kind: "code", language: "cpp", label: "C++ Header" },
  cs: { kind: "code", language: "csharp", label: "C#" },
  rb: { kind: "code", language: "ruby", label: "Ruby" },
  php: { kind: "code", language: "php", label: "PHP" },
  swift: { kind: "code", language: "swift", label: "Swift" },
  dart: { kind: "code", language: "dart", label: "Dart" },
  scala: { kind: "code", language: "scala", label: "Scala" },
  css: { kind: "code", language: "css", label: "CSS" },
  scss: { kind: "code", language: "css", label: "SCSS" },
  sass: { kind: "code", language: "css", label: "Sass" },
  less: { kind: "code", language: "css", label: "Less" },
  html: { kind: "code", language: "html", label: "HTML Source" },
  htm: { kind: "code", language: "html", label: "HTML Source" },
  xml: { kind: "code", language: "xml", label: "XML" },
  xsl: { kind: "code", language: "xml", label: "XSLT" },
  xsd: { kind: "code", language: "xml", label: "XML Schema" },
  svg: { kind: "code", language: "xml", label: "SVG Source" },
  sql: { kind: "code", language: "sql", label: "SQL" },
  sh: { kind: "code", language: "bash", label: "Shell" },
  bash: { kind: "code", language: "bash", label: "Bash" },
  zsh: { kind: "code", language: "bash", label: "Zsh" },
  ps1: { kind: "code", language: "bash", label: "PowerShell" },
  bat: { kind: "code", language: "bash", label: "Batch" },
  cmd: { kind: "code", language: "bash", label: "CMD" },
  yml: { kind: "code", language: "yaml", label: "YAML" },
  yaml: { kind: "code", language: "yaml", label: "YAML" },
  toml: { kind: "code", language: "toml", label: "TOML" },
  ini: { kind: "code", language: "ini", label: "INI Config" },
  conf: { kind: "code", language: "ini", label: "Config" },
  cfg: { kind: "code", language: "ini", label: "Config" },
  env: { kind: "code", language: "ini", label: "Env Config" },
  properties: { kind: "code", language: "ini", label: "Properties" },
  graphql: { kind: "code", language: "graphql", label: "GraphQL" },
  gql: { kind: "code", language: "graphql", label: "GraphQL" },
  proto: { kind: "code", language: "protobuf", label: "Protobuf" },
  tf: { kind: "code", language: "hcl", label: "Terraform" },
  hcl: { kind: "code", language: "hcl", label: "HCL" },
  mod: { kind: "code", language: "go", label: "Go Module" },
  sum: { kind: "text", language: "plaintext", label: "Checksum" },
  lock: { kind: "text", language: "plaintext", label: "Lockfile" },
};

const SPECIAL_BASENAMES: Record<string, TextPreviewInfo> = {
  readme: { kind: "markdown", language: "markdown", label: "README" },
  license: { kind: "text", language: "plaintext", label: "License" },
  changelog: { kind: "markdown", language: "markdown", label: "Changelog" },
  notice: { kind: "text", language: "plaintext", label: "Notice" },
  authors: { kind: "text", language: "plaintext", label: "Authors" },
  dockerfile: { kind: "code", language: "bash", label: "Dockerfile" },
  makefile: { kind: "code", language: "bash", label: "Makefile" },
  procfile: { kind: "code", language: "bash", label: "Procfile" },
  gemfile: { kind: "code", language: "ruby", label: "Gemfile" },
  rakefile: { kind: "code", language: "ruby", label: "Rakefile" },
  ".gitignore": { kind: "code", language: "ini", label: "Git Ignore" },
  ".gitattributes": { kind: "code", language: "ini", label: "Git Attributes" },
  ".editorconfig": { kind: "code", language: "ini", label: "EditorConfig" },
  ".dockerignore": { kind: "code", language: "ini", label: "Docker Ignore" },
  ".npmrc": { kind: "code", language: "ini", label: "NPM Config" },
  ".prettierrc": { kind: "json", language: "json", label: "Prettier Config" },
  ".eslintrc": { kind: "json", language: "json", label: "ESLint Config" },
};

export function baseMimeType(mimeType?: string): string {
  return (mimeType || "").split(";")[0].trim().toLowerCase();
}

export function isSvgAsset(fileName?: string, mimeType?: string): boolean {
  const mime = baseMimeType(mimeType);
  const name = (fileName || "").trim().toLowerCase();
  return mime === "image/svg+xml" || name.endsWith(".svg");
}

export function isPdfAsset(fileName?: string, mimeType?: string): boolean {
  const mime = baseMimeType(mimeType);
  const name = (fileName || "").trim().toLowerCase();
  return mime === "application/pdf" || mime === "application/x-pdf" || name.endsWith(".pdf");
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "ico", "jfif", "heic"]);

export function isImageAsset(fileName?: string, mimeType?: string): boolean {
  if (isSvgAsset(fileName, mimeType)) return false;
  const mime = baseMimeType(mimeType);
  if (mime.startsWith("image/")) return true;
  const baseName = (fileName || "").trim().toLowerCase().split(/[\\/]/).pop() || "";
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    return IMAGE_EXTS.has(baseName.slice(dotIdx + 1));
  }
  return false;
}

const VIDEO_EXT_MAP: Record<string, { mime: string; label: string }> = {
  mp4: { mime: "video/mp4", label: "MP4 Video" },
  m4v: { mime: "video/mp4", label: "M4V Video" },
  webm: { mime: "video/webm", label: "WebM Video" },
  mov: { mime: "video/quicktime", label: "QuickTime MOV" },
  mkv: { mime: "video/x-matroska", label: "Matroska MKV" },
  mk3d: { mime: "video/x-matroska", label: "Matroska MKV" },
  avi: { mime: "video/x-msvideo", label: "AVI Video" },
  ogv: { mime: "video/ogg", label: "Ogg Video" },
  "3gp": { mime: "video/3gpp", label: "3GP Video" },
  "3g2": { mime: "video/3gpp2", label: "3G2 Video" },
  wmv: { mime: "video/x-ms-wmv", label: "WMV Video" },
  flv: { mime: "video/x-flv", label: "Flash Video" },
  mpeg: { mime: "video/mpeg", label: "MPEG Video" },
  mpg: { mime: "video/mpeg", label: "MPEG Video" },
  vob: { mime: "video/mpeg", label: "MPEG VOB" },
  mts: { mime: "video/mp2t", label: "AVCHD / TS" },
  m2ts: { mime: "video/mp2t", label: "BDAV / M2TS" },
};

const VIDEO_MIME_LABELS: Record<string, string> = {
  "video/mp4": "MP4 Video",
  "video/webm": "WebM Video",
  "video/quicktime": "QuickTime MOV",
  "video/x-matroska": "Matroska MKV",
  "video/matroska": "Matroska MKV",
  "video/x-msvideo": "AVI Video",
  "video/avi": "AVI Video",
  "video/ogg": "Ogg Video",
  "video/mp2t": "MPEG-TS Video",
  "video/mpeg": "MPEG Video",
  "video/3gpp": "3GP Video",
  "video/3gpp2": "3G2 Video",
  "video/x-ms-wmv": "WMV Video",
  "video/x-flv": "Flash Video",
  "video/x-m4v": "M4V Video",
};

/** Classifies MP4, WebM, MOV, MKV, AVI, OGV, 3GP, WMV, FLV, and MPEG video variants (excluding .ts code). */
export function classifyVideoFile(
  fileName?: string,
  mimeType?: string
): { mime: string; label: string } | null {
  const mime = baseMimeType(mimeType);
  if (mime.startsWith("video/")) {
    return {
      mime,
      label: VIDEO_MIME_LABELS[mime] || `${mime.slice(6).toUpperCase()} Video`,
    };
  }
  const baseName = (fileName || "").trim().toLowerCase().split(/[\\/]/).pop() || "";
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    const ext = baseName.slice(dotIdx + 1);
    if (VIDEO_EXT_MAP[ext]) {
      return VIDEO_EXT_MAP[ext];
    }
  }
  return null;
}

const AUDIO_EXT_MAP: Record<string, { mime: string; label: string }> = {
  mp3: { mime: "audio/mpeg", label: "MP3 Audio" },
  wav: { mime: "audio/wav", label: "WAV Audio" },
  ogg: { mime: "audio/ogg", label: "Ogg Audio" },
  oga: { mime: "audio/ogg", label: "Ogg Audio" },
  m4a: { mime: "audio/mp4", label: "M4A Audio" },
  aac: { mime: "audio/aac", label: "AAC Audio" },
  flac: { mime: "audio/flac", label: "FLAC Audio" },
  opus: { mime: "audio/opus", label: "Opus Audio" },
  wma: { mime: "audio/x-ms-wma", label: "WMA Audio" },
  mka: { mime: "audio/x-matroska", label: "MKA Audio" },
  weba: { mime: "audio/webm", label: "WebM Audio" },
};

export function classifyAudioFile(
  fileName?: string,
  mimeType?: string
): { mime: string; label: string } | null {
  const mime = baseMimeType(mimeType);
  if (mime.startsWith("audio/")) {
    return { mime, label: `${mime.slice(6).toUpperCase()} Audio` };
  }
  const baseName = (fileName || "").trim().toLowerCase().split(/[\\/]/).pop() || "";
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    const ext = baseName.slice(dotIdx + 1);
    if (AUDIO_EXT_MAP[ext]) {
      return AUDIO_EXT_MAP[ext];
    }
  }
  return null;
}

/**
 * Classifies plain-text, Markdown, structured text (JSON/CSV), and source code files
 * so they can be fetched as safe UTF-8 text and rendered inline cleanly.
 */
export function classifyTextFile(fileName?: string, mimeType?: string): TextPreviewInfo | null {
  if (
    classifyVideoFile(fileName, mimeType) ||
    classifyAudioFile(fileName, mimeType) ||
    isPdfAsset(fileName, mimeType) ||
    isImageAsset(fileName, mimeType)
  ) {
    return null;
  }
  const cleanName = (fileName || "").trim().toLowerCase();
  const baseName = cleanName.split(/[\\/]/).pop() || "";
  const mime = baseMimeType(mimeType);

  if (SPECIAL_BASENAMES[baseName]) {
    return SPECIAL_BASENAMES[baseName];
  }
  if (baseName.startsWith(".env")) {
    return { kind: "code", language: "ini", label: "Env Config" };
  }
  if (baseName.startsWith("dockerfile.")) {
    return { kind: "code", language: "bash", label: "Dockerfile" };
  }

  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    const ext = baseName.slice(dotIdx + 1);
    if (EXT_MAP[ext]) {
      return EXT_MAP[ext];
    }
  }

  if (mime === "text/markdown" || mime === "text/x-markdown") {
    return { kind: "markdown", language: "markdown", label: "Markdown" };
  }
  if (mime === "application/json" || mime === "text/json" || mime.endsWith("+json")) {
    return { kind: "json", language: "json", label: "JSON" };
  }
  if (mime === "text/csv" || mime === "text/tab-separated-values") {
    return { kind: "csv", language: mime === "text/csv" ? "csv" : "tsv", label: mime === "text/csv" ? "CSV" : "TSV" };
  }
  if (mime === "image/svg+xml") {
    return { kind: "code", language: "xml", label: "SVG Source" };
  }
  if (mime === "text/html" || mime === "application/xhtml+xml") {
    return { kind: "code", language: "html", label: "HTML Source" };
  }
  if (mime === "text/xml" || mime === "application/xml" || mime.endsWith("+xml")) {
    return { kind: "code", language: "xml", label: "XML" };
  }
  if (mime === "text/css") {
    return { kind: "code", language: "css", label: "CSS" };
  }
  if (
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime === "application/typescript" ||
    mime === "application/x-typescript"
  ) {
    return {
      kind: "code",
      language: mime.includes("typescript") ? "typescript" : "javascript",
      label: mime.includes("typescript") ? "TypeScript" : "JavaScript",
    };
  }
  if (mime === "application/sql" || mime === "text/x-sql") {
    return { kind: "code", language: "sql", label: "SQL" };
  }
  if (mime === "application/yaml" || mime === "application/x-yaml" || mime === "text/yaml") {
    return { kind: "code", language: "yaml", label: "YAML" };
  }
  if (mime === "application/toml" || mime === "text/x-toml") {
    return { kind: "code", language: "toml", label: "TOML" };
  }
  if (mime === "application/x-sh" || mime === "text/x-shellscript") {
    return { kind: "code", language: "bash", label: "Shell" };
  }
  if (mime.startsWith("text/")) {
    return { kind: "text", language: "plaintext", label: "Plain Text" };
  }
  return null;
}

const KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "default", "defer", "def", "delete", "do", "elif", "else", "enum", "except",
  "export", "extends", "false", "finally", "fn", "for", "from", "func", "function",
  "go", "if", "impl", "import", "in", "interface", "is", "let", "loop", "match",
  "mod", "mut", "new", "nil", "none", "null", "package", "private", "protected",
  "pub", "public", "raise", "range", "return", "select", "self", "static", "struct",
  "super", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined",
  "use", "using", "var", "void", "where", "while", "with", "yield",
  // SQL keywords
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
  "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "AND",
  "OR", "NOT", "NULL", "PRIMARY", "KEY", "REFERENCES", "ORDER", "BY", "GROUP", "LIMIT",
]);

function isWordStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === "_";
}

function isWordChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isWordStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

/** Linear-time single-line tokenizer producing safe text tokens (zero HTML injection). */
export function tokenizeCodeLine(line: string, language: string): CodeToken[] {
  if (!line) return [];
  if (language === "diff") {
    if (line.startsWith("+")) return [{ type: "string", text: line }];
    if (line.startsWith("-")) return [{ type: "keyword", text: line }];
    if (line.startsWith("@@")) return [{ type: "type", text: line }];
    return [{ type: "plain", text: line }];
  }

  const hashCommentLang =
    language === "python" ||
    language === "bash" ||
    language === "yaml" ||
    language === "toml" ||
    language === "ini" ||
    language === "ruby" ||
    language === "hcl";

  const tokens: CodeToken[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1] || "";

    if (ch === "/" && next === "/") {
      tokens.push({ type: "comment", text: line.slice(i) });
      break;
    }
    if (hashCommentLang && ch === "#") {
      tokens.push({ type: "comment", text: line.slice(i) });
      break;
    }
    if (language === "sql" && ch === "-" && next === "-") {
      tokens.push({ type: "comment", text: line.slice(i) });
      break;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ type: "string", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (isDigit(ch)) {
      let j = i + 1;
      while (j < line.length && (isDigit(line[j]) || line[j] === "." || isWordChar(line[j]))) {
        j++;
      }
      tokens.push({ type: "number", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (isWordStart(ch)) {
      let j = i + 1;
      while (j < line.length && isWordChar(line[j])) {
        j++;
      }
      const word = line.slice(i, j);
      if (KEYWORDS.has(word) || (language === "sql" && KEYWORDS.has(word.toUpperCase()))) {
        tokens.push({ type: "keyword", text: word });
      } else if (word[0] >= "A" && word[0] <= "Z" && word.length > 1) {
        tokens.push({ type: "type", text: word });
      } else {
        tokens.push({ type: "plain", text: word });
      }
      i = j;
      continue;
    }

    if ("{}[]():;.,=<>+-*/!&|?".includes(ch)) {
      let j = i + 1;
      while (j < line.length && "{}[]():;.,=<>+-*/!&|?".includes(line[j])) {
        if (line[j] === "/" && line[j + 1] === "/") break;
        j++;
      }
      tokens.push({ type: "punctuation", text: line.slice(i, j) });
      i = j;
      continue;
    }

    let j = i + 1;
    while (
      j < line.length &&
      !isDigit(line[j]) &&
      !isWordStart(line[j]) &&
      !"'\"`#/{}[]():;.,=<>+-*/!&|?".includes(line[j])
    ) {
      j++;
    }
    tokens.push({ type: "plain", text: line.slice(i, j) });
    i = j;
  }

  return tokens;
}

export function tryFormatJson(raw: string): { formatted: string; valid: boolean } {
  try {
    const parsed = JSON.parse(raw);
    return { formatted: JSON.stringify(parsed, null, 2), valid: true };
  } catch {
    return { formatted: raw, valid: false };
  }
}

export function parseCsvRows(input: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.replace(/\r$/, ""));
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.replace(/\r$/, ""));
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

export function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return null;
}

export function parseInlineMarkdown(text: string): InlineMarkdownToken[] {
  const tokens: InlineMarkdownToken[] = [];
  let i = 0;
  let plain = "";

  const flushPlain = () => {
    if (plain) {
      tokens.push({ type: "text", text: plain });
      plain = "";
    }
  };

  while (i < text.length) {
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flushPlain();
        tokens.push({ type: "code", text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (text[i] === "*" && text[i + 1] === "*") {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flushPlain();
        tokens.push({ type: "bold", text: text.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    if (text[i] === "~" && text[i + 1] === "~") {
      const end = text.indexOf("~~", i + 2);
      if (end > i + 2) {
        flushPlain();
        tokens.push({ type: "strike", text: text.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    if (text[i] === "*" && text[i + 1] !== "*") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1) {
        flushPlain();
        tokens.push({ type: "italic", text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (text[i] === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const href = sanitizeHref(text.slice(closeBracket + 2, closeParen));
          if (href) {
            flushPlain();
            tokens.push({ type: "link", text: label, href });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    plain += text[i];
    i++;
  }

  flushPlain();
  return tokens;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export function parseMarkdownBlocks(md: string): MarkdownBlock[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      const fence = trimmed.slice(0, 3);
      const language = trimmed.slice(3).trim().toLowerCase() || "plaintext";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({ type: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      i++;
      continue;
    }

    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      lines[i + 1].includes("|") &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    const bulletMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
    const orderedMatch = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (bulletMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const items: { text: string; checked: boolean | null }[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const m = ordered ? /^\s*\d+\.\s+(.*)$/.exec(cur) : /^\s*[-*+]\s+(.*)$/.exec(cur);
        if (!m) break;
        const body = m[1];
        const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(body);
        if (taskMatch) {
          items.push({ checked: taskMatch[1].toLowerCase() === "x", text: taskMatch[2] });
        } else {
          items.push({ checked: null, text: body });
        }
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("~~~") &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

export async function readResponseTextLimited(
  response: Response,
  maxBytes = 512 * 1024
): Promise<{ text: string; truncated: boolean; loadedBytes: number }> {
  if (!response.body || typeof response.body.getReader !== "function") {
    const full = await response.text();
    const sliced = full.slice(0, maxBytes);
    return {
      text: sliced,
      truncated: full.length > maxBytes,
      loadedBytes: sliced.length,
    };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;
  let truncated = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (loadedBytes + value.byteLength > maxBytes) {
        const remaining = maxBytes - loadedBytes;
        if (remaining > 0) {
          chunks.push(value.slice(0, remaining));
          loadedBytes += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      loadedBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  return {
    text: decoder.decode(combined),
    truncated,
    loadedBytes,
  };
}
