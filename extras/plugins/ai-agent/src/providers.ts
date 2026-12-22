import * as proc from "ardia/process";
import * as browser from "ardia/browser";
import { PROVIDERS, type ProviderId, type TabContext } from "./types.ts";

export interface RunCallbacks {
  onDelta: (chunk: string) => void;
  onReplace: (fullText: string) => void;
  onSession: (sessionId: string) => void;
  onStatus: (status: string) => void;
  onDone: (error: string | null) => void;
}

export interface ActiveRun {
  processId: number;
  stop: () => Promise<void>;
}

const MAX_SNAPSHOT_CHARS = 12000;

export async function detectInstalledProviders(): Promise<ProviderId[]> {
  const checks = PROVIDERS.map((spec) => checkCommandExists(spec.command).then((ok) => (ok ? spec.id : null)));
  const results = await Promise.all(checks);
  return results.filter((id): id is ProviderId => id !== null);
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
  tab: TabContext | null,
  includeTabContext: boolean,
): Promise<string> {
  if (!includeTabContext || !tab) {
    return userPrompt;
  }
  const headerLines = [
    "Current browser tab context:",
    `Title: ${tab.title || "(untitled)"}`,
    `URL: ${tab.url || "(empty)"}`,
  ];
  if (isInspectableUrl(tab.url)) {
    try {
      const snapshot = await browser.call("tabs.snapshot", { tab: tab.id });
      const summary = formatSnapshotSummary(snapshot);
      if (summary) {
        headerLines.push("Page elements and text:", summary);
      }
    } catch {
    }
  }
  return `${headerLines.join("\n")}\n\nUser request:\n${userPrompt}`;
}

function buildCliInvocation(
  provider: ProviderId,
  prompt: string,
  sessionId?: string,
): { command: string; args: string[] } {
  if (provider === "claude") {
    const args = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
    ];
    if (sessionId) {
      args.push("--resume", sessionId);
    }
    return { command: "claude", args };
  }
  if (provider === "codex") {
    if (sessionId) {
      return {
        command: "codex",
        args: ["exec", "resume", sessionId, "--json", "--skip-git-repo-check", prompt],
      };
    }
    return {
      command: "codex",
      args: ["exec", "--json", "--skip-git-repo-check", prompt],
    };
  }
  if (provider === "gemini") {
    const args = ["-p", prompt, "-o", "stream-json"];
    if (sessionId) {
      args.push("-r", sessionId);
    }
    return { command: "gemini", args };
  }
  const args = ["run", "--format", "json"];
  if (sessionId) {
    args.push("-s", sessionId);
  }
  args.push(prompt);
  return { command: "opencode", args };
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
      (parsed.type === "item.completed" || parsed.type === "item.updated") &&
      parsed.item &&
      typeof parsed.item === "object"
    ) {
      const item = parsed.item as Record<string, unknown>;
      if (item.type === "agent_message" && typeof item.text === "string") {
        state.streamedAny = true;
        callbacks.onReplace(item.text);
      } else if (item.type === "command_execution" && typeof item.command === "string") {
        callbacks.onStatus(`Running: ${item.command.slice(0, 48)}`);
      }
    }
    return;
  }

  if (provider === "gemini") {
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
  prompt: string,
  sessionId: string | undefined,
  callbacks: RunCallbacks,
): Promise<ActiveRun> {
  const { command, args } = buildCliInvocation(provider, prompt, sessionId);
  callbacks.onStatus(`Thinking with ${provider}…`);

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
    const started = await proc.spawn(command, args, {});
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
