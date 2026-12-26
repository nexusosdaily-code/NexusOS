"""Offline-only test boundaries and actual loopback task-effect receivers."""

import ipaddress
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import socketserver
import threading

import pytest


@pytest.fixture(autouse=True)
def no_external_network(monkeypatch):
    """Reject external DNS and connections, before any packets can be sent."""
    resolve = socket.getaddrinfo
    connect = socket.socket.connect

    def require_loopback(host):
        if host == "localhost":
            return
        try:
            if ipaddress.ip_address(host).is_loopback:
                return
        except ValueError:
            pass
        raise OSError("External networking is forbidden in the Python suite")

    def guarded_resolve(host, *args, **kwargs):
        require_loopback(host)
        return resolve(host, *args, **kwargs)

    def guarded_connect(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            require_loopback(address[0])
        return connect(sock, address)

    monkeypatch.setattr(socket, "getaddrinfo", guarded_resolve)
    monkeypatch.setattr(socket.socket, "connect", guarded_connect)


@pytest.fixture
def task_receivers(monkeypatch, tmp_path):
    """Record real SMTP and HTTP traffic, never send real mail/SMS/posts."""
    http_records, mail_records = [], []

    class HTTPReceiver(BaseHTTPRequestHandler):
        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            http_records.append({"path": self.path, "data": data})
            code = 503 if self.path == "/failure" else 201
            payload = {} if self.path == "/no-receipt" else {"id": f"accepted-{len(http_records)}"}
            body = json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            return

    class SMTPReceiver(socketserver.StreamRequestHandler):
        def handle(self):
            self.wfile.write(b"220 loopback test receiver\r\n")
            while line := self.rfile.readline():
                command = line.split(None, 1)[0].upper()
                if command == b"DATA":
                    self.wfile.write(b"354 send data\r\n")
                    parts = []
                    while (part := self.rfile.readline()) not in (b".\r\n", b""):
                        parts.append(part)
                    mail_records.append(b"".join(parts))
                    self.wfile.write(b"250 accepted\r\n")
                elif command == b"QUIT":
                    self.wfile.write(b"221 goodbye\r\n")
                    return
                else:
                    self.wfile.write(b"250 OK\r\n")

    http = ThreadingHTTPServer(("127.0.0.1", 0), HTTPReceiver)
    smtp = socketserver.ThreadingTCPServer(("127.0.0.1", 0), SMTPReceiver)
    threads = [threading.Thread(target=server.serve_forever,
                                kwargs={"poll_interval": 0.01}, daemon=True)
               for server in (http, smtp)]
    for thread in threads:
        thread.start()
    base = f"http://127.0.0.1:{http.server_port}"
    for key, value in {
        "LEGACY_HTTP_ALLOWED_ORIGINS": base,
        "LEGACY_SMS_ENDPOINT": base + "/sms",
        "LEGACY_TWITTER_ENDPOINT": base + "/twitter",
        "LEGACY_LINKEDIN_ENDPOINT": base + "/linkedin",
        "LEGACY_SMTP_HOST": "127.0.0.1",
        "LEGACY_SMTP_PORT": str(smtp.server_address[1]),
        "LEGACY_SMTP_FROM": "test-sender@example.invalid",
        "LEGACY_SMTP_TLS": "none",
        "LEGACY_TASK_OUTPUT_DIR": str(tmp_path / "artifacts"),
        "LEGACY_DATABASE_URL": f"sqlite:///{tmp_path / 'legacy.sqlite'}",
    }.items():
        monkeypatch.setenv(key, value)
    for key in ("LEGACY_SMTP_USERNAME", "LEGACY_SMTP_PASSWORD",
                "LEGACY_SMS_TOKEN", "LEGACY_TWITTER_TOKEN", "LEGACY_LINKEDIN_TOKEN"):
        monkeypatch.delenv(key, raising=False)
    try:
        yield {"url": base, "http": http_records, "mail": mail_records,
               "output": tmp_path / "artifacts"}
    finally:
        for server in (http, smtp):
            server.shutdown()
            server.server_close()
        for thread in threads:
            thread.join(timeout=5)
            assert not thread.is_alive()


@pytest.fixture(autouse=True)
def task_test_environment(request):
    if request.path.name == "test_task_orchestration.py":
        request.getfixturevalue("task_receivers")
