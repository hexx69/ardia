import { PROVIDERS, type ProviderId } from "./types.ts";

export function hostOf(url: string): string {
  const cleaned = url.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  const slash = cleaned.indexOf("/");
  return slash === -1 ? cleaned : cleaned.slice(0, slash);
}

export function basenameOf(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

export function providerLabel(id: ProviderId): string {
  return PROVIDERS.find((spec) => spec.id === id)?.label ?? id;
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
