import { Icon, NativeSlot } from "ardia/widgets";
import { ICON_BUTTON, PILL, dismissOnOutsideClick, guard, useStore } from "./chrome.ts";
import { TaskPopover } from "./popovers.tsx";
import { closeDock, getState, newChat, setPopover } from "./store.ts";

function Header(props: { title: string }) {
  return (
    <div class="flex flex-row items-center justify-between gap-3 absolute top-[1px] left-[1px] right-[1px] h-[42px] pl-2.5 pr-2 rounded-t-[9px] bg-surface text-foreground">
      <div class={`${PILL} min-w-0 shrink`} onClick={guard(() => setPopover("tasks"))}>
        <div class="min-w-0 truncate text-[13px]">{props.title}</div>
        <Icon name="chevron.down" size={10} color="muted" />
      </div>
      <div class="flex flex-row items-center gap-0.5 shrink-0">
        <div
          class={ICON_BUTTON}
          onClick={guard(() => {
            void newChat();
          })}
        >
          <Icon name="square.and.pencil" size={14} color="muted" />
        </div>
        <div
          class={ICON_BUTTON}
          onClick={guard(() => {
            void closeDock();
          })}
        >
          <Icon name="xmark" size={13} color="muted" />
        </div>
      </div>
    </div>
  );
}

export default function AiAgentFrame(_props: Record<string, unknown>, cx: any) {
  useStore(cx);
  const state = getState();
  const task = state.tasks.find((item) => item.id === state.activeTaskId);
  return (
    <div
      class="relative size-full"
      onKeyDown={(event: { key: string }) => {
        if (event.key === "escape") setPopover("none");
      }}
      onClick={dismissOnOutsideClick()}
    >
      <NativeSlot />
      <Header title={task?.title ?? "New task"} />
      {state.popover === "tasks" ? <TaskPopover onDone={() => setPopover("none")} /> : null}
    </div>
  );
}
