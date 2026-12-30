"""Regression evidence for recovered code, not fabricated operation receipts."""

import json
from pathlib import Path

import pytest
from sqlalchemy.orm import Session

from database import Base, SimulationRun, get_engine
from task_effects import (
    call_webhook, generate_report, post_social, request_json, schedule_post,
    send_email, send_notification, send_sms, transform_data,
)


def test_database_never_uses_application_connection(monkeypatch):
    monkeypatch.delenv("LEGACY_DATABASE_URL", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql://synthetic@invalid.invalid/app")
    with pytest.raises(ValueError, match="application DATABASE_URL is never used"):
        get_engine()


def test_database_failure_logs_do_not_include_private_parameters(capsys):
    from db_error_handling import safe_db_operation
    from sqlalchemy.exc import OperationalError

    @safe_db_operation("synthetic operation")
    def failing_operation():
        raise OperationalError("synthetic statement", {"private": "synthetic-private-marker"},
                               Exception("synthetic-private-marker"))

    assert failing_operation() is None
    captured = capsys.readouterr()
    assert "connection error" in captured.out
    assert "synthetic-private-marker" not in captured.out + captured.err


@pytest.mark.parametrize("operation,config,params", [
    (send_email, "LEGACY_SMTP_HOST", {"to": "receiver@example.invalid",
                                    "subject": "test", "body": "test"}),
    (send_sms, "LEGACY_SMS_ENDPOINT", {"to": "+10000000000", "message": "test"}),
    (lambda p: post_social("twitter", p), "LEGACY_TWITTER_ENDPOINT", {"message": "test"}),
    (lambda p: post_social("linkedin", p), "LEGACY_LINKEDIN_ENDPOINT", {"message": "test"}),
    (send_notification, "LEGACY_TASK_OUTPUT_DIR",
     {"user_id": "synthetic", "title": "test", "message": "test"}),
])
def test_unconfigured_effect_cannot_claim_success(task_receivers, monkeypatch,
                                                operation, config, params):
    monkeypatch.delenv(config)
    with pytest.raises(RuntimeError):
        operation(params)
    assert task_receivers["http"] == []
    assert task_receivers["mail"] == []


@pytest.mark.parametrize("path", ["/failure", "/no-receipt"])
def test_provider_failure_is_not_a_delivery_receipt(task_receivers, monkeypatch, path):
    monkeypatch.setenv("LEGACY_SMS_ENDPOINT", task_receivers["url"] + path)
    with pytest.raises(RuntimeError):
        send_sms({"to": "+10000000000", "message": "synthetic"})
    assert task_receivers["http"][-1]["data"]["message"] == "synthetic"


@pytest.mark.parametrize("platform", ["twitter", "linkedin"])
def test_social_receipt_corresponds_to_actual_http_submission(task_receivers, platform):
    result = post_social(platform, {"message": "synthetic local test"})
    assert result["post_id"] == "accepted-1"
    assert result["status"] == "accepted"
    assert task_receivers["http"] == [{
        "path": "/" + platform,
        "data": {"message": "synthetic local test", "visibility": "public", "media_urls": []},
    }]


def test_smtp_message_contains_requested_body_and_recipient(task_receivers):
    from email import message_from_bytes
    result = send_email({"to": "recipient@example.invalid", "subject": "Real submission",
                         "body": "Synthetic test body"})
    assert result["status"] == "accepted"
    assert len(task_receivers["mail"]) == 1
    received = message_from_bytes(task_receivers["mail"][0])
    assert received["To"] == "recipient@example.invalid"
    assert received["Message-ID"] == result["message_id"]
    assert "Synthetic test body" in received.get_payload()


def test_notification_has_durable_payload_not_a_fabricated_id(task_receivers):
    payload = {"user_id": "synthetic", "title": "test", "message": "payload"}
    result = send_notification(payload)
    assert result["status"] == "queued"
    stored = Path(result["path"])
    assert json.loads(stored.read_text()) == {**payload, "priority": "normal"}
    assert stored.stat().st_mode & 0o777 == 0o600
    assert result["notification_id"] in stored.name


def test_schedule_is_persisted_and_does_not_claim_posting(task_receivers):
    payload = {"platform": "twitter", "message": "future test",
               "scheduled_time": "2099-01-01T00:00:00Z"}
    result = schedule_post(payload)
    assert result["status"] == "queued"
    assert json.loads(Path(result["path"]).read_text()) == payload
    assert task_receivers["http"] == []


@pytest.mark.parametrize("form", ["json", "html", "pdf"])
def test_report_contains_real_persisted_simulation_data(task_receivers, form):
    engine = get_engine()
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(SimulationRun(id=7, config_id=1, time_series={"N": [117, 119]}))
        session.commit()
    engine.dispose()
    result = generate_report({"simulation_ids": [7], "report_type": "summary", "format": form})
    data = Path(result["path"]).read_bytes()
    assert result["status"] == "created"
    assert b"117" in data and b"119" in data
    if form == "pdf":
        assert data.startswith(b"%PDF-")
        assert b"xref" in data and data.rstrip().endswith(b"%%EOF")
    elif form == "json":
        assert json.loads(data)["simulations"] == [{"id": 7, "time_series": {"N": [117, 119]}}]
    else:
        assert data.startswith(b"<!doctype html>")


def test_missing_simulation_cannot_produce_successful_report(task_receivers):
    engine = get_engine()
    Base.metadata.create_all(engine)
    engine.dispose()
    with pytest.raises(ValueError, match="does not exist"):
        generate_report({"simulation_ids": [99], "report_type": "summary", "format": "pdf"})
    assert not task_receivers["output"].exists()


@pytest.mark.parametrize("expression", [
    "__import__('os').getcwd()", "value.__class__", "[value for value in [1]]",
    "value ** 999999999",
])
def test_transform_does_not_execute_python_code(expression):
    with pytest.raises(ValueError):
        transform_data({"input_data": [1], "transformation": "map",
                        "config": {"expression": expression}})


@pytest.mark.parametrize("kind,config,expected", [
    ("filter", {"condition": "value > 2"}, [3, 4, 5]),
    ("map", {"expression": "value * 2"}, [2, 4, 6, 8, 10]),
    ("aggregate", {"operation": "sum"}, 15),
])
def test_transforms_return_actual_computed_values(kind, config, expected):
    assert transform_data({"input_data": [1, 2, 3, 4, 5], "transformation": kind,
                           "config": config})["output_data"] == expected


def test_unapproved_http_origin_is_refused_without_sending(task_receivers):
    with pytest.raises(ValueError, match="not explicitly allowed"):
        request_json("https://example.invalid/webhook", data={"synthetic": True})
    assert task_receivers["http"] == []


def test_webhook_receipt_has_actual_response_status_and_payload(task_receivers):
    result = call_webhook({"url": task_receivers["url"] + "/webhook",
                           "method": "POST", "data": {"synthetic": True}})
    assert result["status_code"] == 201
    assert result["response"] == {"id": "accepted-1"}
