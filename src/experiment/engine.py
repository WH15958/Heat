import asyncio
import time
from enum import Enum
from typing import Optional, Callable, List
from dataclasses import dataclass

from src.experiment.actions import ExperimentStep, ActionType, WaitType
from src.experiment.executor import StepExecutor
from src.experiment.experiment_logger import ExperimentLogger, RunStatus
from src.utils.logger import get_logger

logger = get_logger(__name__)


class ExperimentState(Enum):
    IDLE = "idle"
    RUNNING = "running"
    PAUSED = "paused"
    COMPLETED = "completed"
    FAILED = "failed"
    STOPPED = "stopped"


@dataclass
class ExperimentProgress:
    current_step: int = 0
    total_steps: int = 0
    step_id: str = ""
    state: ExperimentState = ExperimentState.IDLE
    elapsed: float = 0.0
    message: str = ""
    pause_pending: bool = False
    cleanup_pending: bool = False
    activity: Optional[dict] = None


class ExperimentEngine:
    def __init__(self, executor: StepExecutor, exp_logger: Optional[ExperimentLogger] = None,
                 *, finish_reaction_before_pause: bool = False,
                 keep_heaters_on_completion: bool = False):
        self._executor = executor
        self._executor.set_stop_checker(lambda: self._stop_flag)
        self._exp_logger = exp_logger or ExperimentLogger()
        if isinstance(self._executor, StepExecutor):
            self._executor.microwave_event_recorder = self._exp_logger.record_microwave_events
        self._state = ExperimentState.IDLE
        self._steps: List[ExperimentStep] = []
        self._current_step = 0
        self._start_time: Optional[float] = None
        self._end_time: Optional[float] = None
        self._pause_event = asyncio.Event()
        self._pause_event.set()
        if isinstance(self._executor, StepExecutor):
            self._executor.notify_pause(False)
        if hasattr(self._executor, "set_pause_checker"):
            self._executor.set_pause_checker(lambda: not self._pause_event.is_set())
        self._stop_flag = False
        self._on_progress: Optional[Callable] = None
        self._on_complete: Optional[Callable] = None
        self._task: Optional[asyncio.Task] = None
        self._stop_task: Optional[asyncio.Task] = None
        self._cleanup_task: Optional[asyncio.Task] = None
        self._cleanup_result: Optional[bool] = None
        self._stop_result: Optional[bool] = None
        self._completion_notified = False
        self._experiment_name: str = ""
        self._experiment_file: str = ""
        self._finish_reaction_before_pause = finish_reaction_before_pause
        self._keep_heaters_on_completion = keep_heaters_on_completion
        self.pause_pending = False

    @property
    def state(self) -> ExperimentState:
        return self._state

    @property
    def progress(self) -> ExperimentProgress:
        step = (
            self._steps[self._current_step]
            if self._current_step < len(self._steps)
            else None
        )
        end_time = self._end_time if self._end_time is not None else time.monotonic()
        elapsed = end_time - self._start_time if self._start_time is not None else 0
        activity = getattr(self._executor, "activity_snapshot", None)
        if activity and self._state in (ExperimentState.RUNNING, ExperimentState.PAUSED) and (not step or activity["step_id"] != step.id):
            activity = None
        if activity:
            activity["paused"] = self._state == ExperimentState.PAUSED
        return ExperimentProgress(
            current_step=self._current_step,
            total_steps=len(self._steps),
            step_id=step.id if step else "",
            state=self._state,
            elapsed=elapsed,
            pause_pending=self.pause_pending,
            cleanup_pending=self.cleanup_pending,
            activity=activity,
        )

    @property
    def exp_logger(self) -> ExperimentLogger:
        return self._exp_logger

    @property
    def cleanup_pending(self) -> bool:
        """Whether a prior terminal cleanup failed and still needs retrying."""
        return self._cleanup_result is False

    def on_progress(self, callback: Callable):
        self._on_progress = callback

    def on_complete(self, callback: Callable):
        self._on_complete = callback

    def load_steps(self, steps: List[ExperimentStep], name: str = "", filename: str = "", metadata: dict = None):
        from src.experiment.actions import validate_turntable_step
        for step in steps:
            if "hold_feed" in step.params and not getattr(self._executor, "supports_hold_feed", False):
                raise ValueError("保温进液计划只能从测试自动化启动")
            validate_turntable_step(step)
        if any(s.wait.type == WaitType.MICROWAVE_MONITORED_HOLD and
               (not s.enabled or s.on_error != "stop") for s in steps):
            raise ValueError("微波保护保温必须启用且失败停止")
        if isinstance(self._executor, StepExecutor):
            self._executor.activity.reset()
            self._executor._activity_children = []
        self._steps = [s for s in steps if s.enabled]
        self._current_step = 0
        self._experiment_name = name
        self._experiment_file = filename
        self._metadata = metadata or {}
        logger.info(f"Loaded {len(self._steps)} steps")

    async def start(self):
        if self._state in (ExperimentState.RUNNING, ExperimentState.PAUSED):
            logger.warning("Experiment already active")
            return
        if self._stop_task is not None and not self._stop_task.done():
            raise RuntimeError("Cannot start experiment while prior stop is still pending")
        if self.cleanup_pending and not await self._cleanup_active_devices():
            error = "Cannot start experiment while prior device cleanup still fails"
            logger.error(error)
            raise RuntimeError(error)
        self._stop_flag = False
        self.pause_pending = False
        self._cleanup_task = None
        self._cleanup_result = None
        self._stop_result = None
        self._stop_task = None
        self._completion_notified = False
        self._pause_event.set()
        if isinstance(self._executor, StepExecutor):
            self._executor.notify_pause(False)
        if isinstance(self._executor, StepExecutor):
            try:
                await self._executor.reserve_valves(self._steps)
                await self._executor.reserve_syringes(self._steps)
                await self._executor.reserve_turntables(self._steps)
            except (Exception, asyncio.CancelledError):
                if self._executor._turntables:
                    self._cleanup_result = await self._executor.stop_active_devices(source="normal_cleanup")
                else:
                    self._executor.release_unused_syringes()
                    await self._executor.release_valves()
                raise
        try:
            self._exp_logger.start_run(
                experiment_name=self._experiment_name,
                experiment_file=self._experiment_file,
                total_steps=len(self._steps),
                metadata=self._metadata,
            )
        except Exception:
            if isinstance(self._executor, StepExecutor):
                if self._executor._turntables:
                    self._cleanup_result = await self._executor.stop_active_devices(source="normal_cleanup")
                else:
                    self._executor.release_unused_syringes()
                    await self._executor.release_valves()
            raise
        self._state = ExperimentState.RUNNING
        if isinstance(self._executor, StepExecutor):
            self._executor.begin_microwave_diagnostics(self._steps)
        self._start_time = time.monotonic()
        self._end_time = None
        self._task = asyncio.create_task(self._run())

    async def _run(self):
        for i in range(self._current_step, len(self._steps)):
            if self._stop_flag:
                await self._finish_stopped_run()
                return

            await self._pause_event.wait()
            if self._stop_flag:
                await self._finish_stopped_run()
                return

            self._current_step = i
            self._notify()

            step = self._steps[i]
            self._exp_logger.start_step(
                step_index=i,
                step_id=step.id,
                action_type=step.type.value,
                params=step.params,
                wait_type=step.wait.type.value,
            )

            step_start = time.monotonic()
            success = await self._executor.execute(step)
            if (success and self.pause_pending and step.type == ActionType.MICROWAVE_STOP
                    and not self._executor._active_microwaves and not self._stop_flag):
                self.pause_pending = False
                await self._pause_now()
            device_result = getattr(self._executor, "last_device_result", None)
            if device_result is not None:
                self._exp_logger.record_device_result(i, device_result)
            wait_duration = time.monotonic() - step_start

            while success and not self._stop_flag and not self._pause_event.is_set():
                try:
                    await asyncio.wait_for(self._pause_event.wait(), timeout=0.2)
                except asyncio.TimeoutError:
                    if isinstance(self._executor, StepExecutor):
                        success = await self._executor.check_syringe_health()
                        if not success and self._executor.last_device_result is not None:
                            self._exp_logger.record_device_result(i, self._executor.last_device_result)

            if self._stop_flag:
                cleanup_ok = await self._cleanup_active_devices()
                error = "Stopped by user"
                if not cleanup_ok:
                    error += "; failed to stop one or more experiment devices"
                self._exp_logger.finish_step(
                    i, success=False, error=error, wait_duration=wait_duration
                )
                self._finish_terminal_run(
                    ExperimentState.STOPPED if cleanup_ok else ExperimentState.FAILED,
                    RunStatus.STOPPED.value if cleanup_ok else RunStatus.FAILED.value,
                    cleanup_complete=cleanup_ok,
                )
                self._stop_result = cleanup_ok
                return

            if not success:
                if step.on_error == "stop":
                    cleanup_ok = await self._cleanup_active_devices()
                    detail = getattr(self._executor, "last_error", None)
                    error = f"Execution failed: {detail}" if detail else "Execution failed"
                    if not cleanup_ok:
                        error += "; failed to stop one or more experiment devices"
                    self._exp_logger.finish_step(
                        i, success=False, error=error, wait_duration=wait_duration
                    )
                    self._finish_terminal_run(
                        ExperimentState.FAILED,
                        RunStatus.FAILED.value,
                        cleanup_complete=cleanup_ok,
                    )
                    self._stop_result = cleanup_ok
                    return
                elif step.on_error == "skip":
                    self._exp_logger.skip_step(i, reason="Skipped due to error")
                    logger.warning(f"Skipping failed step: {step.id}")
                    await self._pause_event.wait()
                    continue
            else:
                self._exp_logger.finish_step(i, success=True, wait_duration=wait_duration)

        self._current_step = len(self._steps)
        cleanup_ok = await self._cleanup_for_completion()
        if not cleanup_ok:
            logger.error(
                "Experiment completion failed to stop one or more active devices"
            )
        self._finish_terminal_run(
            (ExperimentState.STOPPED if self._stop_flag else ExperimentState.COMPLETED)
            if cleanup_ok else ExperimentState.FAILED,
            (RunStatus.STOPPED.value if self._stop_flag else RunStatus.COMPLETED.value)
            if cleanup_ok else RunStatus.FAILED.value,
            cleanup_complete=cleanup_ok,
        )
        # Retained heaters still require full cleanup if stop is requested later.
        self._stop_result = None if cleanup_ok and self._keep_heaters_on_completion else cleanup_ok

    async def pause(self):
        if self._state == ExperimentState.RUNNING:
            if self._finish_reaction_before_pause and self._executor._active_microwaves:
                self.pause_pending = True
                self._notify()
            else:
                await self._pause_now()

    async def _pause_now(self):
        self._pause_event.clear()
        if isinstance(self._executor, StepExecutor):
            self._executor.notify_pause(True)
        self._state = ExperimentState.PAUSED
        self._exp_logger.pause_run()
        self._notify()

    async def resume(self):
        if self.pause_pending:
            self.pause_pending = False
            self._notify()
            return
        if self._state == ExperimentState.PAUSED:
            self._pause_event.set()
            if isinstance(self._executor, StepExecutor):
                self._executor.notify_pause(False)
            self._state = ExperimentState.RUNNING
            self._exp_logger.resume_run()
            self._notify()

    def request_stop(self):
        """Prevent further steps before awaiting device shutdown."""
        self._stop_flag = True
        self.pause_pending = False
        self._pause_event.set()
        if isinstance(self._executor, StepExecutor):
            self._executor.notify_pause(False)
        cancel_valves = getattr(self._executor, "cancel_pending_valve_operations", None)
        if callable(cancel_valves):
            cancel_valves()
        cancel_turntables = getattr(self._executor, "cancel_pending_turntable_operations", None)
        if callable(cancel_turntables):
            cancel_turntables()

    async def stop(self):
        self.request_stop()
        # Requests only wait for the owned stop; disconnect/cancellation must not
        # interrupt device cleanup or durable finalization.
        if self._stop_task is None or self._stop_task.done():
            self._stop_task = asyncio.create_task(self._stop())
        return await asyncio.shield(self._stop_task)

    async def _stop(self):
        running_task = self._task
        waited_for_running_task = running_task is not None and not running_task.done()
        if waited_for_running_task:
            await asyncio.shield(running_task)
            if self._stop_result is not None:
                return self._stop_result

        if self._stop_result is True:
            return True

        self._stop_result = await self._cleanup_active_devices()
        if self._stop_result:
            self._notify()
            self._notify_complete()
        return self._stop_result

    async def wait_finished(self):
        """Wait for execution and terminal cleanup without cancelling device work."""
        if self._task is not None:
            try:
                await asyncio.shield(self._task)
            except Exception:
                self.request_stop()
                cleanup_ok = await self._cleanup_active_devices()
                self._stop_result = cleanup_ok
                self._finish_terminal_run(ExperimentState.FAILED, RunStatus.FAILED.value,
                                          cleanup_complete=cleanup_ok)
                raise

    async def _finish_stopped_run(self) -> bool:
        cleanup_ok = await self._cleanup_active_devices()
        if not cleanup_ok:
            logger.error("Experiment stop failed to stop one or more active devices")
        self._finish_terminal_run(
            ExperimentState.STOPPED if cleanup_ok else ExperimentState.FAILED,
            RunStatus.STOPPED.value if cleanup_ok else RunStatus.FAILED.value,
            cleanup_complete=cleanup_ok,
        )
        self._stop_result = cleanup_ok
        return cleanup_ok

    async def _cleanup_for_completion(self) -> bool:
        if (not self._keep_heaters_on_completion or self._stop_flag
                or not isinstance(self._executor, StepExecutor)
                or self._executor.release_resources_on_cleanup):
            return await self._cleanup_active_devices()
        try:
            success = await self._executor.stop_active_devices(preserve_heaters=True)
        except Exception as exc:
            logger.error(f"Guided group cleanup failed: {exc}")
            success = False
        if not success or self._stop_flag:
            cleanup_ok = await self._cleanup_active_devices()
            return success and cleanup_ok
        # Do not cache this as full cleanup: heaters belong to the enclosing batch.
        return True

    async def _cleanup_active_devices(self) -> bool:
        if self._cleanup_result is True:
            return True
        if self._cleanup_task is None:
            self._cleanup_task = asyncio.create_task(self._perform_cleanup())
        return await asyncio.shield(self._cleanup_task)

    async def _perform_cleanup(self) -> bool:
        try:
            stop_active_devices = getattr(self._executor, "stop_active_devices", None)
            if not callable(stop_active_devices):
                raise RuntimeError("Experiment executor does not support active-device cleanup")
            if isinstance(self._executor, StepExecutor):
                source = "user_stop" if self._stop_flag else (
                    "normal_cleanup" if self._current_step >= len(self._steps) else "failure_cleanup")
                result = await stop_active_devices(source=source)
            else:
                result = await stop_active_devices()
            self._cleanup_result = bool(result)
        except Exception as e:
            logger.error(f"Experiment active-device cleanup failed: {e}")
            self._cleanup_result = False
        finally:
            self._cleanup_task = None
        return self._cleanup_result

    def _finish_terminal_run(
        self,
        state: ExperimentState,
        run_status: str,
        cleanup_complete: bool = True,
    ):
        if self._end_time is None:
            self._end_time = time.monotonic()
        self._state = state
        self.pause_pending = False
        if isinstance(self._executor, StepExecutor):
            self._executor.notify_pause(False)
        self._exp_logger.finish_run(run_status)
        self._notify()
        if cleanup_complete:
            self._notify_complete()

    def _notify(self):
        if self._on_progress:
            self._on_progress(self.progress)

    def _notify_complete(self):
        if self._completion_notified:
            return
        self._completion_notified = True
        if self._on_complete:
            try:
                self._on_complete()
            except Exception as e:
                logger.error(f"on_complete callback error: {e}")
