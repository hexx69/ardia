#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$REPO_ROOT/extras/plugins/ai-agent"
CONFIG_ROOT="${XDG_CONFIG_HOME:-$HOME/.config}/ardia/plugins"
DEST_DIR="$CONFIG_ROOT/ai-agent"

if [ ! -f "$SRC_DIR/plugin.json" ]; then
  printf 'Missing plugin source at %s\n' "$SRC_DIR" >&2
  exit 1
fi

mkdir -p "$CONFIG_ROOT"
rm -rf "$DEST_DIR"
cp -R "$SRC_DIR" "$DEST_DIR"

printf 'Installed AI Agent plugin to %s\n' "$DEST_DIR"
printf 'Enable "AI Agent" in Ardia Settings -> Plugins, then press Cmd+E to toggle the AI panel.\n'
