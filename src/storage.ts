import type { Conversation, Settings } from "./types";

const conversationsKey = "silo.conversations.v1";
const settingsKey = "silo.settings.v1";

export const defaultSettings: Settings = {
  model: "",
  systemPrompt: "You are a thoughtful, capable personal assistant.",
  temperature: 1.0,
};

export function loadConversations(): Conversation[] {
  return readJson<Conversation[]>(conversationsKey) ?? [];
}

export function saveConversations(conversations: Conversation[]): void {
  localStorage.setItem(conversationsKey, JSON.stringify(conversations));
}

export function loadSettings(): Settings {
  return { ...defaultSettings, ...readJson<Partial<Settings>>(settingsKey) };
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(settingsKey, JSON.stringify(settings));
}

function readJson<T>(key: string): T | undefined {
  const value = localStorage.getItem(key);
  if (!value) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}
