import json
import os
import re
import time
import uuid
from datetime import datetime
from pathlib import Path
from dataclasses import dataclass, field, asdict
from typing import Optional, List, Callable
from enum import Enum

from src.utils.logger import get_logger
from src.utils.runtime_paths import data_path
from src.science.sample_id import generate_unique_sample_id
from src.science.sample_record import remove_sample_records_for_run_ids, write_sample_record

logger = get_logger(__name__)

LOGS_DIR = data_path("output/experiment_logs")


class StepStatus(Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    SKIPPED = "skipped"


class RunStatus(Enum):
    RUNNING = "running"
    PAUSED = "paused"
    COMPLETED = "completed"
    FAILED = "failed"
    STOPPED = "stopped"


@dataclass
class StepLog:
    step_index: int
    step_id: str
    action_type: str
    params: dict
    status: str = StepStatus.PENDING.value
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    duration: float = 0.0
    result: Optional[str] = None
    error: Optional[str] = None
    wait_type: str = "none"
    wait_duration: float = 0.0
    device_result: Optional[dict] = None

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class ExperimentRun:
    run_id: str
    experiment_name: str
    experiment_file: str
    status: str = RunStatus.RUNNING.value
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    total_duration: float = 0.0
    total_steps: int = 0
    completed_steps: int = 0
    failed_steps: int = 0
    steps: List[dict] = field(default_factory=list)
    metadata: dict = field(default_factory=dict)
    sensor_data: dict = field(default_factory=lambda: {"heaters": {}, "pumps": {}, "microwaves": {}})
    microwave_events: List[dict] = field(default_factory=list)
    persistence_status: str = "pending"
    log_saved: Optional[bool] = None
    sample_record_saved: Optional[bool] = None
    persistence_errors: List[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)


class ExperimentLogger:
    def __init__(self, save_log: bool = True):
        self._active_run: Optional[ExperimentRun] = None
        self._step_logs: dict[int, StepLog] = {}
        self._on_log: Optional[Callable] = None
        self._save_log = save_log
        if save_log:
            LOGS_DIR.mkdir(parents=True, exist_ok=True)

    @property
    def active_run(self) -> Optional[ExperimentRun]:
        return self._active_run

    def on_log(self, callback: Callable):
        self._on_log = callback

    def record_microwave_events(self, events):
        if self._active_run and events:
            self._active_run.microwave_events.extend(events)
            # Recovery cleanup can add evidence after the run was finalized.
            if self._active_run.finished_at and not self._save_to_file():
                self._active_run.log_saved = False
                self._active_run.persistence_status = "error"
                if "microwave_diagnostics_not_saved" not in self._active_run.persistence_errors:
                    self._active_run.persistence_errors.append("microwave_diagnostics_not_saved")

    def record_sensor_data(self, realtime_payload: dict):
        if not self._active_run or realtime_payload is None:
            return
        elapsed = 0.0
        if self._active_run.started_at:
            start = datetime.fromisoformat(self._active_run.started_at)
            elapsed = (datetime.now() - start).total_seconds()
        point = {"t": round(elapsed, 1)}
        valve_series = self._active_run.sensor_data.setdefault("valves", {})
        for did, data in (realtime_payload.get("valves") or {}).items():
            known = data.get("read_ok") is True and type(data.get("relay_energized")) is bool
            valve_series.setdefault(did, []).append({
                "t": point["t"], "read_ok": known,
                "relay_energized": data.get("relay_energized") if known else None,
                "position": ("NC" if data["relay_energized"] else "NO") if known else None,
                "physical_route_confirmed": False,
            })
        syringe_series = self._active_run.sensor_data.setdefault("syringe_pumps", {})
        for did, data in (realtime_payload.get("syringe_pumps") or {}).items():
            series = syringe_series.setdefault(did, {"position": [], "theoretical_volume_ul": [],
                                                    "fault_code": [], "states": []})
            for key in ("position", "theoretical_volume_ul", "fault_code"):
                series[key].append({"t": point["t"], "v": data.get(key) if data.get("read_ok") else None})
            series["states"].append({"t": point["t"], "read_ok": data.get("read_ok"),
                                     "busy": data.get("busy"), "valve": data.get("valve_position"),
                                     "position_trusted": data.get("position_trusted"),
                                     "action": data.get("action"), "events": data.get("events", [])})
        heaters_recorded = 0
        pumps_recorded = 0
        microwaves_recorded = 0
        self._active_run.sensor_data.setdefault("heaters", {})
        self._active_run.sensor_data.setdefault("pumps", {})
        self._active_run.sensor_data.setdefault("microwaves", {})
        for hid, hdata in (realtime_payload.get("heaters") or {}).items():
            if hdata.get("error"):
                continue
            if hid not in self._active_run.sensor_data["heaters"]:
                self._active_run.sensor_data["heaters"][hid] = {"pv": [], "sv": []}
            self._active_run.sensor_data["heaters"][hid]["pv"].append(
                {"t": point["t"], "v": hdata.get("pv")}
            )
            self._active_run.sensor_data["heaters"][hid]["sv"].append(
                {"t": point["t"], "v": hdata.get("sv")}
            )
            heaters_recorded += 1
        pump_payload = realtime_payload.get("pumps") or {}
        for pid in dict.fromkeys([*self._active_run.sensor_data["pumps"], *pump_payload]):
            pdata = pump_payload.get(pid) or {}
            if pid not in self._active_run.sensor_data["pumps"]:
                self._active_run.sensor_data["pumps"][pid] = {}
            channels = {} if pdata.get("error") else (pdata.get("channels") or {})
            for chid in dict.fromkeys([*self._active_run.sensor_data["pumps"][pid], *channels]):
                chdata = channels.get(chid) or {}
                if chid not in self._active_run.sensor_data["pumps"][pid]:
                    self._active_run.sensor_data["pumps"][pid][chid] = {
                        "flow_rate": [],
                        "volume": [],
                        "running": [],
                        "read_ok": [],
                        "flow_unit": chdata.get("flow_unit") or "UNKNOWN",
                    }
                channel_series = self._active_run.sensor_data["pumps"][pid][chid]
                read_ok = chdata.get("read_ok") is True
                if read_ok and channel_series["flow_unit"] != (chdata.get("flow_unit") or "UNKNOWN"):
                    channel_series["flow_unit"] = "MIXED"
                channel_series.setdefault("running", []).append({
                    "t": point["t"],
                    "v": chdata.get("running") if read_ok and type(chdata.get("running")) is bool else None,
                })
                channel_series.setdefault("read_ok", []).append({
                    "t": point["t"], "v": read_ok,
                })
                channel_series["flow_rate"].append({
                    "t": point["t"],
                    "v": chdata.get("flow_rate") if read_ok else None,
                })
                channel_series["volume"].append({
                    "t": point["t"],
                    "v": chdata.get("volume") if read_ok else None,
                })
                pumps_recorded += 1
        for mid, mdata in (realtime_payload.get("microwaves") or {}).items():
            if mdata.get("error"):
                continue
            if mid not in self._active_run.sensor_data["microwaves"]:
                self._active_run.sensor_data["microwaves"][mid] = {
                    "material_temperature": [],
                    "power_percent": [],
                    "current": [],
                    "runtime_seconds": [],
                }
            microwave_series = self._active_run.sensor_data["microwaves"][mid]
            recorded = False
            for key in ("material_temperature", "power_percent", "current", "runtime_seconds",
                        "control_word", "control_active", "output_active", "current_segment",
                        "current_mode_code", "fault_code", "temperature_source", "status_confirmed"):
                value = mdata.get(key)
                if value is None:
                    continue
                microwave_series.setdefault(key, []).append({"t": point["t"], "v": value})
                recorded = True
            if recorded:
                microwaves_recorded += 1
        if heaters_recorded > 0 or pumps_recorded > 0 or microwaves_recorded > 0:
            logger.info(
                f"[{self._active_run.run_id}] Sensor recorded: "
                f"heaters={heaters_recorded}, pumps={pumps_recorded}, "
                f"microwaves={microwaves_recorded}"
            )

    def start_run(self, experiment_name: str, experiment_file: str, total_steps: int, metadata: dict = None) -> str:
        run_id = datetime.now().strftime("%Y%m%d_%H%M%S") + "_" + uuid.uuid4().hex[:6]
        started_at = datetime.now().isoformat()
        merged_metadata = dict(metadata or {})
        merged_metadata["recipe_file"] = merged_metadata.get("recipe_file", experiment_file)
        merged_metadata["started_at"] = merged_metadata.get("started_at", started_at)

        batch_id = merged_metadata.get("batch_id", "")
        sample_index = merged_metadata.get("sample_index", 1)
        if merged_metadata.get("run_kind") == "priming":
            merged_metadata["sample_id"] = f"{merged_metadata.get('batch_id', '')}_PRIMING_{run_id}"
        merged_metadata["sample_id"] = generate_unique_sample_id(merged_metadata)

        self._active_run = ExperimentRun(
            run_id=run_id,
            experiment_name=experiment_name,
            experiment_file=experiment_file,
            started_at=started_at,
            total_steps=total_steps,
            metadata=merged_metadata,
        )
        self._step_logs = {}
        self._emit("run_started", self._active_run.to_dict())
        logger.info(f"Experiment run started: {run_id} ({experiment_name}), sample_id={merged_metadata.get('sample_id', 'N/A')}")
        return run_id

    def start_step(self, step_index: int, step_id: str, action_type: str, params: dict, wait_type: str = "none"):
        step_log = StepLog(
            step_index=step_index,
            step_id=step_id,
            action_type=action_type,
            params=params,
            status=StepStatus.RUNNING.value,
            started_at=datetime.now().isoformat(),
            wait_type=wait_type,
        )
        self._step_logs[step_index] = step_log
        self._emit("step_started", step_log.to_dict())
        logger.info(f"Step started: [{step_index}] {step_id} ({action_type})")

    def record_device_result(self, step_index: int, result: dict):
        if step_index in self._step_logs:
            # Freeze short action results independently of periodic sensor sampling.
            self._step_logs[step_index].device_result = json.loads(json.dumps(result))

    def finish_step(self, step_index: int, success: bool, error: str = None, wait_duration: float = 0.0):
        if step_index not in self._step_logs:
            return
        step_log = self._step_logs[step_index]
        step_log.finished_at = datetime.now().isoformat()
        step_log.status = StepStatus.COMPLETED.value if success else StepStatus.FAILED.value
        step_log.error = error
        step_log.wait_duration = wait_duration
        if step_log.started_at:
            start = datetime.fromisoformat(step_log.started_at)
            step_log.duration = (datetime.now() - start).total_seconds()

        if self._active_run:
            self._active_run.steps.append(step_log.to_dict())
            self._active_run.completed_steps = sum(
                1 for s in self._step_logs.values() if s.status == StepStatus.COMPLETED.value
            )
            self._active_run.failed_steps = sum(
                1 for s in self._step_logs.values() if s.status == StepStatus.FAILED.value
            )

        self._emit("step_finished", step_log.to_dict())
        status_text = "completed" if success else f"failed: {error}"
        logger.info(f"Step {status_text}: [{step_index}] {step_log.step_id}")

    def skip_step(self, step_index: int, reason: str = ""):
        if step_index not in self._step_logs:
            return
        step_log = self._step_logs[step_index]
        step_log.status = StepStatus.SKIPPED.value
        step_log.error = reason
        if self._active_run:
            self._active_run.steps.append(step_log.to_dict())
        self._emit("step_skipped", step_log.to_dict())

    def pause_run(self):
        if self._active_run:
            self._active_run.status = RunStatus.PAUSED.value
            self._emit("run_paused", {"run_id": self._active_run.run_id})

    def resume_run(self):
        if self._active_run:
            self._active_run.status = RunStatus.RUNNING.value
            self._emit("run_resumed", {"run_id": self._active_run.run_id})

    def finish_run(self, status: str) -> bool:
        if not self._active_run:
            return False
        self._active_run.status = status
        self._active_run.finished_at = datetime.now().isoformat()
        if self._active_run.started_at:
            start = datetime.fromisoformat(self._active_run.started_at)
            self._active_run.total_duration = (datetime.now() - start).total_seconds()
        self._active_run.log_saved = True if self._save_log else None
        self._active_run.sample_record_saved = False
        self._active_run.persistence_errors = []

        try:
            self._active_run.sample_record_saved = bool(self._write_sample_record(status))
            if not self._active_run.sample_record_saved:
                self._active_run.persistence_errors.append("sample_record_not_saved")
        except Exception as e:
            self._active_run.sample_record_saved = False
            self._active_run.persistence_errors.append(f"sample_record_error: {e}")
            logger.error(f"Failed to write sample record: {e}")

        self._active_run.persistence_status = (
            "ok" if self._active_run.sample_record_saved else "error"
        )

        if self._save_log and not self._save_to_file():
            self._active_run.log_saved = False
            self._active_run.persistence_status = "error"
            self._active_run.persistence_errors.append("experiment_log_not_saved")

        self._emit("run_finished", self._active_run.to_dict())
        logger.info(
            f"Experiment run {status}: {self._active_run.run_id}, "
            f"persistence={self._active_run.persistence_status}"
        )
        return self._active_run.persistence_status == "ok"

    def retry_persistence(self) -> bool:
        """Retry terminal storage without changing the recorded execution facts."""
        run = self._active_run
        if run is None or not run.finished_at or run.status not in {
            RunStatus.COMPLETED.value, RunStatus.FAILED.value, RunStatus.STOPPED.value
        }:
            return False
        if run.persistence_status == "ok":
            return True

        run.persistence_errors = []
        if run.sample_record_saved is not True:
            try:
                run.sample_record_saved = bool(self._write_sample_record(run.status))
                if not run.sample_record_saved:
                    run.persistence_errors.append("sample_record_not_saved")
            except Exception as exc:
                run.sample_record_saved = False
                run.persistence_errors.append(f"sample_record_error: {exc}")
                logger.error(f"Failed to retry sample record: {exc}")

        run.persistence_status = "ok" if run.sample_record_saved else "error"
        run.log_saved = True if self._save_log else None
        # Even a previously saved log needs the repaired sample/status flags.
        if self._save_log and not self._save_to_file():
            run.log_saved = False
            run.persistence_status = "error"
            run.persistence_errors.append("experiment_log_not_saved")
        return run.persistence_status == "ok"

    def _write_sample_record(self, status: str) -> bool:
        run = self._active_run
        metadata = run.metadata or {}
        metadata["finished_at"] = run.finished_at

        log_path = str(self._log_filepath(run)) if self._save_log else ""

        error_flag = status in (RunStatus.FAILED.value, RunStatus.STOPPED.value)

        return write_sample_record(
            run_id=run.run_id,
            metadata=metadata,
            status=status,
            error_flag=error_flag,
            notes=metadata.get("notes", "") if metadata.get("run_kind") == "priming" else "",
            log_file_path=log_path,
        )

    @staticmethod
    def _safe_experiment_name(name: str) -> str:
        safe = "".join(
            char if char.isalnum() or char in {"-", "_", "."} else "_"
            for char in str(name)
        ).strip("._")
        return safe or "experiment"

    def _log_filepath(self, run: ExperimentRun) -> Path:
        safe_name = self._safe_experiment_name(run.experiment_name)
        return LOGS_DIR / f"{run.run_id}_{safe_name}.json"

    def _save_to_file(self) -> bool:
        if not self._save_log or not self._active_run:
            return True
        filepath = self._log_filepath(self._active_run)
        temp_path = filepath.with_suffix(filepath.suffix + ".tmp")
        try:
            LOGS_DIR.mkdir(parents=True, exist_ok=True)
            with open(temp_path, "w", encoding="utf-8") as f:
                json.dump(self._active_run.to_dict(), f, ensure_ascii=False, indent=2)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp_path, filepath)
            logger.info(f"Experiment log saved: {filepath}")
            return True
        except Exception as e:
            logger.error(f"Failed to save experiment log: {e}")
            return False
        finally:
            try:
                temp_path.unlink(missing_ok=True)
            except OSError:
                pass

    def _emit(self, event_type: str, data: dict):
        if self._on_log:
            try:
                self._on_log(event_type, data)
            except Exception as e:
                logger.error(f"Log callback error: {e}")


def _log_paths():
    try:
        return [path for path in LOGS_DIR.iterdir() if path.suffix == '.json']
    except FileNotFoundError:
        return []


def _read_run(filepath):
    try:
        data = json.loads(filepath.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise OSError(f"Invalid experiment log: {filepath.name}") from exc
    if (not isinstance(data, dict) or data.get("run_id") != _run_id_from_log_path(filepath)
            or not isinstance(data.get("metadata", {}), dict)):
        raise OSError(f"Invalid experiment log identity or metadata: {filepath.name}")
    return data


def list_experiment_runs(*, summary=False, batch_id=None, run_ids=()) -> List[dict]:
    runs = []
    for filepath in sorted(_log_paths(), reverse=True):
        data = _run_summary(filepath) if summary else _read_run(filepath)
        if batch_id and data.get("metadata", {}).get("batch_id") != batch_id:
            if data["run_id"] not in run_ids:
                continue
            if data.get("metadata", {}).get("batch_id") not in (None, ""):
                raise OSError(f"Conflicting batch identity for run {data['run_id']}")
        data["log_file"] = filepath.name
        runs.append(data)
    return runs


def _run_summary(filepath):
    """Derived summaries survive restarts; source file identity invalidates them."""
    stat = filepath.stat()
    identity = [stat.st_mtime_ns, stat.st_size]
    cache = filepath.parent / "summaries" / filepath.name
    try:
        saved = json.loads(cache.read_text(encoding="utf-8"))
        if (saved["identity"] == identity and isinstance(saved["summary"], dict)
                and saved["summary"].get("run_id") == _run_id_from_log_path(filepath)
                and isinstance(saved["summary"].get("metadata"), dict)):
            return saved["summary"]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    data = _read_run(filepath)
    fields = ("run_id", "experiment_name", "experiment_file", "status", "started_at",
              "finished_at", "total_duration", "total_steps", "completed_steps", "failed_steps",
              "persistence_status", "log_saved", "sample_record_saved", "persistence_errors")
    result = {key: data[key] for key in fields if key in data}
    result["metadata"] = {key: value for key, value in data.get("metadata", {}).items()
                          if key in ("batch_id", "run_kind", "bottle_number", "collection_ring",
                                     "ring_bottle_number", "collection_device_id", "collection_status")}
    try:
        import tempfile
        cache.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(dir=cache.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump(dict(identity=identity, summary=result), stream, ensure_ascii=False)
            os.replace(temporary, cache)
        finally:
            Path(temporary).unlink(missing_ok=True)
    except OSError:
        pass  # A derived cache failure must not hide a readable source record.
    return result


def get_experiment_run(run_id: str) -> Optional[dict]:
    for filepath in _log_paths():
        if _run_id_from_log_path(filepath) == run_id:
            return _read_run(filepath)
    return None


def _delete_log_files(filepath):
    (LOGS_DIR / "summaries" / filepath.name).unlink(missing_ok=True)
    filepath.unlink(missing_ok=True)
    logger.info(f"Experiment log deleted: {filepath}")


def delete_batch_runs(batch_id: str, run_ids: set[str]) -> None:
    paths = {}
    owners = {}
    for path in _log_paths():
        run_id = _run_id_from_log_path(path)
        if run_id not in run_ids:
            continue
        owner = _read_run(path).get("metadata", {}).get("batch_id")
        if run_id in paths or owner not in (None, "", batch_id):
            raise ValueError("批次关联记录重复或不一致，已保留原记录")
        paths[run_id] = path
        owners[run_id] = owner
    # Validate every row in the same lock and rewrite the CSV only once.
    remove_sample_records_for_run_ids(run_ids, batch_id=batch_id, log_owners=owners)
    for path in paths.values():
        _delete_log_files(path)


def delete_experiment_run(run_id: str) -> bool:
    for filepath in _log_paths():
        if _run_id_from_log_path(filepath) == run_id:
            _read_run(filepath)
            # Keep the log as the retry anchor until linked sample removal succeeds.
            remove_sample_records_for_run_ids([run_id])
            _delete_log_files(filepath)
            return True
    # Repair a prior partial deletion without matching a run-id prefix.
    if re.fullmatch(r"\d{8}_\d{6}_[0-9a-f]{6}", run_id):
        return bool(remove_sample_records_for_run_ids([run_id]))
    return False


def delete_all_experiment_runs() -> int:
    count = 0
    for filepath in _log_paths():
        if delete_experiment_run(_run_id_from_log_path(filepath)):
            count += 1
    logger.info(f"Deleted {count} experiment logs")
    return count


def _run_id_from_log_path(filepath: Path) -> str:
    parts = filepath.stem.split("_", 3)
    if len(parts) >= 3:
        return "_".join(parts[:3])
    return filepath.stem
