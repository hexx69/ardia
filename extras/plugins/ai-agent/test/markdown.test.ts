import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBlocks, parseWords } from "../src/markdown-parse.ts";

test("list items keep their text, depth and wrapped continuation lines", () => {
  const [list] = parseBlocks("- one\n  still one\n  - nested\n- two");
  assert.deepEqual(list, {
    kind: "list",
    items: [
      { depth: 0, marker: "•", text: "one still one" },
      { depth: 1, marker: "•", text: "nested" },
      { depth: 0, marker: "•", text: "two" },
    ],
  });
});

test("an unfinished code fence still renders while an answer streams", () => {
  assert.deepEqual(parseBlocks("```js\nlet a = 1"), [{ kind: "code", fenced: "```\nlet a = 1\n```" }]);
});

test("tables, headings and paragraphs split into their own blocks", () => {
  const kinds = parseBlocks("# Title\ntext\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---").map((block) => block.kind);
  assert.deepEqual(kinds, ["heading", "paragraph", "table", "rule"]);
});

test("punctuation stays attached to formatted words", () => {
  const words = parseWords("Pick **Pro**, then `run it`");
  assert.deepEqual(
    words.map((word) => word.map((segment) => segment.text).join("")),
    ["Pick", "Pro,", "then", "run it"],
  );
});

test("only web links become clickable", () => {
  const kinds = parseWords("[a](https://example.com) [b](javascript:alert)").map((word) => word[0].kind);
  assert.deepEqual(kinds, ["link", "text"]);
});
