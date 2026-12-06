"""scripts/check_backend_endpoints.py must report failures, never crash (finding L9).

Before the fix, a non-JSON body with the expected status code (e.g. a reverse
proxy's HTML 404 page) made the script raise JSONDecodeError instead of
printing FAIL lines.
"""

import importlib.util
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "check_backend_endpoints.py"


def _load_script():
    spec = importlib.util.spec_from_file_location("check_backend_endpoints", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class HtmlErrors(BaseHTTPRequestHandler):
    """Answers like a misconfigured reverse proxy: HTML error pages only."""

    def _reply(self) -> None:
        if self.command == "POST":
            code = 405
        elif self.path == "/does-not-exist":
            code = 404
        else:
            code = 502
        body = f"<html><body><h1>{code}</h1></body></html>".encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_OPTIONS = _reply

    def log_message(self, *args: object) -> None:
        pass


@pytest.mark.parametrize("extra_args", [[], ["--concurrency", "5"]])
def test_non_json_responses_are_reported_as_failures(
    extra_args: list[str],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), HtmlErrors)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        script = _load_script()
        url = f"http://127.0.0.1:{server.server_address[1]}"
        monkeypatch.setattr("sys.argv", ["check", url, *extra_args])
        exit_code = script.main()
    finally:
        server.shutdown()
        server.server_close()

    output = capsys.readouterr().out
    assert exit_code == 1
    assert "FAIL  GET /health returns 200" in output
    assert "FAIL  Unknown route returns JSON 404" in output
    assert "FAIL  Wrong method returns JSON 405" in output
    if extra_args:
        assert "FAIL  5 concurrent GET /health all report database ok" in output
    assert "check(s) failed." in output
