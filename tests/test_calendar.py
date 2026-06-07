from pathlib import Path

import pytest

from silo.calendar import (
    create_event,
    delete_event,
    get_event,
    list_events,
    normalize_datetime,
    search_events,
    update_event,
)


def test_calendar_crud_changes_only_selected_record(tmp_path: Path) -> None:
    database = tmp_path / "chroma"
    dentist = create_event(
        database,
        event_id="dentist",
        title="Dentist appointment",
        starts_at="2026-06-15T09:30:00-07:00",
        location="Main Street Dental",
    )
    lunch = create_event(
        database,
        event_id="lunch",
        title="Lunch with Maya",
        starts_at="2026-06-14T12:00:00-07:00",
    )

    updated = update_event(
        database,
        dentist.event_id,
        starts_at="2026-06-15T10:00:00-07:00",
        description="Bring insurance card",
    )

    assert updated.starts_at == "2026-06-15T10:00:00-07:00"
    assert get_event(database, lunch.event_id) == lunch
    assert [event.event_id for event in list_events(database)] == ["lunch", "dentist"]

    delete_event(database, dentist.event_id)

    assert [event.event_id for event in list_events(database)] == ["lunch"]
    with pytest.raises(ValueError, match="not found"):
        get_event(database, dentist.event_id)


def test_duplicate_id_is_rejected(tmp_path: Path) -> None:
    database = tmp_path / "chroma"
    create_event(
        database,
        event_id="planning",
        title="Planning",
        starts_at="2026-07-01T08:00:00",
    )

    with pytest.raises(ValueError, match="already exists"):
        create_event(
            database,
            event_id="planning",
            title="Other planning",
            starts_at="2026-07-02T08:00:00",
        )


def test_search_finds_semantically_related_event(tmp_path: Path) -> None:
    database = tmp_path / "chroma"
    create_event(
        database,
        event_id="dentist",
        title="Dental cleaning",
        starts_at="2026-06-15T09:30:00",
        description="Routine teeth checkup",
    )
    create_event(
        database,
        event_id="release",
        title="Deploy application",
        starts_at="2026-06-16T14:00:00",
        description="Publish the new software version",
    )

    results = search_events(database, "When do I see someone about my teeth?")

    assert results[0].event.event_id == "dentist"


def test_datetime_validation() -> None:
    assert normalize_datetime("2026-06-15T09:30:00Z") == (
        "2026-06-15T09:30:00+00:00"
    )
    with pytest.raises(ValueError, match="ISO 8601"):
        normalize_datetime("next Tuesday morning")
