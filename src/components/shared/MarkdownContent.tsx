"use client";

import React from "react";

interface MarkdownContentProps {
  content: string;
  className?: string;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex =
    /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={keyIdx++} className="font-semibold text-primary">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={keyIdx++} className="italic text-secondary">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={keyIdx++}
          className="px-1 py-0.5 rounded-[4px] bg-control border border-hairline text-[11.5px] font-mono text-primary tabular-nums-lining"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={keyIdx++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-text hover:underline underline-offset-2"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function InlineMarkdown({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return <span className={className}>{renderInline(text)}</span>;
}

export function stripMarkdownSyntax(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

/**
 * Clean, safe typographic Markdown renderer for thesis.md, quarter notes, and AI briefs.
 * Zero dangerouslySetInnerHTML, zero bloated dependencies.
 */
export function MarkdownContent({ content, className = "" }: MarkdownContentProps) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      i += 1;
      continue;
    }

    if (line.startsWith("### ")) {
      blocks.push(
        <h3
          key={key++}
          className="text-[13.5px] font-semibold text-primary mt-4 mb-1.5 tracking-[-0.01em]"
        >
          {renderInline(line.slice(4))}
        </h3>
      );
      i += 1;
      continue;
    }

    if (line.startsWith("## ")) {
      blocks.push(
        <h2
          key={key++}
          className="text-[14.5px] font-semibold text-primary mt-5 mb-2 pb-1.5 border-b border-divider tracking-[-0.01em] first:mt-0"
        >
          {renderInline(line.slice(3))}
        </h2>
      );
      i += 1;
      continue;
    }

    if (line.startsWith("# ")) {
      blocks.push(
        <h1
          key={key++}
          className="text-[17px] font-semibold text-primary mt-1 mb-2.5 tracking-[-0.015em]"
        >
          {renderInline(line.slice(2))}
        </h1>
      );
      i += 1;
      continue;
    }

    if (line === "---" || line === "***") {
      blocks.push(<hr key={key++} className="border-divider my-4" />);
      i += 1;
      continue;
    }

    if (line.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="border-l-2 border-accent pl-3 py-1 my-3 text-[12.5px] text-secondary leading-relaxed"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx}>{renderInline(ql)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="space-y-1.5 my-2.5 pl-4 list-disc marker:text-muted">
          {items.map((item, idx) => (
            <li
              key={idx}
              className="text-[13px] text-secondary leading-relaxed pl-0.5 tabular-nums-lining"
            >
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("> ") &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      lines[i].trim() !== "---"
    ) {
      paragraphLines.push(lines[i].trim());
      i += 1;
    }

    blocks.push(
      <p
        key={key++}
        className="text-[13px] text-secondary leading-relaxed my-2 tabular-nums-lining"
      >
        {renderInline(paragraphLines.join(" "))}
      </p>
    );
  }

  return <div className={`space-y-1 ${className}`}>{blocks}</div>;
}
