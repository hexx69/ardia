import * as chrome from "ardia/chrome";
import * as clipboard from "ardia/clipboard";
import * as fs from "ardia/fs";
import * as storage from "ardia/storage";
import * as tabs from "ardia/tabs";
import {
  buildPromptWithTabContext,
  detectInstalledProviders,
  fetchOpenCodeModels,
  runAgentPrompt,
  type ActiveRun,
} from "./providers.ts";
import {
  PROVIDERS,
  defaultModelsMap,
  type ActivePopover,
  type AgentMode,
  type ChatMessage,
  type PanelState,
  type ProviderId,
  type TabContext,
  type TaskThread,
} from "./types.ts";

const DOCK_ID = "ai-agent.chat";
const STORAGE_TASKS_KEY = "tasks.v2";
const STORAGE_PREFS_KEY = "prefs.v2";
const MAX_SAVED_TASKS = 25;
const MAX_MESSAGES_PER_TASK = 60;

type Listener = () => void;

const listeners = new Set<Listener>();
let dockHandle: number | null = null;
let frameHandle: number | null = null;
let dockWanted = false;
let dockSync: Promise<void> | null = null;
let activeRun: ActiveRun | null = null;
let initialized = false;
let copyResetTimer: number | null = null;

function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyTask(): TaskThread {
  return {
    id: nextId("task"),
    title: "New task",
    messages: [],
    sessions: {},
    updatedAt: Date.now(),
  };
}

const initialTask = createEmptyTask();

let state: PanelState = {
  popover: "none",
  dockOpen: false,
  provider: "claude",
  model: "",
  modelsByProvider: defaultModelsMap(),
  mode: "agent",
  available: PROVIDERS.map((p) => p.id),
  detecting: true,
  activeTab: null,
  openTabs: [],
  attachedTabIds: [],
  autoAttachActiveTab: true,
  projectDir: null,
  recentProjects: [],
  tasks: [initialTask],
  activeTaskId: initialTask.id,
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

export function setPopover(popover: ActivePopover): void {
  if (state.popover !== popover) updateState({ popover });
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

function refreshTabsSnapshot(): void {
  try {
    const active = toTabContext(tabs.active());
    const listed = tabs.list();
    const openTabs = Array.isArray(listed)
      ? listed.map(toTabContext).filter((t): t is TabContext => t !== null)
      : [];
    const validIds = new Set(openTabs.map((t) => t.id));
    const keptAttached = state.attachedTabIds.filter((id) => validIds.has(id));
    updateState({
      activeTab: active,
      openTabs,
      attachedTabIds: keptAttached,
    });
  } catch {
  }
}

export function getEffectiveAttachedTabs(): TabContext[] {
  const byId = new Map(state.openTabs.map((t) => [t.id, t]));
  const result: TabContext[] = [];
  const seen = new Set<string>();
  if (state.autoAttachActiveTab && state.activeTab) {
    result.push(state.activeTab);
    seen.add(state.activeTab.id);
  }
  for (const id of state.attachedTabIds) {
    if (seen.has(id)) continue;
    const found = byId.get(id);
    if (found) {
      result.push(found);
      seen.add(id);
    }
  }
  return result;
}

export function getCurrentModelLabel(): string {
  const providerSpec = PROVIDERS.find((p) => p.id === state.provider);
  const models = state.modelsByProvider[state.provider] ?? [];
  const found = models.find((m) => m.id === state.model);
  if (found && found.id) {
    return found.label;
  }
  return providerSpec ? providerSpec.label : state.provider;
}

function syncActiveTaskInList(
  messages: ChatMessage[],
  sessions: Partial<Record<ProviderId, string>>,
): TaskThread[] {
  const firstUser = messages.find((m) => m.role === "user");
  const title = firstUser
    ? firstUser.content.trim().replace(/\s+/g, " ").slice(0, 120) || "New task"
    : "New task";
  let found = false;
  const updated = state.tasks.map((task) => {
    if (task.id !== state.activeTaskId) return task;
    found = true;
    return {
      ...task,
      title,
      messages: messages.slice(-MAX_MESSAGES_PER_TASK).map((m) => ({ ...m, streaming: false })),
      sessions,
      updatedAt: Date.now(),
    };
  });
  if (!found) {
    updated.unshift({
      id: state.activeTaskId,
      title,
      messages: messages.slice(-MAX_MESSAGES_PER_TASK).map((m) => ({ ...m, streaming: false })),
      sessions,
      updatedAt: Date.now(),
    });
  }
  return updated.slice(0, MAX_SAVED_TASKS);
}

async function persistTasks(): Promise<void> {
  try {
    const tasks = syncActiveTaskInList(state.messages, state.sessions);
    state = { ...state, tasks };
    await storage.set(STORAGE_TASKS_KEY, {
      activeTaskId: state.activeTaskId,
      tasks,
    });
  } catch {
  }
}

async function persistPrefs(): Promise<void> {
  try {
    await storage.set(STORAGE_PREFS_KEY, {
      provider: state.provider,
      model: state.model,
      mode: state.mode,
      autoAttachActiveTab: state.autoAttachActiveTab,
      dockOpen: state.dockOpen,
      projectDir: state.projectDir,
      recentProjects: state.recentProjects,
    });
  } catch {
  }
}

async function unregisterHandle(handle: number | null): Promise<void> {
  if (handle === null) return;
  try {
    await chrome.unregister(handle);
  } catch {
  }
}

async function mountDock(): Promise<void> {
  dockHandle = await chrome.registerDock({
    id: DOCK_ID,
    title: "AI",
    edge: "right",
    view: "src/panel.tsx",
  });
  try {
    frameHandle = await chrome.registerSlot({
      slot: "dock.right",
      mode: "wrap",
      view: "src/frame.tsx",
    });
  } catch {
    frameHandle = null;
  }
  updateState({ dockOpen: true });
}

async function unmountDock(): Promise<void> {
  const frame = frameHandle;
  const dock = dockHandle;
  frameHandle = null;
  dockHandle = null;
  updateState({ dockOpen: false, popover: "none" });
  await unregisterHandle(frame);
  await unregisterHandle(dock);
}

async function syncDock(): Promise<void> {
  try {
    while (dockWanted !== (dockHandle !== null)) {
      if (dockWanted) await mountDock();
      else await unmountDock();
      await persistPrefs();
    }
  } catch {
    dockWanted = dockHandle !== null;
  } finally {
    dockSync = null;
  }
}

function setDockWanted(wanted: boolean): Promise<void> {
  dockWanted = wanted;
  dockSync ??= syncDock();
  return dockSync;
}

export function openDock(): Promise<void> {
  return setDockWanted(true);
}

export function closeDock(): Promise<void> {
  return setDockWanted(false);
}

export function toggleDock(): Promise<void> {
  return setDockWanted(!dockWanted);
}

export function selectProviderModel(provider: ProviderId, model: string): void {
  updateState({ provider, model });
  void persistPrefs();
}

export function toggleAgentMode(): void {
  const next: AgentMode = state.mode === "agent" ? "chat" : "agent";
  updateState({ mode: next });
  void persistPrefs();
}

export function attachTab(tabId: string): void {
  if (state.activeTab && state.activeTab.id === tabId) {
    if (!state.autoAttachActiveTab) {
      updateState({ autoAttachActiveTab: true });
      void persistPrefs();
    }
    return;
  }
  if (state.attachedTabIds.includes(tabId)) return;
  updateState({ attachedTabIds: [...state.attachedTabIds, tabId] });
}

export function detachTab(tabId: string): void {
  if (state.activeTab && state.activeTab.id === tabId && state.autoAttachActiveTab) {
    updateState({
      autoAttachActiveTab: false,
      attachedTabIds: state.attachedTabIds.filter((id) => id !== tabId),
    });
    void persistPrefs();
    return;
  }
  updateState({
    attachedTabIds: state.attachedTabIds.filter((id) => id !== tabId),
  });
}

export function setProjectDir(dir: string | null): void {
  const nextRecent = dir
    ? [dir, ...state.recentProjects.filter((p) => p !== dir)].slice(0, 8)
    : state.recentProjects;
  updateState({ projectDir: dir, recentProjects: nextRecent });
  void persistPrefs();
}

export async function pickProjectFolder(): Promise<void> {
  try {
    const picked = await fs.pickFile({ title: "Choose project file or folder" });
    if (Array.isArray(picked) && picked.length > 0 && typeof picked[0] === "string") {
      const selected = picked[0];
      const info = await fs.stat(selected).catch(() => null);
      const dir =
        info && typeof info === "object" && (info as Record<string, unknown>).isDir
          ? selected
          : selected.includes("/")
            ? selected.slice(0, selected.lastIndexOf("/")) || "/"
            : selected;
      setProjectDir(dir);
    }
  } catch {
  }
}

export async function newChat(): Promise<void> {
  await stopGeneration();
  const savedTasks = syncActiveTaskInList(state.messages, state.sessions).filter(
    (t) => t.messages.length > 0,
  );
  const fresh = createEmptyTask();
  updateState({
    tasks: [fresh, ...savedTasks].slice(0, MAX_SAVED_TASKS),
    activeTaskId: fresh.id,
    messages: [],
    sessions: {},
    status: "",
    scrollNonce: state.scrollNonce + 1,
  });
  await persistTasks();
}

export async function switchTask(taskId: string): Promise<void> {
  if (taskId === state.activeTaskId) return;
  await stopGeneration();
  const synced = syncActiveTaskInList(state.messages, state.sessions);
  const target = synced.find((t) => t.id === taskId);
  if (!target) return;
  updateState({
    tasks: synced,
    activeTaskId: target.id,
    messages: target.messages,
    sessions: target.sessions,
    status: "",
    scrollNonce: state.scrollNonce + 1,
  });
  await persistTasks();
}

export async function stopGeneration(): Promise<void> {
  const run = activeRun;
  activeRun = null;
  if (run) {
    await run.stop();
  }
  if (state.running) {
    const messages = state.messages.map((msg) =>
      msg.streaming ? { ...msg, streaming: false, finishedAt: Date.now() } : msg,
    );
    updateState({ running: false, status: "", messages });
    void persistTasks();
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

export async function sendMessage(rawText: string): Promise<void> {
  const text = rawText.trim();
  if (!text || state.running) return;

  const provider = state.provider;
  const model = state.model;
  const modelLabel = getCurrentModelLabel();
  const attachedTabs = getEffectiveAttachedTabs();
  const mode = state.mode;
  const cwd = state.projectDir;

  const userMessage: ChatMessage = {
    id: nextId("u"),
    role: "user",
    content: text,
    attachedTabs: attachedTabs.map((t) => ({ title: t.title || t.url, url: t.url })),
    createdAt: Date.now(),
  };
  const assistantId = nextId("a");
  const startedAt = Date.now();
  const assistantMessage: ChatMessage = {
    id: assistantId,
    role: "assistant",
    content: "",
    provider,
    modelLabel,
    steps: [],
    startedAt,
    streaming: true,
    createdAt: startedAt,
  };

  const nextMessages = [...state.messages, userMessage, assistantMessage];
  updateState({
    messages: nextMessages,
    tasks: syncActiveTaskInList(nextMessages, state.sessions),
    running: true,
    status: attachedTabs.length > 0 ? "Reading tab context…" : `Connecting to ${modelLabel}…`,
    scrollNonce: state.scrollNonce + 1,
  });

  const prompt = await buildPromptWithTabContext(text, attachedTabs, mode);
  const existingSession = state.sessions[provider];

  const patchAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
    const messages = state.messages.map((msg) => (msg.id === assistantId ? updater(msg) : msg));
    updateState({ messages, scrollNonce: state.scrollNonce + 1 });
  };

  activeRun = await runAgentPrompt(provider, model, prompt, mode, cwd, existingSession, {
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
        void persistTasks();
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
      void persistTasks();
    },
  });
}

export async function initStore(): Promise<void> {
  if (initialized) return;
  initialized = true;

  refreshTabsSnapshot();
  tabs.activeChanged.on(() => refreshTabsSnapshot());
  tabs.opened.on(() => refreshTabsSnapshot());
  tabs.updated.on(() => refreshTabsSnapshot());
  tabs.closed.on(() => refreshTabsSnapshot());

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
      if (typeof savedPrefs.model === "string") {
        state = { ...state, model: savedPrefs.model };
      }
      if (savedPrefs.mode === "agent" || savedPrefs.mode === "chat") {
        state = { ...state, mode: savedPrefs.mode };
      }
      if (typeof savedPrefs.autoAttachActiveTab === "boolean") {
        state = { ...state, autoAttachActiveTab: savedPrefs.autoAttachActiveTab };
      }
      if (typeof savedPrefs.dockOpen === "boolean") {
        shouldOpenDock = savedPrefs.dockOpen;
      }
      if (typeof savedPrefs.projectDir === "string") {
        state = { ...state, projectDir: savedPrefs.projectDir };
      }
      if (Array.isArray(savedPrefs.recentProjects)) {
        state = {
          ...state,
          recentProjects: savedPrefs.recentProjects.filter((p): p is string => typeof p === "string"),
        };
      }
    }
    const savedTasksDoc = (await storage.get(STORAGE_TASKS_KEY)) as {
      activeTaskId?: string;
      tasks?: TaskThread[];
    } | null;
    if (savedTasksDoc && Array.isArray(savedTasksDoc.tasks) && savedTasksDoc.tasks.length > 0) {
      const active =
        savedTasksDoc.tasks.find((t) => t.id === savedTasksDoc.activeTaskId) ??
        savedTasksDoc.tasks[0];
      state = {
        ...state,
        tasks: savedTasksDoc.tasks,
        activeTaskId: active.id,
        messages: active.messages ?? [],
        sessions: active.sessions ?? {},
      };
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

  if (available.includes("opencode")) {
    const ocModels = await fetchOpenCodeModels();
    if (ocModels.length > 0) {
      updateState({
        modelsByProvider: {
          ...state.modelsByProvider,
          opencode: ocModels,
        },
      });
    }
  }
}
