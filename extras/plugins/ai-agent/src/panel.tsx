import { Favicon, Icon, Markdown, ScrollView, TextInput } from "ardia/widgets";
import {
  attachTab,
  closeDock,
  copyMessage,
  detachTab,
  getCurrentModelLabel,
  getEffectiveAttachedTabs,
  getState,
  newChat,
  pickProjectFolder,
  selectProviderModel,
  sendMessage,
  setProjectDir,
  stopGeneration,
  subscribe,
  switchTask,
  toggleAgentMode,
} from "./store.ts";
import {
  PROVIDERS,
  type ActivePopover,
  type ChatMessage,
  type ModelOption,
  type ProviderId,
} from "./types.ts";

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}

function hostOf(url: string): string {
  if (!url) return "";
  try {
    const cleaned = url.replace(/^https?:\/\//, "").replace(/^www\./, "");
    const slash = cleaned.indexOf("/");
    return slash === -1 ? cleaned : cleaned.slice(0, slash);
  } catch {
    return url;
  }
}

function basenameOf(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  return idx === -1 ? trimmed : trimmed.slice(idx + 1) || trimmed;
}

function providerLabel(id: ProviderId): string {
  const found = PROVIDERS.find((spec) => spec.id === id);
  return found ? found.label : id;
}

function providerIcon(id: ProviderId): string {
  const found = PROVIDERS.find((spec) => spec.id === id);
  return found ? found.icon : "sparkles";
}

function formatDuration(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

function renderMessage(
  message: ChatMessage,
  copiedId: string | null,
  expandedSteps: Record<string, boolean>,
  onToggleSteps: (id: string) => void,
) {
  if (message.role === "user") {
    return (
      <div key={message.id} class="flex flex-row justify-end w-full">
        <div class="flex flex-col gap-1.5 max-w-[86%] rounded-2xl bg-surface border border-border px-3.5 py-2.5">
          {message.attachedTabs && message.attachedTabs.length > 0 ? (
            <div class="flex flex-row flex-wrap gap-1">
              {message.attachedTabs.map((tab, idx) => (
                <div
                  key={`${message.id}-tab-${idx}`}
                  class="flex flex-row items-center gap-1 px-2 py-0.5 rounded-md bg-elevated text-[11px] text-muted"
                >
                  <Icon name="globe" size={10} color="muted" />
                  <div>{truncate(tab.title || hostOf(tab.url), 26)}</div>
                </div>
              ))}
            </div>
          ) : null}
          <div class="text-[13px] leading-snug text-foreground">{message.content}</div>
        </div>
      </div>
    );
  }

  const isCopied = copiedId === message.id;
  const steps = message.steps ?? [];
  const elapsed =
    message.startedAt && message.finishedAt
      ? formatDuration(message.finishedAt - message.startedAt)
      : null;
  const stepsOpen = expandedSteps[message.id] ?? message.streaming === true;

  return (
    <div key={message.id} class="flex flex-col gap-2 w-full">
      {steps.length > 0 ? (
        <div class="flex flex-col gap-1.5">
          <div
            class="flex flex-row items-center gap-1.5 text-[12px] text-muted hover:text-foreground cursor-pointer"
            onClick={() => onToggleSteps(message.id)}
          >
            <div>
              {message.streaming
                ? `Working · ${steps.length} ${steps.length === 1 ? "step" : "steps"}`
                : `Worked${elapsed ? ` for ${elapsed}` : ""} · ${steps.length} ${steps.length === 1 ? "step" : "steps"}`}
            </div>
            <Icon name={stepsOpen ? "chevron.down" : "chevron.right"} size={10} color="muted" />
          </div>
          {stepsOpen ? (
            <div class="flex flex-col gap-1 pl-2.5 border-l border-border">
              {steps.map((step) => (
                <div key={step.id} class="flex flex-row items-center gap-1.5 text-[11px] text-muted">
                  <Icon
                    name={step.done ? "checkmark.circle" : "circle.dotted"}
                    size={11}
                    color={step.done ? "muted" : "accent"}
                  />
                  <div class="truncate">{step.label}</div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {message.error ? (
        <div class="px-3 py-2.5 rounded-xl bg-surface border border-danger/40 text-[12px] text-foreground">
          {message.content}
        </div>
      ) : message.content ? (
        <Markdown source={message.content} class="w-full" />
      ) : (
        <div class="text-[12px] text-muted">Thinking…</div>
      )}

      {message.content && !message.streaming ? (
        <div class="flex flex-row items-center justify-between pt-0.5">
          <div class="text-[11px] text-muted">
            {message.modelLabel || (message.provider ? providerLabel(message.provider) : "AI")}
          </div>
          <div
            class="flex flex-row items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-muted hover:bg-surface-hover cursor-pointer"
            onClick={() => {
              void copyMessage(message.id, message.content);
            }}
          >
            <Icon name={isCopied ? "checkmark" : "doc.on.doc"} size={11} color="muted" />
            <div>{isCopied ? "Copied" : "Copy"}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function AiAgentPanel(_props: Record<string, unknown>, cx: any) {
  const [draft, setDraft] = cx.useState("");
  const [popover, setPopover] = cx.useState<ActivePopover>("none");
  const [modelSearch, setModelSearch] = cx.useState("");
  const [browsingProvider, setBrowsingProvider] = cx.useState<ProviderId | null>(null);
  const [expandedSteps, setExpandedSteps] = cx.useState<Record<string, boolean>>({});
  const [, setTick] = cx.useState(0);
  const subRef = cx.useRef<(() => void) | null>(null);

  if (!subRef.current) {
    subRef.current = subscribe(() => {
      setTick((value: number) => value + 1);
    });
  }

  const state = getState();
  const visibleProviders = PROVIDERS.filter((spec) => state.available.includes(spec.id));
  const attachedTabs = getEffectiveAttachedTabs();
  const attachedIdSet = new Set(attachedTabs.map((t) => t.id));
  const currentTask = state.tasks.find((t) => t.id === state.activeTaskId);
  const currentTitle = currentTask ? currentTask.title : "New task";
  const currentModelLabel = getCurrentModelLabel();

  const togglePopover = (target: ActivePopover) => {
    if (popover === target) {
      setPopover("none");
      setModelSearch("");
      setBrowsingProvider(null);
    } else {
      setPopover(target);
      if (target === "models") {
        setModelSearch("");
        setBrowsingProvider(null);
      }
    }
  };

  const handleDraftChange = (next: string) => {
    setDraft(next);
    if (next === "@" || next.endsWith(" @")) {
      setPopover("tabs");
    } else if (popover === "tabs" && !next.includes("@")) {
      setPopover("none");
    }
  };

  const handleSelectTab = (tabId: string) => {
    if (attachedIdSet.has(tabId)) {
      detachTab(tabId);
    } else {
      attachTab(tabId);
    }
    if (draft === "@") {
      setDraft("");
    } else if (draft.endsWith(" @")) {
      setDraft(draft.slice(0, -1));
    }
    setPopover("none");
  };

  const submitPrompt = (raw: string) => {
    const text = raw.trim();
    if (!text || state.running) return;
    setDraft("");
    setPopover("none");
    void sendMessage(text);
  };

  const toggleStepsFor = (id: string) => {
    setExpandedSteps((prev: Record<string, boolean>) => ({
      ...prev,
      [id]: !(prev[id] ?? false),
    }));
  };

  const normalizedQuery = modelSearch.trim().toLowerCase();
  const flatSearchMatches: { provider: ProviderId; model: ModelOption }[] = [];
  if (popover === "models" && normalizedQuery) {
    for (const spec of visibleProviders) {
      const models = state.modelsByProvider[spec.id] ?? spec.models;
      for (const m of models) {
        const hay = `${spec.label} ${m.label} ${m.id} ${m.detail ?? ""}`.toLowerCase();
        if (hay.includes(normalizedQuery)) {
          flatSearchMatches.push({ provider: spec.id, model: m });
        }
      }
    }
  }

  return (
    <div class="flex flex-col size-full bg-background text-foreground">
      <div class="flex flex-row items-center justify-between gap-2 px-3 py-2 border-b border-border/60 shrink-0">
        <div
          class="flex flex-row items-center gap-1.5 min-w-0 px-1.5 py-1 rounded-lg hover:bg-surface-hover cursor-pointer"
          onClick={() => togglePopover("tasks")}
        >
          <div class="text-[13px] font-medium text-foreground truncate">
            {truncate(currentTitle, 28)}
          </div>
          <Icon name="chevron.down" size={10} color="muted" />
        </div>
        <div class="flex flex-row items-center gap-1 shrink-0">
          <div
            class="flex items-center justify-center w-7 h-7 rounded-lg hover:bg-surface-hover cursor-pointer"
            onClick={() => {
              setPopover("none");
              void newChat();
            }}
          >
            <Icon name="square.and.pencil" size={14} color="muted" />
          </div>
          <div
            class="flex items-center justify-center w-7 h-7 rounded-lg hover:bg-surface-hover cursor-pointer"
            onClick={() => {
              void closeDock();
            }}
          >
            <Icon name="xmark" size={13} color="muted" />
          </div>
        </div>
      </div>

      {popover === "tasks" ? (
        <div class="mx-3 mt-2 rounded-xl bg-elevated border border-border shadow-lg overflow-hidden shrink-0">
          <div class="px-3 py-2 text-[11px] font-medium text-muted border-b border-border/60">
            Tasks
          </div>
          <div class="flex flex-col py-1 max-h-[220px] overflow-y-scroll">
            {state.tasks.map((task) => {
              const isCurrent = task.id === state.activeTaskId;
              return (
                <div
                  key={task.id}
                  class={
                    isCurrent
                      ? "flex flex-row items-center justify-between gap-2 px-3 py-2 bg-surface-hover text-[12px] text-foreground cursor-pointer"
                      : "flex flex-row items-center justify-between gap-2 px-3 py-2 hover:bg-surface-hover text-[12px] text-foreground cursor-pointer"
                  }
                  onClick={() => {
                    setPopover("none");
                    void switchTask(task.id);
                  }}
                >
                  <div class="truncate">{truncate(task.title, 34)}</div>
                  {isCurrent ? <Icon name="checkmark" size={11} color="accent" /> : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <div
        class="flex-1 min-h-0 w-full"
        onClick={() => {
          if (popover !== "none") setPopover("none");
        }}
      >
        {state.messages.length === 0 ? (
          <div class="flex flex-col items-center justify-center size-full gap-3 px-6">
            <div class="flex items-center justify-center w-11 h-11 rounded-full border border-border bg-surface/60">
              <Icon name="sparkles" size={20} color="muted" />
            </div>
            <div class="text-[12px] text-muted text-center">
              {state.mode === "agent"
                ? `Agent ready with ${currentModelLabel}`
                : `Chat ready with ${currentModelLabel}`}
            </div>
          </div>
        ) : (
          <ScrollView
            direction="vertical"
            scrollTop={999999}
            scrollNonce={state.scrollNonce}
            class="size-full"
          >
            <div class="flex flex-col gap-5 px-3.5 py-4">
              {state.messages.map((msg) =>
                renderMessage(msg, state.copiedId, expandedSteps, toggleStepsFor),
              )}
              {state.running && state.status ? (
                <div class="text-[11px] text-muted">{state.status}</div>
              ) : null}
            </div>
          </ScrollView>
        )}
      </div>

      {popover === "tabs" ? (
        <div class="mx-3 mb-2 rounded-2xl bg-elevated border border-border shadow-xl overflow-hidden shrink-0">
          <div class="px-3 pt-2.5 pb-1.5 text-[11px] font-medium text-muted">Open Tabs</div>
          <div class="flex flex-col px-1.5 pb-1.5 gap-0.5 max-h-[210px] overflow-y-scroll">
            {state.openTabs.length === 0 ? (
              <div class="px-2.5 py-2 text-[12px] text-muted">No open tabs</div>
            ) : (
              state.openTabs.slice(0, 14).map((tab) => {
                const selected = attachedIdSet.has(tab.id);
                return (
                  <div
                    key={tab.id}
                    class={
                      selected
                        ? "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-surface-hover cursor-pointer"
                        : "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
                    }
                    onClick={() => handleSelectTab(tab.id)}
                  >
                    <div class="flex flex-row items-center gap-2 min-w-0 flex-1">
                      <Favicon
                        url={tab.url}
                        favicon={tab.favicon ?? undefined}
                        title={tab.title}
                        size={15}
                      />
                      <div class="text-[12px] text-foreground truncate">
                        {truncate(tab.title || tab.url || "Untitled", 26)}
                      </div>
                    </div>
                    <div class="flex flex-row items-center gap-1.5 shrink-0">
                      <div class="text-[11px] text-muted">{truncate(hostOf(tab.url), 18)}</div>
                      {selected ? <Icon name="checkmark" size={11} color="accent" /> : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {popover === "projects" ? (
        <div class="mx-3 mb-2 rounded-2xl bg-elevated border border-border shadow-xl overflow-hidden shrink-0">
          <div class="px-3 pt-2.5 pb-1.5 text-[11px] font-medium text-muted">Projects</div>
          <div class="flex flex-col px-1.5 pb-1.5 gap-0.5">
            {state.recentProjects.map((dir) => {
              const active = state.projectDir === dir;
              return (
                <div
                  key={dir}
                  class={
                    active
                      ? "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-surface-hover cursor-pointer"
                      : "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
                  }
                  onClick={() => {
                    setProjectDir(dir);
                    setPopover("none");
                  }}
                >
                  <div class="flex flex-row items-center gap-2 min-w-0">
                    <Icon name="folder.fill" size={13} color="muted" />
                    <div class="text-[12px] text-foreground truncate">{basenameOf(dir)}</div>
                  </div>
                  {active ? <Icon name="checkmark" size={11} color="accent" /> : null}
                </div>
              );
            })}
            {state.recentProjects.length > 0 ? (
              <div class="h-[1px] bg-border/60 my-1 mx-2" />
            ) : null}
            <div
              class="flex flex-row items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
              onClick={() => {
                setPopover("none");
                void pickProjectFolder();
              }}
            >
              <Icon name="folder" size={13} color="muted" />
              <div class="text-[12px] text-foreground">Use an existing folder</div>
            </div>
            <div
              class="flex flex-row items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
              onClick={() => {
                setProjectDir(null);
                setPopover("none");
              }}
            >
              <Icon name="plus" size={13} color="muted" />
              <div class="text-[12px] text-foreground">Start from scratch</div>
            </div>
          </div>
        </div>
      ) : null}

      {popover === "models" ? (
        <div class="mx-3 mb-2 rounded-2xl bg-elevated border border-border shadow-xl overflow-hidden shrink-0">
          <div class="flex flex-row items-center gap-2 px-3 py-2 border-b border-border/60">
            <Icon name="magnifyingglass" size={12} color="muted" />
            <div class="flex-1 min-w-0">
              <TextInput
                value={modelSearch}
                placeholder="Search models"
                class="w-full h-[24px] px-0 border-0 bg-transparent"
                onChange={(next: string) => setModelSearch(next)}
              />
            </div>
          </div>

          <div class="flex flex-col px-1.5 py-1.5 gap-0.5 max-h-[240px] overflow-y-scroll">
            {normalizedQuery ? (
              flatSearchMatches.length === 0 ? (
                <div class="px-2.5 py-2 text-[12px] text-muted">No matching models</div>
              ) : (
                flatSearchMatches.slice(0, 20).map(({ provider, model }) => {
                  const selected = state.provider === provider && state.model === model.id;
                  return (
                    <div
                      key={`${provider}:${model.id}`}
                      class={
                        selected
                          ? "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-surface-hover cursor-pointer"
                          : "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
                      }
                      onClick={() => {
                        selectProviderModel(provider, model.id);
                        setPopover("none");
                        setModelSearch("");
                        setBrowsingProvider(null);
                      }}
                    >
                      <div class="flex flex-row items-center gap-2 min-w-0">
                        <Icon name={providerIcon(provider)} size={12} color="muted" />
                        <div class="text-[12px] text-foreground truncate">{model.label}</div>
                      </div>
                      <div class="flex flex-row items-center gap-1.5 shrink-0">
                        <div class="text-[11px] text-muted">{providerLabel(provider)}</div>
                        {selected ? <Icon name="checkmark" size={11} color="accent" /> : null}
                      </div>
                    </div>
                  );
                })
              )
            ) : browsingProvider ? (
              <>
                <div
                  class="flex flex-row items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-surface-hover text-[11px] font-medium text-muted cursor-pointer"
                  onClick={() => setBrowsingProvider(null)}
                >
                  <Icon name="chevron.left" size={10} color="muted" />
                  <div>{providerLabel(browsingProvider)}</div>
                </div>
                {(state.modelsByProvider[browsingProvider] ?? []).map((model) => {
                  const selected = state.provider === browsingProvider && state.model === model.id;
                  return (
                    <div
                      key={`${browsingProvider}:${model.id}`}
                      class={
                        selected
                          ? "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-surface-hover cursor-pointer"
                          : "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
                      }
                      onClick={() => {
                        selectProviderModel(browsingProvider, model.id);
                        setPopover("none");
                        setBrowsingProvider(null);
                      }}
                    >
                      <div class="flex flex-col min-w-0">
                        <div class="text-[12px] text-foreground truncate">{model.label}</div>
                        {model.detail ? (
                          <div class="text-[10px] text-muted truncate">{model.detail}</div>
                        ) : null}
                      </div>
                      {selected ? <Icon name="checkmark" size={11} color="accent" /> : null}
                    </div>
                  );
                })}
              </>
            ) : (
              visibleProviders.map((spec) => {
                const isCurrentProvider = state.provider === spec.id;
                const count = (state.modelsByProvider[spec.id] ?? spec.models).length;
                return (
                  <div
                    key={spec.id}
                    class={
                      isCurrentProvider
                        ? "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-surface-hover cursor-pointer"
                        : "flex flex-row items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-surface-hover cursor-pointer"
                    }
                    onClick={() => setBrowsingProvider(spec.id)}
                  >
                    <div class="flex flex-row items-center gap-2 min-w-0">
                      <Icon
                        name={spec.icon}
                        size={13}
                        color={isCurrentProvider ? "accent" : "muted"}
                      />
                      <div class="text-[12px] text-foreground">{spec.label}</div>
                    </div>
                    <div class="flex flex-row items-center gap-1.5 shrink-0">
                      <div class="text-[11px] text-muted">{count}</div>
                      <Icon name="chevron.right" size={10} color="muted" />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      <div class="px-3 pb-3 pt-1 shrink-0">
        <div class="flex flex-col gap-2 rounded-2xl bg-surface border border-border px-3 pt-2.5 pb-2 shadow-sm">
          {attachedTabs.length > 0 ? (
            <div class="flex flex-row flex-wrap gap-1.5">
              {attachedTabs.map((tab) => (
                <div
                  key={tab.id}
                  class="flex flex-row items-center gap-2 px-2 py-1.5 rounded-xl bg-elevated border border-border/70 max-w-full"
                >
                  <Favicon
                    url={tab.url}
                    favicon={tab.favicon ?? undefined}
                    title={tab.title}
                    size={16}
                  />
                  <div class="flex flex-col min-w-0">
                    <div class="text-[11px] font-medium text-foreground truncate">
                      {truncate(tab.title || hostOf(tab.url) || "Tab", 22)}
                    </div>
                    <div class="text-[10px] text-muted truncate">{truncate(hostOf(tab.url), 22)}</div>
                  </div>
                  <div
                    class="flex items-center justify-center p-0.5 rounded-md hover:bg-surface-hover cursor-pointer"
                    onClick={() => detachTab(tab.id)}
                  >
                    <Icon name="xmark" size={10} color="muted" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div class="w-full">
            <TextInput
              value={draft}
              placeholder="Give AI a task or ask anything, @ for context"
              class="w-full h-[32px] px-0 border-0 bg-transparent"
              onChange={(next: string) => handleDraftChange(next)}
              onSubmit={(submitted: string) => submitPrompt(submitted)}
            />
          </div>

          <div class="flex flex-row items-center justify-between gap-2 pt-0.5">
            <div class="flex flex-row items-center gap-1.5">
              <div
                class="flex items-center justify-center w-7 h-7 rounded-full bg-elevated hover:bg-surface-hover cursor-pointer"
                onClick={() => togglePopover("tabs")}
              >
                <Icon name="plus" size={13} color="muted" />
              </div>

              <div
                class="flex flex-row items-center gap-1 h-7 px-2 rounded-full bg-elevated hover:bg-surface-hover cursor-pointer"
                onClick={() => togglePopover("projects")}
              >
                <Icon
                  name={state.projectDir ? "folder.fill" : "folder"}
                  size={12}
                  color={state.projectDir ? "accent" : "muted"}
                />
                {state.projectDir ? (
                  <div class="text-[11px] text-foreground truncate max-w-[68px]">
                    {basenameOf(state.projectDir)}
                  </div>
                ) : null}
                <Icon name="chevron.down" size={9} color="muted" />
              </div>

              <div
                class={
                  state.mode === "agent"
                    ? "flex flex-row items-center gap-1 h-7 px-2 rounded-full bg-elevated hover:bg-surface-hover cursor-pointer"
                    : "flex flex-row items-center gap-1 h-7 px-2 rounded-full hover:bg-surface-hover cursor-pointer"
                }
                onClick={() => toggleAgentMode()}
              >
                <Icon
                  name={state.mode === "agent" ? "bolt.fill" : "bubble.left"}
                  size={11}
                  color={state.mode === "agent" ? "accent" : "muted"}
                />
              </div>
            </div>

            <div class="flex flex-row items-center gap-1.5">
              <div
                class="flex flex-row items-center gap-1.5 h-7 px-2.5 rounded-full bg-elevated hover:bg-surface-hover border border-border/70 cursor-pointer"
                onClick={() => togglePopover("models")}
              >
                <Icon name={providerIcon(state.provider)} size={12} color="muted" />
                <div class="text-[11px] font-medium text-foreground truncate max-w-[110px]">
                  {truncate(currentModelLabel, 16)}
                </div>
                <Icon name="chevron.down" size={9} color="muted" />
              </div>

              {state.running ? (
                <div
                  class="flex items-center justify-center w-7 h-7 rounded-full bg-foreground cursor-pointer"
                  onClick={() => {
                    void stopGeneration();
                  }}
                >
                  <Icon name="stop.fill" size={11} color="background" />
                </div>
              ) : (
                <div
                  class={
                    draft.trim()
                      ? "flex items-center justify-center w-7 h-7 rounded-full bg-foreground cursor-pointer"
                      : "flex items-center justify-center w-7 h-7 rounded-full bg-elevated opacity-50"
                  }
                  onClick={() => submitPrompt(draft)}
                >
                  <Icon name="arrow.up" size={12} color={draft.trim() ? "background" : "muted"} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
