from collections.abc import Iterator

import chromadb
import pytest


@pytest.fixture(scope="session", autouse=True)
def close_chroma_clients() -> Iterator[None]:
    clients = []
    persistent_client = chromadb.PersistentClient

    def tracked_persistent_client(*args: object, **kwargs: object):
        client = persistent_client(*args, **kwargs)
        clients.append(client)
        return client

    chromadb.PersistentClient = tracked_persistent_client
    try:
        yield
    finally:
        chromadb.PersistentClient = persistent_client
        for client in reversed(clients):
            client.close()
