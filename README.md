# Silo Monorepo

This repository contains two local-first components:

- **Maui** (`apps/maui`) is the AI harness and user-facing application.
- **Silo** (`services/silo`) is the relational knowledge, ingestion, and
  semantic retrieval service.

Maui owns model interaction, conversations, prompt assembly, agents, and
tools. Silo owns project records, artifact indexing, retrieval, and
provenance. See `docs/architecture.md` for the boundary.

## Setup

Install the TypeScript workspace:

```powershell
npm.cmd install
```

Install the Python service:

```powershell
python -m pip install -e "services/silo[dev]"
```

Start Maui and its local Silo child service:

```powershell
npm.cmd run dev
```

Run checks:

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:silo
```
