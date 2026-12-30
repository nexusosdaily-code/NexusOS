"""Real, explicitly configured effects for the isolated historical task library.

There is no default provider, network allowlist, output directory or database.
Nothing here is started by the website. HTTP receipts mean accepted by the
configured adapter, not independently verified SMS or social-media delivery.
"""

import ast
import html
import io
import json
import math
import operator
import os
from pathlib import Path
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import make_msgid
from urllib.parse import urlsplit
from uuid import uuid4

import requests


def _json_bytes(value):
    data = json.dumps(value, ensure_ascii=False, allow_nan=False,
                      default=str).encode("utf-8")
    if len(data) > 1_048_576:
        raise ValueError("Task artifact exceeds the one-megabyte limit")
    return data


def persist(kind, payload, *, extension="json", content=None):
    directory = os.environ.get("LEGACY_TASK_OUTPUT_DIR")
    if not directory:
        raise RuntimeError("LEGACY_TASK_OUTPUT_DIR must be explicitly configured")
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    identifier = str(uuid4())
    path = root / f"{kind}-{identifier}.{extension}"
    data = _json_bytes(payload) if content is None else content
    if len(data) > 1_048_576:
        raise ValueError("Task artifact exceeds the one-megabyte limit")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as output:
        output.write(data)
        output.flush()
        os.fsync(output.fileno())
    return identifier, str(path)


def request_json(url, method="POST", data=None, headers=None):
    parsed = urlsplit(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    allowed = os.environ.get("LEGACY_HTTP_ALLOWED_ORIGINS", "").split(",")
    if (parsed.scheme not in ("http", "https") or not parsed.hostname
            or parsed.username or parsed.password or parsed.fragment
            or origin not in allowed):
        raise ValueError("HTTP origin is not explicitly allowed")
    if parsed.scheme != "https" and parsed.hostname not in ("127.0.0.1", "::1"):
        raise ValueError("Non-loopback HTTP requests require HTTPS")
    if method not in ("GET", "POST", "PUT", "PATCH", "DELETE"):
        raise ValueError("Unsupported HTTP method")
    if data is not None:
        _json_bytes(data)
    try:
        # Do not inherit proxy/netrc credentials or follow a redirect outside
        # the operator's allowlist.
        with requests.Session() as session:
            session.trust_env = False
            with session.request(method, url, json=data, headers=headers,
                                 timeout=(3, 10), allow_redirects=False,
                                 stream=True) as response:
                if not 200 <= response.status_code < 300:
                    raise RuntimeError(f"HTTP adapter refused request ({response.status_code})")
                body = bytearray()
                for chunk in response.iter_content(8192):
                    body.extend(chunk)
                    if len(body) > 65_536:
                        raise RuntimeError("HTTP adapter response exceeds limit")
                result = json.loads(body) if body else {}
                return response.status_code, result
    except requests.RequestException:
        raise RuntimeError("HTTP adapter request failed") from None


def _provider(kind, payload):
    endpoint = os.environ.get(f"LEGACY_{kind.upper()}_ENDPOINT")
    if not endpoint:
        raise RuntimeError(f"LEGACY_{kind.upper()}_ENDPOINT must be explicitly configured")
    token = os.environ.get(f"LEGACY_{kind.upper()}_TOKEN")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    status, receipt = request_json(endpoint, data=payload, headers=headers)
    identifier = receipt.get("id") if isinstance(receipt, dict) else None
    if (not isinstance(identifier, str) or not identifier
            or receipt.get("success") is False or receipt.get("error")):
        raise RuntimeError("HTTP adapter did not provide an acceptance receipt")
    return identifier, status


def send_email(params):
    host = os.environ.get("LEGACY_SMTP_HOST")
    sender = os.environ.get("LEGACY_SMTP_FROM")
    if not host or not sender:
        raise RuntimeError("An explicit legacy SMTP host and sender are required")
    mode = os.environ.get("LEGACY_SMTP_TLS", "starttls")
    if mode not in ("ssl", "starttls", "none"):
        raise ValueError("Unsupported SMTP TLS mode")
    if mode == "none" and host not in ("127.0.0.1", "::1"):
        raise ValueError("Plaintext SMTP is permitted only on loopback")
    message = EmailMessage()
    message["From"], message["To"] = sender, params["to"]
    message["Subject"] = params["subject"]
    message["Message-ID"] = make_msgid()
    message.set_content(params["body"])
    if len(message.as_bytes()) > 1_048_576:
        raise ValueError("Email exceeds size limit")
    port = int(os.environ.get("LEGACY_SMTP_PORT", "465" if mode == "ssl" else "587"))
    client = smtplib.SMTP_SSL if mode == "ssl" else smtplib.SMTP
    kwargs = {"context": ssl.create_default_context()} if mode == "ssl" else {}
    with client(host, port, timeout=10, **kwargs) as smtp:
        if mode == "starttls":
            smtp.starttls(context=ssl.create_default_context())
        username = os.environ.get("LEGACY_SMTP_USERNAME")
        if username:
            smtp.login(username, os.environ["LEGACY_SMTP_PASSWORD"])
        if smtp.send_message(message):
            raise RuntimeError("SMTP server refused a recipient")
    return {"success": True, "status": "accepted", "method": "email",
            "recipient": params["to"], "message_id": message["Message-ID"]}


def send_sms(params):
    identifier, status = _provider("sms", {"to": params["to"], "message": params["message"]})
    return {"success": True, "status": "accepted", "method": "sms",
            "recipient": params["to"], "message_id": identifier, "status_code": status}


def send_notification(params):
    identifier, path = persist("notification", {
        "user_id": params["user_id"], "title": params["title"],
        "message": params["message"], "priority": params.get("priority", "normal"),
    })
    return {"success": True, "status": "queued", "notification_id": identifier,
            "path": path}


def post_social(platform, params):
    if platform == "twitter" and len(params["message"]) > 280:
        raise ValueError("Twitter message exceeds 280 characters")
    identifier, status = _provider(platform, {
        "message": params["message"],
        "visibility": params.get("visibility", "public"),
        "media_urls": params.get("media_urls", []),
    })
    return {"success": True, "status": "accepted", "platform": platform,
            "post_id": identifier, "message": params["message"],
            "visibility": params.get("visibility", "public"), "status_code": status}


def schedule_post(params):
    from datetime import datetime
    when = datetime.fromisoformat(params["scheduled_time"].replace("Z", "+00:00"))
    if when.tzinfo is None or params["platform"] not in ("twitter", "linkedin"):
        raise ValueError("A timezone-aware time and supported platform are required")
    payload = {key: params[key] for key in ("platform", "message", "scheduled_time")}
    identifier, path = persist("schedule", payload)
    # A durable queue record is not a running scheduler or a posted message.
    return {"success": True, "status": "queued", "schedule_id": identifier,
            "scheduled_time": params["scheduled_time"], "path": path}


def _evaluate(expression, value):
    if len(expression) > 256:
        raise ValueError("Expression exceeds limit")
    tree = ast.parse(expression, mode="eval")
    if sum(1 for _ in ast.walk(tree)) > 64:
        raise ValueError("Expression exceeds node limit")
    arithmetic = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
                  ast.Div: operator.truediv, ast.Mod: operator.mod}
    comparisons = {ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt,
                   ast.LtE: operator.le, ast.Gt: operator.gt, ast.GtE: operator.ge}

    def visit(node):
        if isinstance(node, ast.Constant) and type(node.value) in (int, float, bool, str):
            return node.value
        if isinstance(node, ast.Name) and node.id == "value":
            return value
        if isinstance(node, ast.BinOp) and type(node.op) in arithmetic:
            left, right = visit(node.left), visit(node.right)
            if type(left) not in (int, float) or type(right) not in (int, float):
                raise ValueError("Arithmetic requires numbers")
            result = arithmetic[type(node.op)](left, right)
            if not math.isfinite(result) or abs(result) > 1e100:
                raise ValueError("Arithmetic result exceeds limit")
            return result
        if isinstance(node, ast.UnaryOp):
            result = visit(node.operand)
            if isinstance(node.op, ast.Not):
                return not result
            if type(result) in (int, float) and isinstance(node.op, (ast.USub, ast.UAdd)):
                return -result if isinstance(node.op, ast.USub) else result
        if isinstance(node, ast.BoolOp) and isinstance(node.op, (ast.And, ast.Or)):
            for operand in node.values:
                result = visit(operand)
                if bool(result) == isinstance(node.op, ast.Or):
                    return result
            return result
        if isinstance(node, ast.Compare):
            left = visit(node.left)
            for op, other in zip(node.ops, node.comparators):
                if type(op) not in comparisons:
                    raise ValueError("Unsupported comparison")
                right = visit(other)
                if not comparisons[type(op)](left, right):
                    return False
                left = right
            return True
        raise ValueError("Unsupported expression; calls and attribute access are forbidden")

    return visit(tree.body)


def transform_data(params):
    values = params["input_data"]
    if not isinstance(values, list) or len(values) > 10_000:
        raise ValueError("Transform requires a bounded list")
    _json_bytes(values)
    kind, config = params["transformation"], params.get("config", {})
    if kind == "filter":
        decisions = [_evaluate(config["condition"], value) for value in values]
        if any(type(decision) is not bool for decision in decisions):
            raise ValueError("Filter conditions must produce booleans")
        output = [value for value, keep in zip(values, decisions) if keep]
    elif kind == "map":
        output = [_evaluate(config["expression"], value) for value in values]
    elif kind == "aggregate":
        operations = {"sum": sum, "min": min, "max": max, "count": len,
                      "mean": lambda items: sum(items) / len(items)}
        operation = config.get("operation", "sum")
        if operation not in operations or any(type(v) not in (int, float) for v in values):
            raise ValueError("Unsupported numeric aggregation")
        output = operations[operation](values)
    else:
        raise ValueError("Unsupported transformation")
    _json_bytes(output)
    return {"success": True, "transformation": kind, "output_data": output,
            "output_count": len(output) if isinstance(output, list) else 1}


def generate_report(params):
    from database import SimulationRun, get_engine
    from sqlalchemy.orm import Session
    ids = params["simulation_ids"]
    if not isinstance(ids, list) or not ids or len(ids) > 1000:
        raise ValueError("Report requires one to 1000 simulation IDs")
    engine = get_engine()
    try:
        with Session(engine) as session:
            rows = session.query(SimulationRun).filter(SimulationRun.id.in_(ids)).all()
            if {row.id for row in rows} != set(ids):
                raise ValueError("Requested simulation data does not exist")
            payload = {"report_type": params["report_type"], "simulations": [
                {"id": row.id, "time_series": row.time_series}
                for row in sorted(rows, key=lambda r: r.id)
            ]}
    finally:
        engine.dispose()
    raw = _json_bytes(payload)
    form = params.get("format", "json")
    if form == "json":
        content = raw
    elif form == "html":
        content = ("<!doctype html><meta charset=utf-8><title>Simulation report</title>"
                   "<h1>Simulation report</h1><pre>" +
                   html.escape(raw.decode("utf-8")) + "</pre>").encode("utf-8")
    elif form == "pdf":
        from reportlab.platypus import SimpleDocTemplate, Preformatted
        from reportlab.lib.styles import getSampleStyleSheet
        buffer = io.BytesIO()
        SimpleDocTemplate(buffer, pageCompression=0).build([
            Preformatted(json.dumps(payload, indent=2, ensure_ascii=True),
                         getSampleStyleSheet()["Code"], maxLineLength=90)
        ])
        content = buffer.getvalue()
    else:
        raise ValueError("Unsupported report format")
    identifier, path = persist("report", payload, extension=form, content=content)
    return {"success": True, "status": "created", "report_id": identifier,
            "format": form, "path": path}


def call_webhook(params):
    status, response = request_json(params["url"], params.get("method", "POST"),
                                    params.get("data"), params.get("headers"))
    return {"success": True, "status": "accepted", "url": params["url"],
            "status_code": status, "response": response}
