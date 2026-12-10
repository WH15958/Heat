"""Run the guided engine against isolated virtual heaters, pumps and collection devices."""
import asyncio
from dataclasses import replace
import time
from itertools import product
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.experiment import guided
from src.experiment.actions import WaitType
from src.experiment.flexible import FlexibleBatch, MultiFeedRequest
from src.utils.config import (ConfigManager, DeviceConnectionConfig, HeaterDeviceConfig,
                              SerialBindingConfig, SyringePumpConfig, SystemConfig)
from src.utils.serial_binding import resolve_connection
from src.web.api.flexible import router
from test_guided import FakeManager, FakeSyringe, fast_timed_flow, spec


def request(lanes='ABCD', initial='AB', delays=None, **changes):
    common = spec().model_dump(include=set(guided.GuidedConditions.model_fields))
    common.update(experiment_name='四路模拟批次', prime_cycles=1, feed_margin_seconds=0,
                  reaction_axes=[[30], [5/60]], feed_order='multi', hot_feed_confirmed=True)
    feeds = {key: dict(temperatures=[30], volumes_ml=[0.1], speed_hz=300,
                       prime_volume_ml=1, available_ml=10, initialization=dict(direction='Z', initialization_code=0),
                       hold_offsets_seconds=None if key in initial else (delays or {}).get(key, [0])) for key in lanes}
    return MultiFeedRequest(**{**common, 'lanes': feeds, **changes})


@pytest.mark.parametrize('names,initial', [('D','D'), ('BCD','BCD'), ('ABCD','ABCD'), ('ACD','A')])
def test_compiled_plan_covers_only_participants(names, initial):
    req = request(names, initial)
    recipe, = guided.compile_plan(req)
    prime = guided.priming_recipe(req, 'preview')
    ids = {f'syringe_pump{1+"ABCD".index(key)}' for key in names}
    assert {s['params']['device_id'] for s in prime['steps'] if s['type']=='syringe_pump.initialize'} == ids
    before = next(s for s in recipe['steps'] if s['id']=='feed_both')['params']
    assert {f['device_id'] for f in before.get('feeds', [before])} == {f'syringe_pump{1+"ABCD".index(k)}' for k in initial}
    assert list(recipe['metadata']['lane_conditions']) == list(names)
    guided.parse_experiment_data(recipe)


def test_every_participating_and_initial_lane_selection():
    for phases in product(('off', 'initial', 'hold'), repeat=4):
        if 'initial' not in phases:
            continue
        names = ''.join(k for k, p in zip('ABCD', phases) if p != 'off')
        initial = ''.join(k for k, p in zip('ABCD', phases) if p == 'initial')
        test_compiled_plan_covers_only_participants(names, initial)


def test_schedule_crosses_base_axes_and_repeats():
    req = request(delays={'C':[0,1], 'D':[0,2]}, repeats=2, reaction_axes=[[30,31],[5/60]])
    assert len(req.rows()) == 16
    key = lambda row,i: req.group_recipe(row,'preview',i,ConfigManager().load())['metadata']['condition_id']
    assert [key(row,i) for i,row in enumerate(req.rows())] == [f'C{i:03}' for i in [1,2,3,4,1,2,3,4,5,6,7,8,5,6,7,8]]


@pytest.mark.parametrize('lane', list('ABCD'))
def test_feed_window_endpoint_matches_multi_lane_deadline(lane):
    app = FastAPI()
    app.include_router(router)
    with TestClient(app) as client:
        response = client.get('/test-automation/feed-window', params=dict(
            lane=lane, volume=2.5, speed=100, hold=10, margin=0))
    assert response.status_code == 200
    assert response.json() == dict(motion_seconds=30, margin_seconds=0, latest_seconds=570)
    initial = 'B' if lane == 'A' else 'A'
    req = request(lanes=''.join(sorted(initial + lane)), initial=initial,
                  delays={lane: [570]}, reaction_axes=[[30], [10]])
    req.lanes[lane].volumes_ml = [2.5]
    req.lanes[lane].speed_hz = 100
    guided.compile_plan(req)
    req.lanes[lane].hold_offsets_seconds = [571]
    with pytest.raises(ValueError, match=f'{lane} 路最晚须在保温第 570 秒'):
        guided.compile_plan(req)


def test_feed_window_uses_the_batches_pump_timeout():
    app = FastAPI()
    app.include_router(router)
    params = dict(lane='D', volume=2.5, speed=20, hold=10, margin=5)
    with TestClient(app) as client:
        assert client.get('/test-automation/feed-window', params=params).status_code == 422
        response = client.get('/test-automation/feed-window', params={**params, 'timeout': 180})
        assert response.status_code == 200
        assert response.json()['latest_seconds'] == 445


def test_pending_ports_never_resolve(monkeypatch):
    from src.utils import serial_binding
    monkeypatch.setattr(serial_binding,'enumerate_serial_ports',lambda: pytest.fail('pending binding scanned ports'))
    for port in ('', 'COM3'):
        connection = DeviceConnectionConfig(port=port, binding=SerialBindingConfig(mode='unbound'))
        result = resolve_connection(connection)
        assert not result.binding_resolved and not result.resolved_port


@pytest.mark.parametrize('volume,prime,speed', [(2.5, 0.1, 5), (0.1, 2.5, 5), (0.0001, 1, 100)])
def test_unexecutable_initial_or_priming_volume_is_rejected_before_start(volume, prime, speed):
    req = request('D', 'D')
    req.lanes['D'].volumes_ml = [volume]
    req.lanes['D'].prime_volume_ml = prime
    req.lanes['D'].speed_hz = speed
    with pytest.raises(ValueError, match='syringe_pump4'):
        guided.compile_plan(req)


class VirtualManager(FakeManager):
    def __init__(self, numbers, fail=False):
        super().__init__()
        self.numbers = numbers
        self.fail = fail
        self.syringes = {f'syringe_pump{n}': HotPump(self,f'syringe_pump{n}') for n in numbers}
        self.syringe_pumps = self.syringes
        self.hot_started = []
        self.barrier = SimpleNamespace(wait=lambda timeout: None)

    def get_all_heaters(self):
        return {f'heater{n}':SimpleNamespace(is_connected=lambda:True) for n in self.numbers}


class HotPump(FakeSyringe):
    generation = 0
    end = None

    def command(self, params, owner, generation):
        assert owner is self.owner and generation == self.generation and self.dm.microwave_on
        self.dm.hot_started.append(self.did)
        self.end = time.monotonic()+1.55
        return {'result':'accepted'}

    def read(self):
        state = super().read()
        if self.end is not None:
            busy = time.monotonic() < self.end
            state.update(busy=busy, position=0, action=dict(action='dispense', result='running' if busy else 'completed'))
            if self.dm.fail and len(self.dm.hot_started)==2 and self.did.endswith('4'):
                state['fault_code']=5
        return state

    def stop(self):
        self.end = None
        self.generation += 1
        return super().stop()


async def run_batch(directory, req, fail=False):
    dm = VirtualManager(req.lane_numbers, fail)
    await guided.preflight(dm,req,before_initialization=True)
    batch = FlexibleBatch(dm,req,directory=directory)
    await batch.start()
    await asyncio.wait_for(batch.task, 90)
    return batch, dm


@pytest.fixture
def virtual_lab(monkeypatch, tmp_path):
    import serial
    from src.experiment import experiment_logger
    monkeypatch.setattr(serial.Serial, 'open', lambda *a: pytest.fail('serial access in simulation'))
    monkeypatch.setattr(experiment_logger,'LOGS_DIR',tmp_path/'logs')
    monkeypatch.setattr(experiment_logger,'write_sample_record',lambda *a,**kw:True)
    monkeypatch.setattr(guided.StepExecutor,'_run_timed_flow',fast_timed_flow)
    real_wait = guided.StepExecutor._wait_condition
    async def wait(executor, condition):
        if condition.type in (WaitType.MICROWAVE_TEMPERATURE_REACHED,WaitType.HEATER_PAIR_STABLE):
            condition = replace(condition,seconds=.01)
        return await real_wait(executor,condition)
    monkeypatch.setattr(guided.StepExecutor,'_wait_condition',wait)
    return tmp_path


@pytest.mark.parametrize('names,fail', [('ABCD',False),('ACD',True)])
def test_full_batch_and_overlap_cleanup(virtual_lab, names, fail):
    req = request(names, initial='AB' if 'B' in names else 'A',delays={'C':[0],'D':[1]})
    batch, dm = asyncio.run(run_batch(virtual_lab, req, fail))
    assert batch.state.value == ('failed' if fail else 'completed'), batch.record['error']
    assert dm.hot_started == ['syringe_pump3','syringe_pump4']
    assert batch.record['priming']['completed_cycles'] == [1]*len(names)
    group = batch.record['groups'][0]
    if fail:
        assert batch.record['recovery_required']
        assert all(('syringe_stop',did) in dm.calls for did in dm.hot_started)
    else:
        c,d = group['hold_feed']
        assert c['accepted_seconds'] <= d['accepted_seconds'] < c['completed_seconds'] <= d['completed_seconds'] <= 5
        assert group['collection_status']=='collected' and batch.record['finalization']['status']=='completed'
    assert not dm.microwave_on
    if not fail:
        assert not batch.cleanup_pending


def test_preview_via_normal_endpoint():
    api = FastAPI()
    api.include_router(router)
    res = TestClient(api).post('/test-automation/preview',json=request('ACD','A').model_dump())
    assert res.status_code == 200, res.text
    assert res.json()['total_groups']==1


def test_live_start_names_unbound_devices_before_preparation(monkeypatch):
    from src.web.api import flexible
    config = SystemConfig(
        heaters=[HeaterDeviceConfig(device_id='heater3', connection=DeviceConnectionConfig(
            port='', binding=SerialBindingConfig(mode='unbound')))],
        syringe_pumps=[SyringePumpConfig(device_id='syringe_pump3', connection=DeviceConnectionConfig(
            port='', binding=SerialBindingConfig(mode='unbound')))])
    monkeypatch.setattr(flexible.ConfigManager, 'load', lambda self: config)
    monkeypatch.setattr(flexible.guided, 'create_batch',
                        lambda *args, **kwargs: pytest.fail('unbound devices reached preparation'))
    api = FastAPI()
    api.include_router(router)
    res = TestClient(api).post('/test-automation/start',json=request('AC','A').model_dump())
    assert res.status_code == 409
    assert 'heater3' in res.json()['detail'] and 'syringe_pump3' in res.json()['detail']


def test_user_stop_during_overlapping_deliveries(virtual_lab):
    async def scenario():
        req = request('ACD','A',delays={'C':[0],'D':[0]})
        dm = VirtualManager(req.lane_numbers)
        batch = FlexibleBatch(dm,req,directory=virtual_lab)
        await batch.start()
        async def both_started():
            while len(dm.hot_started) < 2:
                if batch.task.done():
                    pytest.fail(str(batch.record['error']))
                await asyncio.sleep(.01)
        await asyncio.wait_for(both_started(),60)
        assert await batch.stop()
        assert batch.state.value == 'stopped'
        assert not dm.microwave_on
        assert all(('syringe_stop',did) in dm.calls for did in dm.hot_started)
        assert batch.record['groups'][0]['collection_status'] != 'collected'
    asyncio.run(scenario())


@pytest.mark.parametrize('names,initial', [('D','D'), ('CD','D'), ('ABCD','ABCD'), ('ABCD','D')])
def test_full_batch_other_lane_selections(virtual_lab, names, initial):
    req = request(names, initial, reaction_axes=[[30], [3/60]])
    batch, dm = asyncio.run(run_batch(virtual_lab, req))
    assert batch.state.value == 'completed', batch.record['error']
    assert set(dm.hot_started) == {f'syringe_pump{1+"ABCD".index(k)}' for k in names if k not in initial}
    assert set(dm.heating) == {f'heater{1+"ABCD".index(k)}' for k in names}
    assert batch.record['priming']['completed_cycles'] == [1]*len(names)
    assert batch.record['groups'][0]['collection_status'] == 'collected'
    assert not dm.microwave_on and not batch.cleanup_pending
