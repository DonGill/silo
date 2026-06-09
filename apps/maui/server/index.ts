import express from "express";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addMemoryContext,
  normalizeSystemMessages,
  type ChatMessage,
  type RetrievedMemory,
} from "./chat-messages.js";

type ChatRequest = {
  model?: string;
  messages?: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
};

const app = express();
const port = Number(process.env.PORT ?? 3001);
const serveWeb = process.argv.includes("--serve-web");
const memoryPort = Number(process.env.SILO_MEMORY_PORT ?? 3002);
const memoryBaseUrl = `http://127.0.0.1:${memoryPort}`;
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(currentDirectory, "../../..");
const siloDirectory = path.join(repositoryRoot, "services", "silo");
const llamaBaseUrl = (process.env.LLAMA_BASE_URL ?? "http://127.0.0.1:8080/v1").replace(
  /\/$/,
  "",
);
const llamaServerUrl = llamaBaseUrl.replace(/\/v1$/, "");
const pythonCommand = process.env.SILO_PYTHON ?? "python";

const memoryProcess = spawn(pythonCommand, ["-m", "silo.memory_server"], {
  cwd: siloDirectory,
  env: {
    ...process.env,
    SILO_MEMORY_HOST: "127.0.0.1",
    SILO_MEMORY_PORT: String(memoryPort),
    SILO_DATABASE_DIR:
      process.env.SILO_DATABASE_DIR ?? path.join(repositoryRoot, ".chroma"),
  },
  stdio: ["ignore", "inherit", "inherit"],
});

memoryProcess.on("error", (error) => {
  console.error(`Could not start Silo memory service: ${error.message}`);
});

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_request, response) => {
  try {
    const [upstream, contextWindow] = await Promise.all([
      fetch(`${llamaBaseUrl}/models`, {
        signal: AbortSignal.timeout(2_000),
      }),
      getContextWindow(),
    ]);
    const memoryConnected = await memoryServiceIsReady();
    response.status(upstream.ok ? 200 : 502).json({
      connected: upstream.ok,
      memoryConnected,
      apiVersion: 2,
      llamaBaseUrl,
      ...(contextWindow ? { contextWindow } : {}),
    });
  } catch {
    const contextWindow = await getContextWindow();
    response.status(503).json({
      connected: false,
      memoryConnected: await memoryServiceIsReady(),
      apiVersion: 2,
      llamaBaseUrl,
      ...(contextWindow ? { contextWindow } : {}),
    });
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

app.get("/api/memories", async (request, response) => {
  await proxyMemoryRequest(request, response, "/memories");
});

app.get("/api/memories/search", async (request, response) => {
  const query = new URLSearchParams();
  if (typeof request.query.q === "string") query.set("q", request.query.q);
  if (typeof request.query.limit === "string") query.set("limit", request.query.limit);
  await proxyMemoryRequest(request, response, `/memories/search?${query}`);
});

app.post("/api/memories", async (request, response) => {
  await proxyMemoryRequest(request, response, "/memories");
});

app.post("/api/memories/:memoryId/supersede", async (request, response) => {
  await proxyMemoryRequest(
    request,
    response,
    `/memories/${encodeURIComponent(request.params.memoryId)}/supersede`,
  );
});

app.delete("/api/memories/:memoryId", async (request, response) => {
  await proxyMemoryRequest(
    request,
    response,
    `/memories/${encodeURIComponent(request.params.memoryId)}`,
  );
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
    const memories = await retrieveMemories(body.messages);
    const messages = normalizeSystemMessages(
      addMemoryContext(body.messages, memories),
    );
    const upstream = await fetch(`${llamaBaseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: body.model,
        messages,
        temperature: body.temperature ?? 0.7,
        ...(body.max_tokens ? { max_tokens: body.max_tokens } : {}),
        stream: true,
        stream_options: { include_usage: true },
        chat_template_kwargs: { enable_thinking: true },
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
    const contextWindow = await getContextWindow();
    if (contextWindow) {
      response.write(
        `data: ${JSON.stringify({ type: "runtime", contextWindow })}\n\n`,
      );
    }
    response.write(`data: ${JSON.stringify({ type: "memories", memories })}\n\n`);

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

app.all("/api/{*path}", (_request, response) => {
  response.status(404).json({ error: { message: "Unknown Maui API route" } });
});

if (serveWeb) {
  const webDirectory = path.resolve(currentDirectory, "../web-dist");
  app.use(express.static(webDirectory));
  app.get("{*path}", (_request, response) => {
    response.sendFile(path.join(webDirectory, "index.html"));
  });
} else {
  app.get("{*path}", (_request, response) => {
    response.status(404).json({
      error: {
        message: "Frontend is served by Vite at http://127.0.0.1:5173 in development.",
      },
    });
  });
}

await waitForMemoryService();

app.listen(port, "127.0.0.1", () => {
  console.log(`Maui API listening at http://127.0.0.1:${port}`);
  console.log(`Using llama.cpp at ${llamaBaseUrl}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    memoryProcess.kill();
    process.exit(0);
  });
}

async function proxyMemoryRequest(
  request: express.Request,
  response: express.Response,
  pathname: string,
): Promise<void> {
  try {
    const upstream = await fetch(`${memoryBaseUrl}${pathname}`, {
      method: request.method,
      headers:
        request.method === "GET" || request.method === "DELETE"
          ? undefined
          : { "content-type": "application/json" },
      body:
        request.method === "GET" || request.method === "DELETE"
          ? undefined
          : JSON.stringify(request.body),
    });
    const body = await upstream.text();
    response.status(upstream.status);
    if (body) response.type("application/json").send(body);
    else response.end();
  } catch (error) {
    response.status(503).json({
      error: {
        message: `Memory service unavailable: ${errorMessage(error)}`,
      },
    });
  }
}

async function retrieveMemories(messages: ChatMessage[]): Promise<RetrievedMemory[]> {
  const latestUserMessage = [...messages]
    .reverse()
    .find((message) => message.role === "user");
  if (!latestUserMessage?.content.trim()) return [];

  try {
    const query = new URLSearchParams({
      q: latestUserMessage.content,
      limit: "4",
    });
    const response = await fetch(`${memoryBaseUrl}/memories/search?${query}`);
    if (!response.ok) return [];
    const body = (await response.json()) as { results?: RetrievedMemory[] };
    return (body.results ?? []).filter((memory) => memory.distance <= 1.6);
  } catch {
    return [];
  }
}

async function waitForMemoryService(): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${memoryBaseUrl}/health`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
    } catch {
      // The Python process may still be importing Chroma.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.warn("Silo memory service did not become ready; memory APIs may be unavailable.");
}

async function memoryServiceIsReady(): Promise<boolean> {
  try {
    const response = await fetch(`${memoryBaseUrl}/health`, {
      signal: AbortSignal.timeout(1_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function getContextWindow(): Promise<number | undefined> {
  const [propsContext, slotsContext] = await Promise.all([
    getPropsContextWindow(),
    getSlotsContextWindow(),
  ]);
  return propsContext ?? slotsContext;
}

async function getPropsContextWindow(): Promise<number | undefined> {
  try {
    const response = await fetch(`${llamaServerUrl}/props`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as {
      default_generation_settings?: { n_ctx?: number };
    };
    return positiveNumber(body.default_generation_settings?.n_ctx);
  } catch {
    return undefined;
  }
}

async function getSlotsContextWindow(): Promise<number | undefined> {
  try {
    const response = await fetch(`${llamaServerUrl}/slots`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as Array<{ n_ctx?: number }>;
    return positiveNumber(body.find((slot) => slot.n_ctx)?.n_ctx);
  } catch {
    return undefined;
  }
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}
