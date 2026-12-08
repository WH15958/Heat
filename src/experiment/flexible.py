"""Selectable feeds for the separate test-automation workflow."""
import asyncio
import math
from itertools import product
from typing import Literal

from pydantic import Field, model_validator

from src.experiment.feed_timing import feed_motion_seconds
from src.experiment.guided import GuidedBatch, GuidedLane, GuidedMultiRequest, GuidedRequest, GuidedStepExecutor, hold_seconds, recipe


def hold_feed_window(config, lane, volume, speed, hold, margin, timeout=120):
    did = f"syringe_pump{1 + 'ABCD'.index(lane)}"
    pump = next((p for p in config.syringe_pumps if p.device_id == did and p.enabled), None)
    if pump is None or not 0 < volume <= pump.capacity_ml:
        raise ValueError(f'{lane} 路注射泵未启用或进液量超出容量')
    motion = feed_motion_seconds(volume, pump.capacity_ml, speed)
    needed = motion + margin
    if needed > timeout:
        raise ValueError(f'预计进液及余量需要 {needed} 秒，超过泵超时 {timeout:g} 秒')
    latest = hold_seconds(hold) - needed
    if latest < 0:
        raise ValueError(f'保温时间不足，第二路进液至少预留 {needed} 秒')
    return dict(motion_seconds=motion, margin_seconds=margin, latest_seconds=latest)


class FlexibleRequest(GuidedRequest):
    feed_order: Literal['A', 'B', 'AB', 'BA', 'AB_parallel']
    feed_anchor: Literal['before_heat', 'hold']
    delays_minutes: list[float] = Field(min_length=1, max_length=200)
    feed_margin_seconds: int = Field(default=5, ge=0, le=3600)
    hot_feed_confirmed: bool = False

    def inactive_volume(self, index):
        return 'AB'[index - 2] not in self.feed_order

    def rows(self):
        base = super().rows()
        if len(base) * len(self.delays_minutes) > 200:
            raise ValueError('整批最多 200 组')
        return [row + [delay] for row in base for delay in self.delays_minutes]

    @model_validator(mode='after')
    def validate_feeds(self):
        if self.priming_batch_id:
            raise ValueError('测试批次须整批重新预充')
        if len(self.feed_order) == 1:
            unused = 3 if self.feed_order == 'A' else 2
            if self.axes[unused] != [0] or self.delays_minutes != [0] or self.feed_anchor != 'before_heat':
                raise ValueError('单路正式进液须将另一路剂量及间隔设为零')
        if self.feed_order == 'AB_parallel' and (self.delays_minutes != [0] or self.feed_anchor != 'before_heat'):
            raise ValueError('同时进液须将间隔设为零，两路完成后再加热')
        if len(self.delays_minutes) != len(set(self.delays_minutes)):
            raise ValueError('进液等待时间不能重复；请使用重复次数')
        for delay in self.delays_minutes:
            if not 0 <= delay <= 1440:
                raise ValueError('进液等待须为 0–1440 分钟')
            hold_seconds(delay)
            if self.feed_anchor == 'hold' and delay >= min(self.axes[5]):
                raise ValueError('第二路进液须早于每组保温终点')
        return self

    def group_recipe(self, row, batch_id, index, config):
        data = recipe(row[:-1], self, batch_id, index)
        delay = hold_seconds(row[-1])
        delay_count = len(self.delays_minutes)
        condition = index // (self.repeats * delay_count) * delay_count + index % delay_count + 1
        data['metadata'].update(automation='test', feed_order=self.feed_order, feed_anchor=self.feed_anchor,
                                delay_seconds=delay, condition_id=f'C{condition:03d}')
        if self.feed_order == 'AB_parallel':
            # Reuse the guided pair action, including its completion and failure supervision.
            return data
        steps = data['steps']
        feeds = next(s for s in steps if s['id'] == 'feed_both')['params']['feeds']
        first = next(i for i, s in enumerate(steps) if s['id'] == 'aspirate_0')
        replacement = []
        for lane in self.feed_order:
            feed = feeds['AB'.index(lane)]
            replacement.append(dict(id='aspirate_' + lane, type='syringe_pump.aspirate', params=feed, on_error='stop'))
        for i, lane in enumerate(self.feed_order):
            feed = feeds['AB'.index(lane)]
            if i and self.feed_anchor == 'hold':
                window = hold_feed_window(config, lane, feed['volume'], feed['speed'], row[5],
                                          self.feed_margin_seconds, self.syringe_timeout)
                if delay > window['latest_seconds']:
                    raise ValueError(f"第 {index+1} 组最晚须在保温第 {window['latest_seconds']} 秒开始进液")
                data['metadata']['hold_feed_window'] = window
                hold = next(s for s in steps if s['id'] == 'hold')
                hold['params']['hold_feed'] = dict(delay_seconds=delay, feed=feed)
                break
            if i and delay:
                replacement.append(dict(id='feed_interval', type='wait', wait=dict(type='duration', seconds=delay), on_error='stop'))
            replacement.append(dict(id='dispense_' + lane, type='syringe_pump.dispense', params=feed, on_error='stop'))
        last = next(i for i, s in enumerate(steps) if s["id"] == "feed_both")
        steps[first:last+1] = replacement
        return data


class FeedLane(GuidedLane):
    hold_offsets_seconds: list[int] | None = Field(default=None, min_length=1, max_length=200)


class MultiFeedRequest(GuidedMultiRequest):
    feed_order: Literal['multi']
    lanes: dict[Literal['A', 'B', 'C', 'D'], FeedLane] = Field(min_length=1, max_length=4)
    feed_margin_seconds: int = Field(default=5, ge=0, le=3600)
    hot_feed_confirmed: bool = False

    @property
    def delayed(self):
        return {key: self.lanes[key].hold_offsets_seconds for key in sorted(self.lanes)
                if self.lanes[key].hold_offsets_seconds is not None}

    def rows(self):
        delays = self.delayed
        if self.priming_batch_id or len(delays) == len(self.lanes):
            raise ValueError('每批须重新预充并至少选择一路初始端')
        for lane, offsets in delays.items():
            if len(set(offsets)) != len(offsets) or min(offsets) < 0:
                raise ValueError(f'{lane} 路进液时刻须为非负且不能重复')
        base = super().rows()
        if len(base) * math.prod(map(len, delays.values())) > 200:
            raise ValueError('整批最多 200 组')
        return [row + list(times) for row in base for times in product(*delays.values())]

    def group_recipe(self, row, batch_id, index, config):
        base = row[:len(self.axes)]
        data = recipe(base, self, batch_id, index)
        offsets = dict(zip(self.delayed, row[len(base):]))
        pair = next(step for step in data['steps'] if step['id'] == 'feed_both')
        initial, scheduled, conditions = [], [], {}
        for i, (key, feed) in enumerate(zip(sorted(self.lanes), pair['params']['feeds'])):
            conditions[key] = dict(temperature=base[i], volume_ml=feed['volume'],
                                   hold_offset_seconds=offsets.get(key))
            if key not in offsets:
                initial.append(feed)
                continue
            window = hold_feed_window(config, key, feed['volume'], feed['speed'],
                                      base[2*len(self.lanes)+1], self.feed_margin_seconds, self.syringe_timeout)
            if offsets[key] > window['latest_seconds']:
                raise ValueError(f"第 {index+1} 组 {key} 路最晚须在保温第 {window['latest_seconds']} 秒开始进料")
            scheduled.append(dict(delay_seconds=offsets[key], feed=feed))
        if len(initial) == 1:
            pair.update(type='syringe_pump.dispense', params=initial[0])
        else:
            pair['params']['feeds'] = initial
        if scheduled:
            hold = next(step for step in data['steps'] if step['id'] == 'hold')
            hold['params']['hold_feed'] = scheduled
        variants = math.prod(map(len, self.delayed.values()))
        condition = index // (self.repeats * variants) * variants + index % variants + 1
        data['metadata'].update(automation='test', feed_order='multi', lane_conditions=conditions,
                                condition_id=f'C{condition:03d}')
        return data


class FlexibleExecutor(GuidedStepExecutor):
    supports_hold_feed = True

    async def _monitored_hold(self, condition):
        schedule = self._activity_step.params.get('hold_feed')
        if not schedule:
            return await super()._monitored_hold(condition)
        entries = schedule if isinstance(schedule, list) else [schedule]
        controls = {entry['feed']['device_id']: self._dm.syringe(entry['feed']['device_id']) for entry in entries}
        generations = {did: pump.generation for did, pump in controls.items()}
        traces = {entry['feed']['device_id']: dict(device_id=entry['feed']['device_id'],
                  scheduled_seconds=entry['delay_seconds']) for entry in entries}
        tasks = {}
        abort = False

        async def deliver(feed):
            did = feed['device_id']
            control, trace = controls[did], traces[did]
            command = dict(feed, action='dispense')
            del command['device_id']

            def dispatch():
                if abort or self._should_stop() or self._wait_clock() >= deadline:
                    raise RuntimeError('进液时机已过或已请求停止')
                return control.command(command, self._syringe_owner, generations[did])

            result = await asyncio.to_thread(dispatch)
            if result.get('result') != 'accepted':
                raise RuntimeError('注射泵未确认接受进液')
            trace['accepted_seconds'] = self._wait_clock() - self.activity.started
            expires = min(deadline, self._wait_clock() + feed['timeout'])
            while not abort and not self._should_stop() and self._wait_clock() < expires:
                state = await asyncio.to_thread(control.read)
                action = state.get('action') or {}
                if action.get("action") != "dispense" or not state.get('read_ok') or state.get('fault_code') != 0 or action.get('result') not in ('accepted', 'running', 'completed'):
                    raise RuntimeError('进液状态异常或无法确认')
                if state.get('busy') is False and action.get('result') == 'completed':
                    trace['completed_seconds'] = self._wait_clock() - self.activity.started
                    if self._wait_clock() <= expires:
                        return
                    break
                await asyncio.sleep(0.1)
            raise RuntimeError('到期仍未确认进液完成')

        deadline = math.inf
        def sample(elapsed, remaining):
            nonlocal deadline
            deadline = self.activity.started + condition.seconds
            for did, task in tasks.items():
                if task.done():
                    try:
                        task.result()
                    except Exception as exc:
                        self._last_error = f'{did}：{exc}'
                        return False
            if remaining <= 0:
                if len(tasks) != len(entries) or not all(t.done() for t in tasks.values()):
                    self._last_error = '保温已结束，进液未确认完成'
                    return False
            else:
                for entry in entries:
                    did = entry['feed']['device_id']
                    if did not in tasks and elapsed >= entry['delay_seconds']:
                        tasks[did] = asyncio.create_task(deliver(entry['feed']))
            return True

        success = False
        try:
            success = await super()._monitored_hold(condition, sample)
            return success
        finally:
            abort = True
            if tasks and not success:
                # Invalidate queued writes even when the last pump read still showed idle.
                stops = await asyncio.gather(
                    *(asyncio.to_thread(controls[did].stop) for did in tasks),
                    asyncio.to_thread(self._dm.stop_microwave, condition.device_id, source="failure_cleanup"),
                    return_exceptions=True,
                )
                if any(result is not True for result in stops):
                    self._last_error = (self._last_error or "保温进液中断") + "，停机未确认"
            if tasks:
                await asyncio.gather(*tasks.values(), return_exceptions=True)
            trace = list(traces.values()) if isinstance(schedule, list) else next(iter(traces.values()))
            self.last_device_result = dict(self.last_device_result or {}, hold_feed=trace)


class FlexibleBatch(GuidedBatch):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.executor = FlexibleExecutor(self.dm, self)
        self.executor.release_resources_on_cleanup = False
