import type { Message, Settings } from "./types";

type ModelList = {
  data?: Array<{ id: string }>;
};

export async function listModels(): Promise<string[]> {
  const response = await fetch("/api/models");
  const body = (await response.json()) as ModelList & {
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(body.error?.message ?? "Could not load models");
  }
  return (body.data ?? []).map((model) => model.id);
}

export async function streamChat(
  messages: Message[],
  settings: Settings,
  onToken: (token: string) => void,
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
    const body = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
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
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const token = event.choices?.[0]?.delta?.content;
        if (token) onToken(token);
      } catch {
        // Ignore malformed or provider-specific SSE events.
      }
    }
  }
}
