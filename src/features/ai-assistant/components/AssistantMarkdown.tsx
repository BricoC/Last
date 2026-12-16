import React, { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { openAssistantLink } from "../services/aiNavigationHelper";

interface AssistantMarkdownProps {
  content: string;
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\[\[(?:ddt|page):[^\]]+\]\]|\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    const linkMatch = tok.match(/^\[\[(ddt|page):([^|\]]+?)(?:\|([^\]]+)|::([^\]]+))?\]\]$/);
    if (linkMatch) {
      const kind = linkMatch[1] as "ddt" | "page";
      const target = linkMatch[2].trim();
      const rawLabel = linkMatch[3] || linkMatch[4];
      const label = (rawLabel || (kind === "ddt" ? `DDT ${target}` : target)).trim();
      return (
        <button
          key={i}
          type="button"
          onClick={() => void openAssistantLink(kind, target)}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/30 text-violet-300 border border-violet-500/35 font-medium text-[11px] cursor-pointer transition-colors align-baseline whitespace-nowrap"
          title={kind === "ddt" ? `Apri DDT ${target} in DDT Studio` : `Apri sezione ${label}`}
        >
          <span>{label}</span>
          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
        </button>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[var(--foreground)]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-[var(--background)] border border-[var(--border)] font-mono text-[11px] text-violet-300"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  // Avoid splitting on '|' inside [[ddt:id|label]] or [[page:id|label]]
  const masked = trimmed.replace(/\[\[[^\]]+\]\]/g, (m) => m.replace(/\|/g, "\u0000"));
  return masked.split("|").map((c) => c.replace(/\u0000/g, "|").trim());
}

function isSeparatorRow(line: string): boolean {
  const cells = parseTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

const MarkdownTable: React.FC<{ headers: string[]; rows: string[][] }> = ({ headers, rows }) => {
  const [copied, setCopied] = useState(false);

  const handleCopyTsv = () => {
    const clean = (s: string) =>
      s
        .replace(/\[\[(?:ddt|page):([^|\]]+?)(?:\|([^\]]+)|::([^\]]+))?\]\]/g, (_, target, lbl1, lbl2) => lbl1 || lbl2 || target)
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1");
    const tsv = [
      headers.map(clean).join("\t"),
      ...rows.map((r) => r.map(clean).join("\t")),
    ].join("\r\n");
    void navigator.clipboard.writeText(tsv).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="my-2 rounded-lg border border-[var(--border)] bg-[var(--background)] overflow-hidden">
      <div className="flex items-center justify-end px-2.5 py-1 border-b border-[var(--border)] bg-[var(--card)]/70">
        <button
          type="button"
          onClick={handleCopyTsv}
          className="flex items-center gap-1 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          title="Copia tabella negli appunti (compatibile Excel)"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? "Copiata!" : "Copia tabella (Excel)"}</span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead>
            <tr className="bg-[var(--card)] border-b border-[var(--border)] text-[var(--muted-foreground)]">
              {headers.map((h, i) => (
                <th key={i} className="px-3 py-2 font-semibold whitespace-nowrap">
                  {renderInline(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]/60">
            {rows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className="hover:bg-[var(--card)]/60 transition-colors"
              >
                {headers.map((_, cIdx) => (
                  <td key={cIdx} className="px-3 py-1.5 align-top">
                    {renderInline(row[cIdx] ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const AssistantMarkdown: React.FC<AssistantMarkdownProps> = ({ content }) => {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Table block: header row + separator row
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      lines[i + 1].includes("|") &&
      isSeparatorRow(lines[i + 1])
    ) {
      const headers = parseTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push(<MarkdownTable key={`tbl_${i}`} headers={headers} rows={rows} />);
      continue;
    }

    // Bullet list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul_${i}`} className="list-disc pl-5 space-y-1 my-1">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol_${i}`} className="list-decimal pl-5 space-y-1 my-1">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <div key={`h_${i}`} className="font-bold text-xs text-[var(--foreground)] mt-2 mb-1">
          {renderInline(headingMatch[2])}
        </div>
      );
      i++;
      continue;
    }

    if (line.trim() === "") {
      blocks.push(<div key={`sp_${i}`} className="h-1.5" />);
      i++;
      continue;
    }

    blocks.push(
      <p key={`p_${i}`} className="leading-relaxed">
        {renderInline(line)}
      </p>
    );
    i++;
  }

  return <div className="space-y-1 select-text break-words">{blocks}</div>;
};
