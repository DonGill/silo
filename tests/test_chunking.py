from pathlib import Path

from silo.chunking import chunk_markdown


def test_chunks_preserve_headings(tmp_path: Path) -> None:
    note = tmp_path / "note.md"
    note.write_text(
        "# Machine\n\nOverview.\n\n## Graphics\n\nThe GPU is an Example 9000.",
        encoding="utf-8",
    )

    chunks = chunk_markdown(note)

    assert [chunk.heading for chunk in chunks] == ["Machine", "Machine > Graphics"]
    assert chunks[1].text.startswith(
        "Document: note.md\nSection: Machine > Graphics"
    )
    assert "Example 9000" in chunks[1].text


def test_long_paragraph_is_split(tmp_path: Path) -> None:
    note = tmp_path / "note.md"
    note.write_text("# Notes\n\n" + ("word " * 100), encoding="utf-8")

    chunks = chunk_markdown(note, max_chars=120, overlap_chars=20)

    assert len(chunks) > 1
    assert all(len(chunk.text) <= 120 for chunk in chunks)


def test_lists_split_on_item_boundaries(tmp_path: Path) -> None:
    note = tmp_path / "hardware.md"
    note.write_text(
        "# Inventory\n\n"
        + "\n".join(f"- Component {number}: description" for number in range(20)),
        encoding="utf-8",
    )

    chunks = chunk_markdown(note, max_chars=180, overlap_chars=30)

    assert len(chunks) > 1
    assert all("Document: hardware.md" in chunk.text for chunk in chunks)
    assert all(len(chunk.text) <= 180 for chunk in chunks)


def test_heading_like_text_in_code_fence_is_not_a_section(tmp_path: Path) -> None:
    note = tmp_path / "commands.md"
    note.write_text(
        "# Commands\n\n```text\n# not a heading\nrun something\n```",
        encoding="utf-8",
    )

    chunks = chunk_markdown(note)

    assert len(chunks) == 1
    assert chunks[0].heading == "Commands"
    assert "# not a heading" in chunks[0].text
