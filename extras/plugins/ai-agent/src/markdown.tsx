import { open } from "ardia/tabs";
import { Markdown } from "ardia/widgets";
import { parseBlocks, parseWords, type Block, type Segment } from "./markdown-parse.ts";

const HEADING_CLASSES: Record<number, string> = {
  1: "pt-1 text-[17px] leading-[1.35] font-semibold text-foreground",
  2: "pt-1 text-[15px] leading-[1.4] font-semibold text-foreground",
  3: "text-[13px] leading-[1.55] font-semibold text-foreground",
};

function segmentClass(segment: Segment): string {
  if (segment.kind === "code") {
    return "px-1 rounded bg-surface-hover text-[12px] whitespace-nowrap";
  }
  if (segment.kind === "bold") return "font-semibold";
  if (segment.kind === "italic") return "italic";
  if (segment.kind === "link") return "text-accent cursor-pointer";
  return "";
}

function renderSegment(segment: Segment, key: number) {
  const href = segment.href;
  if (href) {
    return (
      <div
        key={key}
        class={segmentClass(segment)}
        onClick={() => {
          void open(href);
        }}
      >
        {segment.text}
      </div>
    );
  }
  return (
    <div key={key} class={segmentClass(segment)}>
      {segment.text}
    </div>
  );
}

function RichText(props: { source: string }) {
  const words = parseWords(props.source);
  const plain = words.every((word) => word.every((segment) => segment.kind === "text"));
  if (plain) {
    const text = words.map((word) => word.map((segment) => segment.text).join("")).join(" ");
    return <div class="w-full min-w-0">{text}</div>;
  }
  return (
    <div class="flex flex-row flex-wrap items-baseline w-full min-w-0 gap-x-[3.5px]">
      {words.map((word, index) =>
        word.length === 1 ? (
          renderSegment(word[0], index)
        ) : (
          <div key={index} class="flex flex-row items-baseline">
            {word.map(renderSegment)}
          </div>
        ),
      )}
    </div>
  );
}

function renderBlock(block: Block, key: number) {
  switch (block.kind) {
    case "heading":
      return (
        <div key={key} class={HEADING_CLASSES[Math.min(block.level, 3)]}>
          <RichText source={block.text} />
        </div>
      );
    case "code":
      return <Markdown key={key} source={block.fenced} class="w-full min-w-0" />;
    case "rule":
      return <div key={key} class="h-[1px] w-full bg-border" />;
    case "quote":
      return (
        <div key={key} class="pl-3 border-l-2 border-border text-muted">
          <RichText source={block.text} />
        </div>
      );
    case "list":
      return (
        <div key={key} class="flex flex-col gap-1.5 w-full">
          {block.items.map((item, index) => (
            <div key={index} class="flex flex-row w-full">
              {item.depth > 0 ? <div class={item.depth > 1 ? "w-8 shrink-0" : "w-4 shrink-0"} /> : null}
              <div class="w-5 shrink-0 text-muted">{item.marker}</div>
              <div class="flex-1 min-w-0">
                <RichText source={item.text} />
              </div>
            </div>
          ))}
        </div>
      );
    case "table":
      return (
        <div key={key} class="flex flex-col w-full rounded-lg border border-border overflow-hidden text-[12px]">
          {block.rows.map((row, rowIndex) => (
            <div
              key={rowIndex}
              class={
                rowIndex === 0
                  ? "flex flex-row w-full bg-subtle font-medium"
                  : "flex flex-row w-full border-t border-border"
              }
            >
              {row.map((cell, cellIndex) => (
                <div key={cellIndex} class="flex-1 min-w-0 px-2.5 py-1.5">
                  <RichText source={cell} />
                </div>
              ))}
            </div>
          ))}
        </div>
      );
    default:
      return (
        <div key={key} class="w-full">
          <RichText source={block.text} />
        </div>
      );
  }
}

export function RichMarkdown(props: { source: string }) {
  return (
    <div class="flex flex-col gap-3 w-full min-w-0 text-[13px] leading-[1.55] text-foreground">
      {parseBlocks(props.source).map(renderBlock)}
    </div>
  );
}
