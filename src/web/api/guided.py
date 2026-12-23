"""Explicit guided batch start/control; preview and reads never write hardware."""
import asyncio
import json
import logging
import re

import yaml
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from src.experiment import guided
from src.web.api.experiments import (_engines, _get_active_engine, _source_lock,
                                     control_generation, check_control_generation,
                                     require_turntables_idle)
from src.web.device_io import call_device
from src.web.turntable_control import is_startup_reset

router = APIRouter(prefix="/guided", tags=["guided"])
_batches = {}
logger = logging.getLogger(__name__)


async def require_fresh_turntables_idle(request, *, allow_startup_reset=False):
    dm = request.app.state.device_manager
    coordinator = getattr(request.app.state, "device_read_coordinator", None)
    for did, control in getattr(dm, "turntables", {}).items():
        if not control.device.is_connected():
            continue
        try:
            if coordinator:
                state = await coordinator.read(("turntable", did), control.read, 5.0)
            else:
                state = await call_device(control.read)
        except (OSError, RuntimeError, asyncio.TimeoutError) as exc:
            raise HTTPException(409, f"转盘 {did}: 状态读取失败或超时") from exc
        if (not state.get("read_ok") or state.get("busy") is not False
                or state.get("work_state") != 0x20 or state.get("motion_blocked")):
            logger.info("Guided turntable preflight: device=%s state=%s", did,
                        {k: state.get(k) for k in ("read_ok", "read_error", "work_state", "position",
                         "busy", "stop_confirmed", "motion_blocked", "action")})
        if not state.get("read_ok"):
            raise HTTPException(409, f"转盘 {did}: 状态读取失败")
        if (allow_startup_reset and did == "turntable1" and is_startup_reset(state)
                and control.owner is None):
            continue
        if state.get("busy") is not False or state.get("work_state") != 0x20:
            reason = "正在运动" if state.get("busy") else "尚未处于已停止状态"
            raise HTTPException(409, f"转盘 {did}: {reason}（状态码 {state.get('work_state')}），请检查后确认停止")
    require_turntables_idle(dm)


class RecoveryConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    devices_stopped_confirmed: bool


def read_record(batch_id):
    if not re.fullmatch(r"guided_[0-9a-f]{32}", batch_id):
        raise HTTPException(404, "批次不存在")
    try:
        record = json.loads((guided.BATCH_DIR / (batch_id + ".json")).read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise HTTPException(404, "批次不存在")
    except (ValueError, OSError) as exc:
        raise HTTPException(503, "批次记录读取失败，需检查持久化存储") from exc
    if (not isinstance(record, dict) or record.get("batch_id") != batch_id
            or not isinstance(record.get("state"), str)
            or record["state"] not in guided.TERMINAL | {"idle", "running", "paused"}
            or any(type(record.get(flag, False)) is not bool for flag in ("cleanup_required", "recovery_required"))
            or not isinstance(record.get("created_at", ""), str)
            or not isinstance(record.get("request", {}), dict)
            or not isinstance(record.get("turntable", {}), dict)
            or not isinstance(record.get("groups", []), list)
            or any(not isinstance(item, dict) or (item.get("run_id") is not None
                   and not isinstance(item["run_id"], str))
                   for item in [record.get("priming", {}), *record.get("groups", [])])):
        raise HTTPException(503, "批次记录编号或格式异常，已保留原文件，请检查存储")
    if (record["state"] not in guided.TERMINAL or record.get("cleanup_required")) and batch_id not in _batches:
        record["state"] = "interrupted"
        record["recovery_required"] = True
        record["pause_pending"] = False
        if record.get("turntable"):
            record["turntable"].update(current_bottle=None, collection_ring=None, ring_bottle_number=None, axes=None, operation="failed", status=None)
        for group in record.get("groups", []):
            if group.get("collection_status") == "collecting":
                group.update(collection_status="possibly_partial", collection_error="服务中断，可能已部分收取；不得视为空瓶")
    record.setdefault("created_at", "")
    record.setdefault("pause_pending", False)
    return record


def records():
    try:
        try:
            paths = list(guided.BATCH_DIR.iterdir())
        except FileNotFoundError:
            paths = []
        stored = []
        for path in paths:
            if not path.name.startswith('guided_') or path.suffix != '.json':
                continue
            if not re.fullmatch(r"guided_[0-9a-f]{32}", path.stem):
                raise ValueError("Invalid guided checkpoint filename")
            stored.append(read_record(path.stem))
        return stored
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(503, "引导批次记录不可读，请检查存储，禁止启动") from exc


def require_guided_recovered():
    try:
        pending = any(record.get("recovery_required") or record.get("cleanup_required")
                      for record in records())
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(503, "引导批次记录不可读，请检查存储，禁止手动运动") from exc
    if pending:
        raise HTTPException(409, "存在中断或待清理的引导批次，请先现场确认设备停止并解除锁定")


def active_batch(batch_id):
    batch = _batches.get(batch_id)
    if batch is None:
        raise HTTPException(409, "批次未在当前服务中执行，不能自动恢复")
    return batch


def source_lock():
    """Return the shared execution lock so compatibility routes use one gate."""
    return _source_lock


def is_flexible_batch(batch):
    return hasattr(getattr(batch, "spec", None), "feed_order")


def is_flexible_record(record):
    return bool((record.get("request") or {}).get("feed_order"))


def current_snapshot(*, flexible):
    live = [batch for batch in _batches.values()
            if is_flexible_batch(batch) is flexible
            and (batch.state.value in ("running", "paused") or batch.cleanup_pending)]
    if live:
        return live[-1].snapshot()
    stored = [record for record in records() if is_flexible_record(record) is flexible]
    if not stored:
        return {"state": "idle", "pause_pending": False}
    if flexible:
        candidates = [record for record in stored
                      if record.get("recovery_required") or record.get("cleanup_required")
                      or record["state"] not in guided.TERMINAL]
    else:
        candidates = [record for record in stored if record.get("recovery_required")]
    latest = max(candidates or stored, key=lambda record: record["created_at"])
    batch = _batches.get(latest["batch_id"])
    return batch.snapshot() if batch else latest


def history_records(*, flexible):
    fields = ("batch_id", "experiment_name", "state", "created_at", "total_groups",
              "cleanup_required", "recovery_required", "persistence_status")
    return [{key: record.get(key) for key in fields}
            for record in sorted(records(), key=lambda record: record["created_at"], reverse=True)
            if is_flexible_record(record) is flexible]


@router.post("/preview")
async def preview(spec: guided.GuidedRequest | guided.GuidedMultiRequest):
    try:
        recipes = await asyncio.to_thread(guided.compile_plan, spec)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return dict(total_groups=len(recipes), rows=spec.rows(), recipes=recipes,
                priming=guided.priming_recipe(spec, "preview"),
                collection=dict(**guided.describe_collection(len(recipes)), bottle_numbers=list(range(1, len(recipes)+1)),
                                drip_seconds=spec.turntable_drip_seconds,
                                home_before_priming=True, home_after_normal_completion=True),
                yaml=[yaml.safe_dump(r, allow_unicode=True, sort_keys=False) for r in recipes])


@router.get("/current")
async def current():
    return current_snapshot(flexible=False)


@router.get("/batches")
async def history():
    return await asyncio.to_thread(history_records, flexible=False)


@router.post("/start")
async def start(spec: guided.GuidedRequest | guided.GuidedMultiRequest, request: Request):
    generation = control_generation()
    async with _source_lock:
        check_control_generation(generation)
        from src.web.api.microwave_program import require_recovered
        require_recovered()
        if not spec.priming_batch_id:
            return await create_batch(spec, request, prime_only=False)
        batch = active_batch(spec.priming_batch_id)
        await require_fresh_turntables_idle(request)
        check_control_generation(generation)

        def before_start():
            check_control_generation(generation)
            require_turntables_idle(request.app.state.device_manager)

        try:
            await batch.begin_experiments(spec, before_start=before_start)
        except (ValueError, RuntimeError, OSError) as exc:
            raise HTTPException(409, str(exc)) from exc
        return batch.snapshot()


@router.post("/prime")
async def prime(spec: guided.GuidedRequest | guided.GuidedMultiRequest, request: Request):
    generation = control_generation()
    async with _source_lock:
        check_control_generation(generation)
        if spec.priming_batch_id:
            existing = active_batch(spec.priming_batch_id)
            if (not existing.stopping and existing.record["phase"] in ("preparing", "priming", "ready")
                    and not existing.record["recovery_required"]
                    and guided.priming_signature(spec) == existing.record["priming"]["signature"]):
                return existing.snapshot()
            raise HTTPException(409, "原预充批次不可重复执行，请先停止并处理现场状态")
        return await create_batch(spec, request, prime_only=True)


async def create_batch(spec, request, *, prime_only, batch_type=None):
    generation = control_generation()
    from src.web.api.microwave_program import require_recovered
    require_recovered()
    # Both callers hold _source_lock across readiness checks and registration.
    if _get_active_engine()[1] is not None:
        raise HTTPException(409, "已有实验正在执行或停机尚未确认")
    if any(r.get("recovery_required") for r in records()):
        raise HTTPException(409, "存在服务中断批次，请先现场确认设备停止并解除中断锁定")
    await require_fresh_turntables_idle(request, allow_startup_reset=True)
    check_control_generation(generation)
    try:
        batch = await asyncio.to_thread(batch_type or guided.GuidedBatch, request.app.state.device_manager, spec)
        await guided.preflight(batch.dm, spec, before_initialization=True)
        await require_fresh_turntables_idle(request, allow_startup_reset=True)
        check_control_generation(generation)
        _batches[batch.batch_id] = batch
        _engines[batch.batch_id] = batch
        await batch.start(prime_only=prime_only)
    except (ValueError, OSError, RuntimeError) as exc:
        if "batch" in locals():
            if not batch.cleanup_pending:
                _engines.pop(batch.batch_id, None)
                _batches.pop(batch.batch_id, None)
        raise HTTPException(409, str(exc)) from exc
    return batch.snapshot()


@router.get("/{batch_id}")
async def status(batch_id: str):
    return _batches[batch_id].snapshot() if batch_id in _batches else read_record(batch_id)


@router.get("/{batch_id}/plan")
async def saved_plan(batch_id: str):
    read_record(batch_id)  # Validate identity and associated checkpoint first.
    try:
        plan = json.loads((guided.BATCH_DIR / "plans" / (batch_id + ".json")).read_text(encoding="utf-8"))
        if not isinstance(plan, dict) or plan.get("batch_id") != batch_id:
            raise ValueError("Invalid batch plan identity")
        return plan
    except (OSError, ValueError) as exc:
        raise HTTPException(503, "完整流程快照读取失败") from exc


@router.get("/{batch_id}/charts")
async def charts(batch_id: str):
    from src.experiment.batch_charts import saved_charts
    async with _source_lock:
        record = await status(batch_id)
        try:
            return await asyncio.to_thread(saved_charts, record, guided.BATCH_DIR)
        except (OSError, ValueError, TypeError) as exc:
            raise HTTPException(503, "图表生成或保存失败，请检查执行日志及存储后重试") from exc


@router.delete("/{batch_id}")
async def delete_batch(batch_id: str):
    async with _source_lock:
        return await delete_batch_locked(batch_id)


async def delete_batch_locked(batch_id: str):
    from src.experiment.experiment_logger import list_experiment_runs, delete_experiment_run, get_experiment_run
    record = read_record(batch_id)
    live = _batches.get(batch_id)
    state = live.snapshot() if live else record
    if (state.get("state") not in guided.TERMINAL or
            any(state.get(key) for key in ("cleanup_pending", "cleanup_required", "recovery_required"))):
        raise HTTPException(409, "运行中或待现场恢复的批次不能删除")

    def remove():
        runs = list_experiment_runs(summary=True, batch_id=batch_id)
        ids = {r["run_id"] for r in runs}
        ids.update(g["run_id"] for g in record.get("groups", []) if g.get("run_id"))
        if record.get("priming", {}).get("run_id"):
            ids.add(record["priming"]["run_id"])
        for run_id in ids:
            run = get_experiment_run(run_id)
            if run and run.get("metadata", {}).get("batch_id") not in (None, batch_id):
                raise HTTPException(409, "批次关联记录不一致，拒绝删除其他批次记录")
        for run_id in ids:
            delete_experiment_run(run_id)
        for folder in ("charts", "plans"):
            (guided.BATCH_DIR / folder / (batch_id + ".json")).unlink(missing_ok=True)
        # Keep the batch as a retry anchor until all linked files are removed.
        (guided.BATCH_DIR / (batch_id + ".json")).unlink()

    try:
        await asyncio.to_thread(remove)
    except OSError as exc:
        raise HTTPException(503, "整批删除未完成，请检查记录编号、文件和存储后重试") from exc
    _batches.pop(batch_id, None)
    _engines.pop(batch_id, None)
    return {"success": True, "deleted": batch_id}


@router.post("/{batch_id}/pause")
async def pause(batch_id: str):
    try:
        await active_batch(batch_id).pause()
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"success": True}


@router.post("/{batch_id}/resume")
async def resume(batch_id: str):
    try:
        await active_batch(batch_id).resume()
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"success": True}


@router.post("/{batch_id}/stop")
async def stop(batch_id: str):
    batch = active_batch(batch_id)
    success = await batch.stop()
    return {"success": success, **batch.snapshot()}


@router.post("/{batch_id}/acknowledge-interrupted")
async def acknowledge_interrupted(batch_id: str, body: RecoveryConfirmation):
    async with _source_lock:
        record = read_record(batch_id)
        if not record.get("recovery_required") or not body.devices_stopped_confirmed:
            raise HTTPException(409, "须现场确认所有设备已停止，且仅可解除中断批次锁定")
        live = _batches.get(batch_id)
        if live:
            if live.task and not live.task.done():
                raise HTTPException(409, "请先停止仍在执行的批次")
            if not await live.stop():
                if live.record.get("persistence_status") == "error":
                    raise HTTPException(503, "批次保存失败，保留锁定，请检查存储并核对停机状态")
                raise HTTPException(409, "设备停机或记录保存仍未确认，不可解除锁定")
            record = dict(live.record)
        record.update(recovery_required=False, cleanup_required=False)
        try:
            guided.atomic_record(record, live.directory if live else None)
        except (OSError, ValueError, TypeError) as exc:
            raise HTTPException(503, "恢复确认无法保存，保留锁定") from exc
        if live:
            live.record.update(record)
            return live.snapshot()
        return record
