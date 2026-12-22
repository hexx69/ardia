import { Favicon, Icon, TextInput } from "ardia/widgets";
import { markPopoverPress } from "./chrome.ts";
import { basenameOf, hostOf, providerLabel } from "./format.ts";
import { PROVIDER_MARKS } from "./marks.ts";
import {
  attachTab,
  detachTab,
  getEffectiveAttachedTabs,
  getState,
  pickProjectFolder,
  selectProviderModel,
  setProjectDir,
  switchTask,
} from "./store.ts";
import { PROVIDERS, type ActivePopover, type ModelOption, type ProviderId } from "./types.ts";

const ROW = "flex flex-row items-center gap-2.5 h-8 px-2 shrink-0 rounded-lg hover:bg-surface-hover cursor-pointer";
const SURFACE = "absolute flex flex-col p-1.5 rounded-xl bg-surface border border-border shadow-2xl text-[13px] text-foreground";
const PLACEMENT: Record<Exclude<ActivePopover, "none">, string> = {
  tasks: "top-[42px] left-3 w-[300px]",
  tabs: "bottom-[58px] left-3 right-3",
  projects: "bottom-[58px] left-3 w-[250px]",
  models: "bottom-[58px] right-3 w-[270px]",
};

export function ProviderMark(props: { id: ProviderId }) {
  return <img src={PROVIDER_MARKS[props.id]} class="size-[15px] shrink-0" />;
}

function Label(props: { text: string }) {
  return <div class="px-2 pt-1 pb-1.5 shrink-0 text-[12px] text-muted">{props.text}</div>;
}

function Check(props: { shown: boolean }) {
  return props.shown ? <Icon name="checkmark" size={12} color="foreground" /> : null;
}

function TaskList(props: { onDone: () => void }) {
  const { tasks, activeTaskId } = getState();
  return (
    <div class="flex flex-col max-h-[320px] overflow-y-scroll">
      <Label text="Tasks" />
      {tasks.map((task) => (
        <div
          key={task.id}
          class={ROW}
          onClick={() => {
            props.onDone();
            void switchTask(task.id);
          }}
        >
          <div class="flex-1 min-w-0 truncate">{task.title}</div>
          <Check shown={task.id === activeTaskId} />
        </div>
      ))}
    </div>
  );
}

function TabList(props: { onPicked: () => void }) {
  const { openTabs } = getState();
  const attached = new Set(getEffectiveAttachedTabs().map((tab) => tab.id));
  return (
    <div class="flex flex-col max-h-[300px] overflow-y-scroll">
      <Label text="Open Tabs" />
      {openTabs.length === 0 ? <div class="px-2 pb-1.5 text-muted">No open tabs</div> : null}
      {openTabs.map((tab) => (
        <div
          key={tab.id}
          class={ROW}
          onClick={() => {
            if (attached.has(tab.id)) detachTab(tab.id);
            else attachTab(tab.id);
            props.onPicked();
          }}
        >
          <Favicon url={tab.url} favicon={tab.favicon ?? undefined} title={tab.title} size={16} class="shrink-0" />
          <div class="flex-1 min-w-0 truncate">{tab.title || hostOf(tab.url) || "Untitled"}</div>
          <div class="shrink-0 max-w-[160px] truncate text-muted">{hostOf(tab.url)}</div>
          <Check shown={attached.has(tab.id)} />
        </div>
      ))}
    </div>
  );
}

function ProjectList(props: { onDone: () => void }) {
  const { recentProjects, projectDir } = getState();
  return (
    <div class="flex flex-col">
      <Label text="Projects" />
      {recentProjects.map((dir) => (
        <div
          key={dir}
          class={ROW}
          onClick={() => {
            setProjectDir(dir);
            props.onDone();
          }}
        >
          <Icon name="folder" size={14} color="muted" />
          <div class="flex-1 min-w-0 truncate">{basenameOf(dir)}</div>
          <Check shown={dir === projectDir} />
        </div>
      ))}
      {recentProjects.length > 0 ? <div class="h-[1px] mx-2 my-1 bg-border" /> : null}
      <div
        class={ROW}
        onClick={() => {
          props.onDone();
          void pickProjectFolder();
        }}
      >
        <Icon name="folder.badge.plus" size={14} color="muted" />
        <div>Use an existing folder</div>
      </div>
      <div
        class={ROW}
        onClick={() => {
          setProjectDir(null);
          props.onDone();
        }}
      >
        <Icon name="plus" size={14} color="muted" />
        <div class="flex-1">No project</div>
        <Check shown={projectDir === null} />
      </div>
    </div>
  );
}

export interface ModelBrowser {
  query: string;
  setQuery: (query: string) => void;
  browsing: ProviderId | null;
  setBrowsing: (provider: ProviderId | null) => void;
}

function ModelMenu(props: { browser: ModelBrowser; onDone: () => void }) {
  const { query, setQuery, browsing, setBrowsing } = props.browser;
  const state = getState();
  const providers = PROVIDERS.filter((spec) => state.available.includes(spec.id));
  const needle = query.trim().toLowerCase();
  const modelsOf = (id: ProviderId): ModelOption[] => state.modelsByProvider[id] ?? [];
  const listed = needle
    ? providers.flatMap((spec) =>
        modelsOf(spec.id)
          .filter((model) => `${spec.label} ${model.label} ${model.id}`.toLowerCase().includes(needle))
          .map((model) => ({ provider: spec.id, model })),
      )
    : browsing
      ? modelsOf(browsing).map((model) => ({ provider: browsing as ProviderId, model }))
      : [];
  return (
    <div class={needle || browsing ? "flex flex-col h-[260px]" : "flex flex-col h-[162px]"}>
      <div class="flex flex-row items-center gap-2 h-8 px-2 shrink-0">
        <Icon name="magnifyingglass" size={13} color="muted" />
        <TextInput
          value={query}
          placeholder="Search models"
          class="flex-1 min-w-0 h-7 px-0 border-0"
          onChange={(next: string) => setQuery(next)}
        />
      </div>
      {!needle && browsing ? (
        <div class={`${ROW} text-muted`} onClick={() => setBrowsing(null)}>
          <Icon name="chevron.left" size={11} color="muted" />
          <div>{providerLabel(browsing)}</div>
        </div>
      ) : null}
      <div class="flex flex-col flex-1 min-h-0 overflow-y-scroll">
        {!needle && !browsing
          ? providers.map((spec) => (
              <div key={spec.id} class={ROW} onClick={() => setBrowsing(spec.id)}>
                <ProviderMark id={spec.id} />
                <div class="flex-1 min-w-0 truncate">{spec.label}</div>
                <Check shown={spec.id === state.provider} />
                <Icon name="chevron.right" size={11} color="muted" />
              </div>
            ))
          : null}
        {needle && listed.length === 0 ? <div class="px-2 py-1.5 text-muted">No matching models</div> : null}
        {listed.map(({ provider, model }) => (
          <div
            key={`${provider}:${model.id}`}
            class={ROW}
            onClick={() => {
              selectProviderModel(provider, model.id);
              props.onDone();
            }}
          >
            {needle ? <ProviderMark id={provider} /> : null}
            <div class="flex-1 min-w-0 truncate">{model.label}</div>
            <Check shown={state.provider === provider && state.model === model.id} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function TaskPopover(props: { onDone: () => void }) {
  return (
    <div class={`${SURFACE} ${PLACEMENT.tasks}`} onMouseDown={markPopoverPress}>
      <TaskList onDone={props.onDone} />
    </div>
  );
}

export function Popover(props: {
  open: Exclude<ActivePopover, "tasks">;
  browser: ModelBrowser;
  onDone: () => void;
  onTabPicked: () => void;
}) {
  if (props.open === "none") return null;
  return (
    <div
      key={props.open}
      class={`${SURFACE} ${PLACEMENT[props.open]}`}
      onMouseDown={markPopoverPress}
    >
      {props.open === "tabs" ? <TabList onPicked={props.onTabPicked} /> : null}
      {props.open === "projects" ? <ProjectList onDone={props.onDone} /> : null}
      {props.open === "models" ? <ModelMenu browser={props.browser} onDone={props.onDone} /> : null}
    </div>
  );
}
