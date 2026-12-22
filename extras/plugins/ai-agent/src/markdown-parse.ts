export interface Segment {
  kind: "text" | "bold" | "italic" | "code" | "link";
  text: string;
  href?: string;
}

export interface ListItem {
  depth: number;
  marker: string;
  text: string;
}

export type Block =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; fenced: string }
  | { kind: "quote"; text: string }
  | { kind: "list"; items: ListItem[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "rule" };

const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*([^*\s][^*]*)\*/g;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*```/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function parseInline(source: string): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const match of source.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > cursor) segments.push({ kind: "text", text: source.slice(cursor, start) });
    if (match[1] !== undefined) segments.push({ kind: "code", text: match[1] });
    else if (match[2] !== undefined) segments.push({ kind: "bold", text: match[2] });
    else if (match[3] !== undefined) segments.push({ kind: "bold", text: match[3] });
    else if (match[4] !== undefined) segments.push({ kind: "link", text: match[4], href: match[5] });
    else segments.push({ kind: "italic", text: match[6] });
    cursor = start + match[0].length;
  }
  if (cursor < source.length) segments.push({ kind: "text", text: source.slice(cursor) });
  return segments;
}

export function parseWords(source: string): Segment[][] {
  const words: Segment[][] = [];
  let current: Segment[] = [];
  const finishWord = () => {
    if (current.length > 0) words.push(current);
    current = [];
  };
  for (const segment of parseInline(source)) {
    if (segment.kind === "code" && segment.text.length <= 40) {
      current.push(segment);
      continue;
    }
    segment.text.split(/(\s+)/).forEach((piece) => {
      if (!piece) return;
      if (/^\s+$/.test(piece)) finishWord();
      else current.push({ ...segment, text: piece });
    });
  }
  finishWord();
  return words;
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function startsBlock(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || LIST_ITEM.test(line) || /^\s*>/.test(line);
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push({ kind: "code", fenced: ["```", ...body, "```"].join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      index += 1;
      continue;
    }
    if (line.includes("|") && index + 1 < lines.length && lines[index + 1].includes("|") && TABLE_DIVIDER.test(lines[index + 1])) {
      const rows = [tableCells(line)];
      index += 2;
      while (index < lines.length && lines[index].includes("|")) {
        rows.push(tableCells(lines[index]));
        index += 1;
      }
      blocks.push({ kind: "table", rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoted.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", text: quoted.join(" ") });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const items: ListItem[] = [];
      while (index < lines.length) {
        const item = LIST_ITEM.exec(lines[index]);
        if (item) {
          const marker = /\d/.test(item[2]) ? item[2] : "•";
          items.push({ depth: Math.min(2, Math.floor(item[1].length / 2)), marker, text: item[3] });
        } else if (/^\s+\S/.test(lines[index]) && !FENCE.test(lines[index])) {
          items[items.length - 1].text += ` ${lines[index].trim()}`;
        } else {
          break;
        }
        index += 1;
      }
      blocks.push({ kind: "list", items });
      continue;
    }
    const paragraph = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !startsBlock(lines[index])) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}
