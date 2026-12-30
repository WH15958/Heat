# Heat 智能实验 Campaign 工作流

## 整批历史删除（2026-11-12）

总历史的“删除整批”及“清空全部”同步删除引导批次档案、预充与正式组日志、对应samples.csv行、计划快照和派生图表。单条删除仍只针对run_id。删除不改写已有Campaign Trial或表征记录；若已有引用，删除源运行记录后无法再从历史查回，应在确认删除前核对追溯需要。整批删除按 `run_id` 核对日志与样品的 `batch_id`。一方缺少批次编号时须由另一方确认。归属冲突或无法确认时，保留该批次记录及样品原件。待恢复批次不可整批删除，CSV或文件删除失败保留批次重试入口。

2026-11-13补充：总历史单条删除与清空全部也检查恢复保护；引导式或微波/YAML流程尚待恢复时拒绝删除，避免丢失恢复与追溯依据。详见[审查报告](project_review_20261113.md)。

适用对象：需要使用或继续开发 human-in-the-loop batch optimization 的实验人员和开发者。

## 前端切换与输入校验（2026-12-13）

Campaign 名称、主目标指标和表征类型会去除首尾空白，空白值会被拒绝。表征主目标值必须是有限数值，零是合法值。额外指标可留空，填写时须为 JSON 对象（可为 `{}`），不能使用数组、`null` 或基本类型，也不能覆盖当前 Campaign 的主目标指标。现有合法 JSON 格式保持不变。

切换 Campaign 会清空本地表单中的手动参数、Trial、表征类型、样品编号、原始文件路径、主目标值和额外指标文本。较早的 Trial 或表征请求返回后会先核对 Campaign ID，避免把上一项目的数据写入当前项目。

本功能的目标是让 Heat 先具备“批次式闭环优化”的数据与界面骨架，而不是直接接入机器学习算法。当前版本使用 `ManualPlanner`：人工输入下一批实验参数，系统记录为 recommendation 和 trial，实验人员离线表征后再把结果录入系统。

---

## 1. 核心边界

当前实现不改变现有设备控制链路：

- 不修改 `ExperimentEngine`
- 不修改 `StepExecutor`
- 不让 planner 直接控制硬件
- 不自动生成或启动 YAML 实验
- 不自动解析光谱或仪器文件

新增能力位于外围层：

- `src/campaigns/`：Campaign、Trial、Recommendation、CharacterizationResult 的文件存储
- `src/ml/planner.py`：planner 抽象和 `ManualPlanner`
- `src/web/api/campaigns.py`：Campaign REST API
- `/campaigns`：前端“智能实验”页面

---

## 2. 数据文件

Campaign 数据默认写入：

```text
data/campaigns/campaigns.json
data/campaigns/trials.json
data/campaigns/recommendations.json
data/campaigns/characterizations.json
```

缺失的这些文件会在首次访问 Campaign 存储时创建；设置 `HEAT_DATA_DIR` 时相对于该数据根目录，桌面版默认位于 `%LOCALAPPDATA%\Heat\workspace`。已有的 `data/datasets/samples.csv` 不迁移、不替代，仍用于现有实验样品记录链路。

样品编号分配、写入和删除会校验 `samples.csv` 的表头及行列格式；损坏时保留原文件并报告失败，不当作空历史继续写入。合法旧列和扩展列保留。追踪记录失败的运行须先核对和补齐记录，再判断是否可用于 Trial 表征关联与 planner 反馈。

桌面版明确退出时可重试终态运行的样品／日志保存，沿用原 `run_id`、`sample_id` 和执行结果，跳过已成功写入的样品，不自动推进 Trial 或重跑实验，见 [桌面版说明](desktop_app.md)。

表征结果与 Trial 状态通过恢复日志共同提交；任一步文件写入失败时回滚，服务中断后在下次访问前恢复。存储失败时接口返回错误，不把部分保存当作成功；解除存储故障后可以重试。

已有 JSON 或恢复日志为空白、损坏、结构不合法或含非有限数值时，接口返回存储不可用（`503`），保留原文件，不视为空库继续写入；系统不自动修复历史数据，须先由维护者排查存储及数据来源。

---

## 3. 推荐使用流程

1. 打开 `/campaigns`
2. 创建 Campaign
   - 设置材料体系，例如 `CsPbBr3`
   - 设置主目标指标，例如 `pl_intensity`
   - 设置参数名，例如 `temperature_c, flow_a, flow_b`
3. 在 `ManualPlanner` 中输入一批参数 JSON
4. 点击生成 Trial
5. 根据 Trial 参数在现有 `/experiment` 页面选择或准备 YAML，并手动执行实验
6. 回到 `/campaigns`，为 Trial 填写 `run_id` 和 `sample_id`
   两个标识分别更新；只保存其中一个不会清空另一个。切换 Campaign 后须重新选择当前 Trial，较早读取不会覆盖新 Campaign 的记录。
7. 离线完成 PL、UV-Vis、XRD 等表征
8. 在 `/campaigns` 录入表征类型、主目标值、额外指标和原始文件路径
9. 将可靠结果标记为 `accepted_for_planner`，供后续 ML planner 使用

参数批次示例：

```json
[
  { "temperature_c": 120, "flow_a": 0.4, "flow_b": 0.2 },
  { "temperature_c": 140, "flow_a": 0.5, "flow_b": 0.2 }
]
```

额外指标示例：

```json
{
  "peak_nm": 516.4,
  "fwhm_nm": 21.5
}
```

---

## 4. Trial 状态

Trial 支持以下状态：

| 状态 | 含义 |
|---|---|
| `planned` | 已由 planner 生成，还未准备执行 |
| `ready_to_run` | 参数已确认，准备执行 |
| `running` | 对应实验正在执行 |
| `synthesized` | 样品已合成 |
| `waiting_characterization` | 等待离线表征 |
| `characterized` | 已录入表征结果 |
| `accepted_for_planner` | 结果可用于后续 planner |
| `excluded` | 结果不参与后续 planner |
| `failed` | 合成、表征或记录失败 |

---

## 5. API 概览

当前提供以下接口：

参数 `parameters` 与指标 `metrics` 中的数值必须有限，嵌套结构同样检查；NaN、Infinity 和 `1e309` 形成的溢出值会返回 `400` 且不保存。合法字符串、布尔值和 null 可按原字段规则保留，不被强制转换成数值。

```text
GET  /api/campaigns
POST /api/campaigns
GET  /api/campaigns/{campaign_id}
POST /api/campaigns/{campaign_id}/recommendations/manual
GET  /api/campaigns/{campaign_id}/trials
PATCH /api/campaigns/{campaign_id}/trials/{trial_id}
POST /api/campaigns/{campaign_id}/characterizations
GET  /api/campaigns/{campaign_id}/history
GET  /api/campaigns/{campaign_id}/characterizations
```

`/history` 返回的是后续 ML planner 最需要的数据形状：

```json
{
  "trial_id": "trial_xxx",
  "sample_id": "CSPB_S001",
  "parameters": { "temperature_c": 120 },
  "metrics": { "pl_intensity": 8200 },
  "characterization_type": "PL",
  "accepted_for_planner": true,
  "trial_status": "accepted_for_planner"
}
```

---

## 6. 后续接入 ML Planner

后续接入 ATLAS、Bayesian optimization 或其他 ML planner 时，不应修改设备层。推荐做法：

1. 新增一个 planner 类，例如 `AtlasPlanner`
2. 实现与 `ManualPlanner` 相同的 `recommend(...)` 接口
3. 从 Campaign history 中读取 `parameters` 和 `metrics`
4. 输出下一批参数对象
5. 继续复用 Trial、CharacterizationResult 和 `/campaigns` 页面

planner 可以建议实验参数，但最终执行仍由 Heat 的实验页面、YAML 和人工确认完成。

---

## 7. 验证命令

推荐及其 Trial 批次作为一次存储操作处理。写入前保存恢复日志 `data/campaigns/recommendation.pending.json`，两份记录都保存成功后才移除日志。写入失败或进程中断后，下次访问会恢复操作前的两份记录；恢复失败时拒绝访问并保留日志，避免暴露孤立 Trial。该机制沿用单服务进程的存储锁，不支持多个服务进程同时写同一目录。

按 [AGENTS.md 验证矩阵](../AGENTS.md#6-validation-matrix) 选择检查。Campaign 后端改动执行 metadata、相关导入及受影响的行为测试，例如：

```powershell
python tests\test_metadata.py
python -c "import src.web.app; import src.web.api.experiments; import src.web.api.ws; import src.web.api.campaigns; import src.campaigns.store; import src.ml.planner"
```

使用 `pytest` 运行相关行为测试：

```powershell
python -m pytest tests\test_campaigns.py -q
```

仅前端源码改动才需要 `cd frontend; npm run build -- --mode production`；仅文档、规则改动执行 `git diff --check -- <paths>` 与内容一致性检查。必要测试依赖缺失时按 AGENTS.md 先确认安装，不把未执行的行为测试视为通过。

模板参数设计（`/experiment/batch/template`）独立于 Campaign：从现有 YAML 生成参数组合，使用既有 batch_id、condition_id、sample_index 标记另存的单组文件，不创建 Trial，不注入 recommendation，不启动实验或实验队列。页面入口见[用户指南](user_guide.md#21-页面入口)，实现边界见[开发者指南](developer_guide.md#批量条件设计前端)。

引导式完整批次执行（/experiment/batch）复用现有实验引擎和单组 run_id/sample_id，记录 batch_id、condition_id、sample_index 及本组参数。它不创建 Campaign Trial，不注入 recommendation，也不授权 planner 启动设备。模板参数设计入口仍为独立的另存工具。

引导式历史详情逐组展示已保存的设定条件，未执行组明确标注计划条件；设定值不代表实测达标。历史“复用本批条件新建”仅建立可编辑草稿，新批次重新生成执行和样品身份，不复制旧预充资格、现场确认或科学结果，不创建 Campaign Trial，也不改写原批次及其样品关联。

引导式自动转盘接样为每个正式组保存 bottle_number，并在运行 metadata 中保存 collection_device_id 与 collection_status；批次 groups 同时保留瓶号、收取状态及可选失败原因。瓶号只在本批次内关联，必须结合 batch_id、run_id、sample_id 识别样品；新批次从 1 号重新开始不代表旧产物已经移除，启动前需现场确认空瓶。

collection_status 的 pending、collecting、collected、possibly_partial 分别表示尚未收取、收取中、软件流程已确认收取完成及可能部分收取；collected 不能证明真实排空、无残留或样品科学有效。停止/故障中断收取时保留可能部分收取标记。所有正式组完成但最终回零失败时，保留已完成组、样品与表征关联，单独记录收尾错误，不自动重做或改号。准备/换瓶/收尾事件写在批次 turntable_events，不创建新的正式样品。旧日志、samples.csv 及既有 Trial/表征关联不重编号或迁移，人工决定是否可用于优化反馈。


引导批次预充有独立维护 run_id，日志 metadata 使用 `run_kind=priming`、`condition_id=PRIMING`，notes 明确标注“非正式样品”。沿用现有实验追踪机制，维护运行也会产生 samples.csv 记录，但不进入批次 groups，不创建 Trial，不得作为正式样品表征或 planner 反馈。正式样品仍从第 1 组开始计数。查看预充历史时应根据维护标记和 notes 区分。

预充维护条目现在使用独立编号 `{batch_id}_PRIMING_{run_id}`，CSV 保留 `condition_id=PRIMING` 与维护说明，正式组使用 `{batch_id}_S001` 起的样品编号。维护条目不占用正式序号，也不得用于表征反馈；历史日志、旧样品编号及旧 Trial/表征关联不迁移、不重编号。

2026-11-12：四圈引导式为新样品metadata、批次groups及samples.csv增加collection_ring（1–4）、ring_bottle_number（圈内编号）及collection_platform_id；总瓶号仍为bottle_number。CSV同时保存collection_device_id，旧行新列留空，原有未知列保留，不按旧瓶号推断圈号。换圈中间阶段不创建样品，收尾失败不撤销已收取组；容量72不代表可跨批复用瓶内样品。
