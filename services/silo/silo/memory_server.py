from __future__ import annotations

import json
import os
from dataclasses import asdict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from silo.memory import (
    create_memory,
    delete_memory,
    get_memory,
    list_memories,
    search_memories,
)

DATABASE_DIR = Path(os.environ.get("SILO_DATABASE_DIR", ".chroma"))
HOST = os.environ.get("SILO_MEMORY_HOST", "127.0.0.1")
PORT = int(os.environ.get("SILO_MEMORY_PORT", "3002"))


class MemoryHandler(BaseHTTPRequestHandler):
    server_version = "SiloMemory/0.1"

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/health":
                self._json({"ok": True})
                return

            if parsed.path == "/memories":
                query = parse_qs(parsed.query)
                include_superseded = query.get("include_superseded", ["false"])[0] == "true"
                memories = list_memories(
                    DATABASE_DIR,
                    include_superseded=include_superseded,
                )
                self._json({"memories": [asdict(memory) for memory in memories]})
                return

            if parsed.path == "/memories/search":
                query = parse_qs(parsed.query)
                text = query.get("q", [""])[0]
                limit = int(query.get("limit", ["5"])[0])
                results = search_memories(DATABASE_DIR, text, limit=limit)
                self._json(
                    {
                        "results": [
                            {**asdict(result.memory), "distance": result.distance}
                            for result in results
                        ]
                    }
                )
                return

            if parsed.path.startswith("/memories/"):
                memory_id = parsed.path.removeprefix("/memories/")
                self._json(asdict(get_memory(DATABASE_DIR, memory_id)))
                return

            self._error(HTTPStatus.NOT_FOUND, "Not found")
        except ValueError as error:
            self._error(HTTPStatus.BAD_REQUEST, str(error))
        except Exception as error:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(error))

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/memories":
                body = self._read_json()
                memory = create_memory(
                    DATABASE_DIR,
                    str(body.get("content", "")),
                    kind=body.get("kind", "fact"),
                    source_type=str(body.get("source_type", "manual")),
                    source_id=str(body.get("source_id", "")),
                    conversation_id=str(body.get("conversation_id", "")),
                )
                self._json(asdict(memory), HTTPStatus.CREATED)
                return

            if parsed.path.endswith("/supersede"):
                memory_id = parsed.path.removeprefix("/memories/").removesuffix(
                    "/supersede"
                )
                body = self._read_json()
                previous = get_memory(DATABASE_DIR, memory_id)
                memory = create_memory(
                    DATABASE_DIR,
                    str(body.get("content", "")),
                    kind=body.get("kind", previous.kind),
                    source_type=str(body.get("source_type", "manual")),
                    source_id=str(body.get("source_id", "")),
                    conversation_id=str(
                        body.get("conversation_id", previous.conversation_id)
                    ),
                    supersedes_id=memory_id,
                )
                self._json(asdict(memory), HTTPStatus.CREATED)
                return

            self._error(HTTPStatus.NOT_FOUND, "Not found")
        except ValueError as error:
            self._error(HTTPStatus.BAD_REQUEST, str(error))
        except Exception as error:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(error))

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        try:
            if parsed.path.startswith("/memories/"):
                memory_id = parsed.path.removeprefix("/memories/")
                delete_memory(DATABASE_DIR, memory_id)
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return
            self._error(HTTPStatus.NOT_FOUND, "Not found")
        except ValueError as error:
            self._error(HTTPStatus.NOT_FOUND, str(error))
        except Exception as error:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(error))

    def log_message(self, format: str, *args: object) -> None:
        print(f"memory: {format % args}")

    def _read_json(self) -> dict[str, object]:
        length = int(self.headers.get("content-length", "0"))
        raw = self.rfile.read(length)
        return json.loads(raw or b"{}")

    def _json(
        self,
        body: object,
        status: HTTPStatus = HTTPStatus.OK,
    ) -> None:
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def _error(self, status: HTTPStatus, message: str) -> None:
        self._json({"error": {"message": message}}, status)


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), MemoryHandler)
    print(f"Silo memory service listening at http://{HOST}:{PORT}")
    print(f"Using Chroma at {DATABASE_DIR.resolve()}")
    server.serve_forever()


if __name__ == "__main__":
    main()
