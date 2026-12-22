import { getState, setPopover, subscribe } from "./store.ts";

export const ICON_BUTTON =
  "flex items-center justify-center size-7 shrink-0 rounded-full hover:bg-surface-hover cursor-pointer";
export const PILL =
  "flex flex-row items-center gap-1.5 h-7 px-2 shrink-0 rounded-full hover:bg-surface-hover cursor-pointer text-muted";

let pressedPopover = false;

export function markPopoverPress(): void {
  pressedPopover = true;
}

export function dismissOnOutsideClick(): () => void {
  const wasOpen = getState().popover !== "none";
  return () => {
    const insidePopover = pressedPopover;
    pressedPopover = false;
    if (wasOpen && !insidePopover) setPopover("none");
  };
}

export function guard(action: () => void): () => void {
  const unobstructed = getState().popover === "none";
  return () => {
    if (unobstructed) action();
  };
}

export function useStore(cx: any): void {
  const [, setTick] = cx.useState(0);
  const subscription = cx.useRef<(() => void) | null>(null);
  if (!subscription.current) {
    subscription.current = subscribe(() => setTick((value: number) => value + 1));
  }
}
