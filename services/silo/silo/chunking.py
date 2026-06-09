from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
LIST_ITEM_RE = re.compile(r"^\s*(?:[-+*]|\d+[.)])\s+")


@dataclass(frozen=True)
class Chunk:
    text: str
    heading: str
    chunk_index: int


def chunk_markdown(
    path: Path,
    max_chars: int = 1_000,
    overlap_chars: int = 150,
) -> list[Chunk]:
    """Split Markdown along document, heading, and block boundaries."""
    if max_chars < 100:
        raise ValueError("max_chars must be at least 100")
    if overlap_chars < 0 or overlap_chars >= max_chars:
        raise ValueError("overlap_chars must be between 0 and max_chars")

    text = path.read_text(encoding="utf-8-sig")
    sections = _markdown_sections(text)
    chunks: list[Chunk] = []

    for heading_path, body in sections:
        heading = " > ".join(heading_path)
        prefix = _context_prefix(path, heading)
        available_chars = max_chars - len(prefix) - 2
        if available_chars < 1:
            raise ValueError("max_chars is too small for the document context")

        blocks = _markdown_blocks(body)
        for content in _pack_blocks(blocks, available_chars, overlap_chars):
            chunks.append(
                Chunk(
                    text=f"{prefix}\n\n{content}".strip(),
                    heading=heading,
                    chunk_index=len(chunks),
                )
            )

    return chunks


def _context_prefix(path: Path, heading: str) -> str:
    context = f"Document: {path.name}"
    if heading:
        context += f"\nSection: {heading}"
    return context


def _markdown_sections(text: str) -> list[tuple[tuple[str, ...], str]]:
    sections: list[tuple[tuple[str, ...], str]] = []
    heading_stack: list[str] = []
    body: list[str] = []
    in_fence = False

    def finish_section() -> None:
        content = "\n".join(body).strip()
        if content:
            sections.append((tuple(heading_stack), content))

    for line in text.splitlines():
        stripped = line.lstrip()
        if stripped.startswith(("```", "~~~")):
            in_fence = not in_fence

        match = None if in_fence else HEADING_RE.match(line)
        if not match:
            body.append(line)
            continue

        finish_section()
        body = []
        level = len(match.group(1))
        heading_stack = heading_stack[: level - 1]
        heading_stack.append(match.group(2).strip())

    finish_section()
    return sections


def _markdown_blocks(text: str) -> list[str]:
    """Group related Markdown lines without flattening lists, tables, or fences."""
    blocks: list[str] = []
    current: list[str] = []
    in_fence = False

    def finish_block() -> None:
        block = "\n".join(current).strip()
        if block:
            blocks.append(block)
        current.clear()

    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith(("```", "~~~")):
            current.append(line)
            in_fence = not in_fence
            if not in_fence:
                finish_block()
            continue

        if in_fence:
            current.append(line)
            continue

        if not stripped:
            finish_block()
            continue

        if current and _starts_new_block(current[-1], line):
            finish_block()
        current.append(line)

    finish_block()
    return blocks


def _starts_new_block(previous: str, current: str) -> bool:
    previous_is_list = bool(LIST_ITEM_RE.match(previous))
    current_is_list = bool(LIST_ITEM_RE.match(current))
    if previous_is_list != current_is_list:
        return True

    previous_is_table = "|" in previous
    current_is_table = "|" in current
    return previous_is_table != current_is_table


def _pack_blocks(
    blocks: list[str],
    max_chars: int,
    overlap_chars: int,
) -> list[str]:
    pieces: list[str] = []
    for block in blocks:
        pieces.extend(_split_block(block, max_chars))

    packed: list[str] = []
    current: list[str] = []

    for piece in pieces:
        candidate = "\n\n".join([*current, piece])
        if current and len(candidate) > max_chars:
            packed.append("\n\n".join(current))
            current = _overlap_tail(current, overlap_chars)
            while current and len("\n\n".join([*current, piece])) > max_chars:
                current.pop(0)
        current.append(piece)

    if current:
        packed.append("\n\n".join(current))
    return packed


def _split_block(block: str, max_chars: int) -> list[str]:
    if len(block) <= max_chars:
        return [block]

    lines = block.splitlines()
    if len(lines) > 1:
        pieces: list[str] = []
        current: list[str] = []
        for line in lines:
            candidate = "\n".join([*current, line])
            if current and len(candidate) > max_chars:
                pieces.append("\n".join(current))
                current = []
            if len(line) > max_chars:
                pieces.extend(_split_words(line, max_chars))
            else:
                current.append(line)
        if current:
            pieces.append("\n".join(current))
        return pieces

    return _split_words(block, max_chars)


def _split_words(text: str, max_chars: int) -> list[str]:
    pieces: list[str] = []
    remaining = text.strip()
    while len(remaining) > max_chars:
        split_at = remaining.rfind(" ", 0, max_chars + 1)
        if split_at <= 0:
            split_at = max_chars
        pieces.append(remaining[:split_at].strip())
        remaining = remaining[split_at:].strip()
    if remaining:
        pieces.append(remaining)
    return pieces


def _overlap_tail(blocks: list[str], overlap_chars: int) -> list[str]:
    if overlap_chars == 0:
        return []

    tail: list[str] = []
    size = 0
    for block in reversed(blocks):
        added = len(block) + (2 if tail else 0)
        if tail and size + added > overlap_chars:
            break
        tail.insert(0, block)
        size += added
        if size >= overlap_chars:
            break
    return tail
