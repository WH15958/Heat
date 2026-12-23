import asyncio
from types import SimpleNamespace

import pytest

from src.experiment.flexible import FlexibleExecutor, FlexibleRequest
from src.experiment.guided import compile_plan, priming_recipe
from src.experiment.parser import parse_experiment_data
from test_guided import FakeManager, spec


def request(order='AB', anchor='hold', delays=(0, 2, 5), seconds=600):
    data = spec().model_dump()
    data['axes'][5] = [seconds / 60]
    for i, lane in enumerate('AB'):
        if lane not in order:
            data['axes'][2+i] = [0]
    return FlexibleRequest(**data, feed_order=order, feed_anchor=anchor, delays_minutes=list(delays))


@pytest.mark.parametrize('order', ['A', 'B', 'AB', 'BA'])
def test_before_heat_and_dual_prime(order):
    delay = 2 if len(order) == 2 else 0
    spec = request(order, 'before_heat', [delay])
    prime_dispense = next(s for s in priming_recipe(spec, 'preview')['steps'] if s['type']=='syringe_pair.dispense')
    assert {feed['device_id'] for feed in prime_dispense['params']['feeds']} == {'syringe_pump1','syringe_pump2'}
    steps = compile_plan(spec)[0]['steps']
    ids = [s['id'] for s in steps]
    assert [s['id'] for s in steps if s['type']=='syringe_pump.dispense'] == ['dispense_'+lane for lane in order]
    assert ids.index('dispense_'+order[-1]) < ids.index('microwave_start')
    if delay:
        assert ids.index('dispense_'+order[0]) < ids.index('feed_interval') < ids.index('dispense_'+order[1])


def test_group_deadlines():
    holds = [next(s for s in r['steps'] if s['id']=='hold') for r in compile_plan(request())]
    assert [s['params']['hold_feed']['delay_seconds'] for s in holds] == [0,120,300]
    assert [s['wait']['seconds'] for s in holds] == [600]*3
    with pytest.raises(ValueError):
        request(delays=[10])


@pytest.mark.parametrize('case', ['success', 'unfinished', 'microwave_fault'])
def test_live_hold(case):
    async def run():
        dm = FakeManager()
        dm.microwave_on = True
        pump = dm.syringe('syringe_pump2')
        pump.generation = 0
        calls = []
        def command(params, owner, generation):
            calls.append(params['action'])
            return {'result':'accepted'}
        pump.command = command
        pump.read = lambda: dict(read_ok=True, fault_code=0, busy=case=='unfinished', action={'action':'dispense','result':'running' if case=='unfinished' else 'completed'})
        ex = FlexibleExecutor(dm, SimpleNamespace())
        if case=='microwave_fault':
            dm.microwave_on = False
        data = compile_plan(request(delays=[0]))[0]
        step = next(s for s in parse_experiment_data(data)['steps'] if s.id=='hold')
        step.wait.seconds = 1  # Shorten only the simulated execution clock.
        assert await ex.execute(step) is (case=='success')
        assert calls == ([] if case=='microwave_fault' else ['dispense'])
        if case=='success':
            assert ex.last_device_result['hold_feed']['completed_seconds'] < 1
        if case=='unfinished':
            assert '未确认' in ex.last_error or '到期' in ex.last_error
    asyncio.run(run())


def test_last_allowed_feed_second_and_timeout():
    from src.experiment.flexible import hold_feed_window
    config = SimpleNamespace(syringe_pumps=[SimpleNamespace(device_id='syringe_pump1', enabled=True, capacity_ml=2.5)])
    window = hold_feed_window(config, 'A', 2.5, 50, 10, 5)
    assert window == dict(motion_seconds=60, margin_seconds=5, latest_seconds=535)
    with pytest.raises(ValueError, match='超过泵超时'):
        hold_feed_window(config, 'A', 2.5, 20, 10, 5)
    for delay in [535, 536]:
        s = request('BA', 'hold', [delay/60]); s.axes[2] = [2.5]; s.speed_a = 50
        if delay == 535:
            assert s.group_recipe(s.rows()[0], 'preview', 0, config)['metadata']['hold_feed_window'] == window
        else:
            with pytest.raises(ValueError, match='535'):
                s.group_recipe(s.rows()[0], 'preview', 0, config)


def test_test_history_is_separate_and_read_only(monkeypatch):
    from src.web.api import flexible
    records = [dict(batch_id='original', created_at='2026-11-30', request={}),
               dict(batch_id='test', created_at='2026-11-29', experiment_name='test batch', request={'feed_order':'BA'})]
    monkeypatch.setattr(flexible.guided, 'records', lambda: records)
    result = asyncio.run(flexible.history())
    assert [r['batch_id'] for r in result] == ['test']
    assert result[0]['experiment_name'] == 'test batch'
    assert 'request' not in result[0]


def test_rows_match_guided_ui_combinations_repeats_then_delays():
    data = request().model_dump()
    data['axes'][2] = [0.1, 0.2]
    data['repeats'] = 2
    rows = FlexibleRequest(**data).rows()
    assert [(r[2], r[-1]) for r in rows] == [(v, d) for v in (0.1, 0.2) for _ in range(2) for d in (0, 2, 5)]


def test_simultaneous_reuses_supervised_pair_before_microwave_and_dual_prime():
    from src.experiment.guided import recipe
    spec = request('AB_parallel', 'before_heat', [0])
    plan = compile_plan(spec)[0]
    assert plan['steps'] == recipe(spec.rows()[0][:-1], spec, 'preview', 0)['steps']
    steps = plan['steps']
    ids = [s['id'] for s in steps]
    pair = next(s for s in steps if s['id'] == 'feed_both')
    assert pair['type'] == 'syringe_pair.dispense'
    assert {f['device_id'] for f in pair['params']['feeds']} == {'syringe_pump1', 'syringe_pump2'}
    assert ids.index('feed_both') < ids.index('microwave_start')
    assert all('hold_feed' not in s.get('params', {}) for s in steps)
    assert plan['metadata']['feed_order'] == 'AB_parallel'
    assert plan['metadata']['automation'] == 'test'
    prime_dispense = next(s for s in priming_recipe(spec, 'preview')['steps'] if s['type'] == 'syringe_pair.dispense')
    assert {feed['device_id'] for feed in prime_dispense['params']['feeds']} == {'syringe_pump1', 'syringe_pump2'}
    parse_experiment_data(plan)


@pytest.mark.parametrize('anchor,delays', [('hold', [0]), ('before_heat', [1]), ('before_heat', [0, 0])])
def test_simultaneous_rejects_delayed_or_hold_schedule(anchor, delays):
    with pytest.raises(ValueError, match='同时进液'):
        request('AB_parallel', anchor, delays)


@pytest.mark.parametrize('fail', [False, True])
def test_simultaneous_dispatches_both_and_stops_both_on_failure(fail):
    async def run():
        dm = FakeManager()
        dm.fail_feed = fail
        ex = FlexibleExecutor(dm, SimpleNamespace())
        plan = compile_plan(request('AB_parallel', 'before_heat', [0]))[0]
        step = next(s for s in parse_experiment_data(plan)['steps'] if s.id == 'feed_both')
        assert await ex.execute(step) is (not fail)
        # FakeManager's barrier requires both commands before either can finish.
        assert {did for action, did in dm.calls if action == 'dispense'} == {'syringe_pump1', 'syringe_pump2'}
        if fail:
            assert {did for action, did in dm.calls if action == 'syringe_stop'} == {'syringe_pump1', 'syringe_pump2'}
        assert not dm.microwave_on
    asyncio.run(run())


@pytest.mark.parametrize('state,cleanup', [('running', False), ('paused', False), ('failed', True)])
def test_current_prefers_live_test_batch_when_records_are_unavailable(monkeypatch, state, cleanup):
    from src.web.api import flexible
    snapshot = dict(batch_id='test-live', state=state, cleanup_pending=cleanup, persistence_status='error')
    live = SimpleNamespace(spec=SimpleNamespace(feed_order='AB'), state=SimpleNamespace(value=state),
                           cleanup_pending=cleanup, snapshot=lambda: snapshot)
    other = SimpleNamespace(spec=SimpleNamespace(), state=SimpleNamespace(value='running'),
                            cleanup_pending=False, snapshot=lambda: {'batch_id': 'guided-live'})
    monkeypatch.setattr(flexible.guided, '_batches', {'test-live': live, 'guided-live': other})
    def unreadable():
        raise RuntimeError('storage unavailable')
    monkeypatch.setattr(flexible.guided, 'records', unreadable)
    assert asyncio.run(flexible.current()) == snapshot


def test_repeated_conditions_keep_the_same_condition_id():
    data = request().model_dump()
    data['axes'][2] = [0.1, 0.2]
    data['repeats'] = 2
    recipes = compile_plan(FlexibleRequest(**data))
    assert [r['metadata']['condition_id'] for r in recipes] == [
        'C001', 'C002', 'C003', 'C001', 'C002', 'C003',
        'C004', 'C005', 'C006', 'C004', 'C005', 'C006']


def test_duplicate_delays_require_explicit_repeat_count():
    with pytest.raises(ValueError, match='重复'):
        request(delays=[1, 1])



def test_plain_yaml_engine_rejects_hold_feed_before_any_device_calls():
    from src.experiment.engine import ExperimentEngine
    from src.experiment.executor import StepExecutor
    dm = FakeManager()
    executor = StepExecutor(dm)
    steps = parse_experiment_data(compile_plan(request(delays=[0]))[0])['steps']
    engine = ExperimentEngine(executor)
    with pytest.raises(ValueError, match='测试自动化'):
        engine.load_steps(steps)
    hold = next(s for s in steps if s.id == 'hold')
    assert not asyncio.run(executor.execute(hold))
    assert dm.calls == []


@pytest.mark.parametrize('case', ['rejected', 'read_failure', 'fault', 'stop_before_feed', 'stop_during_feed'])
def test_hold_feed_failures_stop_without_reporting_success(case):
    async def run():
        dm = FakeManager()
        dm.microwave_on = True
        pump = dm.syringe('syringe_pump2')
        pump.generation = 0
        sent = []
        stopped = case == 'stop_before_feed'
        def command(params, owner, generation):
            sent.append(params)
            return {'result': 'failed' if case == 'rejected' else 'accepted'}
        def read():
            nonlocal stopped
            stopped = case == 'stop_during_feed'
            return dict(read_ok=case != 'read_failure', fault_code=1 if case == 'fault' else 0,
                        busy=False, action={'action': 'dispense', 'result': 'completed'})
        pump.command, pump.read = command, read
        ex = FlexibleExecutor(dm, SimpleNamespace())
        ex.set_stop_checker(lambda: stopped)
        step = next(s for s in parse_experiment_data(compile_plan(request(delays=[0]))[0])['steps'] if s.id == 'hold')
        step.wait.seconds = 1
        assert not await ex.execute(step)
        if case == 'stop_before_feed':
            assert not sent
        else:
            assert len(sent) == 1
            assert ('syringe_stop', 'syringe_pump2') in dm.calls
            assert ('microwave_stop', 'microwave1') in dm.calls
    asyncio.run(run())
