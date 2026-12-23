"""Guided preparation and simultaneous stability: virtual time, no serial hardware."""
import asyncio
import copy
from unittest.mock import AsyncMock, Mock

import pytest
import yaml
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.experiment import executor as execution, guided, parser
from src.experiment.actions import WaitCondition, WaitType
from src.experiment.editor import validate_source
from src.web.api import experiments, guided as api
from test_guided import FakeManager, spec
from test_automation_safety_fixes import fake_clock

real_stability_wait = execution.StepExecutor._wait_heater_pair_stable

def stable_wait(**changes):
    return WaitCondition(**{**dict(type=WaitType.HEATER_PAIR_STABLE, seconds=30, tolerance=3, timeout=600,
        targets=[dict(device_id='heater1', target_temperature=30),
                 dict(device_id='heater2', target_temperature=40)]), **changes})


@pytest.mark.parametrize('profile,first_stable', [('boundary', 0), ('overshoot', 10),
                                                ('alternating', 12), ('reset', 21)])
def test_both_heaters_need_one_continuous_window(monkeypatch, profile, first_stable):
    clock = fake_clock(monkeypatch)
    samples = []
    def read(did):
        second = round(clock.now, 2)
        samples.append((second, did))
        target = 30 if did == 'heater1' else 40
        delta = 3 if did == 'heater1' else -3
        if profile == 'overshoot' and 1 <= second < 10:
            delta = 4
        if profile == 'alternating' and second < 12:
            delta = 4 if (did == 'heater1') == (int(second) % 2 == 0) else 0
        if profile == 'reset' and 20 <= second < 21 and did == 'heater2':
            delta = -4
        return dict(pv=target+delta, sv=target)
    executor = execution.StepExecutor(Mock(read_heater_data=read))
    assert asyncio.run(executor._wait_condition(stable_wait()))
    assert first_stable + 30 <= clock.now < first_stable + 31.1
    assert [did for _, did in samples[:2]] == ['heater1', 'heater2']


@pytest.mark.parametrize('bad', [None, float('nan'), float('inf'), True, '30', -1])
def test_invalid_temperature_blocks_feed(monkeypatch, bad):
    fake_clock(monkeypatch)
    executor = execution.StepExecutor(Mock(read_heater_data=Mock(return_value=dict(pv=bad))))
    assert not asyncio.run(executor._wait_condition(stable_wait()))


@pytest.mark.parametrize('failure', [IOError('read failed'), dict(pv=30, read_ok=False), dict(pv=30, fault_code=1)])
def test_stability_read_failure_stops(monkeypatch, failure):
    fake_clock(monkeypatch)
    read = Mock(side_effect=failure) if isinstance(failure, Exception) else Mock(return_value=failure)
    executor = execution.StepExecutor(Mock(read_heater_data=read))
    assert not asyncio.run(executor._wait_condition(stable_wait()))
    assert '读取失败' in executor.last_error


def test_stability_timeout_and_stop(monkeypatch):
    clock = fake_clock(monkeypatch)
    executor = execution.StepExecutor(Mock(read_heater_data=Mock(return_value=dict(pv=0))))
    assert not asyncio.run(executor._wait_condition(stable_wait(timeout=2)))
    assert clock.now < 3.1
    executor.set_stop_checker(lambda: True)
    before = clock.now
    assert not asyncio.run(executor._wait_condition(stable_wait()))
    assert clock.now == before


def test_pause_discards_previous_stability_window(monkeypatch):
    clock = fake_clock(monkeypatch)
    paused = False
    did_pause = False
    executor = execution.StepExecutor(Mock(read_heater_data=lambda did: dict(pv=30 if did == 'heater1' else 40)))
    executor.set_pause_checker(lambda: paused)
    async def sleep(seconds):
        nonlocal paused, did_pause
        clock.now += seconds
        if not did_pause and clock.now >= 20:
            paused = True
            did_pause = True
            executor.notify_pause(True)
        elif paused:
            clock.now += 100
            paused = False
            executor.notify_pause(False)
    monkeypatch.setattr(execution.asyncio, 'sleep', sleep)
    assert asyncio.run(executor._wait_condition(stable_wait(timeout=60)))
    assert clock.now >= 150
    assert 50 <= executor._wait_clock() < 51.1


def test_pause_during_read_never_completes_stability(monkeypatch):
    clock = fake_clock(monkeypatch)
    interrupted = False
    executor = execution.StepExecutor(Mock())
    def read(did):
        nonlocal interrupted
        if clock.now >= 30 and not interrupted:
            interrupted = True
            executor.notify_pause(True)
            clock.now += 50
            executor.notify_pause(False)
        return dict(pv=30 if did == 'heater1' else 40)
    executor._dm.read_heater_data = read
    assert asyncio.run(executor._wait_condition(stable_wait()))
    assert clock.now >= 110


def test_generated_wait_and_parser_contract():
    data = guided.recipe(spec().rows()[0], spec(), 'test', 0)
    step = next(s for s in data['steps'] if s['id'] == 'heat_both_stable')
    assert step['wait']['tolerance'] == 5
    assert step['wait']['seconds'] == 30
    assert step['wait']['timeout'] == 3600
    assert validate_source(yaml.safe_dump(data))['valid']
    for change in (dict(targets=[]), dict(seconds=0), dict(timeout=0), dict(tolerance=True),
                   dict(targets=[dict(device_id='heater1', target_temperature=30)]*2),
                   dict(targets=[dict(device_id='pump1', target_temperature=30), dict(device_id='heater2', target_temperature=30)])):
        bad = copy.deepcopy(step)
        bad['wait'].update(change)
        with pytest.raises(ValueError):
            parser.parse_experiment_data(dict(steps=[bad]))
    for change in (dict(enabled=False), dict(on_error='skip')):
        with pytest.raises(ValueError):
            parser.parse_experiment_data(dict(steps=[{**step, **change}]))
    unknown = copy.deepcopy(step)
    unknown['wait']['targets'][0]['device_id'] = 'unknown'
    result = validate_source(yaml.safe_dump(dict(steps=[unknown])))
    assert result['valid'] and any('unknown' in w['message'] for w in result['warnings'])


@pytest.mark.parametrize('delta,success', [(-5, True), (5, True), (5.01, False)])
def test_generated_heater_gate_accepts_five_degrees_for_thirty_seconds(monkeypatch, delta, success):
    data = guided.recipe(spec().rows()[0], spec(), 'test', 0)
    condition = next(s.wait for s in parser.parse_experiment_data(data)['steps'] if s.id == 'heat_both_stable')
    condition.timeout = 31
    clock = fake_clock(monkeypatch)
    executor = execution.StepExecutor(Mock(read_heater_data=lambda did: dict(pv=30 + delta)))
    assert asyncio.run(executor._wait_condition(condition)) is success
    assert 30 <= clock.now < 32.1
    assert executor.activity.snapshot()['stable_required_seconds'] == 30


@pytest.fixture
def prepared_env(tmp_path, monkeypatch):
    from test_guided import fast_timed_flow
    monkeypatch.setattr(execution.StepExecutor, "_run_timed_flow", fast_timed_flow)
    monkeypatch.setattr('serial.Serial.open', Mock(side_effect=AssertionError('Real hardware forbidden')))
    monkeypatch.setattr('src.experiment.experiment_logger.LOGS_DIR', tmp_path/'logs')
    monkeypatch.setattr('src.experiment.experiment_logger.write_sample_record', Mock(return_value=True))
    monkeypatch.setattr(guided, 'BATCH_DIR', tmp_path/'batches')
    monkeypatch.setattr(experiments, '_engines', {})
    monkeypatch.setattr(api, '_engines', experiments._engines)
    monkeypatch.setattr(api, '_batches', {})
    monkeypatch.setattr(experiments, '_source_lock', asyncio.Lock())
    monkeypatch.setattr(execution.StepExecutor, '_wait_heater_pair_stable', AsyncMock(return_value=True))


def test_initialization_parameters_order_once_per_batch(prepared_env):
    async def run():
        dm = FakeManager()
        command = dm.syringe_command
        calls = []
        def record(did, params, owner):
            calls.append((did, params.copy()))
            return command(did, params, owner)
        dm.syringe_command = record
        request = spec(repeats=2, initialization_a=dict(direction='Y', initialization_code=17))
        batch = guided.GuidedBatch(dm, request)
        await batch.start(prime_only=True)
        await batch.task
        assert batch.record['phase'] == 'ready'
        assert [(did, p['action']) for did, p in calls[:2]] == [('syringe_pump1', 'initialize'), ('syringe_pump2', 'initialize')]
        assert calls[0][1]['direction'] == 'Y' and calls[0][1]['initialization_code'] == 17
        assert calls[0][1]['confirm'] is True
        assert calls[2][1]['action'] == 'aspirate'
        await batch.begin_experiments(request)
        await batch.task
        assert batch.state.value == 'completed'
        assert len([p for _, p in calls if p['action'] == 'initialize']) == 2
        assert len(batch.record['groups']) == 2
    asyncio.run(run())


def test_guided_batch_initializes_each_pump_once_through_busy_code_7(prepared_env, tmp_path):
    from types import SimpleNamespace
    from src.devices.syringe_pump import SyringePumpDevice
    from src.utils.config import SyringePumpConfig
    from src.web.syringe_control import SyringeController
    from test_syringe_pump import InitializingProtocol

    async def run():
        dm = FakeManager()
        for did in dm.syringes:
            config = SyringePumpConfig(device_id=did)
            device = SyringePumpDevice(config)
            device.handle = SimpleNamespace(is_open=True)
            device.protocol = InitializingProtocol()
            dm.syringes[did] = SyringeController(config, tmp_path, device)
        def command(did, params, owner):
            dm.calls.append((params['action'], did))
            return dm.syringe(did).command(params, owner)
        dm.syringe_command = command
        request = spec(initialization_b=dict(direction='Z', initialization_code=17))
        await guided.preflight(dm, request, before_initialization=True)
        batch = guided.GuidedBatch(dm, request)
        await batch.start()
        await batch.task
        assert batch.state.value == 'completed', batch.record.get('error')
        assert batch.record['priming']['completed_cycles'] == [request.prime_cycles]*2
        steps = batch.record['priming']['steps']
        for index, did in enumerate(dm.syringes):
            assert dm.calls.count(('initialize', did)) == 1
            result = steps[index+1]['device_result']
            assert result['action']['result'] == 'completed'
            assert result['position_trusted'] and result['position'] == 0
            assert result['valve_position'] == 0
        syringe_calls = [c for c in dm.calls if c[0] in ('initialize', 'aspirate', 'dispense')]
        assert syringe_calls[:3] == [('initialize', 'syringe_pump1'),
                                     ('initialize', 'syringe_pump2'), ('aspirate', 'syringe_pump1')]
        assert batch.record['groups'][0]['state'] == 'completed'
    asyncio.run(run())


@pytest.mark.parametrize('failure', ['read_error', 'timeout'])
def test_stability_failure_blocks_formal_feed_in_real_batch(prepared_env, monkeypatch, failure):
    fake_clock(monkeypatch)
    monkeypatch.setattr(execution.asyncio, 'get_running_loop', asyncio.get_running_loop, raising=False)
    async def run():
        dm = FakeManager()
        batch = guided.GuidedBatch(dm, spec(precursor_timeout=2))
        await batch.start(prime_only=True)
        await batch.task
        assert batch.record['phase'] == 'ready'
        start = len(dm.calls)
        monkeypatch.setattr(execution.StepExecutor, '_wait_heater_pair_stable', real_stability_wait)
        dm.read_heater_data = Mock(side_effect=IOError('sensor failed')) if failure == 'read_error' else Mock(return_value=dict(pv=0))
        await batch.begin_experiments(spec(precursor_timeout=2))
        await batch.task
        assert batch.state.value == 'failed'
        assert not any(c[0] in ('aspirate', 'dispense', 'microwave_start', 'pump_start') for c in dm.calls[start:])
        assert all(('heater_stop', did) in dm.calls[start:] for did in ('heater1', 'heater2'))
    asyncio.run(run())


@pytest.mark.parametrize('failed_pump', ['syringe_pump1', 'syringe_pump2'])
@pytest.mark.parametrize('failure', ['exception', 'bad_zero'])
@pytest.mark.parametrize('prime_only', [True, False])
def test_initialization_failure_prevents_aspiration(prepared_env, failed_pump, failure, prime_only):
    async def run():
        dm = FakeManager()
        command = dm.syringe_command
        def fail(did, params, owner):
            if did == failed_pump and params['action'] == 'initialize' and failure == 'exception':
                raise IOError('initialization failed')
            result = command(did, params, owner)
            if did == failed_pump and params['action'] == 'initialize' and failure == 'bad_zero':
                dm.syringes[did].position = 100
            return result
        dm.syringe_command = fail
        batch = guided.GuidedBatch(dm, spec())
        await batch.start(prime_only=prime_only)
        await batch.task
        assert batch.state.value == 'failed'
        assert batch.record['recovery_required']
        assert not any(c[0] in ('aspirate', 'dispense', 'heat', 'microwave_start') for c in dm.calls)
        assert all(('syringe_stop', did) in dm.calls for did in dm.syringes)
    asyncio.run(run())


def test_automatic_start_rechecks_trusted_zero_after_priming(prepared_env):
    async def run():
        dm = FakeManager()
        stop = dm.stop_pump_channel
        def changed_zero(did, channel):
            result = stop(did, channel)
            dm.syringes['syringe_pump1'].position = 100
            return result
        dm.stop_pump_channel = changed_zero
        batch = guided.GuidedBatch(dm, spec())
        await batch.start()
        await batch.task
        assert batch.state.value == 'failed'
        assert batch.record['recovery_required']
        assert not batch.record['groups']
        assert not any(c[0] == 'microwave_start' for c in dm.calls)
        assert not batch.executor._active_heaters
    asyncio.run(run())


def test_stop_during_automatic_priming_never_starts_formal_experiment(prepared_env):
    async def run():
        dm = FakeManager()
        command = dm.syringe_command
        batch = guided.GuidedBatch(dm, spec())
        def stop_after_initialization(did, params, owner):
            result = command(did, params, owner)
            batch.request_stop()
            return result
        dm.syringe_command = stop_after_initialization
        await batch.start()
        await batch.task
        assert batch.record['recovery_required']
        assert not batch.record['groups']
        assert not any(c[0] in ('aspirate', 'heat', 'microwave_start') for c in dm.calls)
    asyncio.run(run())


@pytest.mark.parametrize('fault,allowed', [(0, True), (7, True), (1, False), (9, False), (10, False)])
def test_preflight_only_preparation_allows_uninitialized(prepared_env, fault, allowed):
    dm = FakeManager()
    dm.syringes['syringe_pump1'].read = lambda: dict(read_ok=True, busy=False, fault_code=fault,
        initialized=False, position_trusted=False, position=100)
    if allowed:
        asyncio.run(guided.preflight(dm, spec(), before_initialization=True))
    else:
        with pytest.raises(ValueError):
            asyncio.run(guided.preflight(dm, spec(), before_initialization=True))
    with pytest.raises(ValueError):
        asyncio.run(guided.preflight(dm, spec()))
    assert not dm.calls


def test_signature_and_explicit_initialization_confirmation(prepared_env):
    request = spec()
    original = guided.priming_signature(request)
    assert original != guided.priming_signature(spec(initialization_b=dict(direction='Y', initialization_code=17)))
    assert original == guided.priming_signature(spec(initialization_confirmed=False))
    with pytest.raises(ValueError):
        spec(initialization_a=dict(direction='Z', initialization_code=True))
    with pytest.raises(ValueError):
        spec(initialization_a=dict(direction='Z', initialization_code=3))
    app = FastAPI()
    dm = FakeManager()
    app.state.device_manager = dm
    app.include_router(api.router, prefix='/api')
    with TestClient(app) as client:
        body = request.model_dump()
        body.pop('initialization_a')
        assert client.post('/api/guided/prime', json=body).status_code == 422
        body = spec(initialization_confirmed=False).model_dump()
        assert client.post('/api/guided/prime', json=body).status_code == 409
    assert not dm.calls


@pytest.mark.parametrize('failure', ['read_error', 'timeout'])
def test_heated_priming_stability_failure_blocks_all_liquid(prepared_env, monkeypatch, failure):
    fake_clock(monkeypatch)
    monkeypatch.setattr(execution.asyncio, 'get_running_loop', asyncio.get_running_loop, raising=False)
    monkeypatch.setattr(execution.StepExecutor, '_wait_heater_pair_stable', real_stability_wait)
    async def run():
        dm = FakeManager()
        dm.read_heater_data = Mock(side_effect=IOError('sensor failed')) if failure == 'read_error' else Mock(return_value=dict(pv=0))
        batch = guided.GuidedBatch(dm, spec(precursor_timeout=2))
        await batch.start()
        await batch.task
        assert batch.state.value == 'failed'
        assert not any(c[0] in ('aspirate', 'dispense', 'microwave_start', 'pump_start') for c in dm.calls)
        assert all(('heater_stop', did) in dm.calls for did in ('heater1', 'heater2'))
    asyncio.run(run())


def test_hot_priming_liquid_cannot_drain_and_stop_cleans_heaters(prepared_env):
    async def run():
        dm = FakeManager()
        original = dm.syringe_command
        def warm_liquid(did, params, owner):
            result = original(did, params, owner)
            if params['action'] == 'dispense':
                dm.temperature = 110
            return result
        dm.syringe_command = warm_liquid
        batch = guided.GuidedBatch(dm, spec())
        await batch.start()
        from test_guided import until
        await until(lambda: batch.record.get('last_step') == 'prime_recheck_temperature')
        assert not any(c[0] == 'pump_start' for c in dm.calls)
        assert batch.executor._active_heaters == {'heater1', 'heater2'}
        assert await batch.stop()
        assert not batch.executor._active_heaters
        assert not batch.record['groups']
    asyncio.run(run())


@pytest.mark.parametrize('value', [None, -1, 1441, 0.001, float('inf'), True])
def test_precharge_heat_minutes_reject_invalid(value):
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        spec(prime_heat_minutes=value)


def test_precharge_time_required_and_changes_signature():
    from pydantic import ValidationError
    body=spec().model_dump()
    del body['prime_heat_minutes']
    with pytest.raises(ValidationError):
        guided.GuidedRequest(**body)
    assert guided.priming_signature(spec(prime_heat_minutes=30)) != guided.priming_signature(spec(prime_heat_minutes=45))


def test_precharge_heating_delay_starts_at_target_with_independent_timeout(prepared_env, monkeypatch):
    clock=fake_clock(monkeypatch)
    monkeypatch.setattr(execution.asyncio, 'get_running_loop', asyncio.get_running_loop, raising=False)
    monkeypatch.setattr(execution.StepExecutor, '_wait_heater_pair_stable', real_stability_wait)
    async def run():
        request=spec(prime_heat_minutes=30, precursor_timeout=60)
        steps=guided.priming_recipe(request,'timing')['steps']
        ids=[s['id'] for s in steps]
        assert ids.index('prime_heat_1_start') < ids.index('prime_heat_both_reached') < ids.index('prime_heat_duration') < ids.index('prime_cycle_1_aspirate')
        delay=parser.parse_experiment_data(dict(steps=[steps[ids.index('prime_heat_duration')]]))['steps'][0]
        reached=parser.parse_experiment_data(dict(steps=[steps[ids.index('prime_heat_both_reached')]]))['steps'][0]
        def read(did):
            return dict(pv=30 if did == 'heater1' or clock.now >= 5 else 29.9)
        dm=Mock(read_heater_data=Mock(side_effect=read))
        executor=execution.StepExecutor(dm)
        assert await executor._wait_condition(reached.wait)
        assert 5 <= clock.now < 6.1
        reads=dm.read_heater_data.call_count
        # The established dwell remains a fixed timer; temperature drift adds no time.
        dm.read_heater_data.side_effect=AssertionError('No temperature polling during dwell')
        start=clock.now
        assert await executor._wait_condition(delay.wait)
        assert 1800 <= clock.now-start < 1801
        assert dm.read_heater_data.call_count == reads
        assert reached.wait.timeout == 60
        formal=guided.recipe(request.rows()[0],request,'timing',0)['steps']
        assert not any(s['id']=='prime_heat_duration' for s in formal)
        assert next(s for s in formal if s['id']=='heat_both_stable')['wait']['timeout']==60
        assert next(s for s in formal if s['id']=='microwave_start')['wait']['timeout']==600
    asyncio.run(run())


def test_stop_during_precharge_heat_delay_blocks_priming(prepared_env):
    async def run():
        from test_guided import until
        dm=FakeManager()
        batch=guided.GuidedBatch(dm,spec(prime_heat_minutes=30))
        await batch.start()
        await until(lambda: batch.record.get('last_step')=='prime_heat_duration')
        assert batch.executor._active_heaters=={'heater1','heater2'}
        assert not any(c[0] in ('aspirate','dispense') for c in dm.calls)
        await batch.pause()
        assert batch.executor._active_heaters=={'heater1','heater2'}
        assert await batch.stop()
        assert not batch.executor._active_heaters
        assert not any(c[0] in ('aspirate','dispense') for c in dm.calls)
    asyncio.run(run())


@pytest.mark.parametrize('name', [None, '', '   ', '字'*81, 'a\nb', 'a\tb', 'a\x00b', 'a\u2028b', 123])
def test_name_rejected_at_all_api_boundaries(name):
    app = FastAPI()
    dm = FakeManager()
    app.state.device_manager = dm
    app.include_router(api.router, prefix='/api')
    with TestClient(app) as client:
        body = spec().model_dump()
        body['experiment_name'] = name
        for endpoint in ('preview', 'prime', 'start'):
            assert client.post('/api/guided/'+endpoint, json=body).status_code == 422
        del body['experiment_name']
        assert client.post('/api/guided/start', json=body).status_code == 422
    assert not dm.calls


def test_name_trims_and_flows_into_plan_without_replacing_identifiers():
    request = spec(experiment_name='  脱气对比 🧪  ')
    assert request.experiment_name == '脱气对比 🧪'
    a = guided.GuidedBatch(FakeManager(), request)
    b = guided.GuidedBatch(FakeManager(), request)
    assert a.batch_id != b.batch_id
    assert a.record['experiment_name'] == request.experiment_name
    assert a.priming['name'] == '脱气对比 🧪 · 预充'
    assert a.recipes[0]['name'] == '脱气对比 🧪 · 第 1 组'
    assert a.recipes[0]['metadata']['experiment_name'] == request.experiment_name
    assert a.recipes[0]['metadata']['batch_id'] == a.batch_id
    assert a.recipes[0]['metadata']['sample_index'] == 1
    assert guided.priming_signature(request) != guided.priming_signature(spec(experiment_name='另一次'))
    assert spec(experiment_name='字'*80).experiment_name == '字'*80
