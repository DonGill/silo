from pathlib import Path

import pytest

from silo.memory import (
    create_memory,
    delete_memory,
    get_memory,
    list_memories,
    search_memories,
)


def test_memory_lifecycle_and_provenance(tmp_path: Path) -> None:
    database = tmp_path / "chroma"
    memory = create_memory(
        database,
        "I prefer TypeScript for application development.",
        kind="preference",
        source_type="chat",
        source_id="message-1",
        conversation_id="conversation-1",
        memory_id="typescript",
    )

    assert get_memory(database, memory.memory_id) == memory
    assert list_memories(database) == [memory]
    assert memory.source_id == "message-1"
    assert memory.conversation_id == "conversation-1"

    delete_memory(database, memory.memory_id)

    assert list_memories(database) == []
    with pytest.raises(ValueError, match="not found"):
        get_memory(database, memory.memory_id)


def test_correction_supersedes_previous_memory(tmp_path: Path) -> None:
    database = tmp_path / "chroma"
    previous = create_memory(
        database,
        "I prefer aisle seats.",
        kind="preference",
        memory_id="seat-old",
    )
    corrected = create_memory(
        database,
        "I prefer window seats.",
        kind="preference",
        memory_id="seat-new",
        supersedes_id=previous.memory_id,
    )

    assert list_memories(database) == [corrected]
    old_record = get_memory(database, previous.memory_id)
    assert old_record.status == "superseded"
    assert old_record.superseded_by_id == corrected.memory_id

    delete_memory(database, corrected.memory_id)

    restored = get_memory(database, previous.memory_id)
    assert restored.status == "active"
    assert restored.superseded_by_id == ""


def test_search_only_returns_active_memories(tmp_path: Path) -> None:
    database = tmp_path / "chroma"
    old = create_memory(
        database,
        "I prefer aisle seats on airplanes.",
        kind="preference",
        memory_id="old-seat",
    )
    current = create_memory(
        database,
        "I prefer window seats on airplanes.",
        kind="preference",
        memory_id="new-seat",
        supersedes_id=old.memory_id,
    )
    create_memory(
        database,
        "My favorite programming language is TypeScript.",
        kind="preference",
        memory_id="language",
    )

    results = search_memories(database, "Where should I sit on a flight?")

    assert results[0].memory == current
    assert all(result.memory.memory_id != old.memory_id for result in results)


def test_memory_validation(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="content"):
        create_memory(tmp_path / "chroma", "   ")

    with pytest.raises(ValueError, match="Unsupported"):
        create_memory(tmp_path / "chroma", "A memory", kind="mystery")  # type: ignore[arg-type]
