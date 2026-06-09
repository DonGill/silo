from __future__ import annotations

import argparse
import sys
from pathlib import Path

from silo.chunking import chunk_markdown
from silo.store import COLLECTION_NAME, collection_count, ingest_markdown, search

DEFAULT_DATABASE = Path(".chroma")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="silo",
        description="Embed Markdown notes and search them with local semantic retrieval.",
    )
    parser.add_argument(
        "--database",
        type=Path,
        default=DEFAULT_DATABASE,
        help="Chroma persistence directory (default: .chroma)",
    )
    parser.add_argument(
        "--collection",
        default=COLLECTION_NAME,
        help=f"Chroma collection name (default: {COLLECTION_NAME})",
    )

    commands = parser.add_subparsers(dest="command", required=True)

    ingest_parser = commands.add_parser(
        "ingest",
        help="Rebuild the collection from Markdown files.",
    )
    ingest_parser.add_argument("directory", type=Path)

    query_parser = commands.add_parser("query", help="Search indexed notes.")
    query_parser.add_argument("question")
    query_parser.add_argument("--limit", type=int, default=5)

    chunks_parser = commands.add_parser(
        "chunks",
        help="Preview how Markdown files will be split before ingestion.",
    )
    chunks_parser.add_argument("path", type=Path)

    commands.add_parser("stats", help="Show the number of indexed chunks.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    try:
        if args.command == "ingest":
            files, chunks = ingest_markdown(
                args.directory, args.database, args.collection
            )
            print(f"Indexed {chunks} chunks from {files} Markdown files.")
            return 0

        if args.command == "query":
            if args.limit < 1:
                raise ValueError("--limit must be at least 1")
            results = search(
                args.question, args.database, args.limit, args.collection
            )
            if not results:
                print("No results found.")
                return 0
            for number, result in enumerate(results, start=1):
                location = result.source
                if result.heading:
                    location += f" > {result.heading}"
                print(f"\n{number}. {location} (distance: {result.distance:.4f})")
                print(result.text)
            return 0

        if args.command == "chunks":
            paths = (
                sorted(args.path.rglob("*.md"))
                if args.path.is_dir()
                else [args.path]
            )
            if not paths:
                raise ValueError(f"No Markdown files found under {args.path}")
            for path in paths:
                print(f"\n=== {path} ===")
                chunks = chunk_markdown(path)
                for chunk in chunks:
                    print(f"\n--- chunk {chunk.chunk_index} [{chunk.heading or 'document'}] ---")
                    print(chunk.text)
            return 0

        count = collection_count(args.database, args.collection)
        print(f"{count} chunks in collection {args.collection!r}.")
        return 0
    except Exception as error:
        print(f"error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
