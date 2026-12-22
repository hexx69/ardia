export type ProviderId = "claude" | "codex" | "gemini" | "opencode";

export interface ProviderSpec {
  id: ProviderId;
  label: string;
  command: string;
}

export interface TabContext {
  id: string;
  title: string;
  url: string;
  favicon: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  provider?: ProviderId;
  tabTitle?: string;
  tabUrl?: string;
  error?: boolean;
  streaming?: boolean;
  createdAt: number;
}

export interface PanelState {
  dockOpen: boolean;
  provider: ProviderId;
  available: ProviderId[];
  detecting: boolean;
  activeTab: TabContext | null;
  includeTabContext: boolean;
  messages: ChatMessage[];
  sessions: Partial<Record<ProviderId, string>>;
  running: boolean;
  status: string;
  copiedId: string | null;
  scrollNonce: number;
}

export const PROVIDERS: ProviderSpec[] = [
  { id: "claude", label: "Claude", command: "claude" },
  { id: "codex", label: "Codex", command: "codex" },
  { id: "gemini", label: "Gemini", command: "gemini" },
  { id: "opencode", label: "OpenCode", command: "opencode" },
];

export const QUICK_PROMPTS: { label: string; prompt: string }[] = [
  { label: "Summarize page", prompt: "Summarize the current page concisely in bullet points." },
  { label: "Key takeaways", prompt: "What are the key takeaways and action items from this page?" },
  { label: "Explain simply", prompt: "Explain the main topic of this page simply and clearly." },
];
