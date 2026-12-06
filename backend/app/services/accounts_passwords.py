"""Password hashing with the standard library only (hashlib.scrypt).

Hashes are self-describing strings ``scrypt$<n>$<r>$<p>$<salt>$<hash>`` (salt
and hash in unpadded URL-safe base64), so the parameters can be raised later:
a hash made with other parameters still verifies and is re-hashed at the next
successful sign-in (``needs_rehash``).

The production parameters (n=2**15, r=8, p=1, 16-byte salt, 32-byte key) are
the only ones ``PasswordHasher()`` accepts. Tests use cheaper parameters only
through ``PasswordHasher.insecure_for_tests()``, set explicitly on
``app.state.password_hasher``; such a hasher is refused when APP_ENV is
production (app/services/accounts_context.py), so it cannot weaken production.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass, field

ALGORITHM = "scrypt"
PRODUCTION_N = 2**15
PRODUCTION_R = 8
PRODUCTION_P = 1
SALT_BYTES = 16
KEY_BYTES = 32
# Bounds accepted when parsing a stored hash, so a tampered row cannot make the
# server allocate unbounded memory.
MAX_N = 2**20
MAX_R = 32
MAX_P = 16


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _b64decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(
        password.encode(),
        salt=salt,
        n=n,
        r=r,
        p=p,
        maxmem=2 * 128 * r * n * p + 1024 * 1024,
        dklen=KEY_BYTES,
    )


@dataclass(frozen=True)
class _Parsed:
    n: int
    r: int
    p: int
    salt: bytes
    key: bytes


def _parse(encoded: str) -> _Parsed | None:
    parts = encoded.split("$")
    if len(parts) != 6 or parts[0] != ALGORITHM:
        return None
    try:
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt, key = _b64decode(parts[4]), _b64decode(parts[5])
    except ValueError:
        return None
    if not (1 < n <= MAX_N and n & (n - 1) == 0 and 1 <= r <= MAX_R and 1 <= p <= MAX_P):
        return None
    if not salt or len(key) != KEY_BYTES:
        return None
    return _Parsed(n, r, p, salt, key)


@dataclass(frozen=True)
class PasswordHasher:
    n: int = PRODUCTION_N
    r: int = PRODUCTION_R
    p: int = PRODUCTION_P
    insecure: bool = False
    _dummy: list[str] = field(default_factory=list, compare=False, repr=False)

    def __post_init__(self) -> None:
        if not self.insecure and (
            self.n < PRODUCTION_N or self.r < PRODUCTION_R or self.p < PRODUCTION_P
        ):
            raise ValueError("scrypt parameters below the production minimum")
        if not (1 < self.n <= MAX_N and self.n & (self.n - 1) == 0):
            raise ValueError("scrypt n must be a power of two")

    @classmethod
    def insecure_for_tests(cls, n: int = 2**4) -> PasswordHasher:
        """A fast hasher for tests only; refused in production."""
        return cls(n=n, r=1, p=1, insecure=True)

    def hash(self, password: str) -> str:
        salt = secrets.token_bytes(SALT_BYTES)
        key = _scrypt(password, salt, self.n, self.r, self.p)
        return f"{ALGORITHM}${self.n}${self.r}${self.p}${_b64encode(salt)}${_b64encode(key)}"

    def verify(self, password: str, encoded: str | None) -> bool:
        """Check ``password`` against a stored hash.

        With ``encoded=None`` (unknown user, no password set) a dummy hash is
        checked anyway, so the answer takes about as long as for a real user.
        """
        if encoded is None:
            if not self._dummy:
                self._dummy.append(self.hash(secrets.token_urlsafe(16)))
            self.verify(password, self._dummy[0])
            return False
        parsed = _parse(encoded)
        if parsed is None:
            return False
        candidate = _scrypt(password, parsed.salt, parsed.n, parsed.r, parsed.p)
        return hmac.compare_digest(candidate, parsed.key)

    def needs_rehash(self, encoded: str) -> bool:
        parsed = _parse(encoded)
        return parsed is None or (parsed.n, parsed.r, parsed.p) != (self.n, self.r, self.p)
