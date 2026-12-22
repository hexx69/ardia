import {
  Favicon,
  Icon,
  LiquidGlass,
  Markdown,
  ScrollView,
  TextInput,
} from "ardia/widgets";
import {
  closeDock,
  copyMessage,
  getState,
  newChat,
  selectProvider,
  sendMessage,
  stopGeneration,
  subscribe,
  toggleAgentMode,
  toggleTabContext,
} from "./store.ts";
import { PROVIDERS, QUICK_PROMPTS, type ChatMessage, type ProviderId } from "./types.ts";

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}

function providerLabel(id: ProviderId): string {
  const match = PROVIDERS.find((spec) => spec.id === id);
  return match ? match.label : id;
}

function renderMessage(message: ChatMessage, copiedId: string | null) {
  if (message.role === "user") {
    return (
      <div key={message.id} class="flex justify-end w-full">
        <div class="relative max-w-[88%] rounded-xl overflow-hidden border border-border/60">
          <LiquidGlass radius={12} tint={0.55} class="absolute inset-0" />
          <div class="relative flex flex-col gap-1 px-3 py-2">
            {message.tabTitle ? (
              <div class="flex items-center gap-1 text-[11px] text-muted">
                <Icon name="globe" size={11} color="muted" />
                <div>{truncate(message.tabTitle, 34)}</div>
              </div>
            ) : null}
            <div class="text-[13px] text-foreground">{message.content}</div>
          </div>
        </div>
      </div>
    );
  }

  const isCopied = copiedId === message.id;
  const steps = message.steps ?? [];
  const elapsedSeconds =
    message.startedAt && message.finishedAt
      ? Math.max(1, Math.round((message.finishedAt - message.startedAt) / 1000))
      : null;

  return (
    <div key={message.id} class="flex flex-col gap-1.5 w-full">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 text-[11px] text-muted">
          <Icon name="sparkles" size={12} color="accent" />
          <div>{message.provider ? providerLabel(message.provider) : "AI"}</div>
          {message.streaming ? (
            <div>· working…</div>
          ) : elapsedSeconds ? (
            <div>· {elapsedSeconds}s</div>
          ) : null}
        </div>
        {message.content && !message.streaming ? (
          <div
            class="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-muted hover:bg-surface-hover cursor-pointer"
            onClick={() => {
              void copyMessage(message.id, message.content);
            }}
          >
            <Icon name={isCopied ? "checkmark" : "doc.on.doc"} size={11} color="muted" />
            <div>{isCopied ? "Copied" : "Copy"}</div>
          </div>
        ) : null}
      </div>
      {steps.length > 0 ? (
        <div class="flex flex-col gap-1 pl-2 border-l border-border">
          {steps.map((step) => (
            <div key={step.id} class="flex items-center gap-1.5 text-[11px] text-muted">
              <Icon
                name={step.done ? "checkmark.circle" : "circle.dotted"}
                size={11}
                color={step.done ? "muted" : "accent"}
              />
              <div>{step.label}</div>
            </div>
          ))}
        </div>
      ) : null}
      {message.error ? (
        <div class="px-3 py-2 rounded-lg bg-surface-hover text-[12px] text-foreground border border-border">
          {message.content}
        </div>
      ) : message.content ? (
        <Markdown source={message.content} class="w-full" />
      ) : (
        <div class="text-[12px] text-muted">Thinking…</div>
      )}
    </div>
  );
}

export default function AiAgentPanel(_props: Record<string, unknown>, cx: any) {
  const [draft, setDraft] = cx.useState("");
  const [, setTick] = cx.useState(0);
  const subRef = cx.useRef<(() => void) | null>(null);

  if (!subRef.current) {
    subRef.current = subscribe(() => {
      setTick((value: number) => value + 1);
    });
  }

  const state = getState();
  const visibleProviders = PROVIDERS.filter((spec) => state.available.includes(spec.id));
  const activeTab = state.activeTab;
  const tabLabel = activeTab ? truncate(activeTab.title || activeTab.url || "Current tab", 28) : null;

  const submitPrompt = (raw: string) => {
    const text = raw.trim();
    if (!text || state.running) return;
    setDraft("");
    void sendMessage(text);
  };

  return (
    <div class="flex flex-col size-full bg-surface text-foreground">
      <div class="flex items-center justify-between gap-2 px-3 py-2 border-b border-border">
        <div class="flex items-center gap-1.5">
          <Icon name="sparkles" size={14} color="accent" />
          <div class="text-[13px] font-semibold text-foreground">AI Agent</div>
        </div>
        <div class="flex items-center gap-1">
          <div
            class="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-muted hover:bg-surface-hover cursor-pointer"
            onClick={() => {
              void newChat();
            }}
          >
            <Icon name="square.and.pencil" size={12} color="muted" />
            <div>New</div>
          </div>
          <div
            class="flex items-center justify-center p-1 rounded-md text-muted hover:bg-surface-hover cursor-pointer"
            onClick={() => {
              void closeDock();
            }}
          >
            <Icon name="xmark" size={12} color="muted" />
          </div>
        </div>
      </div>

      <div class="flex items-center gap-1 px-3 py-2 border-b border-border overflow-hidden">
        {visibleProviders.map((spec) => {
          const active = state.provider === spec.id;
          return (
            <div
              key={spec.id}
              class={
                active
                  ? "px-2.5 py-1 rounded-full text-[11px] font-medium bg-accent text-white cursor-pointer"
                  : "px-2.5 py-1 rounded-full text-[11px] text-muted hover:bg-surface-hover cursor-pointer"
              }
              onClick={() => selectProvider(spec.id)}
            >
              {spec.label}
            </div>
          );
        })}
      </div>

      <div class="flex-1 min-h-0 w-full">
        <ScrollView
          direction="vertical"
          scrollTop={999999}
          scrollNonce={state.scrollNonce}
          class="size-full"
        >
          <div class="flex flex-col gap-4 p-3">
            {state.messages.length === 0 ? (
              <div class="flex flex-col gap-3 pt-4">
                <div class="flex flex-col gap-1">
                  <div class="text-[14px] font-semibold text-foreground">
                    Ask {providerLabel(state.provider)}
                  </div>
                  <div class="text-[12px] text-muted">
                    Uses your local CLI agents with current tab context. Press Cmd+E anytime to toggle.
                  </div>
                </div>
                <div class="flex flex-col gap-1.5">
                  {QUICK_PROMPTS.map((item) => (
                    <div
                      key={item.label}
                      class="flex items-center justify-between px-3 py-2 rounded-lg border border-border hover:bg-surface-hover cursor-pointer"
                      onClick={() => submitPrompt(item.prompt)}
                    >
                      <div class="text-[12px] text-foreground">{item.label}</div>
                      <Icon name="arrow.up.right" size={11} color="muted" />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              state.messages.map((msg) => renderMessage(msg, state.copiedId))
            )}
            {state.status ? (
              <div class="text-[11px] text-muted">{state.status}</div>
            ) : null}
          </div>
        </ScrollView>
      </div>

      <div class="p-3 border-t border-border">
        <div class="relative rounded-2xl overflow-hidden border border-border">
          <LiquidGlass radius={16} tint={0.65} class="absolute inset-0" />
          <div class="relative flex flex-col gap-2 p-2">
            <div class="flex items-center justify-between gap-2 px-1">
              {tabLabel ? (
                <div
                  class={
                    state.includeTabContext
                      ? "flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-surface-hover text-[11px] text-foreground cursor-pointer"
                      : "flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] text-muted hover:bg-surface-hover cursor-pointer"
                  }
                  onClick={() => toggleTabContext()}
                >
                  {activeTab ? (
                    <Favicon
                      url={activeTab.url}
                      favicon={activeTab.favicon ?? undefined}
                      title={activeTab.title}
                      size={12}
                    />
                  ) : (
                    <Icon name="globe" size={11} color="muted" />
                  )}
                  <div>{tabLabel}</div>
                  <div class="text-[10px] text-muted">
                    {state.includeTabContext ? "· on" : "· off"}
                  </div>
                </div>
              ) : (
                <div />
              )}
              <div
                class={
                  state.mode === "agent"
                    ? "flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-hover text-[11px] text-foreground cursor-pointer"
                    : "flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-muted hover:bg-surface-hover cursor-pointer"
                }
                onClick={() => toggleAgentMode()}
              >
                <Icon
                  name={state.mode === "agent" ? "globe" : "bubble.left"}
                  size={11}
                  color={state.mode === "agent" ? "accent" : "muted"}
                />
                <div>{state.mode === "agent" ? "Agent" : "Chat"}</div>
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <div class="flex-1 min-w-0">
                <TextInput
                  value={draft}
                  placeholder={`Ask ${providerLabel(state.provider)}…`}
                  class="w-full border-0 bg-transparent"
                  onChange={(next: string) => setDraft(next)}
                  onSubmit={(submitted: string) => submitPrompt(submitted)}
                />
              </div>
              {state.running ? (
                <div
                  class="flex items-center justify-center w-7 h-7 rounded-full bg-surface-hover cursor-pointer"
                  onClick={() => {
                    void stopGeneration();
                  }}
                >
                  <Icon name="stop.fill" size={11} color="foreground" />
                </div>
              ) : (
                <div
                  class={
                    draft.trim()
                      ? "flex items-center justify-center w-7 h-7 rounded-full bg-accent cursor-pointer"
                      : "flex items-center justify-center w-7 h-7 rounded-full bg-surface-hover opacity-50"
                  }
                  onClick={() => submitPrompt(draft)}
                >
                  <Icon name="arrow.up" size={12} color="white" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
