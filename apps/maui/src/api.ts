import type {
  Memory,
  MemoryKind,
  Message,
  Settings,
  TurnMetrics,
} from "./types";

type ModelList = {
  data?: Array<{ id: string }>;
};

type ApiError = {
  error?: { message?: string };
};

type Health = {
  connected: boolean;
  memoryConnected?: boolean;
  apiVersion?: number;
  contextWindow?: number;
};

export async function getHealth(): Promise<Health> {
  const response = await fetch("/api/health");
  const body = await readJson<Health & ApiError>(response, "health check");
  if (!response.ok) {
    throw new Error(body.error?.message ?? `Health check failed (${response.status})`);
  }
  return body;
}

export async function listModels(): Promise<string[]> {
  const response = await fetch("/api/models");
  const body = await readJson<ModelList & ApiError>(response, "model list");
  if (!response.ok) {
    throw new Error(body.error?.message ?? "Could not load models");
  }
  return (body.data ?? []).map((model) => model.id);
}

export async function streamChat(
  messages: Message[],
  settings: Settings,
  handlers: {
    onToken: (token: string) => void;
    onReasoning: (token: string) => void;
    onMemories: (memories: Memory[]) => void;
    onMetrics: (metrics: Omit<TurnMetrics, "contextWindow">) => void;
    onContextWindow: (contextWindow: number) => void;
  },
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: settings.model,
      temperature: settings.temperature,
      messages: [
        ...(settings.systemPrompt.trim()
          ? [{ role: "system", content: settings.systemPrompt.trim() }]
          : []),
        ...messages.map(({ role, content }) => ({ role, content })),
      ],
    }),
    signal,
  });

  if (!response.ok || !response.body) {
    const body = await readJson<ApiError>(response, "chat response").catch(
      (): ApiError => ({}),
    );
    throw new Error(body.error?.message ?? `Chat request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const event = JSON.parse(data) as {
          type?: string;
          memories?: Memory[];
          contextWindow?: number;
          choices?: Array<{
            delta?: {
              content?: string;
              reasoning?: string;
              reasoning_content?: string;
            };
          }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
          timings?: {
            prompt_n?: number;
            prompt_ms?: number;
            prompt_per_second?: number;
            predicted_n?: number;
            predicted_ms?: number;
            predicted_per_second?: number;
          };
        };
        if (event.type === "memories") {
          handlers.onMemories(event.memories ?? []);
          continue;
        }
        if (event.type === "runtime") {
          if (typeof event.contextWindow === "number") {
            handlers.onContextWindow(event.contextWindow);
          }
          continue;
        }
        const reasoning =
          event.choices?.[0]?.delta?.reasoning_content ??
          event.choices?.[0]?.delta?.reasoning;
        if (reasoning) handlers.onReasoning(reasoning);
        const token = event.choices?.[0]?.delta?.content;
        if (token) handlers.onToken(token);
        if (event.usage && event.timings) {
          handlers.onMetrics({
            promptTokens:
              event.usage.prompt_tokens ?? event.timings.prompt_n ?? 0,
            promptMs: event.timings.prompt_ms ?? 0,
            promptTokensPerSecond: event.timings.prompt_per_second ?? 0,
            generatedTokens:
              event.usage.completion_tokens ?? event.timings.predicted_n ?? 0,
            generationMs: event.timings.predicted_ms ?? 0,
            generationTokensPerSecond: event.timings.predicted_per_second ?? 0,
            totalTokens: event.usage.total_tokens ?? 0,
          });
        }
      } catch {
        // Ignore malformed or provider-specific SSE events.
      }
    }
  }
}

export async function listMemories(): Promise<Memory[]> {
  const response = await fetch("/api/memories");
  const body = await readJson<{
    memories?: Memory[];
    error?: { message?: string };
  }>(response, "memory list");
  if (!response.ok) throw new Error(body.error?.message ?? "Could not load memories");
  return body.memories ?? [];
}

export async function createMemory(input: {
  content: string;
  kind: MemoryKind;
  source_type: string;
  source_id?: string;
  conversation_id?: string;
}): Promise<Memory> {
  return memoryMutation("/api/memories", "POST", input);
}

export async function supersedeMemory(
  memoryId: string,
  input: { content: string; kind: MemoryKind },
): Promise<Memory> {
  return memoryMutation(
    `/api/memories/${encodeURIComponent(memoryId)}/supersede`,
    "POST",
    { ...input, source_type: "manual" },
  );
}

export async function deleteMemory(memoryId: string): Promise<void> {
  const response = await fetch(`/api/memories/${encodeURIComponent(memoryId)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const body = await readJson<ApiError>(response, "memory deletion").catch(
      (): ApiError => ({}),
    );
    throw new Error(body.error?.message ?? "Could not delete memory");
  }
}

async function memoryMutation(
  url: string,
  method: "POST",
  body: object,
): Promise<Memory> {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await readJson<Memory & ApiError>(response, "memory update");
  if (!response.ok) throw new Error(result.error?.message ?? "Memory update failed");
  return result;
}

async function readJson<T>(response: Response, operation: string): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    const detail = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 120);
    const staleServer =
      response.url.includes("/api/") &&
      (contentType.includes("text/html") || detail.startsWith("<!doctype"));
    if (staleServer) {
      throw new Error(
        "The Maui backend is out of date. Stop the running server and restart `npm.cmd run dev`.",
      );
    }
    throw new Error(
      `${operation} returned ${contentType || "an unknown content type"} instead of JSON.`,
    );
  }
  return (await response.json()) as T;
}
