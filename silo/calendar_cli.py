from __future__ import annotations

import argparse
import sys
from pathlib import Path

from silo.calendar import (
    CalendarEvent,
    create_event,
    delete_event,
    get_event,
    list_events,
    search_events,
    update_event,
)

DEFAULT_DATABASE = Path(".chroma")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="silo-calendar",
        description="Manage calendar events in a persistent Chroma collection.",
    )
    parser.add_argument(
        "--database",
        type=Path,
        default=DEFAULT_DATABASE,
        help="Chroma persistence directory (default: .chroma)",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    create_parser = commands.add_parser("create", help="Create one event.")
    create_parser.add_argument("--id", dest="event_id")
    create_parser.add_argument("--title", required=True)
    create_parser.add_argument("--start", required=True)
    create_parser.add_argument("--description", default="")
    create_parser.add_argument("--location", default="")

    get_parser = commands.add_parser("get", help="Get one event by ID.")
    get_parser.add_argument("event_id")

    update_parser = commands.add_parser("update", help="Update one event by ID.")
    update_parser.add_argument("event_id")
    update_parser.add_argument("--title")
    update_parser.add_argument("--start")
    update_parser.add_argument("--description")
    update_parser.add_argument("--location")

    delete_parser = commands.add_parser("delete", help="Delete one event by ID.")
    delete_parser.add_argument("event_id")

    commands.add_parser("list", help="List events in chronological order.")

    search_parser = commands.add_parser("search", help="Search events semantically.")
    search_parser.add_argument("query")
    search_parser.add_argument("--limit", type=int, default=5)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "create":
            event = create_event(
                args.database,
                title=args.title,
                starts_at=args.start,
                description=args.description,
                location=args.location,
                event_id=args.event_id,
            )
            print("Created:")
            _print_event(event)
            return 0

        if args.command == "get":
            _print_event(get_event(args.database, args.event_id))
            return 0

        if args.command == "update":
            changes = [args.title, args.start, args.description, args.location]
            if all(value is None for value in changes):
                raise ValueError("provide at least one field to update")
            event = update_event(
                args.database,
                args.event_id,
                title=args.title,
                starts_at=args.start,
                description=args.description,
                location=args.location,
            )
            print("Updated:")
            _print_event(event)
            return 0

        if args.command == "delete":
            delete_event(args.database, args.event_id)
            print(f"Deleted event {args.event_id}.")
            return 0

        if args.command == "list":
            events = list_events(args.database)
            if not events:
                print("No calendar events.")
            for event in events:
                _print_event(event)
                print()
            return 0

        if args.limit < 1:
            raise ValueError("--limit must be at least 1")
        results = search_events(args.database, args.query, args.limit)
        if not results:
            print("No calendar events.")
        for result in results:
            print(f"Distance: {result.distance:.4f}")
            _print_event(result.event)
            print()
        return 0
    except Exception as error:
        print(f"error: {error}", file=sys.stderr)
        return 1


def _print_event(event: CalendarEvent) -> None:
    print(f"ID:          {event.event_id}")
    print(f"Title:       {event.title}")
    print(f"Starts:      {event.starts_at}")
    print(f"Location:    {event.location or '-'}")
    print(f"Description: {event.description or '-'}")


if __name__ == "__main__":
    raise SystemExit(main())
