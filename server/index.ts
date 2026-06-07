import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type ChatRequest = {
  model?: string;
  messages?: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
};

const app = express();
const port = Number(process.env.PORT ?? 3001);
const llamaBaseUrl = (process.env.LLAMA_BASE_URL ?? "http://127.0.0.1:8080/v1").replace(
  /\/$/,
  "",
);

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_request, response) => {
  try {
    const upstream = await fetch(`${llamaBaseUrl}/models`, {
      signal: AbortSignal.timeout(2_000),
    });
    response.status(upstream.ok ? 200 : 502).json({
      connected: upstream.ok,
      llamaBaseUrl,
    });
  } catch {
    response.status(503).json({ connected: false, llamaBaseUrl });
  }
});

app.get("/api/models", async (_request, response) => {
  try {
    const upstream = await fetch(`${llamaBaseUrl}/models`);
    const body = await upstream.text();
    response.status(upstream.status).type("application/json").send(body);
  } catch (error) {
    response.status(502).json({
      error: {
        message: `Could not reach llama.cpp at ${llamaBaseUrl}: ${errorMessage(error)}`,
      },
    });
  }
});

app.post("/api/chat", async (request, response) => {
  const body = request.body as ChatRequest;
  if (!body.model || !Array.isArray(body.messages) || body.messages.length === 0) {
    response.status(400).json({ error: { message: "model and messages are required" } });
    return;
  }

  const controller = new AbortController();
  response.on("close", () => {
    if (!response.writableEnded) controller.abort();
  });

  try {
    const upstream = await fetch(`${llamaBaseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: body.model,
        messages: body.messages,
        temperature: body.temperature ?? 0.7,
        ...(body.max_tokens ? { max_tokens: body.max_tokens } : {}),
        stream: true,
      }),
      signal: controller.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text();
      response.status(upstream.status).json({
        error: { message: detail || `llama.cpp returned ${upstream.status}` },
      });
      return;
    }

    response.status(200);
    response.setHeader("content-type", "text/event-stream; charset=utf-8");
    response.setHeader("cache-control", "no-cache, no-transform");
    response.setHeader("connection", "keep-alive");

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      response.write(value);
    }
    response.end();
  } catch (error) {
    if (controller.signal.aborted) return;
    if (!response.headersSent) {
      response.status(502).json({ error: { message: errorMessage(error) } });
    } else {
      response.end();
    }
  }
});

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const webDirectory = path.resolve(currentDirectory, "../web-dist");
app.use(express.static(webDirectory));
app.get("{*path}", (_request, response) => {
  response.sendFile(path.join(webDirectory, "index.html"));
});

app.listen(port, "127.0.0.1", () => {
  console.log(`Silo API listening at http://127.0.0.1:${port}`);
  console.log(`Using llama.cpp at ${llamaBaseUrl}`);
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
