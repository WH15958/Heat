"""Four-lane timing study using virtual pumps and two phase-relative clocks."""
from itertools import product
from math import ceil, floor, prod
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from src.protocols.syringe_pump import FULL_STEPS


def feed_motion_seconds(volume, capacity_ml, speed):
    # Mode zero is the existing guided pump initialization mode.
    steps = floor(volume / capacity_ml * FULL_STEPS[0] + 0.5)
    if steps < 1:
        raise ValueError('进液量小于一个步长')
    return ceil(steps / speed)


class TimingLane(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, allow_inf_nan=False)

    capacity_ml: float = Field(gt=0)
    volume_ml: float = Field(gt=0)
    speed_hz: int = Field(ge=5, le=5000)
    # Omitted/null selects initial feed. [0] selects the start of formal hold.
    hold_offsets_seconds: list[int] | None = Field(default=None, min_length=1, max_length=200)


class TimingRequest(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)

    lanes: dict[Literal['A', 'B', 'C', 'D'], TimingLane] = Field(min_length=1, max_length=4)
    hold_seconds: int = Field(ge=0, le=86400)
    margin_seconds: int = Field(default=5, ge=0, le=3600)


def simulate_phase(starts, durations):
    """Advance to the next scheduled start or virtual pump completion."""
    pending = dict(starts)
    running = {}
    events = []
    while pending or running:
        now = min((*pending.values(), *running.values()))
        finished = [lane for lane, end in running.items() if end == now]
        for lane in finished:
            del running[lane]
        started = [lane for lane, start in pending.items() if start == now]
        for lane in started:
            running[lane] = now + durations[lane]
            del pending[lane]
        events.append(dict(seconds=now, started=started, completed=finished, active=sorted(running)))
    return events


def simulate_timing(spec: TimingRequest):
    initial, delayed, durations = {}, {}, {}
    for lane, params in sorted(spec.lanes.items()):
        if params.volume_ml > params.capacity_ml:
            raise ValueError(f'{lane} 路剂量超过注射器容量')
        try:
            motion = feed_motion_seconds(params.volume_ml, params.capacity_ml, params.speed_hz)
        except ValueError as exc:
            raise ValueError(f'{lane} 路：{exc}') from exc
        durations[lane] = motion
        offsets = params.hold_offsets_seconds
        if offsets is None:
            initial[lane] = 0
            continue
        if len(set(offsets)) != len(offsets):
            raise ValueError(f'{lane} 路候选时刻重复')
        latest = spec.hold_seconds - motion - spec.margin_seconds
        if latest < 0:
            raise ValueError(f'{lane} 路进料及余量需要 {motion + spec.margin_seconds} 秒，超过总保温时长')
        if min(offsets) < 0 or max(offsets) > latest:
            raise ValueError(f'{lane} 路须在正式保温第 0 至 {latest} 秒之间开始进料')
        delayed[lane] = offsets
    if not initial:
        raise ValueError('请至少选择一路初始进料端')
    if prod(map(len, delayed.values())) > 200:
        raise ValueError('整批最多 200 组，请缩小候选时刻列表')

    groups = []
    for offsets in product(*delayed.values()):
        starts = dict(zip(delayed, offsets))
        groups.append(dict(hold_starts=starts, hold_events=simulate_phase(starts, durations)))
    return dict(initial_events=simulate_phase(initial, durations), hold_seconds=spec.hold_seconds, groups=groups)
