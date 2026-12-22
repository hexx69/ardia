import * as proc from "ardia/process";
import * as browser from "ardia/browser";
import * as tabs from "ardia/tabs";
import {
  PROVIDERS,
  type AgentMode,
  type ModelOption,
  type ProviderId,
  type TabContext,
} from "./types.ts";

export interface RunCallbacks {
  onDelta: (chunk: string) => void;
  onReplace: (fullText: string) => void;
  onStep: (label: string) => void;
  onSession: (sessionId: string) => void;
  onStatus: (status: string) => void;
  onDone: (error: string | null) => void;
}

export interface ActiveRun {
  processId: number;
  stop: () => Promise<void>;
}

const MAX_SNAPSHOT_CHARS = 10000;
const MAX_OPEN_TABS = 20;

const AGENT_SYSTEM_HINT = [
  "You are running inside the Ardia browser AI sidebar.",
  "You can inspect and control the user's live logged-in Ardia browser directly using the `ardia` CLI in your shell:",
  "- `ardia tabs --json` to list open tabs and find existing logged-in pages",
  "- `ardia browse here` / `ardia browse open <url>` / `ardia browse snapshot` / `ardia browse click <ref>` / `ardia browse type <ref> <text>` / `ardia browse script -e '...'` to navigate, read pages, click, fill forms, and complete multi-step browser tasks",
  "- `ardia history` to search browsing history",
  "- Run `ardia browse --help` if you need exact subcommand flags.",
  "Carry out the user's request directly in their browser when they ask you to open sites, click, fill forms, or message someone, and report concise progress and final results.",
].join("\n");

export async function detectInstalledProviders(): Promise<ProviderId[]> {
  const checks = PROVIDERS.map((spec) =>
    checkCommandExists(spec.command).then((ok) => (ok ? spec.id : null)),
  );
  const results = await Promise.all(checks);
  return results.filter((id): id is ProviderId => id !== null);
}

export function fetchOpenCodeModels(): Promise<ModelOption[]> {
  return new Promise((resolve) => {
    let settled = false;
    let procId = -1;
    let out = "";
    const finish = (models: ModelOption[]) => {
      if (settled) return;
      settled = true;
      offOutput();
      offExit();
      resolve(models);
    };
    const offOutput = proc.output.on((event) => {
      if (event.id === procId && event.stream === "stdout" && out.length < 32000) {
        out += event.data;
      }
    });
    const offExit = proc.exit.on((event) => {
      if (event.id !== procId) return;
      const lines = out
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.includes("/") && !line.includes(" "));
      if (lines.length === 0) {
        finish([]);
        return;
      }
      const models: ModelOption[] = [
        { id: "", label: "Default", detail: "OpenCode default" },
        ...lines.slice(0, 40).map((full) => {
          const [providerPart, modelPart] = full.split("/", 2);
          return {
            id: full,
            label: modelPart || full,
            detail: providerPart,
          };
        }),
      ];
      finish(models);
    });
    proc
      .spawn("opencode", ["models"], {})
      .then((started) => {
        procId = started.id;
      })
      .catch(() => finish([]));
    setTimeout(() => finish([]), 5000);
  });
}

function checkCommandExists(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let procId = -1;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      offExit();
      resolve(ok);
    };
    const offExit = proc.exit.on((event) => {
      if (event.id === procId) {
        finish(event.code === 0);
      }
    });
    proc
      .spawn("which", [command], {})
      .then((started) => {
        procId = started.id;
      })
      .catch(() => {
        finish(false);
      });
    setTimeout(() => finish(false), 3000);
  });
}

function isInspectableUrl(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

function formatSnapshotSummary(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const record = raw as Record<string, unknown>;
  const refs = Array.isArray(record.refs) ? record.refs : [];
  if (refs.length === 0) {
    const fallback = JSON.stringify(raw);
    return fallback.length > MAX_SNAPSHOT_CHARS ? fallback.slice(0, MAX_SNAPSHOT_CHARS) : fallback;
  }
  const lines: string[] = [];
  let total = 0;
  for (const entry of refs) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const role = typeof item.role === "string" ? item.role : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const value = typeof item.value === "string" ? item.value.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const label = name || text || value;
    if (!label) continue;
    const line = role ? `[${role}] ${label}` : label;
    if (total + line.length > MAX_SNAPSHOT_CHARS) break;
    lines.push(line);
    total += line.length + 1;
  }
  return lines.join("\n");
}

export async function buildPromptWithTabContext(
  userPrompt: string,
  attachedTabs: TabContext[],
  mode: AgentMode,
): Promise<string> {
  const sections: string[] = [];
  if (mode === "agent") {
    sections.push(AGENT_SYSTEM_HINT);
  }
  for (const tab of attachedTabs.slice(0, 3)) {
    const tabLines = [
      "Attached browser tab:",
      `Title: ${tab.title || "(untitled)"}`,
      `URL: ${tab.url || "(empty)"}`,
      `Tab ID: ${tab.id}`,
    ];
    if (isInspectableUrl(tab.url)) {
      try {
        const snapshot = await browser.call("tabs.snapshot", { tab: tab.id });
        const summary = formatSnapshotSummary(snapshot);
        if (summary) {
          tabLines.push("Page elements and text:", summary);
        }
      } catch {
      }
    }
    sections.push(tabLines.join("\n"));
  }
  if (mode === "agent") {
    try {
      const openTabs = tabs.list();
      if (Array.isArray(openTabs) && openTabs.length > 0) {
        const listed = openTabs
          .slice(0, MAX_OPEN_TABS)
          .map((t) => `- ${t.active ? "[active] " : ""}${t.title || "(untitled)"} (${t.url})`)
          .join("\n");
        sections.push(`Open tabs:\n${listed}`);
      }
    } catch {
    }
  }
  if (sections.length === 0) {
    return userPrompt;
  }
  return `${sections.join("\n\n")}\n\nUser request:\n${userPrompt}`;
}

function buildCliInvocation(
  provider: ProviderId,
  model: string,
  prompt: string,
  mode: AgentMode,
  sessionId?: string,
): { command: string; args: string[] } {
  const trimmedModel = model.trim();
  if (provider === "claude") {
    const args = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
    ];
    if (trimmedModel) {
      args.push("--model", trimmedModel);
    }
    if (mode === "agent") {
      args.push("--dangerously-skip-permissions");
    }
    if (sessionId) {
      args.push("--resume", sessionId);
    }
    return { command: "claude", args };
  }
  if (provider === "codex") {
    const base =
      mode === "agent"
        ? ["--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"]
        : ["--json", "--skip-git-repo-check"];
    if (trimmedModel) {
      base.push("-m", trimmedModel);
    }
    if (sessionId) {
      return {
        command: "codex",
        args: ["exec", "resume", sessionId, ...base, prompt],
      };
    }
    return {
      command: "codex",
      args: ["exec", ...base, prompt],
    };
  }
  if (provider === "gemini") {
    const args = ["-p", prompt, "-o", "stream-json"];
    if (trimmedModel) {
      args.push("-m", trimmedModel);
    }
    if (mode === "agent") {
      args.push("--approval-mode", "yolo");
    }
    if (sessionId) {
      args.push("-r", sessionId);
    }
    return { command: "gemini", args };
  }
  const args = ["run", "--format", "json"];
  if (trimmedModel) {
    args.push("-m", trimmedModel);
  }
  if (mode === "agent") {
    args.push("--auto");
  }
  if (sessionId) {
    args.push("-s", sessionId);
  }
  args.push(prompt);
  return { command: "opencode", args };
}

function summarizeToolUse(name: string, input: unknown): string {
  const lower = name.toLowerCase();
  if (input && typeof input === "object") {
    const rec = input as Record<string, unknown>;
    const cmd = typeof rec.command === "string" ? rec.command.trim() : "";
    if (cmd) {
      if (cmd.includes("ardia browse")) return `Browsing: ${cmd.slice(0, 52)}`;
      if (cmd.includes("ardia tabs")) return "Checked open tabs";
      if (cmd.includes("ardia history")) return "Searched browser history";
      return `Ran ${cmd.slice(0, 52)}`;
    }
    const desc = typeof rec.description === "string" ? rec.description.trim() : "";
    if (desc) return desc.slice(0, 60);
    const query = typeof rec.query === "string" ? rec.query.trim() : "";
    if (query) return `Searched: ${query.slice(0, 44)}`;
    const url = typeof rec.url === "string" ? rec.url.trim() : "";
    if (url) return `Opened ${url.slice(0, 44)}`;
  }
  if (lower.includes("agent") || lower.includes("subagent")) return "Running subagent";
  if (lower.includes("search")) return "Searching";
  return `Used ${name}`;
}

function extractTextFromBlocks(blocks: unknown): string {
  if (!Array.isArray(blocks)) return "";
  const parts: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") {
      parts.push(item.text);
    }
  }
  return parts.join("");
}

function extractStepsFromBlocks(blocks: unknown): string[] {
  if (!Array.isArray(blocks)) return [];
  const steps: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item.type === "tool_use" && typeof item.name === "string") {
      steps.push(summarizeToolUse(item.name, item.input));
    }
  }
  return steps;
}

function handleJsonEvent(
  provider: ProviderId,
  rawLine: string,
  state: { streamedAny: boolean; seenJson: boolean },
  callbacks: RunCallbacks,
): void {
  const trimmed = rawLine.trim();
  if (!trimmed) return;
  let parsed: Record<string, unknown> | null = null;
  try {
    const value = JSON.parse(trimmed);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      parsed = value as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }
  if (!parsed) {
    if (!state.seenJson) {
      state.streamedAny = true;
      callbacks.onDelta(`${rawLine}\n`);
    }
    return;
  }
  state.seenJson = true;

  const sessionFromTop =
    (typeof parsed.session_id === "string" && parsed.session_id) ||
    (typeof parsed.sessionId === "string" && parsed.sessionId) ||
    (typeof parsed.sessionID === "string" && parsed.sessionID) ||
    (typeof parsed.thread_id === "string" && parsed.thread_id) ||
    null;
  if (sessionFromTop) {
    callbacks.onSession(sessionFromTop);
  }

  if (provider === "claude") {
    if (parsed.type === "stream_event" && parsed.event && typeof parsed.event === "object") {
      const ev = parsed.event as Record<string, unknown>;
      if (ev.type === "content_block_start" && ev.content_block && typeof ev.content_block === "object") {
        const block = ev.content_block as Record<string, unknown>;
        if (block.type === "tool_use" && typeof block.name === "string") {
          const label = summarizeToolUse(block.name, block.input);
          callbacks.onStep(label);
          callbacks.onStatus(label);
        }
      }
      if (ev.type === "content_block_delta" && ev.delta && typeof ev.delta === "object") {
        const delta = ev.delta as Record<string, unknown>;
        if (delta.type === "text_delta" && typeof delta.text === "string") {
          state.streamedAny = true;
          callbacks.onDelta(delta.text);
        }
      }
      return;
    }
    if (parsed.type === "assistant" && parsed.message && typeof parsed.message === "object") {
      const msg = parsed.message as Record<string, unknown>;
      for (const step of extractStepsFromBlocks(msg.content)) {
        callbacks.onStep(step);
        callbacks.onStatus(step);
      }
      const full = extractTextFromBlocks(msg.content);
      if (full) {
        state.streamedAny = true;
        callbacks.onReplace(full);
      }
      return;
    }
    if (parsed.type === "result" && typeof parsed.result === "string" && parsed.result) {
      if (!state.streamedAny) {
        state.streamedAny = true;
        callbacks.onReplace(parsed.result);
      }
    }
    return;
  }

  if (provider === "codex") {
    if (
      (parsed.type === "item.completed" || parsed.type === "item.updated" || parsed.type === "item.started") &&
      parsed.item &&
      typeof parsed.item === "object"
    ) {
      const item = parsed.item as Record<string, unknown>;
      if (item.type === "agent_message" && typeof item.text === "string") {
        state.streamedAny = true;
        callbacks.onReplace(item.text);
      } else if (item.type === "command_execution" && typeof item.command === "string") {
        const label = summarizeToolUse("bash", { command: item.command });
        callbacks.onStep(label);
        callbacks.onStatus(label);
      } else if (item.type === "web_search" && typeof item.query === "string") {
        const label = `Searched: ${item.query.slice(0, 44)}`;
        callbacks.onStep(label);
        callbacks.onStatus(label);
      } else if (item.type === "mcp_tool_call" && typeof item.tool === "string") {
        const label = `Used ${item.tool}`;
        callbacks.onStep(label);
        callbacks.onStatus(label);
      }
    }
    return;
  }

  if (provider === "gemini") {
    if (parsed.type === "tool_use" && typeof parsed.tool_name === "string") {
      const label = summarizeToolUse(parsed.tool_name, parsed.parameters);
      callbacks.onStep(label);
      callbacks.onStatus(label);
      return;
    }
    if (parsed.type === "message" && parsed.role === "assistant" && typeof parsed.content === "string") {
      state.streamedAny = true;
      if (parsed.delta === true) {
        callbacks.onDelta(parsed.content);
      } else {
        callbacks.onReplace(parsed.content);
      }
      return;
    }
    if (parsed.type === "result" && typeof parsed.response === "string" && !state.streamedAny) {
      state.streamedAny = true;
      callbacks.onReplace(parsed.response);
    }
    return;
  }

  if (provider === "opencode") {
    if (parsed.type === "tool_use" && parsed.part && typeof parsed.part === "object") {
      const part = parsed.part as Record<string, unknown>;
      const toolName = typeof part.tool === "string" ? part.tool : "tool";
      const label = summarizeToolUse(toolName, part.state);
      callbacks.onStep(label);
      callbacks.onStatus(label);
      return;
    }
    if (parsed.type === "text" && parsed.part && typeof parsed.part === "object") {
      const part = parsed.part as Record<string, unknown>;
      if (typeof part.text === "string") {
        state.streamedAny = true;
        callbacks.onDelta(part.text);
      }
      return;
    }
    if (typeof parsed.text === "string" && parsed.text) {
      state.streamedAny = true;
      callbacks.onDelta(parsed.text);
    }
  }
}

export async function runAgentPrompt(
  provider: ProviderId,
  model: string,
  prompt: string,
  mode: AgentMode,
  cwd: string | null,
  sessionId: string | undefined,
  callbacks: RunCallbacks,
): Promise<ActiveRun> {
  const { command, args } = buildCliInvocation(provider, model, prompt, mode, sessionId);
  callbacks.onStatus(mode === "agent" ? `Working with ${provider}…` : `Thinking with ${provider}…`);

  let procId = -1;
  let stdoutBuffer = "";
  let stderrText = "";
  let finished = false;
  const parseState = { streamedAny: false, seenJson: false };

  const cleanup = () => {
    offOutput();
    offExit();
  };

  const offOutput = proc.output.on((event) => {
    if (event.id !== procId) return;
    if (event.stream === "stderr") {
      if (stderrText.length < 4000) {
        stderrText += event.data;
      }
      return;
    }
    stdoutBuffer += event.data;
    let newlineIndex = stdoutBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = stdoutBuffer.slice(0, newlineIndex);
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      handleJsonEvent(provider, line, parseState, callbacks);
      newlineIndex = stdoutBuffer.indexOf("\n");
    }
  });

  const offExit = proc.exit.on((event) => {
    if (event.id !== procId || finished) return;
    finished = true;
    if (stdoutBuffer.trim()) {
      handleJsonEvent(provider, stdoutBuffer, parseState, callbacks);
      stdoutBuffer = "";
    }
    cleanup();
    if (event.code !== 0 && !parseState.streamedAny) {
      const detail = stderrText.trim() || `${command} exited with code ${event.code ?? "unknown"}`;
      callbacks.onDone(detail);
      return;
    }
    callbacks.onDone(null);
  });

  try {
    const spawnOptions = cwd ? { cwd } : {};
    const started = await proc.spawn(command, args, spawnOptions);
    procId = started.id;
    proc.closeStdin(procId);
  } catch (error) {
    finished = true;
    cleanup();
    const message = error instanceof Error ? error.message : String(error);
    callbacks.onDone(`Could not start ${command}: ${message}`);
    return {
      processId: -1,
      stop: async () => {},
    };
  }

  return {
    processId: procId,
    stop: async () => {
      if (finished || procId < 0) return;
      try {
        await proc.kill(procId, "term");
      } catch {
      }
    },
  };
}
