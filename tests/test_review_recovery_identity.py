"""Recovery decisions must stay bound to the original record, even on I/O failure."""
import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException

from src.experiment import guided, microwave_program
from src.web.api import guided as batches, microwave_program as programs


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setattr(batches, '_batches', {})
    monkeypatch.setattr(batches, '_source_lock', asyncio.Lock())
    monkeypatch.setattr(programs, '_runs', {})
    monkeypatch.setattr('serial.Serial.open', Mock(side_effect=AssertionError('No hardware')))


@pytest.mark.parametrize('kind', ['guided', 'microwave'])
@pytest.mark.parametrize('bad', ['identity', 'root', 'flags', 'state', 'details'])
def test_invalid_checkpoint_blocks_recovery_and_preserves_files(kind, bad):
    is_batch = kind == 'guided'
    directory = guided.BATCH_DIR if is_batch else microwave_program.PROGRAM_DIR
    key, prefix = ('batch_id', 'guided_') if is_batch else ('program_id', 'mwprogram_')
    identity = prefix + 'a' * 32
    record = dict(state='failed', recovery_required=True, cleanup_required=False,
                  device_id='microwave1', request={}, created_at='2026-12-13', **{key: identity})
    if bad == 'identity':
        record[key] = prefix + 'b' * 32
    elif bad == 'root':
        record = []
    elif bad == 'flags':
        record['recovery_required'] = 0
    elif bad == 'state':
        record['state'] = []
    else:
        record.update(groups=[None], device_id=None)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (identity + '.json')
    content = json.dumps(record).encode()
    path.write_bytes(content)
    confirm = (batches.RecoveryConfirmation(devices_stopped_confirmed=True) if is_batch else
               programs.ProgramRecoveryConfirmation(devices_stopped_confirmed=True, program_id=identity))
    with pytest.raises(HTTPException) as error:
        asyncio.run(batches.acknowledge_interrupted(identity, confirm) if is_batch
                    else programs.acknowledge('microwave1', confirm))
    assert error.value.status_code == 503
    with pytest.raises(HTTPException) as scan:
        (batches.records if is_batch else programs.records)()
    assert scan.value.status_code == 503
    assert list(directory.iterdir()) == [path] and path.read_bytes() == content


@pytest.mark.parametrize('live', [True, False])
def test_guided_ack_commit_failure_keeps_lock_then_retries(monkeypatch, live):
    bid = 'guided_' + 'a' * 32
    record = dict(batch_id=bid, state='failed', recovery_required=True, cleanup_required=False,
                  error='original failure', created_at='2026-12-13')
    guided.atomic_record(record)
    if live:
        batches._batches[bid] = SimpleNamespace(task=None, stop=AsyncMock(return_value=True),
            record=record, snapshot=lambda: dict(record), directory=None)
    confirm = batches.RecoveryConfirmation(devices_stopped_confirmed=True)
    with monkeypatch.context() as fault:
        fault.setattr(guided, 'atomic_record', Mock(side_effect=OSError('locked')))
        with pytest.raises(HTTPException) as exc:
            asyncio.run(batches.acknowledge_interrupted(bid, confirm))
        assert exc.value.status_code == 503
        assert record['recovery_required'] and batches.read_record(bid)['recovery_required']
    result = asyncio.run(batches.acknowledge_interrupted(bid, confirm))
    assert not result['recovery_required'] and not batches.read_record(bid)['recovery_required']
    assert result['error'] == 'original failure'


def test_plan_must_match_checkpoint():
    bid = 'guided_' + 'a' * 32
    guided.atomic_record(dict(batch_id=bid, state='completed', created_at='2026-12-13'))
    folder = guided.BATCH_DIR / 'plans'
    folder.mkdir()
    (folder / (bid + '.json')).write_text(json.dumps({'batch_id': 'guided_' + 'b' * 32}))
    with pytest.raises(HTTPException) as exc:
        asyncio.run(batches.saved_plan(bid))
    assert exc.value.status_code == 503
