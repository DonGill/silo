from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

MemoryKind = Literal["fact", "preference", "event", "relationship", "instruction"]
MemoryStatus = Literal["active", "superseded"]

COLLECTION_NAME = "memory_ledger"


@dataclass(frozen=True)
class Memory:
    memory_id: str
    content: str
    kind: MemoryKind
    status: MemoryStatus
    source_type: str
    source_id: str
    conversation_id: str = ""
    created_at: str = ""
    supersedes_id: str = ""
    superseded_by_id: str = ""

    @property
    def document(self) -> str:
        return f"{self.kind.capitalize()} about the user: {self.content}"

    @property
    def metadata(self) -> dict[str, str]:
        return {
            "memory_id": self.memory_id,
            "content": self.content,
            "kind": self.kind,
            "status": self.status,
            "source_type": self.source_type,
            "source_id": self.source_id,
            "conversation_id": self.conversation_id,
            "created_at": self.created_at,
            "supersedes_id": self.supersedes_id,
            "superseded_by_id": self.superseded_by_id,
        }


@dataclass(frozen=True)
class MemorySearchResult:
    memory: Memory
    distance: float


def create_memory(
    database_dir: Path,
    content: str,
    *,
    kind: MemoryKind = "fact",
    source_type: str = "manual",
    source_id: str = "",
    conversation_id: str = "",
    memory_id: str | None = None,
    supersedes_id: str = "",
) -> Memory:
    _validate_kind(kind)
    memory = Memory(
        memory_id=(memory_id or str(uuid4())).strip(),
        content=_required(content, "content"),
        kind=kind,
        status="active",
        source_type=_required(source_type, "source type"),
        source_id=source_id.strip(),
        conversation_id=conversation_id.strip(),
        created_at=datetime.now(UTC).isoformat(),
        supersedes_id=supersedes_id.strip(),
    )
    collection = _collection(database_dir)
    if _record_exists(collection, memory.memory_id):
        raise ValueError(f"Memory {memory.memory_id!r} already exists")

    previous: Memory | None = None
    if memory.supersedes_id:
        previous = get_memory(database_dir, memory.supersedes_id)
        if previous.status != "active":
            raise ValueError(f"Memory {previous.memory_id!r} is not active")

    collection.add(
        ids=[memory.memory_id],
        documents=[memory.document],
        metadatas=[memory.metadata],
    )

    if previous is not None:
        superseded = replace(
            previous,
            status="superseded",
            superseded_by_id=memory.memory_id,
        )
        try:
            collection.update(
                ids=[previous.memory_id],
                documents=[superseded.document],
                metadatas=[superseded.metadata],
            )
        except Exception:
            collection.delete(ids=[memory.memory_id])
            raise

    return memory


def get_memory(database_dir: Path, memory_id: str) -> Memory:
    result = _collection(database_dir).get(ids=[memory_id], include=["metadatas"])
    if not result["ids"]:
        raise ValueError(f"Memory {memory_id!r} was not found")
    return _memory_from_metadata(result["metadatas"][0])


def list_memories(
    database_dir: Path,
    *,
    include_superseded: bool = False,
) -> list[Memory]:
    collection = _collection(database_dir)
    where = None if include_superseded else {"status": "active"}
    result = collection.get(where=where, include=["metadatas"])
    memories = [_memory_from_metadata(metadata) for metadata in result["metadatas"]]
    return sorted(memories, key=lambda memory: memory.created_at, reverse=True)


def search_memories(
    database_dir: Path,
    query: str,
    *,
    limit: int = 5,
) -> list[MemorySearchResult]:
    if limit < 1:
        raise ValueError("limit must be at least 1")
    collection = _collection(database_dir)
    active_count = len(collection.get(where={"status": "active"}, include=[])["ids"])
    if active_count == 0:
        return []

    result = collection.query(
        query_texts=[_required(query, "query")],
        n_results=min(limit, active_count),
        where={"status": "active"},
        include=["metadatas", "distances"],
    )
    metadatas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]
    return [
        MemorySearchResult(
            memory=_memory_from_metadata(metadata),
            distance=float(distance),
        )
        for metadata, distance in zip(metadatas, distances)
        if metadata is not None and distance is not None
    ]


def delete_memory(database_dir: Path, memory_id: str) -> None:
    collection = _collection(database_dir)
    memory = get_memory(database_dir, memory_id)
    collection.delete(ids=[memory_id])

    if memory.supersedes_id and _record_exists(collection, memory.supersedes_id):
        previous = get_memory(database_dir, memory.supersedes_id)
        restored = replace(previous, status="active", superseded_by_id="")
        collection.update(
            ids=[restored.memory_id],
            documents=[restored.document],
            metadatas=[restored.metadata],
        )


def _collection(database_dir: Path):
    import chromadb

    client = chromadb.PersistentClient(path=str(database_dir.resolve()))
    return client.get_or_create_collection(
        name=COLLECTION_NAME,
        metadata={"description": "Inspectable personal memory ledger for Silo"},
    )


def _record_exists(collection: Any, memory_id: str) -> bool:
    return bool(collection.get(ids=[memory_id], include=[])["ids"])


def _memory_from_metadata(metadata: dict[str, Any]) -> Memory:
    return Memory(
        memory_id=str(metadata["memory_id"]),
        content=str(metadata["content"]),
        kind=str(metadata["kind"]),  # type: ignore[arg-type]
        status=str(metadata["status"]),  # type: ignore[arg-type]
        source_type=str(metadata["source_type"]),
        source_id=str(metadata.get("source_id", "")),
        conversation_id=str(metadata.get("conversation_id", "")),
        created_at=str(metadata["created_at"]),
        supersedes_id=str(metadata.get("supersedes_id", "")),
        superseded_by_id=str(metadata.get("superseded_by_id", "")),
    )


def _required(value: str, field: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field} cannot be empty")
    return cleaned


def _validate_kind(kind: str) -> None:
    if kind not in {"fact", "preference", "event", "relationship", "instruction"}:
        raise ValueError(f"Unsupported memory kind {kind!r}")
