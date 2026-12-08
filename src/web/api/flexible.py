"""Test automation uses the same hardware ownership and recovery gates as guided runs."""
import asyncio

from fastapi import APIRouter, HTTPException, Query, Request
from typing import Literal
from src.utils.config import ConfigManager

from src.experiment.flexible import FlexibleBatch, FlexibleRequest, MultiFeedRequest, hold_feed_window
from src.experiment.feed_timing import TimingRequest, simulate_timing
from src.web.api import guided

router = APIRouter(prefix='/test-automation', tags=['test automation'])


@router.post('/timing-simulation')
def timing_simulation(spec: TimingRequest):
    try:
        return simulate_timing(spec)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get('/feed-window')
def feed_window(lane: Literal['A', 'B', 'C', 'D'], volume: float = Query(gt=0), speed: int = Query(ge=5, le=5000),
                hold: float = Query(ge=0, le=1440), margin: int = Query(ge=0, le=3600),
                timeout: float = Query(default=120, gt=0, le=3600)):
    try:
        return hold_feed_window(ConfigManager().load(), lane, volume, speed, hold, margin, timeout)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post('/preview')
async def preview(spec: FlexibleRequest | MultiFeedRequest):
    return await guided.preview(spec)


@router.post('/start')
async def start(spec: FlexibleRequest | MultiFeedRequest, request: Request):
    hot_feed = bool(spec.delayed) if isinstance(spec, MultiFeedRequest) else spec.feed_anchor == 'hold'
    if hot_feed and not spec.hot_feed_confirmed:
        raise HTTPException(422, '请现场确认微波持续运行期间允许进液')
    if isinstance(spec, MultiFeedRequest):
        config = ConfigManager().load()
        participating = {f'{prefix}{n}' for n in spec.lane_numbers for prefix in ('heater','syringe_pump')}
        pending = [device.device_id for device in [*config.heaters, *config.syringe_pumps]
                   if device.device_id in participating and device.connection.binding.mode == 'unbound']
        if pending:
            raise HTTPException(409, '参与设备待绑定：' + '、'.join(pending))
    generation = guided.control_generation()
    async with guided._source_lock:
        guided.check_control_generation(generation)
        return await guided.create_batch(spec, request, prime_only=False, batch_type=FlexibleBatch)


@router.get('/current')
async def current():
    live = [b for b in guided._batches.values()
            if hasattr(getattr(b, 'spec', None), 'feed_order')
            and (b.state.value in ('running', 'paused') or b.cleanup_pending)]
    if live:
        return live[-1].snapshot()
    records = [r for r in await asyncio.to_thread(guided.records) if (r.get('request') or {}).get('feed_order')]
    if not records:
        return {'state': 'idle'}
    active = [r for r in records if r.get('recovery_required') or r.get('cleanup_required') or r['state'] not in guided.guided.TERMINAL]
    latest = max(active or records, key=lambda r: r['created_at'])
    return await guided.status(latest['batch_id'])


@router.get('/batches')
async def history():
    records = await asyncio.to_thread(guided.records)
    fields = ('batch_id', 'experiment_name', 'state', 'created_at', 'total_groups',
              'cleanup_required', 'recovery_required', 'persistence_status')
    return [{key: record.get(key) for key in fields}
            for record in sorted(records, key=lambda r: r['created_at'], reverse=True)
            if (record.get('request') or {}).get('feed_order')]
