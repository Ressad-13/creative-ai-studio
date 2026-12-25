"""Multi-gigabyte upload against a real uvicorn server (PRF-011, MED-016, CLD-004, SEC).

Not part of the default suite: set RUN_LARGE_TESTS=1 to run it (no pytest marker is
needed, markers are coordinator-owned). What it checks, on a real server process:

* a file of several GiB (default 3 GiB, LARGE_UPLOAD_BYTES to change it) generated on
  the fly from a deterministic stream (never written to disk by the test; only the
  server stores it, in a temporary MEDIA_STORAGE_PATH deleted at the end) is uploaded
  in chunks of the server's chunk_size;
* connections are cut in the middle of chunks with raw sockets (clean close, TCP reset,
  headers only), and the upload resumes from GET upload-status;
* the server's resident memory (RSS, /proc) stays bounded during the upload and the
  download, whatever the file size;
* the SHA-256 of the whole file is verified (on completion, or by the real worker
  run in-process), the media ends ready, the download honours ranges, and
  a download cut in the middle resumes with a Range request (combined SHA-256 checked);
* the 1 MiB JSON body limit answers 413 request_too_large before reading the body
  (declared Content-Length and chunked bodies) on several real routes, with the
  security headers.

Free disk space is checked first: the size is reduced to keep at least 8 GiB free,
and the test is skipped when less than 2 GiB can be used.

    cd backend && RUN_LARGE_TESTS=1 env -u DATABASE_URL .venv/bin/pytest -q -s \
        tests/test_load_large_uploads.py

The server listens on 127.0.0.1:LARGE_TEST_PORT (default 8301). With TEST_POSTGRES_URL
the server uses that database (its tables are dropped and recreated, as in conftest).
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import uuid
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from app.core.security import API_SECURITY_HEADERS

pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_LARGE_TESTS") != "1",
    reason="large upload tests run only with RUN_LARGE_TESTS=1",
)

MiB = 1024**2
GiB = 1024**3
BACKEND = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
PORT = int(os.environ.get("LARGE_TEST_PORT", "8301"))
DEFAULT_SIZE = 3 * GiB
MIN_SIZE = 2 * GiB
DISK_HEADROOM = 8 * GiB
CHUNK = 8 * MiB
JSON_LIMIT = 1 * MiB
# Bound on the server's RSS growth over its warmed-up baseline, for a multi-GiB file.
RSS_GROWTH_LIMIT = 160 * MiB
PASSWORD = "correct horse battery"


# --- Deterministic content -------------------------------------------------------------


def _base_block() -> bytes:
    """1 MiB of pseudo-random bytes (SHA-256 in counter mode), MP4 signature first."""
    seed = b"creative-ai-studio large upload"
    out = bytearray()
    counter = 0
    while len(out) < MiB:
        out += hashlib.sha256(seed + counter.to_bytes(8, "big")).digest()
        counter += 1
    header = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2"
    out[: len(header)] = header
    return bytes(out[:MiB])


BASE = _base_block()


def block(index: int) -> bytes:
    """The index-th MiB of the file: the base block with its index stamped in, so a
    chunk written at the wrong offset changes the SHA-256."""
    stamp = struct.pack(">Q", index) * 4
    return BASE[:32] + stamp + BASE[64:]


def content(start: int, end: int, piece: int = MiB) -> Iterator[bytes]:
    """Bytes [start, end) of the file, in pieces of at most ``piece`` bytes."""
    position = start
    while position < end:
        index, offset = divmod(position, MiB)
        take = min(MiB - offset, end - position, piece)
        data = block(index)
        yield data[offset : offset + take]
        position += take


def expected_sha256(size: int) -> str:
    digest = hashlib.sha256()
    for piece in content(0, size):
        digest.update(piece)
    return digest.hexdigest()


# --- Server process -----------------------------------------------------------------------


def rss_bytes(pid: int) -> int:
    with open(f"/proc/{pid}/status") as status:
        for line in status:
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) * 1024
    raise RuntimeError("VmRSS not found")


class RssSampler:
    """Samples the server's RSS every 50 ms in a background thread."""

    def __init__(self, pid: int) -> None:
        self.pid = pid
        self.peak = 0
        self.samples = 0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self.peak = max(self.peak, rss_bytes(self.pid))
                self.samples += 1
            except (OSError, RuntimeError):
                return
            self._stop.wait(0.05)

    def __enter__(self) -> RssSampler:
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self._stop.set()
        self._thread.join()


class Server:
    def __init__(self, process: subprocess.Popen, storage: Path, database_url: str) -> None:
        self.process = process
        self.storage = storage
        self.database_url = database_url

    def request(
        self,
        method: str,
        path: str,
        *,
        body: object = None,
        headers: dict[str, str] | None = None,
        timeout: float = 600,
    ) -> tuple[int, dict[str, str], bytes]:
        connection = http.client.HTTPConnection(HOST, PORT, timeout=timeout)
        try:
            all_headers = dict(headers or {})
            if isinstance(body, dict):
                body = json.dumps(body).encode()
                all_headers.setdefault("Content-Type", "application/json")
            connection.request(method, path, body=body, headers=all_headers)
            response = connection.getresponse()
            data = response.read()
            return response.status, {k.lower(): v for k, v in response.getheaders()}, data
        finally:
            connection.close()

    def json(self, method: str, path: str, **kwargs) -> tuple[int, dict]:
        status, _, data = self.request(method, path, **kwargs)
        return status, json.loads(data) if data else {}


def _wait_until_live(process: subprocess.Popen, deadline: float) -> None:
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"uvicorn exited with code {process.returncode}")
        try:
            connection = http.client.HTTPConnection(HOST, PORT, timeout=1)
            connection.request("GET", "/health/live")
            if connection.getresponse().status == 200:
                return
        except OSError:
            pass
        time.sleep(0.2)
    raise RuntimeError("uvicorn did not start")


@pytest.fixture(scope="module")
def workdir() -> Iterator[Path]:
    path = Path(tempfile.mkdtemp(prefix="cas-large-"))
    yield path
    shutil.rmtree(path, ignore_errors=True)


@pytest.fixture(scope="module")
def upload_size(workdir: Path) -> int:
    wanted = int(os.environ.get("LARGE_UPLOAD_BYTES", DEFAULT_SIZE))
    free = shutil.disk_usage(workdir).free
    usable = (free - DISK_HEADROOM) // MiB * MiB
    size = min(wanted, usable)
    if size < min(MIN_SIZE, wanted):
        pytest.skip(f"not enough free disk space: {free / GiB:.1f} GiB free")
    print(f"\n[large] upload size {size / GiB:.2f} GiB, {free / GiB:.1f} GiB free")
    return size


@pytest.fixture(scope="module")
def server(workdir: Path) -> Iterator[Server]:
    from app.core.database import Database

    database_url = os.environ.get("TEST_POSTGRES_URL") or f"sqlite:///{workdir / 'large.db'}"
    database = Database(database_url)
    database.drop_all()
    database.create_all()
    storage = workdir / "media"
    env = {k: v for k, v in os.environ.items() if k not in {"DATABASE_URL", "REDIS_URL"}}
    env.update(
        {
            "APP_ENV": "test",
            "DATABASE_URL": database_url,
            "MEDIA_STORAGE_PATH": str(storage),
            "SECRET_KEY": "large-test-secret-key-0123456789abcdef0123",
            "PUBLIC_API_URL": f"http://{HOST}:{PORT}",
            "CORS_ORIGINS": "http://localhost:3301",
            "LOG_LEVEL": "WARNING",
        }
    )
    uvicorn = BACKEND / ".venv" / "bin" / "uvicorn"
    command = [str(uvicorn) if uvicorn.exists() else "uvicorn"]
    command += ["--factory", "app.main:create_app", "--host", HOST, "--port", str(PORT)]
    command += ["--log-level", "warning", "--no-access-log"]
    env["PYTHONPATH"] = str(BACKEND)
    process = subprocess.Popen(command, cwd=workdir, env=env)  # noqa: S603 - fixed test command
    try:
        _wait_until_live(process, time.monotonic() + 60)
        yield Server(process, storage, database_url)
    finally:
        process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        database.drop_all()
        database.dispose()


@pytest.fixture(scope="module")
def token(server: Server) -> str:
    email = f"large-{uuid.uuid4().hex[:8]}@example.com"
    status, body = server.json(
        "POST", "/api/v1/accounts", body={"email": email, "password": PASSWORD}
    )
    assert status == 201, body
    status, body = server.json(
        "POST", "/api/v1/auth/sessions", body={"email": email, "password": PASSWORD}
    )
    assert status == 201, body
    return body["access_token"]


def run_worker(server: Server) -> int:
    """Run every due job once with the real worker code, on the server's database and storage."""
    from app.core.config import Settings
    from app.core.database import Database
    from app.workers.jobs import run_once

    settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        app_env="test",
        database_url=server.database_url,
        media_storage_path=server.storage,
    )
    database = Database(server.database_url)
    try:
        count = 0
        while run_once(database, settings) is not None:
            count += 1
        return count
    finally:
        database.dispose()


# --- Raw socket helpers ---------------------------------------------------------------------


def path_of(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.path}?{parts.query}"


def raw_cut_put(
    path: str, start: int, end: int, size: int, send: int, *, reset: bool = False
) -> None:
    """PUT bytes [start, end) as one chunk, but cut the connection after ``send``
    body bytes (a clean close, or a TCP reset with ``reset``)."""
    sock = socket.create_connection((HOST, PORT), timeout=60)
    try:
        head = (
            f"PUT {path} HTTP/1.1\r\nHost: {HOST}:{PORT}\r\n"
            f"Content-Type: application/octet-stream\r\n"
            f"Content-Range: bytes {start}-{end - 1}/{size}\r\n"
            f"Content-Length: {end - start}\r\n\r\n"
        )
        sock.sendall(head.encode())
        for piece in content(start, start + send):
            sock.sendall(piece)
        if reset:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    finally:
        sock.close()


def put_chunk(server: Server, path: str, start: int, end: int, size: int) -> tuple[int, dict]:
    return server.json(
        "PUT",
        path,
        body=content(start, end),
        headers={
            "Content-Type": "application/octet-stream",
            "Content-Range": f"bytes {start}-{end - 1}/{size}",
            "Content-Length": str(end - start),
        },
    )


def settled_status(server: Server, media_id: str, auth: dict[str, str]) -> dict:
    """upload-status once the server has finished handling a cut connection."""
    previous = None
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        status, body = server.json("GET", f"/api/v1/media/{media_id}/upload-status", headers=auth)
        assert status == 200, body
        if previous is not None and body["received_bytes"] == previous["received_bytes"]:
            return body
        previous = body
        time.sleep(0.5)
    raise AssertionError("upload-status never settled")


# --- The large upload -----------------------------------------------------------------------


def test_multi_gigabyte_upload_with_cuts_resume_and_ranged_download(
    server: Server, token: str, upload_size: int
) -> None:
    size = upload_size
    auth = {"Authorization": f"Bearer {token}"}
    started = time.monotonic()
    checksum = expected_sha256(size)
    print(f"[large] expected SHA-256 computed in {time.monotonic() - started:.1f} s")

    status, created = server.json(
        "POST",
        "/api/v1/media",
        body={
            "filename": "large.mp4",
            "content_type": "video/mp4",
            "size_bytes": size,
            "checksum_sha256": checksum,
        },
        headers=auth,
    )
    assert status == 201, created
    media_id = created["media"]["id"]
    path = path_of(created["upload"]["url"])
    pid = server.process.pid

    # The client follows the server's chunk size (chunks above it answer 413
    # chunk_too_large once settings.media_upload_chunk_bytes is enforced).
    chunk = int(created["upload"].get("chunk_size") or CHUNK)
    chunks = -(-size // chunk)
    # Cuts in the middle of chunks, spread over the file: clean close, TCP reset,
    # headers only, and a reset deep into the file.
    cuts = {
        4: dict(send=chunk // 2 + 12345),
        9: dict(send=chunk * 2 // 3 + 1, reset=True),
        14: dict(send=0),
        chunks // 2: dict(send=chunk - 1, reset=True),
        chunks - 2: dict(send=chunk // 3),
    }

    # Warm-up: first chunk, then the baseline RSS.
    status, body = put_chunk(server, path, 0, chunk, size)
    assert (status, body["received_bytes"]) == (200, chunk), body
    time.sleep(0.5)
    baseline = rss_bytes(pid)

    with RssSampler(pid) as sampler:
        upload_started = time.monotonic()
        received = chunk
        number = 1
        while received < size:
            end = min(received + chunk, size)
            if number in cuts:
                raw_cut_put(path, received, end, size, **cuts[number])
                state = settled_status(server, media_id, auth)
                # The server keeps exactly what it received (at most what was sent).
                assert received <= state["received_bytes"] <= received + cuts[number]["send"]
                # Resending the chunk from its old start is refused with the real offset.
                if state["received_bytes"] != received:
                    status, body = put_chunk(server, path, received, end, size)
                    assert status == 409, body
                    assert body["error"]["code"] == "offset_mismatch"
                    assert body["error"]["received_bytes"] == state["received_bytes"]
                received = state["received_bytes"]
                path = path_of(state["upload"]["url"])  # fresh signed URL
                end = min(received + chunk, size)
            status, body = put_chunk(server, path, received, end, size)
            assert (status, body["received_bytes"]) == (200, end), body
            received = end
            number += 1
        upload_seconds = time.monotonic() - upload_started
    upload_peak = sampler.peak
    print(
        f"[large] uploaded {size / GiB:.2f} GiB in {chunks} chunks of {chunk / MiB:.0f} MiB, "
        f"{upload_seconds:.1f} s ({size / MiB / upload_seconds:.0f} MiB/s); server RSS "
        f"baseline {baseline / MiB:.0f} MiB, peak {upload_peak / MiB:.0f} MiB "
        f"({sampler.samples} samples)"
    )
    assert sampler.samples > 10
    assert upload_peak - baseline < RSS_GROWTH_LIMIT

    status, completed = server.json("POST", f"/api/v1/media/{media_id}/complete", headers=auth)
    assert status == 202, completed
    assert completed["media"]["status"] == "processing"
    assert completed["media"]["received_bytes"] == size
    stored = list(server.storage.rglob("*"))
    assert sum(p.stat().st_size for p in stored if p.is_file()) == size
    # The SHA-256 is verified on /complete or by the processing job (backend-media
    # hardening): run the real worker, the media must end ready, not checksum_mismatch.
    run_worker(server)
    status, media = server.json("GET", f"/api/v1/media/{media_id}", headers=auth)
    assert status == 200, media
    assert media["status"] == "ready", media

    status, link = server.json("GET", f"/api/v1/media/{media_id}/download", headers=auth)
    assert status == 200, link
    file_path = path_of(link["url"])

    # Ranges: start, across a chunk boundary, last byte, suffix; 416 beyond the end.
    for header, start, end in (
        ("bytes=0-99", 0, 100),
        (f"bytes={chunk - 50}-{chunk + 49}", chunk - 50, chunk + 50),
        (f"bytes={size // 2}-{size // 2 + MiB}", size // 2, size // 2 + MiB + 1),
        (f"bytes={size - 1}-", size - 1, size),
        ("bytes=-1000", size - 1000, size),
    ):
        status, headers, data = server.request("GET", file_path, headers={"Range": header})
        assert status == 206, (header, status)
        assert headers["content-range"] == f"bytes {start}-{end - 1}/{size}"
        assert data == b"".join(content(start, end)), header
    status, headers, _ = server.request("GET", file_path, headers={"Range": f"bytes={size}-"})
    assert status == 416
    assert headers["content-range"] == f"bytes */{size}"

    # Whole download, cut after a third, resumed with a Range: the SHA-256 matches.
    digest = hashlib.sha256()
    with RssSampler(pid) as download_sampler:
        connection = http.client.HTTPConnection(HOST, PORT, timeout=600)
        connection.request("GET", file_path)
        response = connection.getresponse()
        assert response.status == 200
        assert int(response.getheader("content-length")) == size
        assert response.getheader("accept-ranges") == "bytes"
        got = 0
        while got < size // 3:
            data = response.read(MiB)
            assert data
            digest.update(data)
            got += len(data)
        connection.sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
        connection.close()  # the download is cut mid-file
        connection = http.client.HTTPConnection(HOST, PORT, timeout=600)
        connection.request("GET", file_path, headers={"Range": f"bytes={got}-"})
        response = connection.getresponse()
        assert response.status == 206
        assert response.getheader("content-range") == f"bytes {got}-{size - 1}/{size}"
        while data := response.read(MiB):
            digest.update(data)
            got += len(data)
        connection.close()
    assert got == size
    assert digest.hexdigest() == checksum
    print(f"[large] download peak RSS {download_sampler.peak / MiB:.0f} MiB")
    assert download_sampler.peak - baseline < RSS_GROWTH_LIMIT

    # Clean up the stored file through the API (the temporary folder is removed too).
    status, _, _ = server.request("DELETE", f"/api/v1/media/{media_id}", headers=auth)
    assert status == 204
    assert not [p for p in server.storage.rglob("*") if p.is_file()]


# --- 1 MiB JSON body limit on the real server -------------------------------------------------


def read_response(sock: socket.socket) -> tuple[int, dict[str, str], bytes]:
    data = b""
    while b"\r\n\r\n" not in data:
        piece = sock.recv(65536)
        if not piece:
            break
        data += piece
    head, _, body = data.partition(b"\r\n\r\n")
    lines = head.decode("latin-1").split("\r\n")
    status = int(lines[0].split()[1])
    headers = {}
    for line in lines[1:]:
        name, _, value = line.partition(":")
        headers[name.strip().lower()] = value.strip()
    length = int(headers.get("content-length", "0"))
    while len(body) < length:
        piece = sock.recv(65536)
        if not piece:
            break
        body += piece
    return status, headers, body


def assert_413(status: int, headers: dict[str, str], body: bytes) -> None:
    assert status == 413, body
    assert json.loads(body) == {
        "error": {
            "code": "request_too_large",
            "message": "Le corps de la requête est trop volumineux.",
        }
    }
    for name, value in API_SECURITY_HEADERS.items():
        assert headers[name.lower()] == value, name


def json_routes(server: Server, token: str) -> list[tuple[str, str, dict[str, str]]]:
    auth = {"Authorization": f"Bearer {token}"}
    status, project = server.json(
        "POST", "/api/v1/projects", body={"name": "Limit", "kind": "photo"}, headers=auth
    )
    assert status == 201, project
    return [
        ("POST", "/api/v1/accounts", {}),
        ("POST", "/api/v1/auth/sessions", {}),
        ("POST", "/api/v1/projects", auth),
        ("PATCH", f"/api/v1/projects/{project['id']}", auth),
        ("POST", f"/api/v1/projects/{project['id']}/operations", auth),
        ("POST", "/api/v1/media", auth),
        ("POST", "/api/v1/projects", {}),  # refused before authentication
    ]


def test_declared_oversized_json_is_refused_before_the_body_is_sent(
    server: Server, token: str
) -> None:
    for method, path, headers in json_routes(server, token):
        sock = socket.create_connection((HOST, PORT), timeout=5)
        try:
            extra = "".join(f"{name}: {value}\r\n" for name, value in headers.items())
            head = (
                f"{method} {path} HTTP/1.1\r\nHost: {HOST}:{PORT}\r\n{extra}"
                f"Content-Type: application/json\r\nContent-Length: {JSON_LIMIT + 1}\r\n\r\n"
            )
            sock.sendall(head.encode())
            # No body byte is sent: the answer can only come before reading it.
            started = time.monotonic()
            status, response_headers, body = read_response(sock)
            assert time.monotonic() - started < 3, (method, path)
            assert_413(status, response_headers, body)
        finally:
            sock.close()


def test_chunked_oversized_json_is_cut_at_the_limit(server: Server, token: str) -> None:
    for method, path, headers in json_routes(server, token):
        sock = socket.create_connection((HOST, PORT), timeout=10)
        try:
            extra = "".join(f"{name}: {value}\r\n" for name, value in headers.items())
            head = (
                f"{method} {path} HTTP/1.1\r\nHost: {HOST}:{PORT}\r\n{extra}"
                "Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"
            )
            sock.sendall(head.encode())
            piece = b"[" + b"1," * (32 * 1024)
            sent = 0
            # Up to 8 MiB: the server must answer once the limit is passed.
            try:
                while sent < 8 * MiB:
                    sock.sendall(f"{len(piece):x}\r\n".encode() + piece + b"\r\n")
                    sent += len(piece)
            except (BrokenPipeError, ConnectionResetError):
                pass
            status, response_headers, body = read_response(sock)
            assert_413(status, response_headers, body)
        finally:
            sock.close()


def test_json_just_below_the_limit_is_read(server: Server, token: str) -> None:
    auth = {"Authorization": f"Bearer {token}"}
    name = "a" * (JSON_LIMIT - 100)
    status, body = server.json(
        "POST", "/api/v1/projects", body={"name": name, "kind": "photo"}, headers=auth
    )
    # Read and validated (the name is too long), not refused as too large.
    assert status == 422, body
    assert body["error"]["code"] != "request_too_large"
