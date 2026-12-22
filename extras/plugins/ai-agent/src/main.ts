import * as chrome from "ardia/chrome";
import * as shortcuts from "ardia/shortcuts";
import { initStore, newChat, openDock, toggleDock } from "./store.ts";

function handleCommand(command: string): void {
  if (command === "ai-agent.toggle") {
    void toggleDock();
    return;
  }
  if (command === "ai-agent.new") {
    void openDock().then(() => newChat());
  }
}

shortcuts.fired.on((event) => {
  handleCommand(event.command);
});

chrome.command.on((event) => {
  handleCommand(event.command);
});

void initStore();
