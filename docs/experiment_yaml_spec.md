# Heat 实验 YAML 规范

## 阀门模式核对（2026-11-13）

`valve.switch`动作及参数不变。实际切换前只读确认中盛通道1普通模式（0x0096=0），读回失败或非普通模式时动作失败，沿用既有停止/清理流程。不会自动修改模块工作模式，也不会在停止请求后继续尚未下发的切换；须现场确认模块型号及模式适配。

## 四圈搭建式补充（2026-11-12）

以下三种既有turntable动作同时支持四圈配置，动作名和参数不变。四圈选择`turntable1`，不直接选择径向平台；`home_bottle`先机械回零转盘、再平台回外圈，`next_bottle`按1–72递增并自动跨圈，`stop`停止并确认两轴。平台速度5000、转盘1000，复用四圈协调层的路径、容差和失败停机；不允许覆盖已用瓶，正常结束不自动回零。本段取代下文仅12瓶和每瓶12000计数的四圈适用性；下文数值仅用于legacy单圈配置。每次运行及显式STOP后必须先home_bottle，手动位置不作为配方基准。每段运动前检查既有泵阀联锁，暂停在当前步骤完成后生效，停止取消未发动作。须现场空载及水测后验收。

## 搭建式转盘动作（2026-10-26）

| 动作 | 必填参数 | 完成条件 |
| --- | --- | --- |
| `turntable.home_bottle` | `device_id: turntable1` | 机械回原点，确认1号瓶及停止 |
| `turntable.next_bottle` | `device_id: turntable1` | 本次运行已回原点，下一瓶目标坐标及停止均确认 |
| `turntable.stop` | `device_id: turntable1` | 停止请求及新鲜停止确认，不检查液路 |

不接受速度、任意瓶号或脉冲参数；仅允许 `wait: {type: none}`（可省略）和 `on_error: stop`（可省略）。速度及超时取设备配置，本机换瓶4000、回原点1000脉冲/秒。每瓶12000脉冲，编号顺时针递增，转台沿已标定正向移动。12号后报错，禁止回绕；再次显式回原点可回1号。禁用的回原点不建立基准，停止及急停会清除本次基准；下一瓶不能沿用手动或上次执行结果。

回原点/下一瓶前要求新鲜读回 pump1 通道3/4停止、所有已启用且绑定模式不是 `unbound` 的注射泵空闲及 valve1 NC废液位。下方旧示例仍只展示 syringe_pump1 和 syringe_pump2，不能据此推断当前设备集合只有两台。任何缺失、断连、读取失败或条件不满足均中止；不自动切阀、停泵或等待滴液。每个动作自身等待终态，失败不可跳过。暂停监督已发运动至结束，恢复不重放；实验停止取消未发动作、停机确认，异常保留恢复锁。结束不自动回原点。

以下仅示范编排顺序，独立液路用日志占位；不执行进料或收液，也不是完整实验SOP。滴液5秒只是示例，必须换成现场确认值。正式配方须在占位位置插入实际泵阀步骤，且换瓶前再停泵、切NC。转盘动作不生成额外样品、不证明收液完成。

```yaml
name: 转盘步骤顺序示例
steps:
  - id: stop_ch3
    type: pump.stop_channel
    params: {device_id: pump1, channel: 3}
  - id: stop_ch4
    type: pump.stop_channel
    params: {device_id: pump1, channel: 4}
  - id: stop_syringe1
    type: syringe_pump.stop
    params: {device_id: syringe_pump1}
  - id: stop_syringe2
    type: syringe_pump.stop
    params: {device_id: syringe_pump2}
  - id: waste_before_home
    type: valve.switch
    params: {device_id: valve1, position: NC}
  - id: home
    type: turntable.home_bottle
    params: {device_id: turntable1}
  - id: independent_liquid_steps
    type: log
    params: {message: "此处替换为经确认的独立液路步骤；本例不收液"}
  - id: stop_before_index3
    type: pump.stop_channel
    params: {device_id: pump1, channel: 3}
  - id: stop_before_index4
    type: pump.stop_channel
    params: {device_id: pump1, channel: 4}
  - id: stop_before_index_syringe1
    type: syringe_pump.stop
    params: {device_id: syringe_pump1}
  - id: stop_before_index_syringe2
    type: syringe_pump.stop
    params: {device_id: syringe_pump2}
  - id: waste_before_index
    type: valve.switch
    params: {device_id: valve1, position: NC}
  - id: drip
    type: wait
    wait: {type: duration, seconds: 5}
  - id: next_bottle
    type: turntable.next_bottle
    params: {device_id: turntable1}
```

适用人群：需要编写、审核或扩展实验 YAML 的使用者与开发者。

---

## 你现在应该看什么

专题入口：[搭建式转盘](#搭建式转盘动作2026-10-26)、[注射泵](#msp1-cx-注射泵动作与等待)、[三通阀](#三通阀动作-valveswitch)、[降温等待](#降温等待microwave_temperature_below)、[监督保温](#微波保护保温-microwave_monitored_hold)、[引导式约定](#引导式生成流程的排液与保温约定)。示例是格式说明，执行前仍需核对实际装置与现场许可。

- 只想会写一个简单实验：看“最小示例”
- 想知道所有字段：看“顶层字段”和“steps 结构”
- 想知道所有动作和等待类型：看“动作表”和“等待表”
- 想排查 YAML 为什么跑不起来：看“常见错误”

---

## 1. 文件级规则

普通实验启动前会执行与编辑器保存一致的整份源文校验；直接放入 `experiments/` 的文件同样需要满足动作必填参数和等待条件约束，不会先执行合法前几步再发现后续静态参数错误。

### 1.1 文件位置与后缀

- 实验文件放在 `experiments/`
- 只接受 `.yaml` 或 `.yml`
- 文件名必须是普通文件名，不能包含路径穿越

不允许：

- `../test.yaml`
- `subdir/test.yaml`
- 非 YAML 后缀

### 1.2 顶层字段

| 字段 | 必填 | 类型 | 说明 |
|------|------|------|------|
| `name` | 否 | string | 实验名；缺省时使用文件名 |
| `description` | 否 | string | 实验描述 |
| `metadata` | 否 | object | 样品与实验元数据 |
| `steps` | 是 | list | 实验步骤列表 |

---

## 2. metadata 推荐字段

`metadata` 当前不是强制字段，但推荐使用以下键：

| 字段 | 类型 | 说明 |
|------|------|------|
| `material_system` | string | 材料体系 |
| `batch_id` | string | 批次编号 |
| `condition_id` | string | 条件编号 |
| `sample_index` | int 或可转为 int 的值 | 样品序号 |
| `operator` | string | 操作员 |
| `recipe_version` | string | 配方版本 |

补充说明：

- `sample_index` 允许来自 YAML 的字符串值，但建议直接写整数
- `sample_id` 可由系统自动生成，不必手工提供
- `recipe_file`、`started_at`、`finished_at` 等运行态字段由系统补充

---

## 3. steps 结构

每个步骤的标准结构。以下示例先写入设定温度，再启动加热并等待达到设定值：

```yaml
- id: set_temp
  type: heater.set_temperature
  params:
    device_id: heater1
    temperature: 80.0

- id: start_and_wait
  type: heater.start
  params:
    device_id: heater1
  wait:
    type: temperature_reached
    device_id: heater1
    tolerance: 1.0
    timeout: 600
  enabled: true
  on_error: stop
```

`heater.set_temperature` 只写入设定值，不会自动启动加热器。使用 `temperature_reached` 前必须先执行 `heater.start`，并在流程末尾显式执行 `heater.stop`。

### 3.1 步骤字段

| 字段 | 必填 | 类型 | 说明 |
|------|------|------|------|
| `id` | 是 | string | 步骤唯一标识 |
| `type` | 是 | string | 动作类型 |
| `params` | 否 | object | 动作参数，默认空对象 |
| `wait` | 否 | object | 等待条件，默认 `none` |
| `enabled` | 否 | bool | 是否启用，默认 `true` |
| `on_error` | 否 | string | 错误策略，默认 `stop` |

### 3.2 `enabled` 语义

- `true`：步骤会被执行
- `false`：步骤会被加载时跳过，不进入实际执行列表

### 3.3 `on_error` 语义

当前推荐使用：

- `stop`：步骤失败后终止实验
- `skip`：步骤失败后跳过该步骤并继续

说明：

- 当前代码默认值是 `stop`
- 只允许 `stop` 和 `skip`；其他值会在实验启动前被拒绝
- `stop` 会尝试停止本实验曾启动或尝试启动的加热器、泵通道和微波仪；只有全部停机确认成功，用户 stop 才会落到 `stopped`，停机失败会落到 `failed`
- `duration` 按单调时钟统计未暂停的实际经过时间；事件循环或通信调度延迟不会被额外补时，暂停时间不计入 duration
- `wait.type` 同样必须是本文等待表中的已知值，拼写错误不会降级为 `none`
- 步骤 `id` 必须是非空字符串且在同一 YAML 内唯一；`params`、`wait` 必须是对象，`enabled` 必须是布尔值

---

## 4. 动作类型

### 4.1 `heater.set_temperature`

用途：设置加热器目标温度。

该动作不会启动加热输出；需要加热时，后续步骤必须显式使用 `heater.start`。

参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 加热器 ID |
| `temperature` | 是 | 目标温度 |

示例：

```yaml
- id: set_temp
  type: heater.set_temperature
  params:
    device_id: heater1
    temperature: 80.0
```

### 4.2 `heater.start`

参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 加热器 ID |

### 4.3 `heater.stop`

参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 加热器 ID |

### 4.4 `pump.start`

用途：启动指定泵通道。

基础参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 泵 ID |
| `channel` | 是 | 通道号，通常为 1-4 |
| `flow_rate` | 否 | 流速 |
| `direction` | 否 | `CW` 或 `CCW`，默认 `CW` |
| `mode` | 否 | 运行模式，默认 `FLOW_MODE` |
| `tube_model` | 否 | 软管型号，当前协议编号 `0-13` |
| `flow_unit` | 否 | 流速单位，常用 `1`(mL/min) |

软管型号不是自由文本。LabSmart 泵头/软管编号表见 [device_materials/多通道蠕动泵MODBUS通信协议.md](device_materials/peristaltic_pump/%E5%A4%9A%E9%80%9A%E9%81%93%E8%A0%95%E5%8A%A8%E6%B3%B5MODBUS%E9%80%9A%E4%BF%A1%E5%8D%8F%E8%AE%AE.md) 的“表 1：泵头 & 软管编号”。当前工程常见泵头型号为 `5`，对应软管型号示例包括 `11 = 1.52×0.86`、`13 = 2.79×0.86`。YAML 中的 `tube_model` 必须与现场实际安装泵管和泵屏幕/读回值一致；如果日志出现 written/readback 不一致，先按实验室确认值修正配置或 YAML，再做定量实验。

按模式扩展参数：

| 模式 | 额外参数 |
|------|----------|
| `FLOW_MODE` | 无 |
| `TIME_QUANTITY` | `run_time` `time_unit` `dispense_volume` `volume_unit` |
| `TIME_SPEED` | `run_time` `time_unit` |
| `QUANTITY_SPEED` | `dispense_volume` `volume_unit` |

重复模式参数：

| 参数 | 说明 |
|------|------|
| `repeat_count` | 0 表示无限重复，1 表示单次 |
| `interval_time` | 重复间隔 |
| `interval_time_unit` | 间隔单位 |

规则：

- `direction` 和 `mode` 必须使用表中精确枚举，拼写错误会拒绝启动，不会降级到默认值
- `flow_rate` 的协议范围为 `0.01-9999`；单位为 RPM 时上限进一步收紧为 `150`
- `TIME_QUANTITY` 使用体积/时间推导流量，`flow_rate` 必须与换算结果一致且必须使用体积流量单位；推导值也受通道 `max_flow_rate` 限制
- `TIME_QUANTITY` 必须同时提供正数 `run_time` 和 `dispense_volume`；`TIME_SPEED` 必须提供正数 `run_time`；`QUANTITY_SPEED` 必须提供正数 `dispense_volume`
- `repeat_count != 1` 时，`interval_time` 必须大于 0
- 非流量模式未写 `repeat_count` 时按单次（`1`）执行；重复或无限模式不能搭配 `pump_complete`，无论等待写在同一个 `pump.start` 步骤还是后续独立 `wait` 步骤，都应改用有界 `duration` 后显式 stop
- 缺失单位时系统会补默认值，但建议显式写出
- 启动前会先确认通道已停、写入并读回 `tube_model`，再按 `config/system_config.yaml` 的通道 `max_flow_rate` 校验换算后的 mL/min；任一步失败都不会继续发送 start
- 启动前还会读回使能、方向、模式、流速/单位和所用模式参数；启动与停止分别以 `n001=1`、`n001=0` 为软件确认条件。写入回包成功但读回不一致时步骤仍失败

### 4.5 `pump.stop`

用途：停止整个泵设备。

参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 泵 ID |

### 4.6 `pump.stop_channel`

用途：停止指定通道。

参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 泵 ID |
| `channel` | 是 | 通道号 |

### 4.7 微波仪动作

微波仪动作用于实验流程中配置、启动或停止已注册的 MKM-AH1E 微波仪。按 2026-06-20 用户确认，该能力已像加热器/蠕动泵动作一样开放；实验流程会直接调用目标设备，设备返回失败时步骤失败。

当前动作表：

| 动作 | 说明 |
|------|------|
| `microwave.configure_manual` | 配置手动功率模式段参数 |
| `microwave.configure_auto_power` | 配置自动功率模式段参数 |
| `microwave.configure_constant_rate` | 配置恒速率模式段参数 |
| `microwave.start` | 按指定模式启动微波输出 |
| `microwave.stop` | 停止微波输出 |

规则：

- `microwave.configure_*`、`microwave.start` 和 `microwave.stop` 会直接调用 `DeviceManager`；返回 `False`、timeout 或异常会使步骤失败。
- `allow_experiment_control`、`allow_real_hardware_writes` 和 `enable_control_writes` 字段仍可出现在配置或状态中，但当前不作为 YAML 自动控制的阻断门。
- 普通配置批量写入仍不得覆盖控制字 `40151`。
- 所有配置段的温度与保温偏差字段（含兼容别名）须为整数℃，允许 `50.0`，拒绝 `50.9`；没有小数缩放或自动取整。解析与编排校验会拒绝小数配置，驱动还会在任何写入前复核。测温读数与等待容差仍可为小数。
- 真实自动启动前，仍必须完成 [microwave_smoke_test.md](microwave_smoke_test.md) 中的实验室人工确认。
- 当前 MKM-AH1E 外控协议没有已实机确认的“程序完成”寄存器。推荐主流程用 `microwave_temperature_reached` 判断物料温度、用 `microwave_monitored_hold` 监督保温，然后显式执行 `microwave.stop`；不要把 `microwave_complete` 作为真实实验主路径的唯一结束条件。
- 以下示例只说明 YAML 结构，不是化学工艺建议，也不能作为真实实验参数直接照抄。

`microwave.configure_manual` 参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 微波仪 ID |
| `segments` | 是 | 1-5 个段参数；段号范围 1-5，空列表或超过 5 段会在写入前被拒绝 |

手动功率段字段：

| 字段 | 必填 | 说明 |
|------|------|------|
| `segment` | 是 | 段号，1-5 |
| `heating_temperature` | 是 | 加热目标温度 |
| `heating_power_percent` | 是 | 加热功率百分数 |
| `holding_temperature` | 是 | 保温温度 |
| `holding_power_percent` | 是 | 保温功率百分数 |
| `holding_deviation` | 否 | 保温偏差，默认 `0` |
| `hours` / `minutes` / `seconds` | 是 | 保温时间 |

结构示例：

```yaml
- id: mw_manual_config_structure_only
  type: microwave.configure_manual
  params:
    device_id: microwave1
    segments:
      - segment: 1
        heating_temperature: 40
        heating_power_percent: 5
        holding_temperature: 40
        holding_power_percent: 5
        holding_deviation: 1
        hours: 0
        minutes: 0
        seconds: 5
```

`microwave.configure_auto_power` 参数：

| 字段 | 必填 | 说明 |
|------|------|------|
| `segment` | 是 | 段号，1-5 |
| `target_temperature` | 是 | 升温目标值 |
| `holding_temperature` | 是 | 保温目标值 |
| `hours` / `minutes` / `seconds` | 是 | 保温时间 |

结构示例：

```yaml
- id: mw_auto_power_config_structure_only
  type: microwave.configure_auto_power
  params:
    device_id: microwave1
    segments:
      - segment: 1
        target_temperature: 40
        holding_temperature: 40
        hours: 0
        minutes: 0
        seconds: 5
```

`microwave.configure_constant_rate` 参数：

| 字段 | 必填 | 说明 |
|------|------|------|
| `segment` | 是 | 段号，1-5 |
| `ramp_hours` / `ramp_minutes` / `ramp_seconds` | 是 | 升温时长 |
| `target_temperature` | 是 | 升温目标温度 |
| `hours` / `minutes` / `seconds` | 是 | 保温时长 |
| `holding_temperature` | 是 | 保温温度 |

结构示例：

```yaml
- id: mw_constant_rate_config_structure_only
  type: microwave.configure_constant_rate
  params:
    device_id: microwave1
    segments:
      - segment: 1
        ramp_hours: 0
        ramp_minutes: 0
        ramp_seconds: 5
        target_temperature: 40
        hours: 0
        minutes: 0
        seconds: 5
        holding_temperature: 40
```

`microwave.start` 参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 微波仪 ID |
| `mode` | 是 | `manual_power`、`auto_power` 或 `constant_rate` |

`microwave.stop` 参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 微波仪 ID |

推荐的温控/保温结构示例：

```yaml
- id: mw_auto_power_config_structure_only
  type: microwave.configure_auto_power
  params:
    device_id: microwave1
    segments:
      - segment: 1
        target_temperature: 40
        holding_temperature: 40
        hours: 0
        minutes: 11
        seconds: 0

- id: mw_start_auto_power_structure_only
  type: microwave.start
  params:
    device_id: microwave1
    mode: auto_power

- id: mw_wait_target_temperature_structure_only
  type: wait
  params: {}
  wait:
    type: microwave_temperature_reached
    device_id: microwave1
    target_temperature: 40
    tolerance: 5
    seconds: 15
    timeout: 300

- id: mw_hold_by_heat_timer_structure_only
  type: wait
  enabled: true
  on_error: stop
  params: {}
  wait:
    type: microwave_monitored_hold
    device_id: microwave1
    seconds: 300
    target_temperature: 40
    tolerance: 5
    hold_mode: timed
    timeout: 300

- id: mw_stop
  type: microwave.stop
  params:
    device_id: microwave1
```

### 4.8 `wait`

用途：不执行设备动作，仅依赖 `wait` 字段实现等待。

通常写法：

```yaml
- id: hold
  type: wait
  params: {}
  wait:
    type: duration
    seconds: 60
```

### 4.9 `emergency_stop`

用途：执行全局紧急停止。

参数：无强制参数。

### 4.10 `log`

用途：在实验日志中写入一条消息。

参数：

| 参数 | 必填 | 说明 |
|------|------|------|
| `message` | 否 | 日志文本 |

---

## 5. 等待类型

通过Web启动的普通YAML始终保存独立恢复记录，不受“保存日志”开关影响；服务中断后不能从保存的步骤位置自动续跑，须在实验页现场确认设备停止并解除恢复锁，再明确启动新运行。YAML格式和动作名称不变。

加热器到温、泵完成和微波完成等待在读数返回后仍复核暂停、停止与超时；迟到的达标读数不能覆盖停止或超时，暂停期间不完成等待。恢复后继续当前等待，不重放此前设备动作。这里的停止响应仍受在途同步串口调用超时约束。

等待中的 `seconds`、`timeout`、`tolerance` 以及微波目标温度必须是有限且不小于 0 的数值；布尔值、字符串、`NaN` 和正负无穷会在启动前被拒绝，避免无限容差把未达到目标误报为完成。

### 5.1 `none`

默认值，不等待。

### 5.2 `duration`

按秒等待。

字段：

| 字段 | 必填 | 说明 |
|------|------|------|
| `seconds` | 是 | 等待秒数 |

说明：

- 当前系统 stop 会中断该等待，不必等完整时长

### 5.3 `temperature_reached`

等待加热器达到目标条件。

字段：

| 字段 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 加热器 ID |
| `tolerance` | 否 | 容差，默认 `1.0` |
| `timeout` | 否 | 超时秒数，默认 `3600` |

说明：

- 判断逻辑基于当前温度和设定温度差值
- 超时会导致该步骤失败，不会静默继续

### 加热器稳定等待 `heater_pair_stable`

四路扩展保留原等待类型名称，heater_pair_reached 和 heater_pair_stable 的 targets 都支持 1–4 台不同加热器。所有目标须共同满足原有温度条件。

同时检查参与端的加热器，所有读温均处于各自目标的容差范围内并持续指定时长后才继续。目标设备须为 1–4 台不同的已启用加热器，目标温度须在设备范围内；`seconds` 和 `timeout` 必须为正数，`tolerance` 为非负有限数。步骤必须启用且 `on_error: stop`，不能跳过保护等待。

```yaml
- id: precursor_temperature_stable
  type: wait
  on_error: stop
  wait:
    type: heater_pair_stable
    targets:
      - device_id: heater1
        target_temperature: 30
      - device_id: heater2
        target_temperature: 30
    tolerance: 5
    seconds: 30
    timeout: 600
```

引导式每组使用 ±5℃、连续30秒，约每秒读取一次各参与端温度；任一路越界或暂停后重新计时。稳定时长与总超时使用单调时钟，总超时扣除实际暂停。读取失败、参与端返回非空 `alarms`、非有限或无效温度及超时均停止实验，停止请求可中断等待。原 `temperature_reached` 单设备等待语义不变。

### 加热器到温等待 `heater_pair_reached`

用于预充前的升温门槛：同一轮读取中，各参与端有效实测温度均达到或超过各自显式目标（`pv >= target_temperature`）后立即继续，不要求稳定窗口，超过目标也可通过。`targets` 须列出 1–4 台不同的已启用加热器及各自设备范围内的目标温度；`timeout` 必须为正数，`seconds` 必须为0（可省略），步骤必须启用且 `on_error: stop`。`tolerance` 不参与达标判断。

```yaml
- id: precursor_temperature_reached
  type: wait
  on_error: stop
  wait:
    type: heater_pair_reached
    targets:
      - device_id: heater1
        target_temperature: 50
      - device_id: heater2
        target_temperature: 50
    timeout: 3600
```

复用双路稳定等待的读取频率及错误检查：实际暂停期间不读取或通过等待，总超时扣除暂停；读取失败、故障、任一参与端有报警（包括输入超量程 `orAL`）、无效温度及超时均失败，停止可中断。该门槛不包含后续保温时长，需另接 `duration` 等待。旧 `heater_pair_stable` YAML 的对称容差及稳定计时语义不变。

### 5.4 `pump_complete`

等待指定泵通道运行结束。

字段：

| 字段 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 泵 ID |
| `channel` | 是 | 通道号 |
| `timeout` | 否 | 超时秒数，默认 `3600` |

说明：

- 超时会导致步骤失败
- stop 会中断该等待

### 5.5 `microwave_temperature_reached`

等待微波仪物料温度达到目标温度；可指定连续稳定时间。

字段：

| 字段 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 微波仪 ID |
| `target_temperature` | 是 | 目标温度 |
| `tolerance` | 否 | 容差，默认 `1.0` |
| `seconds` | 否 | 目标容差内连续稳定秒数，默认 `0`，兼容旧YAML的首次到温即通过 |
| `at_or_above` | 否 | 设为 `true` 时按实测物料温度达到或超过目标判断，默认 `false`；仅用于该等待 |
| `minimum_seconds` | 否 | 开始判断稳定到温前的最短等待整秒数，默认 `0`；恒速率生成流程填入升温秒数 |
| `timeout` | 否 | 超时秒数，默认 `3600` |

说明：

- 判断逻辑基于 `DeviceManager.read_microwave_data()` 返回的 `material_temperature`
- `seconds > 0` 时，越界或实际暂停后重新累计连续稳定时间；总到温超时包含稳定时间。`at_or_above: true` 时改用 `material_temperature >= target_temperature`，`seconds=0` 时首个有效达标样本立即通过，非零 `seconds` 仍要求连续保持该条件。独立托管流程继续使用目标±5℃连续15秒；新引导式使用 `at_or_above: true`、`seconds=0`，恒速率仍先完成 `minimum_seconds`。
- 只要 `at_or_above` 为 `true`、`seconds` 大于 0 或 `minimum_seconds` 大于 0 中有一项成立，步骤就必须启用且使用 `on_error: stop`。单次读取或相邻采样间隔超过通信时限时失败。时限为 1 秒加 3 倍设备通信超时，默认 7 秒。
- 超时会导致步骤失败
- stop 会中断该等待

### 5.6 `microwave_complete`

等待微波仪运行完成。

当前不推荐把它作为真实微波实验主流程的结束条件。MKM-AH1E 当前资料中没有明确的完成状态寄存器；如果没有厂家补充寄存器表或实机状态追踪证据，请优先使用“物料温度达到目标 + Heat 外层保温计时 + 显式 stop”的结构。

字段：

| 字段 | 必填 | 说明 |
|------|------|------|
| `device_id` | 是 | 微波仪 ID |
| `timeout` | 否 | 超时秒数，默认 `3600` |

说明：

- 非零 `fault_code` 优先使步骤失败，不能被完成信号或输出归零覆盖。
- 如果微波仪状态 payload 中有明确完成信号，例如 `completed: true`，且没有故障，则判定完成。
- 如果没有明确完成信号，则先观察到一次“运行中”，之后必须同时满足输出停止、`stop_confirmed: true` 和 `fault_code: 0` 才判定完成。仅 `running: false` 或功率暂时归零不足以确认完成。
- 这样可以避免设备尚未真正启动时，因为初始 `running=false` 而被误判为“已完成”
- `running` 仍是当前软件层的保守运行态，不等同于实验室已确认的真实完成寄存器语义
- 超时会导致步骤失败
- stop 会中断该等待

---

## 6. 最小示例

```yaml
name: documentation_heat_example
description: 仅用于说明 YAML 结构，不代表已批准实验
steps:
  - id: set_temp
    type: heater.set_temperature
    params:
      device_id: heater1
      temperature: 50.0

  - id: start_short_heat
    type: heater.start
    params:
      device_id: heater1
    wait:
      type: duration
      seconds: 5

  - id: stop_heater
    type: heater.stop
    params:
      device_id: heater1
```

---

## 7. 带 metadata 的完整示例

```yaml
name: documentation_metadata_example
description: metadata demo
metadata:
  material_system: example_material
  batch_id: EXAMPLE_B01
  condition_id: example_condition
  sample_index: 3
  operator: WH
  recipe_version: v0.1
steps:
  - id: heat_up
    type: heater.set_temperature
    params:
      device_id: heater1
      temperature: 50.0

  - id: start_and_wait
    type: heater.start
    params:
      device_id: heater1
    wait:
      type: temperature_reached
      device_id: heater1
      tolerance: 1.0
      timeout: 600

  - id: stop_heater
    type: heater.stop
    params:
      device_id: heater1
```

---

## 8. 泵模式示例

### 8.1 流量模式

```yaml
- id: ch1_flow
  type: pump.start
  params:
    device_id: pump1
    channel: 1
    flow_rate: 5.0
    mode: FLOW_MODE
    tube_model: 11
    flow_unit: 1
```

上例 `tube_model: 11` 对应当前 `pump1` 配置；HMI 已确认的 `11 -> 13` 是该设备的写入/读回映射，不能用读回值13替代待写值，也不能由新登记的软管规格推定管型或标定结果。

### 8.2 定时定量模式

```yaml
- id: ch2_time_quantity
  type: pump.start
  params:
    device_id: pump1
    channel: 2
    flow_rate: 10.0
    mode: TIME_QUANTITY
    run_time: 1
    time_unit: 1
    dispense_volume: 10.0
    volume_unit: 1
    repeat_count: 3
    interval_time: 2.0
    interval_time_unit: 0
```

---

## 9. 图形编排与 YAML 编辑

实验自动化页面的“实验编排”入口以顺序步骤卡片编辑本规范中的 `steps`，也可以直接切换到 YAML 编辑。两种模式使用同一份文档；图形操作不会改变步骤 ID，并保留 `wait` 的完整字段、`enabled`、`on_error`、自定义 metadata 以及未识别字段。

页面的“校验”复用执行解析器的结构和语义检查，并补充纯参数校验；只读取文件和配置，不连接设备、不初始化动作，也不代表现场安全确认。编排时未知或未启用设备显示警告且保留原 ID，启动时仍执行原有设备检查。保存使用版本摘要和同目录临时文件原子替换；文件被外部修改、实验运行中或停机清理未完成时会拒绝覆盖。

包含 YAML 锚点、别名、合并键、显式标签或多文档的文件不能安全映射为动作卡片，只能在 YAML 模式编辑。语法错误时原始文本仍保留，修复并重新校验后才能回到图形模式。

## 10. 常见错误

### 10.1 文件名错误

错误：

```yaml
../bad.yaml
```

原因：

- 当前系统会拒绝路径穿越形式的文件名

### 10.2 动作名错误

错误：

```yaml
type: set_temperature
```

正确：

```yaml
type: heater.set_temperature
```

### 10.3 缺少 `steps`

错误：

```yaml
name: bad
description: no steps
```

原因：

- `steps` 是必填顶层字段

### 10.4 重复模式缺少间隔

错误：

```yaml
repeat_count: 3
interval_time: 0
```

原因：

- `repeat_count != 1` 时必须有大于 0 的 `interval_time`

### 10.5 单位省略太多

虽然系统会为部分单位补默认值，但建议显式写出：

- `time_unit`
- `volume_unit`
- `interval_time_unit`
- `flow_unit`

这样更容易调试和复现实验。

### 10.6 微波仪自动控制失败

现象：

- `microwave.configure_*` 或 `microwave.start` 步骤失败。

原因：

- 目标微波仪未连接，或驱动返回 `False`。
- 真实设备、门控联锁、HMI 状态或串口协议拒绝执行。
- 等待条件 timeout，或读取状态失败。

处理：

- 先确认 `/control` 页面能连接并读取目标微波仪，串口号与现场设备一致。
- 检查设备面板、炉门联锁、fault code、功率/电流和实验日志。
- 按 [microwave_smoke_test.md](microwave_smoke_test.md) 记录真实设备行为。


## MSP1-CX 注射泵动作与等待

独立设备 ID 使用配置中登记的 `syringe_pump1` 至 `syringe_pump4`。所有动作参数含 `device_id`；解析时检查设备类型、参数和程序语法，执行前再核对连接、Q状态及行程。引用的注射泵未配置、未启用或未连接时，启动前检查失败。当前仓库登记四台设备，实际启用集合、现场身份和端口仍以配置及唯一绑定解析为准。

| 动作前缀 `syringe_pump.` | 参数（除device_id） |
| --- | --- |
| initialize | direction: Z/Y；initialization_code: 0/1/2或10..40；confirm: true |
| configure | settings对象：start_speed、speed或speed_code、stop_speed、acceleration、microstep、backlash、dead_volume |
| move | position整数步数；speed默认100Hz |
| aspirate / dispense | volume正数；unit: uL/mL/steps，默认uL；speed默认100Hz |
| valve | valve: input/output/bypass |
| stop / resume | 无额外必填参数；resume只继续已知硬件暂停或释放当前有限程序H等待，不重放动作 |
| io | output: 0..7 |
| program_load | program、可选name、显式timeout |
| program_store | program、name、slot: 0..14、confirm: true、显式timeout |
| program_run | 可选slot（省略运行已装载缓冲）、显式timeout |
| repeat | 重新校验最后程序、显式timeout，不盲发X |

动作timeout均为 `(0,3600]` 秒，普通默认120秒。普通运动和配置默认等待本动作完成，Q空闲及适用目标读回才完成，不把应答当完成。额外等待可写 `wait: {type: syringe_pump_complete, device_id: syringe_pump1, timeout: 120}`；它等待既有动作，不会启动设备。

程序最多120 ASCII字节，支持A/P/D、I/O/B、v/V/c/L/S/K/k、g…G有限循环、M延时、H输入等待、J输出。最多4层循环、展开10000操作，禁止无限G0、递归EEPROM调用、初始化或N模式切换。H外部输入等待必须包含在具有显式执行超时的程序内。动作执行前仍按当前步进模式及当前位置校验。

实验暂停不发送硬件h，不终止已下发动作/有限程序；停止下发后续动作，恢复不重放。完成或暂停期间持续监视故障，停止请求可中断等待。`syringe_pump.pause` 不用于YAML，手动硬件暂停在控制页使用。清理停止失败会保留设备占用并报告失败。

示例见 [单泵水测试](../experiments/syringe_single_water.yaml)、[双泵顺序协作](../experiments/syringe_dual_water.yaml)。均须手动连接、完成现场验收后由用户明确启动，不改变现有实验配方。完整能力范围见 [功能覆盖表](syringe_pump_integration.md#命令参数返回与入口对应)。


## 三通阀动作 valve.switch

只接受 device_id 与 position（大写 NO 或 NC），设备必须是已启用配置中的阀门，运行前手动连接。当前 COM–NO 继电器接线下，NO 表示断电公共口通流体 NO，NC 表示通电公共口通流体 NC。需现场确认阀体为 0127 T 及实际出口。

上述身份检查针对既有 Bürkert 装置；后续 Henyon 更换资料见[设备索引](device_materials/README.md)。厂家说明书已归档不代表已更换或继电器映射已经适配，不据此改写既有 YAML。

```yaml
- id: select_no
  type: valve.switch
  params:
    device_id: valve1
    position: "NO"
  wait:
    type: duration
    seconds: 0.2
  on_error: stop
```

切换写入后读回继电器寄存器，不代表实物流路传感反馈。失败策略必须为 stop，禁止 skip。需要稳定等待时使用现有 duration；示例时长不是硬件保证。启动时占用阀门，暂停、停止、完成和失败都保持阀位，只在显式步骤中切换；恢复不会重放已完成步骤。两位置均有流路，不能用本动作关闭所有出口。


### 降温等待：microwave_temperature_below

用于微波停止后、产物阀切换与抽液之前的降温门槛。读取微波仪物料温度，只有有效有限非负数值 ≤ target_temperature，且 fault_code=0、status_confirmed=true、control_active=false、output_active=false、stop_confirmed=true 才通过；read_ok 显式为 false 时失败。不使用 tolerance 放宽上限，仅瞬时无输出不足以放行。已低于上限且停止状态确认时可立即通过；读取异常、无效温度或超时均失败，暂停期间不放行，停止可中断。步骤必须启用且 on_error 为 stop，timeout 必须大于零。此等待不主动启动冷却设备，也不保证任意其他 YAML 流程自动带有保护，必须放在抽液前。

微波到温与降温等待超时会保存目标、最后温度、有效等待时长及控制状态/字，停机清理不覆盖原始失败原因。

```yaml
- id: cool_before_collection
  type: wait
  on_error: stop
  wait:
    type: microwave_temperature_below
    device_id: microwave1
    target_temperature: 100
    timeout: 3600
```

引导式片段使用 100℃门槛；60 分钟仅为暂定超时上限，须由实验室验证。引导式完整批次会在收取前复查降温条件，再切换产物阀并抽液。


### 多泵并行吸液与排液

新增 `syringe_pair.aspirate` 和 `syringe_pair.dispense`，params.feeds 须包含 2–4 台不同已配置注射泵的吸液或排液参数对象，仅允许 device_id、volume、unit、speed、timeout；每路复用 SyringeCommand 对应动作的校验与行程确认。动作必须 enabled=true、on_error=stop。已有同步驱动不变，由上层并行下发并等待全部完成，一路失败停止本步全部进料端。暂停只在整个并行动作边界生效，不能保证精确硬件同步启动。

```yaml
- id: feed_both
  type: syringe_pair.dispense
  on_error: stop
  params:
    feeds:
      - {device_id: syringe_pump1, volume: 0.1, unit: mL, speed: 100, timeout: 120}
      - {device_id: syringe_pump2, volume: 0.1, unit: mL, speed: 100, timeout: 120}
```

预充使用相同的 `feeds` 结构，将动作类型改为 `syringe_pair.aspirate` 即可并行吸液。引导式预充按每个循环先完成所有参与泵的吸液，再完成所有参与泵的排液。

### 微波保护保温 `microwave_monitored_hold`

`wait.device_id` 必须是已启用的微波仪；`wait.seconds` 必填且为非负整秒。步骤必须启用，`on_error` 必须为 `stop`；不能禁用或跳过该保护等待。它在编排层每秒读取物料温度、故障码和控制状态，读取失败、非有限或负温度、未知控制状态、故障立即失败并进入引擎停机清理。功率或电流暂时为零不是故障。

到温等待 `microwave_temperature_reached` 同样检查有效温度、零故障码及有效且处于运行的控制状态。保护保温不依赖未验收的完成信号；每次先验证状态，再判定完成，控制位清零一律失败，包括截止附近及延迟返回的读数，不再保留1秒宽限。功率暂时为零不代表退出控制。单次读取或相邻采样超过“1秒＋3倍设备配置通讯超时”（默认7秒）同样失败，不用迟到读数补算完成。

`hold_mode` 可填 `qualified`（默认）或 `timed`。`qualified` 保留旧目标YAML的有效保温：相邻两次有效采样均在目标容差内才累计区间，越界暂停累计、回温后继续，暂停后不跨暂停连接采样。`timed` 按设定时长普通计时，温度偏离仍提示和记录，不冻结、不清零计时；它不改变仪器温控，也不取消故障与控制状态监督。无目标旧YAML继续纯计时监督。

独立托管流程先用 `microwave_temperature_reached` 在目标±5℃连续稳定15秒（`seconds=15`）；越界或实际暂停后重置稳定窗口，连续稳定包含在原到温超时内。新生成的引导式流程使用 `at_or_above: true` 和 `seconds: 0`，实测物料温度达到或超过目标后立即进入 `hold_mode: timed` 保温，恒速率另受 `minimum_seconds` 约束。通过后不再增加600秒回温等待。例如：

```yaml
- id: hold
  type: wait
  on_error: stop
  wait:
    type: microwave_monitored_hold
    device_id: microwave1
    seconds: 600
    target_temperature: 60
    tolerance: 5
    hold_mode: timed
    timeout: 600
```

填写目标时必须明确填写 `tolerance` 和 `timeout`，数值须有效非负，超时须为正且不小于 `seconds`；timed 示例将 timeout 设为 seconds，零秒保温使用正数timeout（新流程取1秒），仍先核验有效状态。默认qualified不会自动套用新稳定等待或改成普通计时；旧YAML须显式改写才能切换策略。实际暂停不计入两种保温计时及超时。`metadata.microwave_hold_policy` 记录新流程的稳定容差、15秒稳定要求、定时方式及计时后温漂继续规则；旧历史不改写。

新流程设备计时须覆盖升温（如有）、到温等待上限、普通保温及保护余量。引导式五个所选模式硬件段使用同一目标及 `升温秒数 + ceil(heating_timeout) + 保温秒数 + 60` 秒保护时长（自动功率和手动功率的升温秒数为0）；托管模式采用同一规则，超出99小时59分59秒在写入前拒绝。搭建式不自动扩展硬件段，由编排者配置。`microwave.start` 先读取并确认空闲、无输出、无故障，单独选择模式后复查空闲及本次参数块，再复查空闲并发送START；启动确认后还会有限读回同一参数块和运行状态。不一致或读回失败不能开始保温，且不自动重新写入或重启。读取及写入边界检查停止请求，失败进入引擎清理；新增等待字段可选，旧YAML默认语义保留。读回一致仅证明已知参数区一致，不能证明未公开的本机运行方案；只写模式位和未知模式原码不能用于确认实际执行模式。

普通 `duration` 保持普通等待语义，不提供微波故障监督。所有固定等待及通用等待超时采用单调时钟，按实际经过时间计算，调度延迟不补时，实际暂停不计时。引导式微波启动后，暂停请求只设置 `pause_pending=true`，升温和保护保温继续计时及监督；显式停止微波后才真正暂停。停止请求始终可中断。搭建式保持原暂停语义，不自动采用整段反应延后暂停策略。

`pump_complete` 消费本通道本次成功启动的 START 读回证据，随后首次有效 STOP 即可通过，不要求再次看见运行。没有证据的独立等待仍须观察运行→停止。未知、PAUSE 或读取失败不能证明完成；新启动、停止、清理和已消费等待不会复用旧证据。该状态链只证明软件/设备状态，不能证明真实液量或排空。

### 引导式生成流程的排液与保温约定

引导式固定 NO 收产物、NC 排废液，每轮清洗先切 NC 再注液。正式产物、清洗排液及预充排液使用各自填写的时间生成 `pump.start`（FLOW_MODE、flow_unit=1、flow_duration_seconds 为秒数），同一步内由软件计时并停止确认，不使用 pump_complete，也不下发 run_time 或 dispense_volume；清洗进液保留 TIME_QUANTITY，由体积/流量计算时间。metadata 中 theoretical_product_volume_ml 是 A+B 理论进样量，不能用排液名义排量代替样品体积。

引导式 recipe 不在反应前停前驱体加热器；外层 GuidedBatch 在成功组间保留加热器，到整批结束/失败/停止时全停机。独立运行导出的单组 YAML 使用普通引擎，完成时仍清理全部活动设备，不能仅凭 YAML 推断有跨组保温。搭建式的阀位及 heater.stop 编排保持自由。

引导式批次的预充 YAML 在本批参与泵初始化后，使用 `heater.set_temperature`、`heater.start`、`heater_pair_reached` 按第一组目标加热，各参与端实测温度均达到或超过各自目标后通过；不要求连续稳定等待。排液前仍使用 `microwave_temperature_below` 等待 ≤100℃。外层批次在成功预充后保留前驱体加热，正式组仍使用 `heater_pair_stable` 再次稳定到温；独立 YAML 的普通引擎完成时仍全清理。

引导式预充在参与端 heater.start 和 `prime_heat_both_reached` 到温等待通过后立即执行 `prime_heat_duration`：`type: wait`，`wait: {type: duration, seconds: prime_heat_minutes * 60}`。该等待独立计时并支持暂停/停止，温度波动不暂停或重置计时，结束后执行预充吸排；前置双路到温等待默认超时3600秒。旧 YAML 等待类型和默认值保持原语义，历史流程快照不改写。


引导式生成流程使用填写的实验名称：预充 `name` 为“名称 · 预充”，正式组为“名称 · 第 N 组”，`metadata.experiment_name` 保存整批名称。该字段属于追踪信息，不替代 `batch_id`、`sample_id` 或运行ID；普通 YAML 无需提供此字段，历史文件不迁移。

引导式正式组 metadata 增加 `bottle_number`（组号对应的瓶位）、`collection_device_id: turntable1` 和 `collection_status`（pending、collecting、collected 或 possibly_partial）。运行时更新收取状态；停止或故障可能留下部分产物，不得仅凭组号或瓶号判为完整收取。旧日志及旧样品关联不回填。

转盘准备回零、清洗后滴液等待与换瓶、整批结束停机回零均由外层 `GuidedBatch/GuidedTurntable` 编排，完整批次 plan 的 `collection` 保存该策略；搭建式另有本文开头列出的三个独立[转盘动作](#搭建式转盘动作2026-10-26)，不新增等待类型。导出的单组 YAML 只包含组内液路与反应步骤，瓶号 metadata 是追踪信息，不会驱动转盘，也不保证批次换瓶联锁。需要完整自动接样流程时使用引导式完整批次，或自行编排包含上述转盘动作及全部液路、滴液等待步骤的搭建式配方，不能把导出的单组 YAML 当作完整批次执行。


### 流量模式的编排定时排液

```yaml
- id: collect_product
  type: pump.start
  params:
    device_id: pump1
    channel: 4
    mode: FLOW_MODE
    flow_rate: 15
    flow_unit: 1
    direction: CW
    flow_duration_seconds: 300
  on_error: stop
```

`flow_duration_seconds` 是可选编排参数，不发送给设备；范围 0.1–9999 秒。必须显式 FLOW_MODE、启用且 on_error=stop，无额外 wait；不能混用 run_time/time_unit、dispense_volume/volume_unit、repeat_count 或 interval_time/interval_time_unit。未填写此字段的既有 FLOW_MODE 语义不变。

START 确认后按单调时钟计时；期间约每秒检查运行状态，读取失败或提前停机视为失败并停止。暂停不冻结本次泵运行计时，到时仍主动停止并确认，再等待恢复进入下一步；停止请求可提前中断。停止未确认不会记作完成。此模式依赖软件和通信，不提供进程异常退出或掉电后的设备自主停止保障，必须现场处置；旧保存计划不改写。

2026-11-12：四圈引导式生成的正式组metadata可含collection_ring、ring_bottle_number、collection_platform_id，总瓶号仍为bottle_number。双轴换圈由引导式协调层执行，不新增YAML动作；旧单圈turntable动作不能用于四圈配置。旧metadata缺项保持缺项，不进行历史推算。


### 恒速率生成流程与最短升温等待（2026-11-16）

设备控制托管和引导恒速率均使用已有microwave.configure_constant_rate，其ramp_hours/ramp_minutes/ramp_seconds填写升温时长，target_temperature及holding_temperature为本段目标。五个硬件段覆盖规则延续，保温寄存器使用覆盖整个电脑阶段的保护时长，不用设备计时替代电脑正式保温。

生成的microwave.start使用mode: constant_rate，并携带下列到温等待（结构示例，不是实验推荐参数）：

```yaml
wait:
  type: microwave_temperature_reached
  device_id: microwave1
  target_temperature: 70
  tolerance: 5
  minimum_seconds: 300
  seconds: 0
  at_or_above: true
  timeout: 900
```

minimum_seconds必须为非负有限整秒，非零时只允许用于microwave_temperature_reached；minimum_seconds + seconds不得超过timeout。`at_or_above`必须为布尔值且只允许用于microwave_temperature_reached。引导式恒速率从启动动作确认后计满minimum_seconds，随后以实测温度达到或超过目标作为到温门槛并立即开始保温，不累计15秒稳定窗口；独立托管恒速率仍在minimum_seconds后累计15秒稳定时间。最短等待期间仍读取并监督微波状态，实际暂停扣时，停止可中断。引导式待暂停沿用反应完成后再暂停的规则。旧YAML省略新增字段按原语义执行。

引导metadata的guided_parameters在恒速率下追加第七项升温分钟数，前六项不变；新增microwave_mode及microwave_ramp_seconds供追踪。手动功率下第七项是功率百分比（0–100整数），同时记录microwave_power_percent；升温时间与功率由microwave_mode区分，自动功率仍为六项。手动功率生成microwave.configure_manual，五槽heating_power_percent和holding_power_percent均取该组功率，holding_deviation为0；随后microwave.start明确mode: manual_power，到温等待minimum_seconds为0、seconds=0、at_or_above=true，达到或超过目标后正式保温。新建引导排液方向默认CCW，预充、产物、清洗排液均使用同一显式方向；历史YAML不改写。


### 测试自动化的内部计划与追踪字段

`/experiment/test` 生成的计划在 metadata 中保存 `automation: test`、`feed_order`（A、B、AB、BA 或 AB_parallel）、`feed_anchor`（hold 或兼容旧记录的 before_heat）及 `delay_seconds`。`guided_parameters` 保持原引导式的六项或七项定义，不把等待时间混入升温时间或功率。`condition_id` 标识条件组合（含进液等待时间），相同条件的重复实验共用 condition_id，sample_index 与 sample_id 仍逐组独立。

保温内进液的 `hold` 步骤使用内部 `params.hold_feed` 保存 `delay_seconds` 和第二路 `feed`（device_id、volume、unit、speed、timeout）；metadata.hold_feed_window 保存 `motion_seconds`、`margin_seconds`、`latest_seconds`。此参数只由测试自动化专用执行器处理，普通 YAML 引擎拒绝加载或执行，不能把导出的计划直接放到搭建式启动。最晚时刻是基于初始化模式 0、配置容量和步频的估算；成功仍须在本组保温截止前确认泵已完成，进液不延长总保温。AB_parallel 使用现有 syringe_pair.dispense，双泵完成后才开始微波升温，不带 hold_feed。


### 四路引导记录与搭建式等待编辑（2026-12-04）

原版四路引导生成的 `guided_parameters` 按「已选端温度（A–D 顺序）→ 已选端剂量（相同顺序）→ 微波温度 → 保温分钟 → 按模式可选的升温分钟/功率」排列。`lane_conditions` 保存各参与端 `temperature`、`volume_ml` 和 `hold_offset_seconds: null`，原版不生成内部 `hold_feed`。旧双路记录和 YAML 不改写。

`heater_pair_reached` / `heater_pair_stable` 的标识保持兼容，`targets` 支持 1–4 台互不重复的加热器；搭建式图形编辑器可增删全部目标。并行 `syringe_pair.aspirate` / `syringe_pair.dispense` 支持 2–4 台互不重复的泵。包含转盘回零/换瓶的搭建式配方会在运行前占用、检查已启用且已配置绑定的所有注射泵，动作前逐台确认停止，包含 C/D。
