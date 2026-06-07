import express from "express";
import { spawn } from "node:child_process";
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
const memoryPort = Number(process.env.SILO_MEMORY_PORT ?? 3002);
const memoryBaseUrl = `http://127.0.0.1:${memoryPort}`;
const llamaBaseUrl = (process.env.LLAMA_BASE_URL ?? "http://127.0.0.1:8080/v1").replace(
  /\/$/,
  "",
);
const pythonCommand = process.env.SILO_PYTHON ?? "python";

const memoryProcess = spawn(pythonCommand, ["-m", "silo.memory_server"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    SILO_MEMORY_HOST: "127.0.0.1",
    SILO_MEMORY_PORT: String(memoryPort),
    SILO_DATABASE_DIR: process.env.SILO_DATABASE_DIR ?? ".chroma",
  },
  stdio: ["ignore", "inherit", "inherit"],
});

memoryProcess.on("error", (error) => {
  console.error(`Could not start Silo memory service: ${error.message}`);
});

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_request, response) => {
  try {
    const upstream = await fetch(`${llamaBaseUrl}/models`, {
      signal: AbortSignal.timeout(2_000),
    });
    const memoryConnected = await memoryServiceIsReady();
    response.status(upstream.ok ? 200 : 502).json({
      connected: upstream.ok,
      memoryConnected,
      apiVersion: 2,
      llamaBaseUrl,
    });
  } catch {
    response.status(503).json({
      connected: false,
      memoryConnected: await memoryServiceIsReady(),
      apiVersion: 2,
      llamaBaseUrl,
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
    const messages = addMemoryContext(body.messages, memories);
    const upstream = await fetch(`${llamaBaseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: body.model,
        messages,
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
  response.status(404).json({ error: { message: "Unknown Silo API route" } });
});

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const webDirectory = path.resolve(currentDirectory, "../web-dist");
app.use(express.static(webDirectory));
app.get("{*path}", (_request, response) => {
  response.sendFile(path.join(webDirectory, "index.html"));
});

await waitForMemoryService();

app.listen(port, "127.0.0.1", () => {
  console.log(`Silo API listening at http://127.0.0.1:${port}`);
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

type RetrievedMemory = {
  memory_id: string;
  content: string;
  kind: string;
  source_type: string;
  source_id: string;
  conversation_id: string;
  created_at: string;
  distance: number;
};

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

function addMemoryContext(
  messages: ChatMessage[],
  memories: RetrievedMemory[],
): ChatMessage[] {
  if (memories.length === 0) return messages;
  const context = memories
    .map(
      (memory, index) =>
        `[Memory ${index + 1}; id=${memory.memory_id}; kind=${memory.kind}]\n${memory.content}`,
    )
    .join("\n\n");
  const instruction: ChatMessage = {
    role: "system",
    content:
      "The following are user-controlled memories retrieved from the local Silo ledger. " +
      "Use them only when relevant. Prefer newer explicit user statements if they conflict. " +
      `Do not claim a memory is current when the conversation contradicts it.\n\n${context}`,
  };

  const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
  if (lastUserIndex < 0) return [...messages, instruction];
  return [
    ...messages.slice(0, lastUserIndex),
    instruction,
    ...messages.slice(lastUserIndex),
  ];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
