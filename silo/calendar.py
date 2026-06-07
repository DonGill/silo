from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

COLLECTION_NAME = "calendar_entries"


@dataclass(frozen=True)
class CalendarEvent:
    event_id: str
    title: str
    starts_at: str
    description: str = ""
    location: str = ""

    @property
    def document(self) -> str:
        lines = [
            f"Calendar event: {self.title}",
            f"Starts at: {self.starts_at}",
        ]
        if self.location:
            lines.append(f"Location: {self.location}")
        if self.description:
            lines.append(f"Details: {self.description}")
        return "\n".join(lines)

    @property
    def metadata(self) -> dict[str, str | float]:
        metadata: dict[str, str | float] = {
            "event_id": self.event_id,
            "title": self.title,
            "starts_at": self.starts_at,
            "starts_at_epoch": datetime.fromisoformat(self.starts_at).timestamp(),
        }
        if self.description:
            metadata["description"] = self.description
        if self.location:
            metadata["location"] = self.location
        return metadata


@dataclass(frozen=True)
class CalendarSearchResult:
    event: CalendarEvent
    distance: float


def create_event(
    database_dir: Path,
    title: str,
    starts_at: str,
    description: str = "",
    location: str = "",
    event_id: str | None = None,
) -> CalendarEvent:
    event = CalendarEvent(
        event_id=(event_id or str(uuid4())).strip(),
        title=_required(title, "title"),
        starts_at=normalize_datetime(starts_at),
        description=description.strip(),
        location=location.strip(),
    )
    collection = _collection(database_dir)
    if _record_exists(collection, event.event_id):
        raise ValueError(f"Event {event.event_id!r} already exists")

    collection.add(
        ids=[event.event_id],
        documents=[event.document],
        metadatas=[event.metadata],
    )
    return event


def get_event(database_dir: Path, event_id: str) -> CalendarEvent:
    collection = _collection(database_dir)
    result = collection.get(ids=[event_id], include=["metadatas"])
    if not result["ids"]:
        raise ValueError(f"Event {event_id!r} was not found")
    return _event_from_metadata(result["metadatas"][0])


def update_event(
    database_dir: Path,
    event_id: str,
    *,
    title: str | None = None,
    starts_at: str | None = None,
    description: str | None = None,
    location: str | None = None,
) -> CalendarEvent:
    current = get_event(database_dir, event_id)
    updated = replace(
        current,
        title=_required(title, "title") if title is not None else current.title,
        starts_at=(
            normalize_datetime(starts_at)
            if starts_at is not None
            else current.starts_at
        ),
        description=(
            description.strip() if description is not None else current.description
        ),
        location=location.strip() if location is not None else current.location,
    )
    _collection(database_dir).update(
        ids=[event_id],
        documents=[updated.document],
        metadatas=[updated.metadata],
    )
    return updated


def delete_event(database_dir: Path, event_id: str) -> None:
    collection = _collection(database_dir)
    if not _record_exists(collection, event_id):
        raise ValueError(f"Event {event_id!r} was not found")
    collection.delete(ids=[event_id])


def list_events(database_dir: Path) -> list[CalendarEvent]:
    result = _collection(database_dir).get(include=["metadatas"])
    events = [_event_from_metadata(metadata) for metadata in result["metadatas"]]
    return sorted(events, key=lambda event: (event.starts_at, event.event_id))


def search_events(
    database_dir: Path,
    query: str,
    limit: int = 5,
) -> list[CalendarSearchResult]:
    collection = _collection(database_dir)
    count = collection.count()
    if count == 0:
        return []

    result = collection.query(
        query_texts=[query],
        n_results=min(limit, count),
        include=["metadatas", "distances"],
    )
    metadatas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]
    return [
        CalendarSearchResult(
            event=_event_from_metadata(metadata),
            distance=float(distance),
        )
        for metadata, distance in zip(metadatas, distances)
        if metadata is not None and distance is not None
    ]


def normalize_datetime(value: str) -> str:
    candidate = _required(value, "start time").replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(candidate)
    except ValueError as error:
        raise ValueError(
            "start time must be ISO 8601, such as 2026-06-15T09:30:00-07:00"
        ) from error
    return parsed.isoformat()


def _collection(database_dir: Path):
    import chromadb

    client = chromadb.PersistentClient(path=str(database_dir.resolve()))
    return client.get_or_create_collection(
        name=COLLECTION_NAME,
        metadata={"description": "Calendar events managed by Silo Calendar"},
    )


def _record_exists(collection: Any, event_id: str) -> bool:
    return bool(collection.get(ids=[event_id], include=[])["ids"])


def _event_from_metadata(metadata: dict[str, Any]) -> CalendarEvent:
    return CalendarEvent(
        event_id=str(metadata["event_id"]),
        title=str(metadata["title"]),
        starts_at=str(metadata["starts_at"]),
        description=str(metadata.get("description", "")),
        location=str(metadata.get("location", "")),
    )


def _required(value: str, field: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field} cannot be empty")
    return cleaned
