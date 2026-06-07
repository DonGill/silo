# Silo Chat

Silo Chat is a local-first TypeScript interface for a llama.cpp server. The
browser talks to a small Node API, and that API forwards OpenAI-compatible
requests to llama.cpp. This keeps the model endpoint out of the UI and leaves a
server-side boundary for memories, reminders, tools, and durable storage.

## Run

Start llama.cpp's server on its usual port:

```powershell
llama-server.exe -m C:\models\your-model.gguf --port 8080
```

Install dependencies and start both the API and Vite:

```powershell
npm.cmd install
npm.cmd run dev
```

Open `http://127.0.0.1:5173`.

Set `LLAMA_BASE_URL` if llama.cpp is somewhere other than
`http://127.0.0.1:8080/v1`.

## Current Boundary

- Conversation history and settings are stored in browser local storage.
- The Node server owns model access and streaming.
- The existing Python/Chroma code remains independent and can become a memory
  retrieval service.
- Reminders should be persisted as structured records with a scheduler, not
  inferred from chat history.
