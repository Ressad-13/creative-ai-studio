"""Password hashing, the production guard and the email backends (unit tests)."""

import logging
from types import SimpleNamespace

import pytest

from app.services.accounts_context import email_sender_for, password_hasher_for
from app.services.accounts_email import (
    LoggingEmailSender,
    MemoryOutbox,
    password_reset_email,
    verification_email,
)
from app.services.accounts_passwords import (
    PRODUCTION_N,
    PRODUCTION_P,
    PRODUCTION_R,
    PasswordHasher,
)
from tests.conftest import make_settings

FAST = PasswordHasher.insecure_for_tests()


def test_hash_is_self_describing_salted_and_verifiable() -> None:
    first, second = FAST.hash("a long password"), FAST.hash("a long password")
    assert first != second  # random salt
    algorithm, n, r, p, salt, key = first.split("$")
    assert (algorithm, n, r, p) == ("scrypt", "16", "1", "1")
    assert salt and key
    assert FAST.verify("a long password", first)
    assert not FAST.verify("a long passwore", first)
    assert not FAST.verify("", first)


def test_production_parameters() -> None:
    hasher = PasswordHasher()
    assert (hasher.n, hasher.r, hasher.p) == (2**15, 8, 1)
    assert (PRODUCTION_N, PRODUCTION_R, PRODUCTION_P) == (2**15, 8, 1)
    encoded = hasher.hash("correct horse battery")
    assert encoded.startswith("scrypt$32768$8$1$")
    assert hasher.verify("correct horse battery", encoded)
    assert not hasher.verify("wrong", encoded)
    assert not hasher.needs_rehash(encoded)
    assert hasher.needs_rehash(FAST.hash("x"))


@pytest.mark.parametrize("params", [{"n": 2**14}, {"r": 4}, {"n": 2**4, "r": 1}])
def test_weak_parameters_need_the_explicit_test_mechanism(params) -> None:
    with pytest.raises(ValueError, match="production minimum"):
        PasswordHasher(**params)


def test_n_must_be_a_power_of_two() -> None:
    with pytest.raises(ValueError):
        PasswordHasher(n=3 * 2**14)


@pytest.mark.parametrize(
    "encoded",
    [
        "",
        "bcrypt$16$1$1$c2FsdA$a2V5",
        "scrypt$16$1$1$c2FsdA",
        "scrypt$x$1$1$c2FsdA$a2V5",
        "scrypt$15$1$1$c2FsdA$" + "A" * 43,  # n not a power of two
        f"scrypt${2**21}$1$1$c2FsdA$" + "A" * 43,  # n above the accepted maximum
        "scrypt$16$1$1$c2FsdA$a2V5",  # key too short
        "scrypt$16$1$1$$" + "A" * 43,  # no salt
    ],
)
def test_malformed_hashes_never_verify(encoded) -> None:
    assert not FAST.verify("anything", encoded)
    assert FAST.needs_rehash(encoded)


def test_missing_hash_checks_a_dummy() -> None:
    hasher = PasswordHasher.insecure_for_tests()
    assert not hasher.verify("anything", None)
    assert not hasher.verify("anything", None)


def test_insecure_hasher_is_refused_in_production() -> None:
    production = make_settings(app_env="production")
    with pytest.raises(RuntimeError, match="production"):
        password_hasher_for(SimpleNamespace(password_hasher=FAST), production)
    state = SimpleNamespace()
    assert password_hasher_for(state, production) == PasswordHasher()
    assert state.password_hasher.insecure is False
    # Allowed outside production.
    assert password_hasher_for(SimpleNamespace(password_hasher=FAST), make_settings()) is FAST


def test_default_email_sender_logs_the_body_only_in_development() -> None:
    for env, include_body in (("development", True), ("test", False), ("production", False)):
        sender = email_sender_for(SimpleNamespace(), make_settings(app_env=env))
        assert isinstance(sender, LoggingEmailSender)
        assert sender.include_body is include_body
    outbox = MemoryOutbox()
    assert (
        email_sender_for(SimpleNamespace(accounts_email_sender=outbox), make_settings()) is outbox
    )


def test_logging_sender_never_logs_the_token_outside_development(caplog) -> None:
    message = verification_email("ada@example.com", "secret-token-value", "https://app.test")
    with caplog.at_level(logging.INFO, logger="app.accounts.email"):
        LoggingEmailSender().send(message)
    assert "ada@example.com" in caplog.text and "email_verification" in caplog.text
    assert "secret-token-value" not in caplog.text
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="app.accounts.email"):
        LoggingEmailSender(include_body=True).send(message)
    assert "https://app.test/account/verify-email?token=secret-token-value" in caplog.text


def test_email_links() -> None:
    reset = password_reset_email("a@example.com", "t/k+n", "http://localhost:3000/")
    assert "http://localhost:3000/account/reset-password?token=t/k%2Bn" in reset.body
    assert reset.token == "t/k+n"
    outbox = MemoryOutbox()
    outbox.send(reset)
    assert outbox.last("a@example.com") is reset
    assert outbox.last("b@example.com") is None
    assert outbox.last(kind="email_verification") is None
