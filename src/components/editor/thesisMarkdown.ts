import type { JSONContent } from "@tiptap/react";

/**
 * Rewrites relative `./assets/<file>` (or `assets/<file>`) image paths in Markdown
 * to the safe local API serving endpoint `/api/companies/<TICKER>/assets/<file>`.
 */
export function resolveAssetUrls(markdown: string, ticker: string): string {
  const encodedTicker = encodeURIComponent(ticker);
  return markdown.replace(
    /!\[([^\]]*)\]\((?:\.\/)?assets\/([^)\s]+)\)/g,
    (_match, alt: string, filename: string) =>
      `![${alt}](/api/companies/${encodedTicker}/assets/${encodeURIComponent(filename)})`
  );
}

/**
 * Rewrites `/api/companies/<TICKER>/assets/<file>` back to clean relative `./assets/<file>`
 * Markdown paths so `thesis.md` stays portable inside the local data repository.
 */
export function restoreRelativeAssetUrls(markdown: string, ticker: string): string {
  const encodedTicker = encodeURIComponent(ticker);
  const escapedEncoded = encodedTicker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedRaw = ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `!\\[([^\\]]*)\\]\\(/api/companies/(?:${escapedEncoded}|${escapedRaw})/assets/([^)\\s]+)\\)`,
    "g"
  );
  return markdown.replace(pattern, (_match, alt: string, encodedFile: string) => {
    let decoded = encodedFile;
    try {
      decoded = decodeURIComponent(encodedFile);
    } catch {
      decoded = encodedFile;
    }
    return `![${alt}](./assets/${decoded})`;
  });
}

export function resolveSingleAssetSrc(src: string, ticker: string): string {
  const trimmed = src.trim();
  const relMatch = trimmed.match(/^(?:\.\/)?assets\/(.+)$/);
  if (relMatch) {
    return `/api/companies/${encodeURIComponent(ticker)}/assets/${encodeURIComponent(relMatch[1])}`;
  }
  return trimmed;
}

export function restoreSingleAssetSrc(src: string, ticker: string): string {
  const trimmed = src.trim();
  const encodedTicker = encodeURIComponent(ticker);
  const escapedEncoded = encodedTicker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedRaw = ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = trimmed.match(
    new RegExp(`^/api/companies/(?:${escapedEncoded}|${escapedRaw})/assets/(.+)$`)
  );
  if (match) {
    try {
      return `./assets/${decodeURIComponent(match[1])}`;
    } catch {
      return `./assets/${match[1]}`;
    }
  }
  return trimmed;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineMarkdown(text: string, ticker: string): string {
  let out = escapeHtml(text);

  // Inline code first (protect its contents from bold/italic transforms)
  const codeTokens: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeTokens.push(`<code>${code}</code>`) - 1;
    return `@@CODE_${idx}@@`;
  });

  // Inline images
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, src: string) => {
    const resolved = resolveSingleAssetSrc(src, ticker);
    return `<img src="${escapeHtml(resolved)}" alt="${alt}" />`;
  });

  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    return `<a href="${href}">${label}</a>`;
  });

  // Bold + italic
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

  // Restore code tokens
  out = out.replace(/@@CODE_(\d+)@@/g, (_m, idxStr: string) => codeTokens[Number(idxStr)] ?? "");
  return out;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Converts clean GFM Markdown (headings, paragraphs, lists, tables, blockquotes,
 * code blocks, images, inline marks) into Tiptap-ready HTML.
 */
export function markdownToEditorHtml(markdown: string, ticker: string): string {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.trim()) return "<p></p>";

  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Blank line
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push("<hr />");
      i += 1;
      continue;
    }

    // Standalone image block
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgMatch) {
      const alt = escapeHtml(imgMatch[1]);
      const src = escapeHtml(resolveSingleAssetSrc(imgMatch[2], ticker));
      blocks.push(`<img src="${src}" alt="${alt}" />`);
      i += 1;
      continue;
    }

    // Headings (# to ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1].length));
      blocks.push(`<h${level}>${renderInlineMarkdown(headingMatch[2], ticker)}</h${level}>`);
      i += 1;
      continue;
    }

    // GFM pipe table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headerCells = splitTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thHtml = headerCells
        .map((c) => `<th><p>${renderInlineMarkdown(c, ticker)}</p></th>`)
        .join("");
      const bodyHtml = bodyRows
        .map((row) => {
          const cells = headerCells.map((_, idx) => row[idx] ?? "");
          return `<tr>${cells.map((c) => `<td><p>${renderInlineMarkdown(c, ticker)}</p></td>`).join("")}</tr>`;
        })
        .join("");
      blocks.push(`<table><tbody><tr>${thHtml}</tr>${bodyHtml}</tbody></table>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const quoteHtml = quoteLines
        .map((ql) => `<p>${renderInlineMarkdown(ql, ticker)}</p>`)
        .join("");
      blocks.push(`<blockquote>${quoteHtml}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^[-*+]\s+/, "");
        items.push(`<li><p>${renderInlineMarkdown(itemText, ticker)}</p></li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^\d+\.\s+/, "");
        items.push(`<li><p>${renderInlineMarkdown(itemText, ticker)}</p></li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (gather contiguous text lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("```") &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !/^!\[([^\]]*)\]\(([^)\s]+)\)$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push(`<p>${renderInlineMarkdown(paraLines.join(" "), ticker)}</p>`);
    }
  }

  return blocks.length > 0 ? blocks.join("") : "<p></p>";
}

function serializeInlineNodes(nodes: JSONContent[] | undefined, ticker: string): string {
  if (!nodes || nodes.length === 0) return "";
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "  \n";
      if (node.type === "image") {
        const alt = String(node.attrs?.alt ?? "");
        const src = restoreSingleAssetSrc(String(node.attrs?.src ?? ""), ticker);
        return `![${alt}](${src})`;
      }
      if (node.type !== "text") {
        return serializeInlineNodes(node.content, ticker);
      }
      let text = node.text ?? "";
      const marks = node.marks ?? [];
      for (const mark of marks) {
        if (mark.type === "code") {
          text = `\`${text}\``;
        } else if (mark.type === "bold") {
          text = `**${text}**`;
        } else if (mark.type === "italic") {
          text = `*${text}*`;
        } else if (mark.type === "strike") {
          text = `~~${text}~~`;
        } else if (mark.type === "link" && mark.attrs?.href) {
          text = `[${text}](${String(mark.attrs.href)})`;
        }
      }
      return text;
    })
    .join("");
}

function serializeTableNode(node: JSONContent, ticker: string): string {
  const rows = node.content ?? [];
  if (rows.length === 0) return "";

  const matrix: string[][] = rows.map((row) =>
    (row.content ?? []).map((cell) => {
      const cellText = (cell.content ?? [])
        .map((child) => serializeInlineNodes(child.content, ticker))
        .join(" ")
        .replace(/\|/g, "\\|")
        .replace(/\n+/g, " ")
        .trim();
      return cellText;
    })
  );

  const colCount = Math.max(1, ...matrix.map((r) => r.length));
  const padded = matrix.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push("");
    return copy;
  });

  const headerRow = `| ${padded[0].join(" | ")} |`;
  const sepRow = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const bodyRows = padded.slice(1).map((r) => `| ${r.join(" | ")} |`);

  return [headerRow, sepRow, ...bodyRows].join("\n");
}

function serializeBlockNode(node: JSONContent, ticker: string): string {
  switch (node.type) {
    case "heading": {
      const level = Number(node.attrs?.level ?? 2);
      const hashes = "#".repeat(Math.min(4, Math.max(1, level)));
      return `${hashes} ${serializeInlineNodes(node.content, ticker).trim()}`;
    }
    case "paragraph": {
      return serializeInlineNodes(node.content, ticker).trim();
    }
    case "bulletList": {
      return (node.content ?? [])
        .map((li) => {
          const text = (li.content ?? [])
            .map((child) => serializeBlockNode(child, ticker))
            .filter(Boolean)
            .join("\n  ");
          return `- ${text}`;
        })
        .join("\n");
    }
    case "orderedList": {
      return (node.content ?? [])
        .map((li, idx) => {
          const text = (li.content ?? [])
            .map((child) => serializeBlockNode(child, ticker))
            .filter(Boolean)
            .join("\n   ");
          return `${idx + 1}. ${text}`;
        })
        .join("\n");
    }
    case "blockquote": {
      const inner = (node.content ?? [])
        .map((child) => serializeBlockNode(child, ticker))
        .filter(Boolean)
        .join("\n");
      return inner
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
    }
    case "codeBlock": {
      const lang = String(node.attrs?.language ?? "");
      const raw = (node.content ?? []).map((n) => n.text ?? "").join("");
      return `\`\`\`${lang}\n${raw}\n\`\`\``;
    }
    case "horizontalRule": {
      return "---";
    }
    case "image": {
      const alt = String(node.attrs?.alt ?? "");
      const src = restoreSingleAssetSrc(String(node.attrs?.src ?? ""), ticker);
      return `![${alt}](${src})`;
    }
    case "table": {
      return serializeTableNode(node, ticker);
    }
    default: {
      if (node.content) {
        return node.content
          .map((child) => serializeBlockNode(child, ticker))
          .filter(Boolean)
          .join("\n\n");
      }
      return "";
    }
  }
}

/**
 * Serializes a Tiptap ProseMirror JSON document back into clean, portable GFM Markdown
 * with relative `./assets/...` image links.
 */
export function tiptapJsonToMarkdown(doc: JSONContent, ticker: string): string {
  const blocks = (doc.content ?? [])
    .map((node) => serializeBlockNode(node, ticker))
    .filter((block) => block.length > 0);
  return restoreRelativeAssetUrls(blocks.join("\n\n"), ticker);
}
