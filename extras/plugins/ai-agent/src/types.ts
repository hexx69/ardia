export type ProviderId = "claude" | "codex" | "gemini" | "opencode";
export type AgentMode = "agent" | "chat";
export type ActivePopover = "none" | "models" | "tabs" | "projects" | "tasks";

export interface ModelOption {
  id: string;
  label: string;
  detail?: string;
}

export interface ProviderSpec {
  id: ProviderId;
  label: string;
  command: string;
  icon: string;
  defaultModel: string;
  models: ModelOption[];
}

export interface TabContext {
  id: string;
  title: string;
  url: string;
  favicon: string | null;
}

export interface ActivityStep {
  id: string;
  label: string;
  done: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  provider?: ProviderId;
  modelLabel?: string;
  attachedTabs?: { title: string; url: string }[];
  steps?: ActivityStep[];
  startedAt?: number;
  finishedAt?: number;
  error?: boolean;
  streaming?: boolean;
  createdAt: number;
}

export interface TaskThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  sessions: Partial<Record<ProviderId, string>>;
  updatedAt: number;
}

export interface PanelState {
  popover: ActivePopover;
  dockOpen: boolean;
  provider: ProviderId;
  model: string;
  modelsByProvider: Record<ProviderId, ModelOption[]>;
  mode: AgentMode;
  available: ProviderId[];
  detecting: boolean;
  activeTab: TabContext | null;
  openTabs: TabContext[];
  attachedTabIds: string[];
  autoAttachActiveTab: boolean;
  projectDir: string | null;
  recentProjects: string[];
  tasks: TaskThread[];
  activeTaskId: string;
  messages: ChatMessage[];
  sessions: Partial<Record<ProviderId, string>>;
  running: boolean;
  status: string;
  copiedId: string | null;
  scrollNonce: number;
}

export const PROVIDERS: ProviderSpec[] = [
  {
    id: "claude",
    label: "Claude",
    command: "claude",
    icon: "sparkles",
    defaultModel: "",
    models: [
      { id: "", label: "Default", detail: "Claude CLI default" },
      { id: "opus", label: "Opus", detail: "Most capable" },
      { id: "sonnet", label: "Sonnet", detail: "Balanced" },
      { id: "haiku", label: "Haiku", detail: "Fast" },
      { id: "fable", label: "Fable", detail: "Latest alias" },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    command: "codex",
    icon: "cpu",
    defaultModel: "",
    models: [
      { id: "", label: "Default", detail: "Codex CLI default" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", detail: "Configured default" },
      { id: "gpt-5.4", label: "GPT-5.4", detail: "General" },
      { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", detail: "Coding" },
      { id: "o4-mini", label: "o4-mini", detail: "Fast reasoning" },
    ],
  },
  {
    id: "gemini",
    label: "Gemini",
    command: "gemini",
    icon: "wand.and.stars",
    defaultModel: "",
    models: [
      { id: "", label: "Default", detail: "Gemini CLI default" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", detail: "Flagship" },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", detail: "Fast" },
      { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", detail: "Pro" },
      { id: "gemini-3-flash-preview", label: "Gemini 3 Flash", detail: "Light" },
    ],
  },
  {
    id: "opencode",
    label: "OpenCode",
    command: "opencode",
    icon: "terminal",
    defaultModel: "",
    models: [
      { id: "", label: "Default", detail: "OpenCode default" },
      { id: "google/gemini-4-neon", label: "Gemini 4 Neon", detail: "google" },
      { id: "google/gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", detail: "google" },
      { id: "dahl/deepseek-v4-flash", label: "DeepSeek V4 Flash", detail: "dahl" },
      { id: "opencode/big-pickle", label: "Big Pickle", detail: "opencode" },
    ],
  },
];

export function defaultModelsMap(): Record<ProviderId, ModelOption[]> {
  return {
    claude: [...PROVIDERS[0].models],
    codex: [...PROVIDERS[1].models],
    gemini: [...PROVIDERS[2].models],
    opencode: [...PROVIDERS[3].models],
  };
}
