export type MessageRole = "user" | "assistant";

export type Message = {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  memories?: Memory[];
  reasoning?: string;
  thinkingDurationMs?: number;
  metrics?: TurnMetrics;
};

export type TurnMetrics = {
  promptTokens: number;
  promptMs: number;
  promptTokensPerSecond: number;
  generatedTokens: number;
  generationMs: number;
  generationTokensPerSecond: number;
  totalTokens: number;
  contextWindow: number;
};

export type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  createdAt: string;
  updatedAt: string;
};

export type Settings = {
  model: string;
  systemPrompt: string;
  temperature: number;
};

export type MemoryKind =
  | "fact"
  | "preference"
  | "event"
  | "relationship"
  | "instruction";

export type Memory = {
  memory_id: string;
  content: string;
  kind: MemoryKind;
  status: "active" | "superseded";
  source_type: string;
  source_id: string;
  conversation_id: string;
  created_at: string;
  supersedes_id: string;
  superseded_by_id: string;
  distance?: number;
};
