import * as chrome from "ardia/chrome";
import * as clipboard from "ardia/clipboard";
import * as storage from "ardia/storage";
import * as tabs from "ardia/tabs";
import {
  buildPromptWithTabContext,
  detectInstalledProviders,
  runAgentPrompt,
  type ActiveRun,
} from "./providers.ts";
import {
  PROVIDERS,
  type AgentMode,
  type ChatMessage,
  type PanelState,
  type ProviderId,
  type TabContext,
} from "./types.ts";

const DOCK_ID = "ai-agent.chat";
const STORAGE_MESSAGES_KEY = "messages.v1";
const STORAGE_PREFS_KEY = "prefs.v1";
const MAX_SAVED_MESSAGES = 60;

type Listener = () => void;

const listeners = new Set<Listener>();
let dockHandle: number | null = null;
let activeRun: ActiveRun | null = null;
let initialized = false;
let copyResetTimer: number | null = null;

let state: PanelState = {
  dockOpen: false,
  provider: "claude",
  mode: "agent",
  available: PROVIDERS.map((p) => p.id),
  detecting: true,
  activeTab: null,
  includeTabContext: true,
  messages: [],
  sessions: {},
  running: false,
  status: "",
  copiedId: null,
  scrollNonce: 0,
};

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
    }
  }
}

function updateState(patch: Partial<PanelState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getState(): PanelState {
  return state;
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function toTabContext(tab: unknown): TabContext | null {
  if (!tab || typeof tab !== "object") return null;
  const info = tab as Record<string, unknown>;
  if (typeof info.id !== "string") return null;
  return {
    id: info.id,
    title: typeof info.title === "string" ? info.title : "",
    url: typeof info.url === "string" ? info.url : "",
    favicon: typeof info.favicon === "string" ? info.favicon : null,
  };
}

async function persistMessages(): Promise<void> {
  try {
    const trimmed = state.messages
      .slice(-MAX_SAVED_MESSAGES)
      .map((msg) => ({ ...msg, streaming: false }));
    await storage.set(STORAGE_MESSAGES_KEY, trimmed);
  } catch {
  }
}

async function persistPrefs(): Promise<void> {
  try {
    await storage.set(STORAGE_PREFS_KEY, {
      provider: state.provider,
      mode: state.mode,
      includeTabContext: state.includeTabContext,
      dockOpen: state.dockOpen,
      sessions: state.sessions,
    });
  } catch {
  }
}

export async function openDock(): Promise<void> {
  if (dockHandle !== null) {
    if (!state.dockOpen) {
      updateState({ dockOpen: true });
    }
    return;
  }
  const handle = await chrome.registerDock({
    id: DOCK_ID,
    title: "AI",
    edge: "right",
    view: "src/panel.tsx",
  });
  dockHandle = handle;
  updateState({ dockOpen: true });
  void persistPrefs();
}

export async function closeDock(): Promise<void> {
  const handle = dockHandle;
  dockHandle = null;
  updateState({ dockOpen: false });
  if (handle !== null) {
    try {
      await chrome.unregister(handle);
    } catch {
    }
  }
  void persistPrefs();
}

export async function toggleDock(): Promise<void> {
  if (dockHandle !== null) {
    await closeDock();
  } else {
    await openDock();
  }
}

export function selectProvider(provider: ProviderId): void {
  if (state.provider === provider) return;
  updateState({ provider });
  void persistPrefs();
}

export function toggleAgentMode(): void {
  const next: AgentMode = state.mode === "agent" ? "chat" : "agent";
  updateState({ mode: next });
  void persistPrefs();
}

export function toggleTabContext(): void {
  updateState({ includeTabContext: !state.includeTabContext });
  void persistPrefs();
}

export async function newChat(): Promise<void> {
  await stopGeneration();
  updateState({
    messages: [],
    sessions: {},
    status: "",
    scrollNonce: state.scrollNonce + 1,
  });
  await Promise.all([persistMessages(), persistPrefs()]);
}

export async function stopGeneration(): Promise<void> {
  const run = activeRun;
  activeRun = null;
  if (run) {
    await run.stop();
  }
  if (state.running) {
    const messages = state.messages.map((msg) =>
      msg.streaming ? { ...msg, streaming: false } : msg,
    );
    updateState({ running: false, status: "", messages });
    void persistMessages();
  }
}

export async function copyMessage(id: string, text: string): Promise<void> {
  try {
    await clipboard.writeText(text);
    updateState({ copiedId: id });
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer);
    }
    copyResetTimer = setTimeout(() => {
      copyResetTimer = null;
      if (state.copiedId === id) {
        updateState({ copiedId: null });
      }
    }, 1500);
  } catch {
  }
}

function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function sendMessage(rawText: string): Promise<void> {
  const text = rawText.trim();
  if (!text || state.running) return;

  const provider = state.provider;
  const tab = state.activeTab;
  const includeTab = state.includeTabContext;
  const userMessage: ChatMessage = {
    id: nextId("u"),
    role: "user",
    content: text,
    tabTitle: includeTab && tab ? tab.title || tab.url : undefined,
    tabUrl: includeTab && tab ? tab.url : undefined,
    createdAt: Date.now(),
  };
  const assistantId = nextId("a");
  const startedAt = Date.now();
  const assistantMessage: ChatMessage = {
    id: assistantId,
    role: "assistant",
    content: "",
    provider,
    steps: [],
    startedAt,
    streaming: true,
    createdAt: startedAt,
  };

  updateState({
    messages: [...state.messages, userMessage, assistantMessage],
    running: true,
    status: includeTab && tab ? "Reading tab context…" : `Connecting to ${provider}…`,
    scrollNonce: state.scrollNonce + 1,
  });

  const mode = state.mode;
  const prompt = await buildPromptWithTabContext(text, tab, includeTab, mode);
  const existingSession = state.sessions[provider];

  const patchAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
    const messages = state.messages.map((msg) => (msg.id === assistantId ? updater(msg) : msg));
    updateState({ messages, scrollNonce: state.scrollNonce + 1 });
  };

  activeRun = await runAgentPrompt(provider, prompt, mode, existingSession, {
    onDelta: (chunk) => {
      patchAssistant((msg) => ({ ...msg, content: msg.content + chunk }));
    },
    onReplace: (fullText) => {
      patchAssistant((msg) => ({ ...msg, content: fullText }));
    },
    onStep: (label) => {
      patchAssistant((msg) => {
        const existing = msg.steps ?? [];
        if (existing.length > 0 && existing[existing.length - 1].label === label) {
          return msg;
        }
        const marked = existing.map((step) => ({ ...step, done: true }));
        const nextStep = { id: nextId("s"), label, done: false };
        return { ...msg, steps: [...marked, nextStep].slice(-12) };
      });
    },
    onSession: (sessionId) => {
      if (state.sessions[provider] !== sessionId) {
        updateState({ sessions: { ...state.sessions, [provider]: sessionId } });
        void persistPrefs();
      }
    },
    onStatus: (status) => {
      updateState({ status });
    },
    onDone: (error) => {
      activeRun = null;
      const finishedAt = Date.now();
      const messages = state.messages.map((msg) => {
        if (msg.id !== assistantId) return msg;
        const doneSteps = (msg.steps ?? []).map((step) => ({ ...step, done: true }));
        if (error) {
          return {
            ...msg,
            content: msg.content ? `${msg.content}\n\n${error}` : error,
            steps: doneSteps,
            finishedAt,
            error: true,
            streaming: false,
          };
        }
        return {
          ...msg,
          content: msg.content || "(No response returned)",
          steps: doneSteps,
          finishedAt,
          streaming: false,
        };
      });
      updateState({ running: false, status: "", messages, scrollNonce: state.scrollNonce + 1 });
      void persistMessages();
    },
  });
}

export async function initStore(): Promise<void> {
  if (initialized) return;
  initialized = true;

  try {
    const current = toTabContext(tabs.active());
    updateState({ activeTab: current });
  } catch {
  }

  tabs.activeChanged.on((tab) => {
    updateState({ activeTab: toTabContext(tab) });
  });

  tabs.updated.on((tab) => {
    const info = toTabContext(tab);
    if (info && state.activeTab && info.id === state.activeTab.id) {
      updateState({ activeTab: info });
    }
  });

  let shouldOpenDock = true;
  try {
    const savedPrefs = (await storage.get(STORAGE_PREFS_KEY)) as Record<string, unknown> | null;
    if (savedPrefs && typeof savedPrefs === "object") {
      const savedProvider = savedPrefs.provider;
      if (
        savedProvider === "claude" ||
        savedProvider === "codex" ||
        savedProvider === "gemini" ||
        savedProvider === "opencode"
      ) {
        state = { ...state, provider: savedProvider };
      }
      if (savedPrefs.mode === "agent" || savedPrefs.mode === "chat") {
        state = { ...state, mode: savedPrefs.mode };
      }
      if (typeof savedPrefs.includeTabContext === "boolean") {
        state = { ...state, includeTabContext: savedPrefs.includeTabContext };
      }
      if (typeof savedPrefs.dockOpen === "boolean") {
        shouldOpenDock = savedPrefs.dockOpen;
      }
      if (savedPrefs.sessions && typeof savedPrefs.sessions === "object") {
        state = {
          ...state,
          sessions: savedPrefs.sessions as Partial<Record<ProviderId, string>>,
        };
      }
    }
    const savedMessages = await storage.get(STORAGE_MESSAGES_KEY);
    if (Array.isArray(savedMessages)) {
      state = { ...state, messages: savedMessages as ChatMessage[] };
    }
  } catch {
  }

  emit();

  if (shouldOpenDock) {
    await openDock();
  }

  const detected = await detectInstalledProviders();
  const available = detected.length > 0 ? detected : PROVIDERS.map((p) => p.id);
  const provider = available.includes(state.provider) ? state.provider : available[0];
  updateState({ available, provider, detecting: false });
}
