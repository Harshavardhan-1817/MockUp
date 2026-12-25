import pytest
from fastapi.testclient import TestClient

import fake_server  # sets dummy keys and swaps in the fakes; must come before any app import
from app.auth import clear_token_cache


@pytest.fixture(autouse=True)
def fresh():
    clear_token_cache()
    fake_server.set_mode({"reset": True})


@pytest.fixture
def client():
    return TestClient(fake_server.app, headers={"Authorization": "Bearer test-token-u1"})


@pytest.fixture
def anonymous():
    return TestClient(fake_server.app)


@pytest.fixture
def mode():
    return lambda **changes: fake_server.set_mode(changes)
