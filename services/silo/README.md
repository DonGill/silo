# Silo

`Silo` is a small local semantic-search application for learning how vector
databases and AI retrieval work. It currently contains two examples:

1. A Markdown library that demonstrates document chunking and bulk ingestion.
2. A calendar that demonstrates record-level create, read, update, and delete.

The first model download requires an internet connection. After that, both the
database and embedding model run locally. No API key is required.

## CLI Quick Start

Python 3.11 or newer is required.

Open PowerShell and move into the service directory:

```powershell
cd D:\local_git_folder\silo\services\silo
```

Install Silo:

```powershell
python -m pip install -e ".[dev]"
```

Index the included sample notes:

```powershell
python -m silo ingest example-notes
```

Search the indexed notes:

```powershell
python -m silo query "What video card is in the computer?"
python -m silo query "Which color do I like best?"
```

See how many chunks are currently indexed:

```powershell
python -m silo stats
```

Preview the chunks that Silo will embed:

```powershell
python -m silo chunks example-notes
python -m silo chunks "C:\path\to\your\notes\hardware.md"
```

This is useful when a search result is poor. Check whether the relevant fact
appears in a focused chunk with enough document and section context.

The query command prints the matching text, source file, heading, and vector
distance. A smaller distance means Chroma considers the chunk more similar to
the question.

To index personal notes, point `ingest` at any directory. It searches that
directory recursively for `*.md` files:

```powershell
python -m silo ingest "C:\path\to\your\notes"
python -m silo query "What video card do I have?"
```

Each ingest rebuilds the collection. This keeps changed and deleted files in
sync, so run `ingest` again whenever you edit your notes. The local database is
stored in `D:\local_git_folder\silo\.chroma`. That generated directory is
ignored by Git because it can always be recreated from the Markdown source.

### Optional Virtual Environment

To keep Silo's Python packages isolated from other projects, create and
activate a virtual environment before installing:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
```

## Calendar CRUD Example

Calendar events live in a separate `calendar_entries` collection. Unlike the
Markdown example, these commands never rebuild the collection. Each event has
a stable ID and each command changes only the requested record.

Create an event:

```powershell
python -m silo.calendar_cli create `
  --id dentist-2026-06 `
  --title "Dentist appointment" `
  --start "2026-06-15T09:30:00-07:00" `
  --location "Main Street Dental" `
  --description "Routine cleaning"
```

The `--id` is optional. Silo generates a UUID when it is omitted.

Read one event or list all events:

```powershell
python -m silo.calendar_cli get dentist-2026-06
python -m silo.calendar_cli list
```

Update only the specified event. Its document is embedded again and Chroma
updates that record in the vector index:

```powershell
python -m silo.calendar_cli update dentist-2026-06 `
  --start "2026-06-15T10:00:00-07:00" `
  --description "Routine cleaning; bring insurance card"
```

Search by meaning rather than exact wording:

```powershell
python -m silo.calendar_cli search "When do I see someone about my teeth?"
```

Delete only that event:

```powershell
python -m silo.calendar_cli delete dentist-2026-06
```

The SQL-style mapping for this example is:

| SQL concept | Calendar example |
| --- | --- |
| Table | `calendar_entries` collection |
| Primary key | Event ID |
| Row | One calendar event |
| Text used for vector search | Title, start, location, and description |
| Columns used for exact access | Chroma metadata |
| `INSERT` | `create` |
| `SELECT` | `get` or `list` |
| `UPDATE` | `update` |
| `DELETE` | `delete` |
| Vector similarity query | `search` |

## Use Retrieved Facts with a Local AI

Vector search is the retrieval part of retrieval-augmented generation (RAG).
The returned chunks can be placed into a model prompt as context:

```text
Answer the question using only the context below.

Context:
<top Silo query results>

Question:
<the user's question>
```

Silo currently prints that context rather than calling a model. Keeping those
steps separate makes it easier to inspect retrieval quality before adding an
LLM.

## Useful Experiments

- Change a fact, re-ingest, and compare the result.
- Ask exact-keyword and paraphrased versions of the same question.
- Change chunk size in `silo/chunking.py`.
- Add metadata filters or separate collections for projects and preferences.
- Swap Chroma's default local embedding function for another model.

Run the focused chunking tests with:

```powershell
pytest
```
