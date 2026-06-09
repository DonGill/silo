# Maui and Silo Architecture

## Product Shape

The repository is one local product composed of two bounded components.
Keeping them in one monorepo allows coordinated development without merging
their responsibilities.

```text
User
  |
  v
Maui UI and API
  |-- llama.cpp
  |-- agent and media tools
  `-- Silo API
        |-- relational database
        |-- ingestion queue
        `-- vector index
```

## Maui

Maui owns:

- General, project, and agent chat.
- Conversation persistence and model settings.
- llama.cpp model discovery, requests, and streaming.
- Prompt assembly, retrieval selection, and token budgeting.
- Agent tool definitions, permission checks, execution, and audit display.
- User-facing tools such as transcription and image generation.

Maui may request project facts and search results from Silo. It must not read
or write Silo's database or vector collections directly.

## Silo

Silo owns:

- Stable project, artifact, todo, and ingestion-job identities.
- Relational CRUD and project metadata queries.
- Artifact extraction, chunking, encoding, and indexing.
- Add, update, and delete synchronization for indexed artifacts.
- Project-scoped semantic search with source provenance.

Silo must not invoke llama.cpp, construct prompts, run agent loops, or decide
which retrieved context belongs in a model request.

## Sources of Truth

- Files in a project working directory are authoritative artifact content.
- SQLite will be authoritative for structured records and lifecycle state.
- The vector database is a rebuildable index referencing relational IDs.
- Chat JSONL files may be import/export artifacts, but are not the live
  relational database.

The current Chroma-backed memory and calendar code is transitional. New
structured domains should be introduced in SQLite rather than Chroma
metadata.

## Runtime Boundary

During local development Maui starts Silo as a loopback-only child process.
Communication crosses an HTTP API even though both components ship together.
The API will be versioned under `/v1` as project and artifact capabilities are
introduced.

Maui currently launches the existing memory API unchanged. This preserves the
working chat while the broader Silo API is built incrementally.

## Repository Layout

```text
apps/
  maui/
    src/              React UI
    server/           Maui API and llama.cpp orchestration
    tests/
services/
  silo/
    silo/             Python package
    tests/
    example-notes/
docs/
  architecture.md
```

## Next Milestones

1. Add a SQLite-backed Silo repository with projects and artifacts.
2. Add versioned Silo project and search endpoints.
3. Move Maui conversations from browser storage to durable persistence.
4. Add project chat using explicit project-scoped retrieval.
5. Add a sandboxed Maui file-tool layer for agent chat.
