# Maui

Maui is a local-first TypeScript interface for a llama.cpp server. The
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

Run the command from the repository root, then open
`http://127.0.0.1:5173`.

Restart `npm.cmd run dev` after pulling or building changes to the Node server.
The browser UI can update from disk while an older Node process is still
running, but new API routes do not exist until that process is restarted.

Set `LLAMA_BASE_URL` if llama.cpp is somewhere other than
`http://127.0.0.1:8080/v1`.

## Current Boundary

- Conversation history and settings are stored in browser local storage.
- The Node server owns model access and streaming.
- Explicit memories live in the `memory_ledger` Chroma collection.
- The Node server starts a loopback-only Python memory service on port `3002`.
- Memory corrections supersede earlier records rather than silently rewriting
  them. Deletion removes the selected record and its vector.
- Reminders should be persisted as structured records with a scheduler, not
  inferred from chat history.
