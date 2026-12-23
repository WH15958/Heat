# Heat 项目审查与修复（2026-12-23）

本次审查覆盖前端、后端、实验进度、并行预充、转盘复位、API 入口、构建产物和相关文档。检查与构建均在隔离环境完成，未连接、操作或重启真实设备、串口和服务。

## 已修复

- 统一实验向导由 `ExperimentWizardPage` 承载。旧的 `BatchExperimentPage`、`MultiFeedPage` 和 `TestAutomationPage` 已移除，旧路由保留兼容重定向，草稿迁移保留旧顺序、等待起点和请求语义。
- 实验进度恢复为可监控布局。当前动作、阶段、温度读数、稳定计时、设备状态、整批完成组数、批次用时、瓶位和组明细集中展示，已完成组默认折叠。A/B/C/D 加热器和注射泵标签齐全，标准 A/B 预充摘要不再为空。
- 预充每个循环先并行吸液，再并行排液。新增 `syringe_pair.aspirate`，保留 `syringe_pair.dispense`。每路仍由原同步泵控制器执行并读回，一路失败会停止全部参与泵，停止未确认时保持恢复锁。
- 转盘复位区分两种情况。目标已在当前位置、速度为0、设备不忙且未观察到运动时可确认静止完成。已经观察到运动后回到 `reset` 仍判定为未知，并要求现场恢复。
- `/api/test-automation` 继续保留兼容入口，但批次来源判断、当前批次选择和历史摘要字段改由 `/api/guided` 的共享实现提供，避免两个入口各自维护一套筛选逻辑。
- 大包体积按依赖拆分处理。CodeMirror、YAML、ECharts 和 Element Plus 组件分别分包，最大 JavaScript chunk 约 384 kB，构建警告阈值设为 400 kB。图片素材体积未在本轮改写。
- 已将验证通过的构建同步到 `src/web/static`。入口为 `index-CGGQM3ZE.js`，旧页面资源名和 `echarts-core` 未再引用。

## 验证结果

- 后端 `python -m pytest -q tests`：2597 passed，2 skipped，72 subtests passed。
- 前端 `npm test`：281 passed。
- 前端 `npm run build -- --mode production --outDir ../output/audit-frontend-review-final`：通过。
- 静态目录同步构建：通过，117 个资源文件，入口与隔离构建一致。
- 未执行真实设备、串口、硬件停机、液路、定量出液或现场安全验收。

## 仍需现场确认

- 并行吸液与排液的实际同步误差、气泡、液路相容性、容量和定量结果。
- 转盘在真实控制器持续返回 `reset` 时的动作记录、停止回读和人工恢复流程。
- 四路设备身份、绑定、液路方向、停止延迟和异常断电后的恢复。
- 运行中的服务是否已重新加载 `src/web/static`。本次没有重启服务，安装包和另一台实验电脑也未更新。
