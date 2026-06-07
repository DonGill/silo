from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from silo.chunking import chunk_markdown

COLLECTION_NAME = "silo_notes"


@dataclass(frozen=True)
class SearchResult:
    text: str
    source: str
    heading: str
    distance: float


def ingest_markdown(
    source_dir: Path,
    database_dir: Path,
    collection_name: str = COLLECTION_NAME,
) -> tuple[int, int]:
    source_dir = source_dir.resolve()
    markdown_files = sorted(source_dir.rglob("*.md"))
    if not markdown_files:
        raise ValueError(f"No Markdown files found under {source_dir}")

    client = _client(database_dir)
    collection_names = {collection.name for collection in client.list_collections()}
    if collection_name in collection_names:
        client.delete_collection(collection_name)

    collection = client.create_collection(
        name=collection_name,
        metadata={"description": "Markdown notes indexed by Silo"},
    )

    ids: list[str] = []
    documents: list[str] = []
    metadatas: list[dict[str, Any]] = []

    for path in markdown_files:
        relative_path = path.relative_to(source_dir).as_posix()
        for chunk in chunk_markdown(path):
            ids.append(_chunk_id(relative_path, chunk.chunk_index, chunk.text))
            documents.append(chunk.text)
            metadatas.append(
                {
                    "source": relative_path,
                    "heading": chunk.heading,
                    "chunk_index": chunk.chunk_index,
                }
            )

    if documents:
        collection.add(ids=ids, documents=documents, metadatas=metadatas)

    return len(markdown_files), len(documents)


def search(
    query: str,
    database_dir: Path,
    limit: int = 5,
    collection_name: str = COLLECTION_NAME,
) -> list[SearchResult]:
    collection = _client(database_dir).get_collection(collection_name)
    count = collection.count()
    if count == 0:
        return []

    raw = collection.query(
        query_texts=[query],
        n_results=min(limit, count),
        include=["documents", "metadatas", "distances"],
    )

    documents = (raw.get("documents") or [[]])[0]
    metadatas = (raw.get("metadatas") or [[]])[0]
    distances = (raw.get("distances") or [[]])[0]

    return [
        SearchResult(
            text=document,
            source=str(metadata.get("source", "")),
            heading=str(metadata.get("heading", "")),
            distance=float(distance),
        )
        for document, metadata, distance in zip(documents, metadatas, distances)
        if document is not None and metadata is not None and distance is not None
    ]


def collection_count(
    database_dir: Path,
    collection_name: str = COLLECTION_NAME,
) -> int:
    return _client(database_dir).get_collection(collection_name).count()


def _client(database_dir: Path):
    import chromadb

    return chromadb.PersistentClient(path=str(database_dir.resolve()))


def _chunk_id(source: str, index: int, text: str) -> str:
    value = f"{source}\0{index}\0{text}".encode()
    return hashlib.sha256(value).hexdigest()
