"""Ordinary guided batches and recipe interlocks use all configured feed lanes."""
import asyncio
from itertools import combinations
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.experiment import guided
from src.experiment.recipe_turntable import check_turntable_connections
from src.experiment.turntable_sequence import collection_syringe_ids
from src.web.api import guided as api
from test_multi_feed import request, VirtualManager, virtual_lab
from test_turntable_yaml import apparatus, rig, clock, no_hardware, recipe, reserve


def ordinary_request(names='ABCD'):
    data = request(names, names, reaction_axes=[[30], [0]]).model_dump()
    for key in ('feed_order', 'feed_margin_seconds', 'hot_feed_confirmed'):
        data.pop(key)
    for lane in data['lanes'].values():
        lane.pop('hold_offsets_seconds')
    return guided.GuidedMultiRequest(**data)


def test_ordinary_guided_all_15_participant_combinations():
    for count in range(1, 5):
        for lanes in combinations('ABCD', count):
            spec = ordinary_request(''.join(lanes))
            data, = guided.compile_plan(spec)
            steps = data['steps']
            feed = next(s for s in steps if s['id'] == 'feed_both')
            expected = {f'syringe_pump{n}' for n in spec.lane_numbers}
            assert {f['device_id'] for f in feed['params'].get('feeds', [feed['params']])} == expected
            assert steps.index(feed) < next(i for i,s in enumerate(steps) if s['type'] == 'microwave.start')
            assert set(data['metadata']['lane_conditions']) == set(lanes)
            assert all('hold_feed' not in s.get('params', {}) for s in steps)
            prime = guided.priming_recipe(spec, 'preview')
            assert {s['params']['device_id'] for s in prime['steps'] if s['type'] == 'syringe_pump.initialize'} == expected


def test_ordinary_endpoint_previews_four_lanes_and_rejects_delayed_feed():
    app = FastAPI()
    app.include_router(api.router)
    with TestClient(app) as client:
        data = ordinary_request().model_dump()
        response = client.post('/guided/preview', json=data)
        assert response.status_code == 200, response.text
        assert set(response.json()['recipes'][0]['metadata']['lane_conditions']) == set('ABCD')
        data['lanes']['D']['hold_offsets_seconds'] = [0]
        assert client.post('/guided/preview', json=data).status_code == 422
        assert client.post('/guided/start', json=data).status_code == 422


@pytest.mark.parametrize('names', ['D', 'CD', 'ABCD'])
def test_ordinary_full_batch_only_uses_selected_lanes(virtual_lab, names):
    async def run():
        spec = ordinary_request(names)
        dm = VirtualManager(spec.lane_numbers)
        batch = guided.GuidedBatch(dm, spec, directory=virtual_lab)
        await guided.preflight(dm, spec, before_initialization=True)
        await batch.start()
        await asyncio.wait_for(batch.task, 60)
        assert batch.state.value == 'completed', batch.record['error']
        assert batch.record['priming']['completed_cycles'] == [1] * len(names)
        assert batch.record['groups'][0]['collection_status'] == 'collected'
        assert not batch.cleanup_pending and not dm.microwave_on
        assert not dm.hot_started
        assert all(p.owner is None for p in dm.syringes.values())
    asyncio.run(run())


def test_ordinary_and_evolved_histories_stay_separate(monkeypatch):
    from src.web.api import flexible
    records = [dict(batch_id='normal', request=ordinary_request().model_dump(), created_at='2'),
               dict(batch_id='evolved', request=request().model_dump(), created_at='1')]
    monkeypatch.setattr(api, 'records', lambda: records)
    monkeypatch.setattr(api, '_batches', {})
    async def run():
        assert [r['batch_id'] for r in await api.history()] == ['normal']
        assert [r['batch_id'] for r in await flexible.history()] == ['evolved']
        assert (await api.current())['batch_id'] == 'normal'
    asyncio.run(run())


def add_pump(r, lane, *, bound=True, busy=False, connected=True):
    control = SimpleNamespace(owner=None,
        config=SimpleNamespace(enabled=True, connection=SimpleNamespace(binding=SimpleNamespace(mode='fixed_port' if bound else 'unbound'))),
        device=SimpleNamespace(is_connected=lambda: connected),
        read=Mock(return_value=dict(read_ok=True, busy=busy)))
    def claim(owner):
        if control.owner is not None and control.owner is not owner:
            raise RuntimeError('owned')
        control.owner = owner
    def release(owner):
        assert control.owner is owner
        control.owner = None
    control.claim, control.release = claim, release
    r.syringes[f'syringe_pump{lane}'] = control
    return control


@pytest.mark.parametrize('lane,read_ok', [(3,True), (4,True), (3,False), (4,False)])
def test_recipe_claims_new_lanes_and_blocks_motion_while_busy(apparatus, lane, read_ok):
    r = apparatus
    pump = add_pump(r, lane, busy=True)
    pump.read.return_value['read_ok'] = read_ok
    async def run():
        steps = recipe('home_bottle')
        await reserve(r, steps)
        assert pump.owner is r.executor._syringe_owner
        with pytest.raises(RuntimeError, match='owned'):
            pump.claim(object())
        with pytest.raises(RuntimeError, match=f'syringe_pump{lane}'):
            await r.executor._execute_turntable(steps[0])
        assert not any(c['action'] in ('home', 'move_absolute') for c in r.device.commands)
        r.executor.release_unused_syringes()
        assert pump.owner is None
        await r.executor._turntables['turntable1'].cleanup()
    asyncio.run(run())


def test_recipe_checks_disconnected_bound_lanes_but_excludes_unbound(apparatus):
    r = apparatus
    add_pump(r, 3, connected=False)
    add_pump(r, 4, bound=False, connected=False)
    assert collection_syringe_ids(r.dm) == ('syringe_pump1', 'syringe_pump2', 'syringe_pump3')
    with pytest.raises(RuntimeError, match='syringe_pump3'):
        check_turntable_connections(r.dm, recipe('home_bottle'))
    r.syringes['syringe_pump3'].device.is_connected = lambda: True
    check_turntable_connections(r.dm, recipe('home_bottle'))
    assert not r.device.commands
