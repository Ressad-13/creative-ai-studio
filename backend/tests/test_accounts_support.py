"""Fixtures and helpers shared by the accounts and auth tests (no test here).

The accounts module reads its password hasher and email sender from
``app.state``; tests set a fast hasher (refused in production) and an
in-memory outbox from which they read the tokens sent by email.
"""

from collections.abc import Callable

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.services.accounts_email import MemoryOutbox
from app.services.accounts_passwords import PasswordHasher

PASSWORD = "correct horse battery"
NEW_PASSWORD = "another long passphrase"


@pytest.fixture
def outbox(app: FastAPI) -> MemoryOutbox:
    app.state.password_hasher = PasswordHasher.insecure_for_tests()
    box = MemoryOutbox()
    app.state.accounts_email_sender = box
    return box


@pytest.fixture
def accounts(api: TestClient, outbox: MemoryOutbox) -> TestClient:
    """The test client, with the fast hasher and the outbox installed."""
    return api


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def assert_error(response, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code


@pytest.fixture
def sign_up(accounts: TestClient) -> Callable[..., dict]:
    def make(email: str = "ada@example.com", password: str = PASSWORD, **extra) -> dict:
        response = accounts.post(
            "/api/v1/accounts", json={"email": email, "password": password, **extra}
        )
        assert response.status_code == 201, response.text
        return response.json()

    return make


@pytest.fixture
def sign_in(accounts: TestClient) -> Callable[..., dict]:
    def make(email: str = "ada@example.com", password: str = PASSWORD, **headers) -> dict:
        response = accounts.post(
            "/api/v1/auth/sessions", json={"email": email, "password": password}, headers=headers
        )
        assert response.status_code == 201, response.text
        return response.json()

    return make
