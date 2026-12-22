import { Favicon, Icon, ScrollView, TextInput } from "ardia/widgets";
import { basenameOf, formatDuration, hostOf, providerLabel } from "./format.ts";
import { RichMarkdown } from "./markdown.tsx";
import { ICON_BUTTON, PILL, guard, useStore } from "./chrome.ts";
import { Popover, ProviderMark } from "./popovers.tsx";
import {
  copyMessage,
  detachTab,
  getCurrentModelLabel,
  getEffectiveAttachedTabs,
  getState,
  sendMessage,
  setPopover,
  stopGeneration,
  toggleAgentMode,
} from "./store.ts";
import type { ActivePopover, ChatMessage, ProviderId, TabContext } from "./types.ts";

function UserMessage(props: { message: ChatMessage }) {
  const { message } = props;
  const attached = message.attachedTabs ?? [];
  return (
    <div class="flex flex-col items-end gap-1.5 w-full">
      <div class="max-w-[88%] px-3.5 py-2 rounded-2xl bg-subtle text-[13px] leading-[1.5]">{message.content}</div>
      {attached.map((tab, index) => (
        <div key={index} class="flex flex-row items-center gap-1.5 max-w-[88%] pr-1 text-[12px] text-muted">
          <Favicon url={tab.url} title={tab.title} size={12} class="shrink-0" />
          <div class="min-w-0 truncate">{tab.title || hostOf(tab.url)}</div>
        </div>
      ))}
    </div>
  );
}

function Steps(props: { message: ChatMessage; open: boolean; onToggle: () => void }) {
  const { message } = props;
  const steps = message.steps ?? [];
  if (steps.length === 0) return null;
  const elapsed =
    message.startedAt && message.finishedAt ? ` for ${formatDuration(message.finishedAt - message.startedAt)}` : "";
  return (
    <div class="flex flex-col gap-2 w-full text-[13px] text-muted">
      <div class="flex flex-row items-center gap-1.5 self-start cursor-pointer" onClick={props.onToggle}>
        <div>{message.streaming ? "Working" : `Worked${elapsed}`}</div>
        <Icon name={props.open ? "chevron.down" : "chevron.right"} size={10} color="muted" />
      </div>
      {props.open
        ? steps.map((step) => (
            <div key={step.id} class="flex flex-row items-center gap-2 w-full text-[12px]">
              <Icon name={step.done ? "checkmark" : "ellipsis"} size={11} color="muted" />
              <div class="flex-1 min-w-0 truncate">{step.label}</div>
            </div>
          ))
        : null}
    </div>
  );
}

function AssistantMessage(props: {
  message: ChatMessage;
  copied: boolean;
  stepsOpen: boolean;
  onToggleSteps: () => void;
  onCopy: () => void;
}) {
  const { message } = props;
  if (message.error) {
    return (
      <div class="flex flex-row gap-2 w-full text-[13px] leading-[1.5]">
        <div class="pt-[3px] shrink-0">
          <Icon name="exclamationmark.triangle" size={13} color="danger" />
        </div>
        <div class="flex-1 min-w-0 text-muted">{message.content}</div>
      </div>
    );
  }
  return (
    <div class="flex flex-col gap-3 w-full">
      <Steps message={message} open={props.stepsOpen} onToggle={props.onToggleSteps} />
      {message.content ? <RichMarkdown source={message.content} /> : null}
      {message.streaming ? <div class="text-[13px] text-muted">Thinking</div> : null}
      {message.content && !message.streaming ? (
        <div class="flex flex-row items-center gap-1 -ml-1.5 text-[12px] text-muted">
          <div class={ICON_BUTTON} onClick={props.onCopy}>
            <Icon name={props.copied ? "checkmark" : "doc.on.doc"} size={12} color="muted" />
          </div>
          <div>{message.modelLabel || (message.provider ? providerLabel(message.provider) : "")}</div>
        </div>
      ) : null}
    </div>
  );
}

function TabChip(props: { tab: TabContext; onRemove: () => void }) {
  const { tab } = props;
  const host = hostOf(tab.url);
  return (
    <div class="flex flex-row items-center gap-2 h-10 pl-1.5 pr-1 max-w-[220px] rounded-xl bg-subtle">
      <div class="flex items-center justify-center size-7 shrink-0 rounded-lg bg-subtle">
        <Favicon url={tab.url} favicon={tab.favicon ?? undefined} title={tab.title} size={16} />
      </div>
      <div class="flex flex-col flex-1 min-w-0 text-[12px] leading-[1.25]">
        <div class="truncate">{tab.title || host || "Tab"}</div>
        <div class="text-[11px] text-muted truncate">{host}</div>
      </div>
      <div class="flex items-center justify-center size-5 shrink-0 rounded-full hover:bg-surface-hover cursor-pointer" onClick={props.onRemove}>
        <Icon name="xmark" size={9} color="muted" />
      </div>
    </div>
  );
}

function Composer(props: {
  draft: string;
  onDraft: (text: string) => void;
  onSubmit: (text: string) => void;
  onOpen: (target: ActivePopover) => void;
}) {
  const state = getState();
  const ready = props.draft.trim().length > 0;
  const agent = state.mode === "agent";
  return (
    <div class="flex flex-col gap-1 mx-2 mb-2 p-2 shrink-0 rounded-2xl bg-subtle">
      <div class="flex flex-row flex-wrap gap-1.5">
        {getEffectiveAttachedTabs().map((tab) => (
          <TabChip key={tab.id} tab={tab} onRemove={guard(() => detachTab(tab.id))} />
        ))}
      </div>
      <TextInput
        value={props.draft}
        placeholder={state.messages.length > 0 ? "Reply, @ for context" : "Give AI a task or ask anything, @ for context"}
        class="w-full h-10 px-1.5 border-0"
        onChange={props.onDraft}
        onSubmit={props.onSubmit}
      />
      <div class="flex flex-row items-center justify-between gap-2">
        <div class="flex flex-row items-center gap-1 min-w-0">
          <div class={`${ICON_BUTTON} bg-subtle`} onClick={guard(() => props.onOpen("tabs"))}>
            <Icon name="plus" size={14} color="muted" />
          </div>
          <div class={PILL} onClick={guard(() => props.onOpen("projects"))}>
            <Icon name="folder" size={14} color="muted" />
            {state.projectDir ? <div class="max-w-[90px] truncate text-[12px]">{basenameOf(state.projectDir)}</div> : null}
            <Icon name="chevron.down" size={9} color="muted" />
          </div>
          <div class={PILL} onClick={guard(toggleAgentMode)}>
            <Icon name={agent ? "cursorarrow" : "bubble.left"} size={13} color="muted" />
            <div class="text-[12px]">{agent ? "Agent" : "Chat"}</div>
          </div>
        </div>
        <div class="flex flex-row items-center gap-1 shrink-0">
          <div class={PILL} onClick={guard(() => props.onOpen("models"))}>
            <ProviderMark id={state.provider} />
            <div class="max-w-[130px] truncate text-[13px]">{getCurrentModelLabel()}</div>
            <Icon name="chevron.down" size={9} color="muted" />
          </div>
          {state.running ? (
            <div
              class="flex items-center justify-center size-7 shrink-0 rounded-full bg-foreground cursor-pointer"
              onClick={guard(() => {
                void stopGeneration();
              })}
            >
              <div class="size-[9px] rounded-xs bg-surface" />
            </div>
          ) : (
            <div
              class={
                ready
                  ? "flex items-center justify-center size-7 shrink-0 rounded-full bg-foreground cursor-pointer"
                  : "flex items-center justify-center size-7 shrink-0 rounded-full bg-subtle"
              }
              onClick={guard(() => props.onSubmit(props.draft))}
            >
              <Icon name="arrow.up" size={13} color={ready ? "surface" : "muted"} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AiAgentPanel(_props: Record<string, unknown>, cx: any) {
  const [draft, setDraft] = cx.useState("");
  const [query, setQuery] = cx.useState("");
  const [browsing, setBrowsing] = cx.useState<ProviderId | null>(null);
  const [toggledSteps, setToggledSteps] = cx.useState<Record<string, boolean>>({});
  useStore(cx);

  const state = getState();
  const { popover } = state;

  const openPopover = (target: ActivePopover) => {
    setQuery("");
    setBrowsing(null);
    setPopover(target);
  };
  const changeDraft = (next: string) => {
    setDraft(next);
    const asksForTab = next === "@" || next.endsWith(" @");
    if (asksForTab && popover !== "tabs") openPopover("tabs");
    if (!asksForTab && popover === "tabs") setPopover("none");
  };
  const finishTabPick = () => {
    if (draft.endsWith("@")) setDraft(draft.slice(0, -1));
    setPopover("none");
  };
  const submit = (raw: string) => {
    const text = raw.trim();
    if (!text || state.running) return;
    setDraft("");
    setPopover("none");
    void sendMessage(text);
  };
  const toggleSteps = (message: ChatMessage) => {
    const fallback = message.streaming === true;
    setToggledSteps((all: Record<string, boolean>) => ({ ...all, [message.id]: !(all[message.id] ?? fallback) }));
  };

  return (
    <div class="relative flex flex-col size-full pt-4 rounded-b-[9px] bg-surface text-foreground">
      <div class="flex-1 min-h-0 w-full">
        {state.messages.length === 0 ? (
          <div class="flex items-center justify-center size-full opacity-20">
            <Icon name="ardia.mark" size={44} color="foreground" />
          </div>
        ) : (
          <ScrollView direction="vertical" scrollTop={999999} scrollNonce={state.scrollNonce} class="size-full">
            <div class="flex flex-col gap-6 w-full px-4 pt-2 pb-5">
              {state.messages.map((message) =>
                message.role === "user" ? (
                  <UserMessage key={message.id} message={message} />
                ) : (
                  <AssistantMessage
                    key={message.id}
                    message={message}
                    copied={state.copiedId === message.id}
                    stepsOpen={toggledSteps[message.id] ?? message.streaming === true}
                    onToggleSteps={guard(() => toggleSteps(message))}
                    onCopy={guard(() => {
                      void copyMessage(message.id, message.content);
                    })}
                  />
                ),
              )}
            </div>
          </ScrollView>
        )}
      </div>
      <Composer draft={draft} onDraft={changeDraft} onSubmit={submit} onOpen={openPopover} />
      {popover === "tasks" ? null : (
        <Popover
          open={popover}
          browser={{ query, setQuery, browsing, setBrowsing }}
          onDone={() => setPopover("none")}
          onTabPicked={finishTabPick}
        />
      )}
    </div>
  );
}
