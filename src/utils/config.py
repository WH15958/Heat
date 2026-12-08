"""
配置管理模块

提供系统配置的加载、保存和管理功能。
支持YAML和JSON格式的配置文件。
"""

import json
import math
import os
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Type, TypeVar
import logging

from src.utils.runtime_paths import data_path

logger = logging.getLogger(__name__)

T = TypeVar('T', bound='BaseConfig')


def _is_finite_number(value: Any) -> bool:
    """Return whether a safety limit or timing value is a finite number."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    try:
        return math.isfinite(value)
    except (TypeError, ValueError, OverflowError):
        return False


def _is_strict_int(value: Any) -> bool:
    """Return whether a configuration value is an integer, excluding booleans."""
    return isinstance(value, int) and not isinstance(value, bool)


def _is_strict_bool(value: Any) -> bool:
    """Return whether a configuration value is a real boolean."""
    return isinstance(value, bool)


@dataclass
class BaseConfig:
    """配置基类，提供序列化/反序列化方法"""
    
    def to_dict(self) -> Dict[str, Any]:
        """转换为字典"""
        return asdict(self)
    
    @classmethod
    def from_dict(cls: Type[T], data: Dict[str, Any]) -> T:
        """从字典创建实例，忽略多余键"""
        import dataclasses
        valid_keys = {f.name for f in dataclasses.fields(cls)}
        filtered = {k: v for k, v in data.items() if k in valid_keys}
        return cls(**filtered)
    
    def validate(self) -> List[str]:
        """
        验证配置
        
        Returns:
            List[str]: 错误信息列表，如果为空则验证通过
        """
        return []


@dataclass
class SerialBindingConfig(BaseConfig):
    """串口稳定绑定配置"""
    mode: str = "fixed_port"
    serial_number: str = ""
    vid: Optional[int] = None
    pid: Optional[int] = None
    location: str = ""
    description_regex: str = ""
    manufacturer_regex: str = ""
    fallback_to_port: bool = False


@dataclass
class DeviceConnectionConfig(BaseConfig):
    """设备连接配置"""
    port: str = "COM1"
    baudrate: int = 9600
    address: int = 0
    parity: str = "N"
    stopbits: int = 1
    bytesize: int = 8
    timeout: float = 1.0
    binding: SerialBindingConfig = field(default_factory=SerialBindingConfig)
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        if self.binding.mode == "fixed_port" and not self.port:
            errors.append("端口不能为空")
        
        if not _is_strict_int(self.baudrate) or self.baudrate not in [1200, 2400, 4800, 9600, 14400, 19200, 38400, 57600, 115200]:
            errors.append(f"波特率无效: {self.baudrate}，支持: 1200, 2400, 4800, 9600, 14400, 19200, 38400, 57600, 115200")
        
        if not _is_strict_int(self.address) or not (0 <= self.address <= 255):
            errors.append(f"地址无效: {self.address}，范围: 0-255")
        
        if self.parity not in ["N", "E", "O", "M", "S"]:
            errors.append(f"校验位无效: {self.parity}，支持: N, E, O, M, S")
        if not _is_strict_int(self.stopbits) or self.stopbits not in [1, 2]:
            errors.append(f"停止位无效: {self.stopbits}，支持: 1, 2")
        if not _is_strict_int(self.bytesize) or self.bytesize not in [5, 6, 7, 8]:
            errors.append(f"数据位无效: {self.bytesize}，支持: 5, 6, 7, 8")

        if not _is_finite_number(self.timeout) or self.timeout <= 0:
            errors.append(f"超时时间无效: {self.timeout}，必须大于0")
        
        return errors


def _serial_binding_validate(self: SerialBindingConfig) -> List[str]:
    errors = []
    if not _is_strict_bool(self.fallback_to_port):
        errors.append(
            f"fallback_to_port 无效: {self.fallback_to_port}，必须是布尔值"
        )
    if self.vid is not None and not _is_strict_int(self.vid):
        errors.append(f"USB VID 无效: {self.vid}，必须是整数")
    if self.pid is not None and not _is_strict_int(self.pid):
        errors.append(f"USB PID 无效: {self.pid}，必须是整数")
    if self.mode not in ["fixed_port", "fingerprint", "unbound"]:
        errors.append(f"绑定模式无效: {self.mode}，支持 fixed_port, fingerprint, unbound")
    if self.mode == "fingerprint":
        has_serial = bool(self.serial_number)
        has_location = bool(self.location)
        has_vid_pid = self.vid is not None and self.pid is not None
        has_description = bool(self.description_regex)
        if not (has_serial or has_location or has_vid_pid or has_description):
            errors.append(
                "fingerprint 模式至少需要 serial_number、location、vid+pid 或 description_regex 之一"
            )
    return errors


def _device_connection_validate(self: DeviceConnectionConfig) -> List[str]:
    errors = []
    if self.binding.mode == "fixed_port" and not self.port:
        errors.append("fixed_port 模式下端口不能为空")
    if not _is_strict_int(self.baudrate) or self.baudrate not in [1200, 2400, 4800, 9600, 14400, 19200, 38400, 57600, 115200]:
        errors.append(
            f"波特率无效: {self.baudrate}，支持 1200, 2400, 4800, 9600, 14400, 19200, 38400, 57600, 115200"
        )
    if not _is_strict_int(self.address) or not (0 <= self.address <= 255):
        errors.append(f"地址无效: {self.address}，范围 0-255")
    if self.parity not in ["N", "E", "O", "M", "S"]:
        errors.append(f"校验位无效: {self.parity}，支持 N, E, O, M, S")
    if not _is_strict_int(self.stopbits) or self.stopbits not in [1, 2]:
        errors.append(f"停止位无效: {self.stopbits}，支持 1, 2")
    if not _is_strict_int(self.bytesize) or self.bytesize not in [5, 6, 7, 8]:
        errors.append(f"数据位无效: {self.bytesize}，支持 5, 6, 7, 8")
    if not _is_finite_number(self.timeout) or self.timeout <= 0:
        errors.append(f"超时时间无效: {self.timeout}，必须大于 0")
    errors.extend(self.binding.validate())
    return errors


SerialBindingConfig.validate = _serial_binding_validate
DeviceConnectionConfig.validate = _device_connection_validate


@dataclass
class HeaterDeviceConfig(BaseConfig):
    """加热器设备配置"""
    device_id: str = "heater1"
    name: str = "主加热器"
    connection: DeviceConnectionConfig = field(default_factory=DeviceConnectionConfig)
    decimal_places: int = 1
    temperature_unit: str = "C"
    max_temperature: float = 400.0
    min_temperature: float = 0.0
    safety_limit: float = 450.0
    poll_interval: float = 1.0
    retry_count: int = 3
    retry_delay: float = 0.5
    enabled: bool = True
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        if not self.device_id:
            errors.append("设备ID不能为空")
        
        if not self.name:
            errors.append("设备名称不能为空")
        
        if not _is_strict_bool(self.enabled):
            errors.append(f"enabled 无效: {self.enabled}，必须是布尔值")

        if not _is_strict_int(self.decimal_places) or self.decimal_places not in [0, 1, 2]:
            errors.append(f"小数位数无效: {self.decimal_places}，支持: 0, 1, 2")
        
        if self.temperature_unit not in ["C", "F"]:
            errors.append(f"温度单位无效: {self.temperature_unit}，支持: C, F")
        
        min_temperature_valid = _is_finite_number(self.min_temperature)
        max_temperature_valid = _is_finite_number(self.max_temperature)
        safety_limit_valid = _is_finite_number(self.safety_limit)

        if not min_temperature_valid:
            errors.append(f"最低温度无效: {self.min_temperature}，必须是有限数值")

        if not max_temperature_valid:
            errors.append(f"最高温度无效: {self.max_temperature}，必须是有限数值")

        if not safety_limit_valid:
            errors.append(f"安全限制无效: {self.safety_limit}，必须是有限数值")

        if min_temperature_valid and max_temperature_valid and self.min_temperature >= self.max_temperature:
            errors.append(f"最低温度必须小于最高温度: {self.min_temperature} >= {self.max_temperature}")
        
        if safety_limit_valid and max_temperature_valid and self.safety_limit <= self.max_temperature:
            errors.append(f"安全限制必须大于最高温度: {self.safety_limit} <= {self.max_temperature}")
        
        if not _is_finite_number(self.poll_interval) or self.poll_interval <= 0:
            errors.append(f"轮询间隔无效: {self.poll_interval}，必须大于0")
        
        if not _is_strict_int(self.retry_count) or self.retry_count < 0:
            errors.append(f"重试次数无效: {self.retry_count}，必须大于等于0")
        
        if not _is_finite_number(self.retry_delay) or self.retry_delay < 0:
            errors.append(f"重试延迟无效: {self.retry_delay}，必须大于等于0")
        
        errors.extend(self.connection.validate())
        return errors


@dataclass
class PumpChannelConfigYaml(BaseConfig):
    """蠕动泵通道配置（YAML解析用）"""
    channel: int = 1
    enabled: bool = True
    pump_head: int = 5
    tube_model: int = 0
    suck_back_angle: int = 0
    max_flow_rate: float = 100.0
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        if not _is_strict_bool(self.enabled):
            errors.append(f"enabled 无效: {self.enabled}，必须是布尔值")

        if not _is_strict_int(self.channel) or not (1 <= self.channel <= 4):
            errors.append(f"通道号无效: {self.channel}，范围: 1-4")
        
        if not _is_strict_int(self.pump_head) or not (0 <= self.pump_head <= 20):
            errors.append(f"泵头型号无效: {self.pump_head}，范围: 0-20")
        
        if not _is_strict_int(self.tube_model) or not (0 <= self.tube_model <= 13):
            errors.append(f"管型号无效: {self.tube_model}，范围: 0-13")
        
        if not _is_strict_int(self.suck_back_angle) or not (0 <= self.suck_back_angle <= 360):
            errors.append(f"回吸角度无效: {self.suck_back_angle}，范围: 0-360")
        
        if not _is_finite_number(self.max_flow_rate) or self.max_flow_rate <= 0:
            errors.append(f"最大流速无效: {self.max_flow_rate}，必须大于0")
        
        return errors


@dataclass
class PumpDeviceConfig(BaseConfig):
    """蠕动泵设备配置"""
    device_id: str = "pump1"
    name: str = "蠕动泵"
    connection: DeviceConnectionConfig = field(default_factory=lambda: DeviceConnectionConfig(baudrate=19200, parity="E"))
    slave_address: int = 1
    parity: str = "E"
    stopbits: int = 1
    bytesize: int = 8
    timeout: float = 2.0
    poll_interval: float = 1.0
    retry_count: int = 3
    retry_delay: float = 0.5
    enabled: bool = True
    tube_model_readback_overrides: Dict[int, int] = field(default_factory=dict)
    channels: List[PumpChannelConfigYaml] = field(default_factory=list)
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        if not self.device_id:
            errors.append("设备ID不能为空")
        
        if not self.name:
            errors.append("设备名称不能为空")
        
        if not _is_strict_bool(self.enabled):
            errors.append(f"enabled 无效: {self.enabled}，必须是布尔值")

        if not _is_strict_int(self.slave_address) or not (1 <= self.slave_address <= 247):
            errors.append(f"从站地址无效: {self.slave_address}，范围: 1-247")
        
        if self.parity not in ["N", "E", "O", "M", "S"]:
            errors.append(f"校验位无效: {self.parity}，支持: N, E, O, M, S")
        
        if not _is_strict_int(self.stopbits) or self.stopbits not in [1, 2]:
            errors.append(f"停止位无效: {self.stopbits}，支持: 1, 2")
        
        if not _is_strict_int(self.bytesize) or self.bytesize not in [5, 6, 7, 8]:
            errors.append(f"数据位无效: {self.bytesize}，支持: 5, 6, 7, 8")
        
        if not _is_finite_number(self.timeout) or self.timeout <= 0:
            errors.append(f"超时时间无效: {self.timeout}，必须大于0")
        
        if not _is_finite_number(self.poll_interval) or self.poll_interval <= 0:
            errors.append(f"轮询间隔无效: {self.poll_interval}，必须大于0")
        
        if not _is_strict_int(self.retry_count) or self.retry_count < 0:
            errors.append(f"重试次数无效: {self.retry_count}，必须大于等于0")
        
        if not _is_finite_number(self.retry_delay) or self.retry_delay < 0:
            errors.append(f"重试延迟无效: {self.retry_delay}，必须大于等于0")

        if not isinstance(self.tube_model_readback_overrides, dict):
            errors.append("tube_model_readback_overrides 必须是字典")
        else:
            for requested, readback in self.tube_model_readback_overrides.items():
                if (
                    not _is_strict_int(requested)
                    or not (0 <= requested <= 13)
                    or not _is_strict_int(readback)
                    or not (0 <= readback <= 13)
                ):
                    errors.append(
                        "tube_model_readback_overrides 的写入值和读回值"
                        "必须是 0-13 的整数"
                    )
        
        seen_channels = set()
        for i, channel in enumerate(self.channels):
            channel_errors = channel.validate()
            for err in channel_errors:
                errors.append(f"通道{channel.channel}: {err}")
            
            if channel.channel in seen_channels:
                errors.append(f"通道{channel.channel}: 重复的通道号")
            seen_channels.add(channel.channel)
        
        errors.extend(self.connection.validate())
        return errors


@dataclass
class MicrowaveDeviceConfig(BaseConfig):
    """微波仪设备配置"""
    device_id: str = "microwave1"
    name: str = "MKM-AH1E微波合成仪"
    connection: DeviceConnectionConfig = field(
        default_factory=lambda: DeviceConnectionConfig(
            baudrate=9600,
            address=1,
            parity="N",
            timeout=2.0,
        )
    )
    slave_address: int = 1
    max_temperature: float = 300.0
    max_power_percent: int = 100
    poll_interval: float = 1.0
    retry_count: int = 3
    retry_delay: float = 0.5
    enabled: bool = False
    allow_experiment_control: bool = True
    allow_real_hardware_writes: bool = True
    enable_control_writes: bool = True

    def validate(self) -> List[str]:
        """验证配置"""
        errors = []

        for field_name in (
            "enabled",
            "allow_experiment_control",
            "allow_real_hardware_writes",
            "enable_control_writes",
        ):
            value = getattr(self, field_name)
            if not _is_strict_bool(value):
                errors.append(f"{field_name} 无效: {value}，必须是布尔值")

        if not self.device_id:
            errors.append("设备ID不能为空")

        if not self.name:
            errors.append("设备名称不能为空")

        if not _is_strict_int(self.slave_address) or not (1 <= self.slave_address <= 247):
            errors.append(f"从站地址无效: {self.slave_address}，范围: 1-247")

        if not _is_finite_number(self.max_temperature) or self.max_temperature <= 0:
            errors.append(f"最高温度无效: {self.max_temperature}，必须大于0")

        if not _is_strict_int(self.max_power_percent) or not (0 < self.max_power_percent <= 100):
            errors.append(f"最大功率百分比无效: {self.max_power_percent}，范围: 1-100")

        if not _is_finite_number(self.poll_interval) or self.poll_interval <= 0:
            errors.append(f"轮询间隔无效: {self.poll_interval}，必须大于0")

        if not _is_strict_int(self.retry_count) or self.retry_count < 0:
            errors.append(f"重试次数无效: {self.retry_count}，必须大于等于0")

        if not _is_finite_number(self.retry_delay) or self.retry_delay < 0:
            errors.append(f"重试延迟无效: {self.retry_delay}，必须大于等于0")

        errors.extend(self.connection.validate())
        return errors


@dataclass
class MonitorConfig(BaseConfig):
    """监控配置"""
    enabled: bool = True
    log_interval: float = 1.0
    data_retention_hours: int = 24
    alarm_check_interval: float = 0.5
    enable_csv_logging: bool = True
    enable_database: bool = False
    database_path: str = "data/monitor.db"
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        for field_name in ("enabled", "enable_csv_logging", "enable_database"):
            value = getattr(self, field_name)
            if not _is_strict_bool(value):
                errors.append(f"{field_name} 无效: {value}，必须是布尔值")

        if not _is_finite_number(self.log_interval) or self.log_interval <= 0:
            errors.append(f"日志间隔无效: {self.log_interval}，必须大于0")
        
        if not _is_strict_int(self.data_retention_hours) or self.data_retention_hours < 0:
            errors.append(f"数据保留时间无效: {self.data_retention_hours}，必须大于等于0")
        
        if not _is_finite_number(self.alarm_check_interval) or self.alarm_check_interval <= 0:
            errors.append(f"报警检查间隔无效: {self.alarm_check_interval}，必须大于0")
        
        return errors


@dataclass
class ReportConfig(BaseConfig):
    """报告配置"""
    output_dir: str = "reports"
    default_format: str = "html"
    include_charts: bool = True
    include_statistics: bool = True
    auto_generate: bool = False
    template_dir: str = "templates"
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        for field_name in ("include_charts", "include_statistics", "auto_generate"):
            value = getattr(self, field_name)
            if not _is_strict_bool(value):
                errors.append(f"{field_name} 无效: {value}，必须是布尔值")

        if not self.output_dir:
            errors.append("输出目录不能为空")
        
        if self.default_format not in ["html", "pdf"]:
            errors.append(f"默认格式无效: {self.default_format}，支持: html, pdf")
        
        return errors


@dataclass
class LoggingConfig(BaseConfig):
    """日志配置"""
    level: str = "INFO"
    log_dir: str = "logs"
    max_file_size_mb: int = 10
    backup_count: int = 5
    console_output: bool = True
    file_output: bool = True
    format: str = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        for field_name in ("console_output", "file_output"):
            value = getattr(self, field_name)
            if not _is_strict_bool(value):
                errors.append(f"{field_name} 无效: {value}，必须是布尔值")

        if self.level not in ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]:
            errors.append(f"日志级别无效: {self.level}，支持: DEBUG, INFO, WARNING, ERROR, CRITICAL")
        
        if not self.log_dir:
            errors.append("日志目录不能为空")
        
        if not _is_strict_int(self.max_file_size_mb) or self.max_file_size_mb <= 0:
            errors.append(f"最大文件大小无效: {self.max_file_size_mb}，必须大于0")
        
        if not _is_strict_int(self.backup_count) or self.backup_count < 0:
            errors.append(f"备份数量无效: {self.backup_count}，必须大于等于0")
        
        return errors


@dataclass
class SyringePumpConfig(BaseConfig):
    device_id: str = "syringe_pump1"
    name: str = "注射泵"
    connection: DeviceConnectionConfig = field(default_factory=lambda: DeviceConnectionConfig(port=""))
    capacity_ml: float = 2.5
    valve_type: str = "Y3"
    protocol: str = "OEM"
    enabled: bool = True

    def validate(self):
        errors = []
        if not self.device_id or not _is_strict_bool(self.enabled):
            errors.append("无效的注射泵ID/enabled")
        if not _is_finite_number(self.capacity_ml) or self.capacity_ml not in (0.05, 0.1, 0.25, 0.5, 1, 2.5, 5):
            errors.append("注射器容量须为手册支持规格")
        if self.valve_type != "Y3" or self.protocol not in ("OEM", "DT"):
            errors.append("当前支持三口Y型阀及OEM/DT协议")
        if not _is_strict_int(self.connection.address) or not 0 <= self.connection.address <= 14:
            errors.append("注射泵拨盘地址须为0..14")
        if (self.connection.baudrate not in (9600, 38400) or self.connection.parity != "N"
                or self.connection.bytesize != 8 or self.connection.stopbits != 1):
            errors.append("注射泵通信参数须为9600/38400、8N1")
        # An explicit empty endpoint is a visible placeholder, never COM1 fallback.
        errors.extend(e for e in self.connection.validate()
                      if not (not self.connection.port and self.connection.binding.mode == "fixed_port"
                              and "端口不能为空" in e))
        return errors


@dataclass
class ValveDeviceConfig(BaseConfig):
    device_id: str = "valve1"
    name: str = "三通阀"
    enabled: bool = True
    connection: DeviceConnectionConfig = field(default_factory=DeviceConnectionConfig)

    def validate(self):
        errors = self.connection.validate()
        if not self.device_id:
            errors.append("设备ID不能为空")
        if not _is_strict_bool(self.enabled):
            errors.append("enabled 必须为布尔值")
        if self.connection.address != 1:
            errors.append("当前阀门驱动仅支持站号1")
        return errors


@dataclass
class TurntableConfig(BaseConfig):
    device_id: str = "turntable1"
    name: str = "转盘接样"
    enabled: bool = True
    connection: DeviceConnectionConfig = field(default_factory=lambda: DeviceConnectionConfig(
        port="", baudrate=115200, timeout=1.0))
    action_timeout: float = 60.0
    home_enabled: bool = False
    position_encoding_verified: bool = False
    bottle_count: int = 0
    pulses_per_bottle: int = 12000
    bottle_speed: int = 1000
    bottle_home_speed: int = 1000
    bottle_home_timeout: float = 180.0
    collection_axis: str = "legacy"
    collection_peer: str = ""
    ring_counts: List[int] = field(default_factory=lambda: [28, 20, 16, 8])
    ring_positions: List[int] = field(default_factory=lambda: [0, -147246, -297396, -444103])
    counts_per_revolution: int = 144000

    def validate(self):
        errors = self.connection.validate()
        if self.collection_axis not in ("legacy", "rotation", "radial"):
            errors.append("接样轴类型无效")
        if self.collection_axis != "legacy":
            if not self.collection_peer or self.collection_peer == self.device_id:
                errors.append("接样轴必须配置另一个轴的设备ID")
            if self.bottle_count != 0:
                errors.append("四圈手动接样不能启用旧单圈瓶位")
            if (not isinstance(self.ring_counts, list) or self.ring_counts != [28, 20, 16, 8]
                    or any(type(x) is not int for x in self.ring_counts)):
                errors.append("当前接样标定仅支持28/20/16/8瓶")
            if (not isinstance(self.ring_positions, list) or len(self.ring_positions) != 4 or any(type(x) is not int for x in self.ring_positions)
                    or self.ring_positions[0] != 0
                    or not all(-9_999_999 <= b < a for a, b in zip(self.ring_positions, self.ring_positions[1:]))):
                errors.append("四圈坐标须从0向内递减且在控制器范围内")
            if type(self.counts_per_revolution) is not int or not 1 <= self.counts_per_revolution <= 99_999_999:
                errors.append("整圈计数无效")
            if self.collection_axis == "radial" and self.home_enabled:
                errors.append("无原点传感器的平台禁止机械回零")
        if not self.device_id:
            errors.append("转盘设备ID不能为空")
        for name in ("enabled", "home_enabled", "position_encoding_verified"):
            if not _is_strict_bool(getattr(self, name)):
                errors.append(f"{name} 必须为布尔值")
        if (self.connection.baudrate != 115200 or self.connection.parity != "N"
                or self.connection.bytesize != 8 or self.connection.stopbits != 1):
            errors.append("转盘通信参数须为115200、8N1")
        if not _is_finite_number(self.action_timeout) or not 1 <= self.action_timeout <= 3600:
            errors.append("转盘动作超时须为1–3600秒")
        if not _is_strict_int(self.bottle_count) or self.bottle_count < 0 or self.bottle_count == 1:
            errors.append("瓶位数量须为0（未启用）或至少2的整数")
        if not _is_strict_int(self.pulses_per_bottle) or not 1 <= self.pulses_per_bottle <= 99_999_999:
            errors.append("每瓶脉冲数须为1–99999999的整数")
        if not _is_strict_int(self.bottle_speed) or not 400 <= self.bottle_speed <= 40000:
            errors.append("换瓶速度须为400–40000脉冲/秒的整数")
        if not _is_strict_int(self.bottle_home_speed) or not 400 <= self.bottle_home_speed <= 40000:
            errors.append("瓶位回零速度须为400–40000脉冲/秒的整数")
        if not _is_finite_number(self.bottle_home_timeout) or not 1 <= self.bottle_home_timeout <= 3600:
            errors.append("瓶位回零超时须为1–3600秒")
        if not errors and self.bottle_count:
            if self.bottle_count * self.pulses_per_bottle > 99_999_999:
                errors.append("整圈脉冲数超出控制器坐标范围")
            if self.bottle_home_timeout < self.bottle_count * self.pulses_per_bottle / self.bottle_home_speed + 5:
                errors.append("瓶位回零超时须覆盖整圈运动及至少5秒余量")
            if self.action_timeout < self.pulses_per_bottle / self.bottle_speed + 5:
                errors.append("转盘动作超时须覆盖一次换瓶及至少5秒余量")
        return errors


@dataclass
class SystemConfig(BaseConfig):
    """系统主配置"""
    name: str = "自动化控制系统"
    version: str = "1.0.0"
    heaters: List[HeaterDeviceConfig] = field(default_factory=list)
    pumps: List[PumpDeviceConfig] = field(default_factory=list)
    microwaves: List[MicrowaveDeviceConfig] = field(default_factory=list)
    syringe_pumps: List[SyringePumpConfig] = field(default_factory=list)
    valves: List[ValveDeviceConfig] = field(default_factory=list)
    turntables: List[TurntableConfig] = field(default_factory=list)
    monitor: MonitorConfig = field(default_factory=MonitorConfig)
    report: ReportConfig = field(default_factory=ReportConfig)
    logging: LoggingConfig = field(default_factory=LoggingConfig)
    
    def validate(self) -> List[str]:
        """验证配置"""
        errors = []
        
        if not self.name:
            errors.append("系统名称不能为空")
        
        if not self.version:
            errors.append("版本号不能为空")
        
        seen_heater_ids = set()
        for i, heater in enumerate(self.heaters):
            heater_errors = heater.validate()
            for err in heater_errors:
                errors.append(f"加热器{heater.device_id}: {err}")
            
            if heater.device_id in seen_heater_ids:
                errors.append(f"加热器{heater.device_id}: 重复的设备ID")
            seen_heater_ids.add(heater.device_id)
        
        seen_pump_ids = set()
        for i, pump in enumerate(self.pumps):
            pump_errors = pump.validate()
            for err in pump_errors:
                errors.append(f"蠕动泵{pump.device_id}: {err}")
            
            if pump.device_id in seen_pump_ids:
                errors.append(f"蠕动泵{pump.device_id}: 重复的设备ID")
            seen_pump_ids.add(pump.device_id)

        seen_microwave_ids = set()
        for i, microwave in enumerate(self.microwaves):
            microwave_errors = microwave.validate()
            for err in microwave_errors:
                errors.append(f"微波仪{microwave.device_id}: {err}")

            if microwave.device_id in seen_microwave_ids:
                errors.append(f"微波仪{microwave.device_id}: 重复的设备ID")
            seen_microwave_ids.add(microwave.device_id)
        
        seen = set(seen_heater_ids | seen_pump_ids | seen_microwave_ids)
        for pump in self.syringe_pumps:
            errors.extend(f"注射泵{pump.device_id}: {e}" for e in pump.validate())
            if pump.device_id in seen:
                errors.append(f"重复设备ID: {pump.device_id}")
            seen.add(pump.device_id)
        for valve in self.valves:
            errors.extend(f"阀门{valve.device_id}: {e}" for e in valve.validate())
            if valve.device_id in seen:
                errors.append(f"重复设备ID: {valve.device_id}")
            seen.add(valve.device_id)
        for turntable in self.turntables:
            errors.extend(f"转盘{turntable.device_id}: {e}" for e in turntable.validate())
            if turntable.device_id in seen:
                errors.append(f"重复设备ID: {turntable.device_id}")
            seen.add(turntable.device_id)
        axes = {c.device_id: c for c in self.turntables if c.enabled}
        for axis in axes.values():
            if axis.collection_axis == "legacy":
                continue
            peer = axes.get(axis.collection_peer)
            if (peer is None or peer.collection_peer != axis.device_id
                    or {axis.collection_axis, peer.collection_axis} != {"rotation", "radial"}
                    or axis.ring_counts != peer.ring_counts or axis.ring_positions != peer.ring_positions
                    or axis.counts_per_revolution != peer.counts_per_revolution):
                errors.append("接样两轴必须互相绑定且使用一致标定")
        errors.extend(self.monitor.validate())
        errors.extend(self.report.validate())
        errors.extend(self.logging.validate())
        
        return errors
    
    def get_heater_config(self, device_id: str) -> Optional[HeaterDeviceConfig]:
        """根据ID获取加热器配置"""
        for heater in self.heaters:
            if heater.device_id == device_id:
                return heater
        return None
    
    def get_pump_config(self, device_id: str) -> Optional[PumpDeviceConfig]:
        """根据ID获取蠕动泵配置"""
        for pump in self.pumps:
            if pump.device_id == device_id:
                return pump
        return None

    def get_microwave_config(self, device_id: str) -> Optional[MicrowaveDeviceConfig]:
        """根据ID获取微波仪配置"""
        for microwave in self.microwaves:
            if microwave.device_id == device_id:
                return microwave
        return None


class ConfigManager:
    """
    配置管理器
    
    负责加载、保存和管理系统配置。
    
    Example:
        >>> manager = ConfigManager("config/system.yaml")
        >>> config = manager.load()
        >>> print(config.name)
        >>> manager.save(config)
    """
    
    DEFAULT_CONFIG_FILENAME = "system_config.yaml"
    
    def __init__(self, config_path: Optional[str] = None):
        """
        初始化配置管理器
        
        Args:
            config_path: 配置文件路径，如果为None则使用默认路径
        """
        if config_path is None:
            config_path = self._get_default_config_path()
        
        self.config_path = Path(config_path)
        self._config: Optional[SystemConfig] = None
        self._logger = logging.getLogger(__name__)
    
    def _get_default_config_path(self) -> str:
        """获取默认配置文件路径"""
        base_dir = Path(__file__).parent.parent.parent
        config_dir = data_path("config", legacy=base_dir / "config")
        config_dir.mkdir(parents=True, exist_ok=True)
        return str(config_dir / self.DEFAULT_CONFIG_FILENAME)
    
    def _convert_dict_to_config(self, data: Dict[str, Any]) -> SystemConfig:
        """将字典转换为配置对象"""
        heaters = []
        for heater_data in data.get("heaters", []):
            conn_data = heater_data.get("connection", {})
            connection = self._parse_connection_config(conn_data)
            heater = HeaterDeviceConfig(
                **{k: v for k, v in heater_data.items() if k != "connection"},
                connection=connection
            )
            heaters.append(heater)
        
        pumps = []
        for pump_data in data.get("pumps", []):
            conn_data = pump_data.get("connection", {})
            connection = self._parse_connection_config(conn_data)
            
            channels = []
            for ch_data in pump_data.get("channels", []):
                channels.append(PumpChannelConfigYaml(**ch_data))
            
            pump_values = {
                k: v for k, v in pump_data.items() if k not in ["connection", "channels"]
            }
            pump_values.setdefault("stopbits", connection.stopbits)
            pump_values.setdefault("bytesize", connection.bytesize)
            pump = PumpDeviceConfig(
                **pump_values,
                connection=connection,
                channels=channels
            )
            pumps.append(pump)

        microwaves = []
        for microwave_data in data.get("microwaves", []):
            conn_data = microwave_data.get("connection", {})
            connection = self._parse_connection_config(conn_data)
            microwave = MicrowaveDeviceConfig(
                **{k: v for k, v in microwave_data.items() if k != "connection"},
                connection=connection
            )
            microwaves.append(microwave)
        
        return SystemConfig(
            name=data.get("name", "自动化控制系统"),
            version=data.get("version", "1.0.0"),
            heaters=heaters,
            pumps=pumps,
            microwaves=microwaves,
            syringe_pumps=[SyringePumpConfig(
                **{k: v for k, v in item.items() if k != "connection"},
                connection=self._parse_connection_config({"port": "", **item.get("connection", {})}),
            ) for item in data.get("syringe_pumps", [])],
            valves=[ValveDeviceConfig(
                **{k: v for k, v in item.items() if k != "connection"},
                connection=self._parse_connection_config(item.get("connection", {})),
            ) for item in data.get("valves", [])],
            turntables=[TurntableConfig(
                **{k: v for k, v in item.items() if k != "connection"},
                connection=self._parse_connection_config({"port": "", "baudrate": 115200,
                                                         **item.get("connection", {})}),
            ) for item in data.get("turntables", [])],
            monitor=MonitorConfig(**data.get("monitor", {})),
            report=ReportConfig(**data.get("report", {})),
            logging=LoggingConfig(**data.get("logging", {})),
        )
    
    def _parse_connection_config(self, conn_data: Dict[str, Any]) -> DeviceConnectionConfig:
        binding_data = conn_data.get("binding", {}) or {}
        binding = SerialBindingConfig.from_dict(binding_data)
        allowed_keys = {
            "port",
            "baudrate",
            "address",
            "parity",
            "stopbits",
            "bytesize",
            "timeout",
        }
        return DeviceConnectionConfig(
            **{k: v for k, v in conn_data.items() if k in allowed_keys},
            binding=binding,
        )

    def load(self) -> SystemConfig:
        """
        加载配置文件
        
        Returns:
            SystemConfig: 系统配置对象
        
        Raises:
            FileNotFoundError: 配置文件不存在
            ValueError: 配置文件格式错误
        """
        if not self.config_path.exists():
            self._logger.warning(
                f"Config file not found: {self.config_path}, creating default"
            )
            return self.create_default()
        
        try:
            with open(self.config_path, 'r', encoding='utf-8') as f:
                content = f.read()
            
            if self.config_path.suffix.lower() in ('.yaml', '.yml'):
                try:
                    import yaml
                    data = yaml.safe_load(content)
                except ImportError:
                    self._logger.warning("PyYAML not installed, trying JSON format")
                    data = json.loads(content)
            else:
                data = json.loads(content)
            
            self._config = self._convert_dict_to_config(data)
            
            errors = self._config.validate()
            if errors:
                error_msg = "\n".join([f"  - {e}" for e in errors])
                raise ValueError(f"配置验证失败:\n{error_msg}")
            
            self._logger.info(f"Config loaded from: {self.config_path}")
            return self._config
            
        except json.JSONDecodeError as e:
            raise ValueError(f"Invalid JSON format: {e}")
        except ValueError:
            raise
        except Exception as e:
            raise ValueError(f"Failed to load config: {e}")
    
    def save(self, config: Optional[SystemConfig] = None) -> bool:
        """
        保存配置到文件
        
        Args:
            config: 要保存的配置对象，如果为None则保存当前配置
        
        Returns:
            bool: 保存成功返回True
        """
        if config is not None:
            self._config = config
        elif self._config is None:
            raise ValueError("No config to save")
        
        try:
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            
            data = self._config.to_dict()
            
            if self.config_path.suffix.lower() in ('.yaml', '.yml'):
                try:
                    import yaml
                    content = yaml.dump(data, allow_unicode=True, default_flow_style=False)
                except ImportError:
                    self._logger.warning("PyYAML not installed, saving as JSON")
                    content = json.dumps(data, indent=2, ensure_ascii=False)
            else:
                content = json.dumps(data, indent=2, ensure_ascii=False)
            
            with open(self.config_path, 'w', encoding='utf-8') as f:
                f.write(content)
            
            self._logger.info(f"Config saved to: {self.config_path}")
            return True
            
        except Exception as e:
            self._logger.error(f"Failed to save config: {e}")
            return False
    
    def create_default(self) -> SystemConfig:
        """
        创建默认配置
        
        Returns:
            SystemConfig: 默认配置对象
        """
        default_heater = HeaterDeviceConfig(
            device_id="heater1",
            name="主加热器",
            connection=DeviceConnectionConfig(
                port="COM3",
                baudrate=9600,
                address=0
            )
        )
        
        self._config = SystemConfig(
            name="自动化控制系统",
            version="1.0.0",
            heaters=[default_heater],
            monitor=MonitorConfig(),
            report=ReportConfig(),
            logging=LoggingConfig()
        )
        
        self.save()
        return self._config
    
    @property
    def config(self) -> Optional[SystemConfig]:
        """获取当前配置"""
        return self._config
    
    def reload(self) -> SystemConfig:
        """重新加载配置"""
        return self.load()
    
    def update_heater_config(self, device_id: str, 
                            updates: Dict[str, Any]) -> bool:
        """
        更新指定加热器的配置
        
        Args:
            device_id: 设备ID
            updates: 要更新的配置项
        
        Returns:
            bool: 更新成功返回True
        """
        if self._config is None:
            self.load()
        
        heater_config = self._config.get_heater_config(device_id)
        if heater_config is None:
            self._logger.error(f"Heater not found: {device_id}")
            return False
        
        for key, value in updates.items():
            if hasattr(heater_config, key):
                setattr(heater_config, key, value)
            elif key.startswith("connection."):
                conn_key = key.split(".", 1)[1]
                if hasattr(heater_config.connection, conn_key):
                    setattr(heater_config.connection, conn_key, value)
        
        return self.save()
