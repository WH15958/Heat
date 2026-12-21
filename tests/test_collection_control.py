"""Paired manual controls tested against fake devices; never open serial ports."""
import threading
from types import SimpleNamespace
from concurrent.futures import ThreadPoolExecutor

import pytest

from src.utils.config import ConfigManager, SystemConfig, TurntableConfig
from src.web.collection_control import CollectionAxisController
from src.web.turntable_control import TurntableController
from src.web.turntable_commands import CollectionCommand
from test_turntable_controller import FakeDevice, clock, no_hardware


class Platform(FakeDevice):
    speed = 0

    def read_status(self):
        state = super().read_status()
        state['speed_raw'] = self.speed
        self.snapshot = state
        return state

    def send_command(self, request):
        super().send_command(request)
        if request.action == 'stop' and self.stop_ok:
            self.speed = 0


@pytest.fixture
def pair(clock, monkeypatch):
    from src.web import collection_control, turntable_control
    monkeypatch.setattr(collection_control, 'time', turntable_control.time)
    rotation = CollectionAxisController(TurntableConfig(device_id='r', collection_axis='rotation',
        collection_peer='p', home_enabled=True, position_encoding_verified=True, action_timeout=180), FakeDevice())
    radial = CollectionAxisController(TurntableConfig(device_id='p', collection_axis='radial',
        collection_peer='r', position_encoding_verified=True, action_timeout=180), Platform())
    radial.lock = rotation.lock
    rotation.peer, radial.peer = radial, rotation
    for _ in range(3):
        clock.advance(.6)
        rotation.read(force=True); radial.read(force=True)
    return rotation, radial


@pytest.fixture
def startup(pair, clock):
    r, old = pair
    p = CollectionAxisController(old.config, Platform())
    p.lock, p.peer, r.peer = r.lock, r, p
    p.device.work_state = 0
    for n in range(3):
        clock.advance(.6)
        state = p.read(force=True)
        assert not state['stop_confirmed']
        if n < 2:
            assert not state.get('platform_zero_token')
    return r, p


def confirm_zero(p):
    return dict(action='confirm_platform_zero', expected_position=0,
                platform_zero_token=p.summary()['platform_zero_token'])


def test_platform_reset_needs_explicit_manual_confirmation(startup, clock):
    r, p = startup
    move = dict(action='select_ring', ring=2, expected_position=0)
    with pytest.raises(RuntimeError):
        p.command(move)
    with pytest.raises(RuntimeError):
        r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    confirm = confirm_zero(p)
    assert confirm['platform_zero_token']
    p.command(confirm)
    state = p.summary()
    assert state['platform_zero_confirmed'] and not state['stop_confirmed']
    assert not state['platform_zero_token'] and not p.device.commands and not r.device.commands
    with pytest.raises(RuntimeError):
        p.command(confirm)
    p.command(move)
    assert len(p.device.commands) == 1 and p.device.commands[0]['position'] == -147246
    assert not p.summary()['platform_zero_confirmed']
    settle(p, clock, -147246)
    assert p.summary()['stop_confirmed']


def test_reset_after_normal_operation_not_startup(pair, clock):
    r, p = pair
    p.device.work_state = 0
    for _ in range(4):
        clock.advance(.6)
        assert not p.read(force=True).get('platform_zero_token')
    with pytest.raises(RuntimeError):
        r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    assert not r.device.commands


@pytest.mark.parametrize('failure', ['position', 'speed', 'read', 'stop', 'peer', 'owner', 'token', 'reconnect', 'expired', 'peer_stop'])
def test_platform_reset_refuses_stale_or_unsafe_confirmation(startup, clock, failure):
    r, p = startup
    confirm = confirm_zero(p)
    if failure == 'position':
        p.device.position = -1
    elif failure == 'speed':
        p.device.speed = 1
    elif failure == 'read':
        p.device.reads.append(TimeoutError('offline'))
    elif failure == 'stop':
        p.device.stop_ok = False
        assert not p.stop()
    elif failure == 'peer':
        r.device.work_state = 1
    elif failure == 'owner':
        r.claim_guided_pair(object())
    elif failure == 'token':
        confirm['platform_zero_token'] = 'stale'
    elif failure == 'expired':
        clock.advance(6.1)
    elif failure == 'peer_stop':
        r.begin_stop(); r.end_stop()
    elif failure == 'reconnect':
        p.device.connected = False
        p.read(force=True)
        p.device.connected = True
        for _ in range(3):
            clock.advance(.6); p.read(force=True)
    with pytest.raises(RuntimeError):
        p.command(confirm)
    assert not p.summary()['platform_zero_confirmed']
    assert not r.device.commands
    assert all(command['action'] == 'stop' for command in p.device.commands)
    if failure == 'stop':
        assert p.summary()['motion_blocked'] and p.summary()['stop_required']
        assert not p.summary()['platform_zero_token']


@pytest.mark.parametrize('event', ['stop', 'reset_during_motion', 'offline', 'expired', 'guided'])
def test_manual_zero_never_substitutes_for_stop_or_automation(startup, clock, event):
    r, p = startup
    p.command(confirm_zero(p))
    move = dict(action='select_ring', ring=2, expected_position=0)
    if event == 'stop':
        p.device.stop_ok = False
        assert not p.stop()
    elif event == 'reset_during_motion':
        p.command(move)
        p.device.work_state = 0
        assert p.read(force=True)['stop_required']
    elif event == 'offline':
        p.device.reads.append(TimeoutError('offline'))
        p.read(force=True)
    elif event == 'expired':
        clock.advance(6.1)
    else:
        owner = object()
        r.claim_guided_pair(owner)
        with pytest.raises(RuntimeError):
            p.command(move, owner=owner)
    writes = len(p.device.commands)
    with pytest.raises(RuntimeError):
        p.command(move)
    assert len(p.device.commands) == writes
    assert not p.summary()['platform_zero_confirmed'] and not p.summary()['stop_confirmed']


def settle(c, clock, position):
    c.device.position = position
    c.device.work_state = 0x20
    for _ in range(3):
        clock.advance(.6); c.read(force=True)


@pytest.mark.parametrize('failure', ['recover', 'twice', 'other_error', 'stop', 'deadline', 'late', 'stop_during_retry'])
def test_guided_motion_status_retry_is_bounded(pair, clock, failure):
    r, p = pair
    owner = object()
    r.claim_guided_pair(owner)
    p.command(dict(action='select_ring', ring=2, expected_position=0), owner=owner)
    deadline = p.action['deadline']
    original = p.device.read_status
    calls = 0

    def read():
        nonlocal calls
        calls += 1
        if calls == 1:
            if failure == 'stop':
                r.begin_stop()
            if failure == 'deadline':
                clock.advance(p.config.action_timeout)
            raise OSError('broken link') if failure == 'other_error' else TimeoutError('missing reply')
        if failure == 'twice':
            raise TimeoutError('missing again')
        if failure == 'late':
            clock.advance(p.config.action_timeout)
        if failure == 'stop_during_retry':
            r.begin_stop()
        p.device.position = -147246
        p.device.work_state = 0x20
        return original()

    p.device.read_status = read
    result = p.read(force=True)
    assert p.action['deadline'] == deadline
    assert len(p.device.commands) == 1  # Never replay the movement.
    if failure == 'recover':
        assert result['read_ok'] and not result['stop_confirmed']
        assert p.action['status_retry']['result'] == 'received'
        assert p._stable_count == 1
        # Budget is shared with the stationary peer for this same segment.
        for _ in range(2):
            r.device.reads.append(TimeoutError('isolated timeout in segment'))
            count = r.device.read_count
            assert r.read(force=True)['read_ok']
            assert r.device.read_count == count + 2
        assert len(p.action['status_retries']) == 3
        assert len(result['action']['status_retries']) == 1  # Earlier snapshots stay historical.
        assert all(item['result'] == 'received' for item in p.action['status_retries'])
        r.device.reads.append(TimeoutError('fourth timeout in segment'))
        count = r.device.read_count
        exhausted = r.read(force=True)
        assert not exhausted['read_ok']
        assert 'r (' in exhausted['read_error']
        assert r.device.read_count == count + 1
    else:
        assert not result['read_ok']
    assert calls == (1 if failure in ('other_error', 'stop', 'deadline') else 2)


def test_retry_error_identifies_resolved_port(pair):
    _, p = pair
    p.binding = SimpleNamespace(resolved_port='COM99')
    p.device.reads.extend([TimeoutError('missing reply'), TimeoutError('missing again')])
    state = p.read(force=True)
    assert not state['read_ok']
    assert 'p (COM99)' in state['read_error']


def test_configuration_pair_and_legacy_isolation():
    config = ConfigManager('config/system_config.yaml').load()
    assert config.validate() == []
    assert [a.collection_axis for a in config.turntables] == ['rotation', 'radial']
    assert all(a.bottle_count == 0 for a in config.turntables)
    config.turntables[1].home_enabled = True
    assert config.validate()
    config.turntables[1].home_enabled = False
    config.turntables[1].collection_peer = 'missing'
    assert config.validate()


def test_current_configuration_accepts_guided_but_rejects_legacy_yaml(monkeypatch):
    from src.experiment import guided
    from src.experiment.parser import parse_experiment_data
    from test_guided import spec
    config = ConfigManager('config/system_config.yaml').load()
    monkeypatch.setattr(ConfigManager, 'load', lambda _: config)
    assert guided.compile_plan(spec())[0]["metadata"]["collection_ring"] == 1
    with pytest.raises(ValueError):
        parse_experiment_data({'steps': [{'type': 'turntable.home_bottle',
            'params': {'device_id': 'turntable1'}}]}, validate_devices=True)


def test_platform_state20_with_speed_is_moving(pair, clock):
    r, p = pair
    p.command(dict(action='select_ring', ring=2, expected_position=0))
    p.device.work_state = 0x20; p.device.speed = 1000
    clock.advance(.6)
    state = p.read(force=True)
    assert state['busy'] and not state['stop_confirmed']
    assert state['work_state'] == 0x20
    assert p.action['result'] == 'running'
    p.device.speed = 0
    settle(p, clock, -147246)
    assert p.action['result'] == 'completed' and p.stop_confirmed


def test_three_reads_required(pair, clock):
    r, p = pair
    p.command(dict(action='select_ring', ring=2, expected_position=0))
    p.device.position = -147246; p.device.work_state = 32
    for _ in range(2):
        clock.advance(.6); p.read(force=True)
        assert p.action['result'] != 'completed'
    clock.advance(.6); p.read(force=True)
    assert p.action['result'] == 'completed'


def test_pair_excludes_second_motion(pair):
    r, p = pair
    r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    with pytest.raises(RuntimeError):
        p.command(dict(action='select_ring', ring=2, expected_position=0))
    assert not p.device.commands


def test_simultaneous_requests_only_one_moves(pair):
    r, p = pair
    barrier = threading.Barrier(2)
    def run(c, request):
        barrier.wait()
        try: c.command(request); return True
        except RuntimeError: return False
    with ThreadPoolExecutor(2) as pool:
        a = pool.submit(run, r, dict(action='select_bottle', bottle=2, expected_position=0))
        b = pool.submit(run, p, dict(action='select_ring', ring=2, expected_position=0))
        assert sum([a.result(), b.result()]) == 1
    assert len(r.device.commands) + len(p.device.commands) == 1


def test_coordinate_change_and_wrong_ring_rejected(pair):
    r, p = pair
    with pytest.raises(RuntimeError):
        r.command(dict(action='select_bottle', bottle=2, expected_position=100))
    with pytest.raises(ValueError):
        r.command(dict(action='select_bottle', bottle=29, expected_position=0))
    assert not r.device.commands


def test_round_from_origin_not_accumulated_step(pair, clock):
    r, p = pair
    r.command(dict(action='select_bottle', bottle=28, expected_position=0))
    assert r.device.commands[-1]['position'] == 138857
    settle(r, clock, 138857)
    r.command(dict(action='select_bottle', bottle=1, expected_position=138857))
    assert r.device.commands[-1]['position'] == 144000


def test_ring_move_allowed_at_nonzero_angle(pair, clock):
    r, p = pair
    r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    settle(r, clock, 5143)
    p.command(dict(action='select_ring', ring=2, expected_position=0))
    assert p.device.commands[-1]['position'] == -147246
    assert r.device.position == 5143


@pytest.mark.parametrize(("input_name", "target", "message"), [
    ("positive_limit", 0, "正限位"),
    ("negative_limit", -1000, "负限位"),
])
def test_platform_limit_blocks_motion_only_toward_active_limit(pair, clock, input_name, target, message):
    r, p = pair
    p.device.position = -500
    settle(p, clock, -500)
    original_read = p.device.read_status

    def read_with_limit():
        state = original_read()
        state["inputs"][input_name] = True
        p.device.snapshot = state
        return state

    p.device.read_status = read_with_limit
    with pytest.raises(RuntimeError, match=message):
        p.command({"action": "platform_absolute", "position": target, "expected_position": -500})
    assert not p.device.commands


def test_unsafe_and_legacy_commands_rejected(pair):
    r, p = pair
    for req in [dict(action='home', direction='negative', speed=1000),
                dict(action='move_absolute', position=0, speed=1000),
                dict(action='run', direction='positive', speed=1000),
                dict(action='next_bottle', expected_position=0, expected_bottle_token='x')]:
        with pytest.raises(ValueError): p.command(req)
    for c in pair:
        with pytest.raises(RuntimeError): c.claim(object())
    with pytest.raises(ValueError):
        TurntableController(TurntableConfig(), FakeDevice()).command(dict(action='select_ring', ring=1, expected_position=0))
    assert not p.device.commands


def test_jog_bounds(pair):
    r, p = pair
    with pytest.raises(ValueError): p.command(dict(action='move_relative', steps=50, speed=1000))
    with pytest.raises(ValueError): p.command(dict(action='move_relative', steps=-501, speed=1000))
    assert not p.device.commands


def test_timeout_requests_stop_does_not_replay(pair, clock):
    r, p = pair
    p.command(dict(action='select_ring', ring=2, expected_position=0))
    p.device.reads.append(TimeoutError('0/8 bytes'))
    clock.advance(.6); p.enforce_timeout()
    assert [x['action'] for x in p.device.commands] == ['move_absolute', 'stop']
    assert p.action['result'] == 'failed'
    assert p.stop_confirmed
    # Recovery allows an explicit new request, never automatic replay.
    p.command(dict(action='select_ring', ring=2, expected_position=0))
    assert len(p.device.commands) == 3


def test_stop_nonzero_speed_not_success(pair):
    r, p = pair
    p.device.speed = 1000; p.device.stop_ok = False
    assert not p.stop()
    assert p._requires_stop
    with pytest.raises(RuntimeError): r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    assert not r.device.commands


def test_removed_reference_command_rejected_and_extra_fields_rejected():
    with pytest.raises(ValueError): CollectionCommand(action='confirm_reference', expected_position=0)
    with pytest.raises(ValueError): CollectionCommand(action='select_ring', ring=2, bottle=29, expected_position=0)


def test_idle_read_failure_recovers_without_home_or_confirmation(pair, clock):
    r, p = pair
    p.device.reads.extend([TimeoutError('0/8 bytes'), TimeoutError('0/8 bytes')])
    clock.advance(.6)
    assert not p.read()['read_ok']
    settle(p, clock, 0)
    assert not r.homed
    r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    assert r.device.commands[-1]['position'] == 5143
    assert not p.device.commands


def test_peer_stop_invalidates_pending_request(pair):
    r, p = pair
    generation = r.generation
    r.begin_stop()
    with pytest.raises(RuntimeError): r.command(dict(action='select_bottle', bottle=2, expected_position=0), generation)
    r.end_stop()
    assert not r.device.commands


def test_peer_stop_cancels_queued_home(pair):
    r, p = pair
    generation = r.generation
    p.stop()
    with pytest.raises(RuntimeError, match='取消'):
        r.command(dict(action='home', direction='negative', speed=1000), generation)
    assert not r.device.commands


def test_global_stop_reaches_both_even_if_first_fails(pair):
    from src.web.device_manager import DeviceManager
    r, p = pair
    dm = DeviceManager(); dm.turntables = {'r': r, 'p': p}
    r.device.stop_ok = False; r.device.work_state = 1
    assert not dm.emergency_stop_all()
    assert r.device.commands[-1]['action'] == 'stop'
    assert p.device.commands[-1]['action'] == 'stop'
    assert p.stop_confirmed and not r.stop_confirmed


@pytest.mark.parametrize('mode', ['emergency', 'cleanup', 'disconnect'])
def test_system_stop_sends_both_before_readback(pair, mode):
    from src.web.device_manager import DeviceManager
    r, p = pair
    dm = DeviceManager()
    dm.turntables = {'r': r, 'p': p}
    read = r.device.read_status
    observed = []
    def confirm():
        observed.append(len(p.device.commands))
        return read()
    r.device.read_status = confirm
    if mode == 'emergency':
        dm.emergency_stop_all()
    else:
        assert dm.cleanup(disconnect=mode == 'disconnect')
    assert observed[0] == 1
    for axis in pair:
        assert axis.device.commands == [{'action': 'stop'}]
        assert axis.device.connected is (mode != 'disconnect')


def test_reset_on_final_position_read_prevents_motion(pair, clock):
    r, _ = pair
    settle(r, clock, 5143)
    r.device.reads.extend([(5143, 32), (0, 0)])
    with pytest.raises(RuntimeError):
        r.command(dict(action='select_bottle', bottle=3, expected_position=5143))
    assert not r.device.commands


@pytest.mark.parametrize('case', ['home', 'paired', 'write_failure', 'false_return', 'invalid'])
def test_collection_api_faults_and_paired_stop(pair, case, monkeypatch):
    import asyncio
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from src.web.api import experiments, turntables
    from src.web.device_manager import DeviceManager
    monkeypatch.setattr(experiments, '_source_lock', asyncio.Lock())
    monkeypatch.setattr(experiments, '_engines', {})
    app = FastAPI()
    app.include_router(turntables.router, prefix='/api')
    dm = app.state.device_manager = DeviceManager()
    r, p = pair
    dm.turntables = {'r': r, 'p': p}
    url = '/api/turntable/r/command'
    with TestClient(app) as client:
        if case == 'home':
            r.device.reads.extend([(0, 32), (0, 32), TimeoutError('no reply')])
            response = client.post(url, json=dict(action='home', direction='negative', speed=1000))
            assert response.status_code == 503 and 'no reply' in response.json()['detail']
            assert r.summary()['stop_required'] and r.action['result'] == 'unknown'
            assert len(r.device.commands) == 1
        elif case == 'invalid':
            response = client.post(url + '?paired_stop=true', json=dict(action='home', direction='negative', speed=1000))
            assert response.status_code == 422 and not r.device.commands and not p.device.commands
        else:
            if case == 'write_failure':
                r.device.write_error = OSError('offline')
            elif case == 'false_return':
                def rejected(request):
                    r.device.commands.append(request.model_dump(exclude_unset=True))
                    return False
                r.device.send_command = rejected
            response = client.post(url + '?paired_stop=true', json=dict(action='stop'))
            assert response.status_code == (200 if case == 'paired' else 503)
            assert r.device.commands == p.device.commands == [{'action': 'stop'}]
            assert p.stop_confirmed and r.stop_confirmed == (case == 'paired')


@pytest.mark.parametrize('axes', ['pair', 'startup'])
def test_manual_api_and_experiment_guard(axes, request, monkeypatch, tmp_path):
    import asyncio
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from src.web.api import experiments, turntables
    from src.web.device_manager import DeviceManager
    from types import SimpleNamespace
    monkeypatch.setattr(experiments, '_engines', {})
    monkeypatch.setattr(experiments, '_source_lock', asyncio.Lock())
    monkeypatch.setattr(experiments, '_stopping', 0)
    monkeypatch.setattr(experiments, '_desktop_exiting', False)
    monkeypatch.setattr('src.experiment.yaml_recovery.RECOVERY_DIR', tmp_path / 'yaml')
    monkeypatch.setattr('src.experiment.guided.BATCH_DIR', tmp_path / 'guided')
    monkeypatch.setattr('src.experiment.microwave_program.PROGRAM_DIR', tmp_path / 'micro')
    app = FastAPI(); app.include_router(turntables.router, prefix='/api')
    dm = DeviceManager(); r, p = request.getfixturevalue(axes); dm.turntables = {'r': r, 'p': p}; app.state.device_manager = dm
    with TestClient(app) as client:
        if axes == 'startup':
            url = '/api/turntable/p/command'
            body = confirm_zero(p)
            assert client.post(url, json={**body, 'ring': 1}).status_code == 422
            confirmed = client.post(url, json=body)
            assert confirmed.status_code == 200 and confirmed.json()['state']['platform_zero_confirmed']
            assert not confirmed.json()['state']['stop_confirmed'] and not p.device.commands
            assert client.post(url, json=body).status_code == 409
        response = client.post('/api/turntable/r/command', json=dict(action='select_bottle', bottle=2, expected_position=0))
        assert response.status_code == 200
        assert response.json()['result']['result'] == 'accepted'
        assert client.post('/api/turntable/p/command', json=dict(action='select_ring', ring=2, expected_position=0)).status_code == 409
        assert client.post('/api/turntable/r/command', json=dict(action='stop')).status_code == 200
        monkeypatch.setattr(experiments, '_engines', {'test': SimpleNamespace(state=SimpleNamespace(value='running'), cleanup_pending=False)})
        assert client.post('/api/turntable/p/command', json=dict(action='select_ring', ring=2, expected_position=0)).status_code == 409


def test_short_home_is_observed_before_next_supervisor_tick(pair, clock):
    r, p = pair
    original = r.device.send_command
    def send(request):
        original(request)
        if request.action == 'home':
            r.device.reads.append((0, 8))
    r.device.send_command = send
    result = r.command(dict(action='home', direction='negative', speed=1000))
    assert result['result'] == 'running'
    assert r.action['saw_homing']
    r.device.position, r.device.work_state = 0, 32
    for _ in range(3):
        clock.advance(.1)
        r.read()
    assert r.homed and r.action['result'] == 'completed'
    assert not p.device.commands


def test_zero_alone_still_cannot_confirm_home(pair, clock):
    r, p = pair
    original = r.device.send_command
    def send(request):
        original(request)
        r.device.position, r.device.work_state = 0, 32
    r.device.send_command = send
    r.command(dict(action='home', direction='negative', speed=1000))
    for _ in range(3):
        clock.advance(.1)
        r.read()
    assert not r.homed
    assert r.action['result'] == 'unknown'
    assert r._requires_stop


def test_platform_retains_query_spacing(pair, clock):
    r, p = pair
    before = p.device.read_count
    clock.advance(.1)
    p.read()
    assert p.device.read_count == before
    clock.advance(.4)
    p.read()
    assert p.device.read_count == before + 1


@pytest.mark.parametrize('action,value', [('platform_absolute', -123456), ('platform_relative', -123456)])
def test_advanced_move_then_return_to_calibrated_ring(pair, clock, action, value):
    r, p = pair
    field = 'position' if action == 'platform_absolute' else 'steps'
    p.command(dict(action=action, expected_position=0, **{field: value}))
    assert p.device.commands[-1]['position'] == -123456
    settle(p, clock, -123456)
    p.command(dict(action='select_ring', ring=2, expected_position=-123456))
    assert p.device.commands[-1]['position'] == -147246
    assert not r.device.commands


@pytest.mark.parametrize('action,field,value', [
    ('platform_absolute', 'position', 1), ('platform_absolute', 'position', -444104),
    ('platform_relative', 'steps', 1), ('platform_relative', 'steps', -444104),
    ('platform_relative', 'steps', 0), ('platform_absolute', 'position', 1.5)])
def test_advanced_rejects_invalid_target_without_writes(pair, action, field, value):
    r, p = pair
    with pytest.raises(ValueError):
        p.command(dict(action=action, expected_position=0, **{field: value}))
    assert not p.device.commands


def test_advanced_requires_fresh_coordinate_but_not_start_angle(pair, clock):
    r, p = pair
    with pytest.raises(RuntimeError, match='坐标'):
        p.command(dict(action='platform_relative', steps=-1000, expected_position=-1))
    r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    settle(r, clock, 5143)
    p.command(dict(action='platform_absolute', position=-1000, expected_position=0))
    assert p.device.commands[-1]['position'] == -1000
    assert r.device.position == 5143


def test_return_start_works_between_rings_without_moving_platform(pair, clock):
    r, p = pair
    p.command(dict(action='platform_absolute', position=-123456, expected_position=0))
    settle(p, clock, -123456)
    r.command(dict(action='move_relative', steps=100, speed=1000))
    settle(r, clock, 100)
    before = len(p.device.commands)
    r.command(dict(action='return_start', expected_position=100))
    assert r.device.commands[-1]['position'] == 0
    assert len(p.device.commands) == before
    settle(r, clock, 0)
    p.command(dict(action='select_ring', ring=2, expected_position=-123456))
    assert p.device.commands[-1]['position'] == -147246


def test_advanced_minimum_and_maximum_and_relative_from_nonzero(pair, clock):
    r, p = pair
    p.command(dict(action='platform_absolute', position=-444103, expected_position=0))
    settle(p, clock, -444103)
    p.command(dict(action='platform_relative', steps=444103, expected_position=-444103))
    assert p.device.commands[-1]['position'] == 0
    settle(p, clock, 0)
    p.command(dict(action='platform_absolute', position=0, expected_position=0))
    assert p.device.commands[-1]['position'] == 0


def test_advanced_cancelled_by_peer_stop(pair):
    r, p = pair
    generation = p.generation
    r.stop()
    with pytest.raises(RuntimeError, match='取消'):
        p.command(dict(action='platform_absolute', position=-1000, expected_position=0), generation)
    assert not p.device.commands


def test_stop_then_explicit_move_needs_no_rehome(pair):
    r, p = pair
    assert r.stop() and p.stop()
    assert not r.homed
    r.command(dict(action='select_bottle', bottle=3, expected_position=0))
    assert r.device.commands[-1]['position'] == 10286


def test_idle_timeout_retries_once_without_writes(pair, clock):
    r, p = pair
    before = p.device.read_count
    p.device.reads.append(TimeoutError('0/8 bytes'))
    clock.advance(.6)
    state = p.read()
    assert state['read_ok'] and state['stop_confirmed']
    assert p.device.read_count == before + 2
    assert not p.device.commands


def test_idle_timeout_retry_failure_is_not_hidden(pair, clock):
    r, p = pair
    before = p.device.read_count
    p.device.reads.extend([TimeoutError('first'), TimeoutError('second')])
    clock.advance(.6)
    state = p.read()
    assert not state['read_ok'] and not state['stop_confirmed']
    assert p.device.read_count == before + 2
    assert not p.device.commands


def test_retry_changed_coordinate_requires_new_stability(pair, clock):
    r, p = pair
    p.device.reads.extend([TimeoutError('first'), (-100, 32)])
    clock.advance(.6)
    state = p.read()
    assert state['read_ok'] and not state['stop_confirmed']
    assert state['motion_blocked']
    assert not p.device.commands


def test_invalid_reply_not_retried_as_timeout(pair, clock):
    r, p = pair
    before = p.device.read_count
    p.device.reads.append(OSError('invalid frame'))
    clock.advance(.6)
    assert not p.read()['read_ok']
    assert p.device.read_count == before + 1


def test_stop_request_suppresses_idle_retry(pair, clock):
    r, p = pair
    original = p.device.read_status
    before = p.device.read_count
    def interrupted():
        r.begin_stop()
        return original()
    p.device.reads.append(TimeoutError('first'))
    p.device.read_status = interrupted
    clock.advance(.6)
    try:
        assert not p.read()['read_ok']
        assert p.device.read_count == before + 1
    finally:
        r.end_stop()


@pytest.mark.parametrize('ring', [1, 2, 3, 4])
@pytest.mark.parametrize('error', [-11, -10, -1, 0, 1, 10, 11])
def test_platform_tolerance_and_bottle_selection(pair, clock, ring, error):
    r, p = pair
    target = p.config.ring_positions[ring - 1]
    p.command(dict(action='select_ring', ring=ring, expected_position=0))
    actual = target + error
    settle(p, clock, actual)
    assert p.device.position == actual
    assert len(p.device.commands) == 1  # Never send a corrective move.
    if abs(error) <= 10:
        assert p.action['result'] == 'completed'
        assert p.action['actual_position'] == actual
        assert p.action['position_error'] == error
        assert p._ring_index(actual) == ring - 1
        first = 1 + sum(p.config.ring_counts[:ring - 1])
        r.command(dict(action='select_bottle', bottle=first, expected_position=0))
        assert r.device.commands[-1]['position'] == 0
    else:
        assert p.action['result'] == 'unknown'
        assert str(target) in p.action['error'] and str(actual) in p.action['error']
        assert p._ring_index(actual) == -1
        with pytest.raises(RuntimeError):
            r.command(dict(action='select_bottle', bottle=1, expected_position=0))


def test_tolerance_does_not_relax_stability_or_speed(pair, clock):
    r, p = pair
    p.command(dict(action='select_ring', ring=2, expected_position=0))
    p.device.work_state = 32
    for position in [-147245, -147244, -147245]:
        p.device.position = position
        clock.advance(.6); p.read(force=True)
        assert p.action['result'] != 'completed'
    p.device.speed = 1
    settle(p, clock, -147245)
    assert p.action['result'] == 'running'
    p.device.speed = 0
    for _ in range(2):
        clock.advance(.6); p.read(force=True)
        assert p.action['result'] != 'completed'
    clock.advance(.6); p.read(force=True)
    assert p.action['result'] == 'completed'


def test_rotation_remains_exact_and_expected_position_is_not_tolerant(pair, clock):
    r, p = pair
    assert r.summary()['position_tolerance'] == 0
    assert p.summary()['position_tolerance'] == 10
    with pytest.raises(RuntimeError, match='坐标'):
        p.command(dict(action='select_ring', ring=2, expected_position=1))
    r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    settle(r, clock, 5144)
    assert r.action['result'] == 'unknown'


def test_return_start_allowed_at_tolerated_endpoint(pair, clock):
    r, p = pair
    p.command(dict(action='select_ring', ring=1, expected_position=0))
    settle(p, clock, 10)
    r.command(dict(action='return_start', expected_position=0))
    assert r.device.commands[-1]['position'] == 0


@pytest.mark.parametrize("ring", [1, 2, 3, 4])
def test_ring_buttons_use_faster_speed(pair, ring):
    _, p = pair
    p.command(dict(action='select_ring', ring=ring, expected_position=0))
    assert p.device.commands[-1]['speed'] == 5000
    assert p.device.commands[-1]['position'] == p.config.ring_positions[ring - 1]


@pytest.mark.parametrize("command", [
    dict(action='platform_absolute', position=-1000, expected_position=0),
    dict(action='platform_relative', steps=-1000, expected_position=0),
])
def test_platform_advanced_moves_keep_low_speed(pair, command):
    _, p = pair
    p.command(command)
    assert p.device.commands[-1]['speed'] == 1000


def test_rotation_bottle_keeps_low_speed(pair):
    r, _ = pair
    r.command(dict(action='select_bottle', bottle=2, expected_position=0))
    assert r.device.commands[-1]['speed'] == 1000


@pytest.mark.parametrize("position,target", [
    (20571, 0), (123429, 144000), (71999, 0),
    (72000, 144000), (72001, 144000), (0, 0),
    (144000, 144000), (164571, 144000), (267429, 288000),
    (-100, 0), (-143900, -144000), (-72000, 0),
    (-144000, -144000), (-164571, -144000),
])
def test_return_start_chooses_shortest_direction(pair, clock, position, target):
    r, p = pair
    settle(r, clock, position)
    before = len(p.device.commands)
    r.command(dict(action='return_start', expected_position=position))
    assert r.device.commands[-1]['position'] == target
    assert r.device.commands[-1]['speed'] == 1000
    assert abs(target - position) <= 72000
    assert len(p.device.commands) == before
    settle(r, clock, target)
    assert r.action['result'] == 'completed'
