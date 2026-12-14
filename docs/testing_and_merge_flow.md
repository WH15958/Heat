# Heat 测试与合并流程

适用人群：人类开发者、负责合并的人、需要判断“现在能不能 merge”的协作者。

---

## 你现在应该看什么

- 想知道最少要跑什么：看“最小验证清单”
- 想知道哪些改动需要实机：看“软件验证与实机验证边界”
- 想知道文档何时必须同步：看“文档同步要求”
- 想知道如何 commit / push 双远程：看“提交与推送流程”
- 想构建或验收 Windows 桌面版：看 [desktop_app.md](desktop_app.md)

---

## 1. 最小验证清单

按 [AGENTS.md 的验证矩阵](../AGENTS.md#6-validation-matrix) 选择检查，跨模块改动合并各项要求。[第 10.1 节](#101-按变更类型选择验证) 提供命令。记录实际使用的环境、验证范围、失败与跳过原因，实机证据单列。

---

## 2. 软件验证与实机验证边界

### 2.1 纯软件验证通常足够的改动

- 文档改动
- YAML 解析与 metadata 逻辑
- 样品记录逻辑
- 引擎状态机的纯逻辑改动
- 前端展示层改动

### 2.2 建议补实机 smoke test 的改动

- 串口访问时序变化
- 协议写入顺序变化
- 泵模式参数写入变化
- 设备 start / stop / emergency_stop 语义变化
- 真实等待条件依赖设备读数的改动

按改动影响选择检查项目，记录现场已验证的行为和待确认事项。执行实机检查前需确认现场条件和本次操作授权。以下为实验室检查示例。

- 加热器连接、设温、停止
- 泵连接、单通道启动、停止
- 一个最小 YAML 实验启动与停止

`tests/test_hardware.py` 是实验室手工脚本，不参与 pytest 收集。它会写入温度设定值并执行真实启动/停止，只有现场条件已确认时才可显式运行：

```powershell
python tests\test_hardware.py --port COMx --confirm-hardware-write
```

未提供 `--confirm-hardware-write` 时脚本会拒绝执行；任一检查失败时退出码为 1。

---

## 3. 文档同步要求

以下改动必须同步文档：

- 页面路径变化
- API 路径变化
- 实验动作 / wait 类型变化
- stop / pause / resume / timeout 行为变化
- metadata / `sample_id` / `samples.csv` 逻辑变化
- merge / push / 构建 / 产物处理流程变化

按 [文档对应表](../AGENTS.md#5-documentation-mapping) 选择受影响的文档。诊断路径或恢复操作变化时，同时核对 [故障排查](troubleshooting.md)。代理规则与项目事实的分工见 [第 10.2 节](#102-文档同步对应关系)。

---

## 4. 产物与工作区规则

### 4.1 运行产物

当前约定：

- `output/` 是运行和测试产物
- 不应纳入版本控制

软件测试必须与真实运行数据隔离。`tests/runtime_isolation.py` 为 pytest 的每个测试提供独立临时目录；直接执行的 metadata、代码审查修复、引导批次、实验中止和微波 API 测试入口也使用同一隔离上下文，不依赖 pytest fixture。

- 隔离实验 JSON 日志、`samples.csv`、引导批次及计划、微波托管记录、普通 YAML 恢复锁和 Campaign 数据；配方编辑使用仓库 YAML 的临时副本。
- 保留真实持久化逻辑，以便验证保存失败和恢复行为。`ExperimentLogger(save_log=False)` 仅关闭实验 JSON，仍会读取样品编号并写 `samples.csv`，不能当作测试隔离开关。
- 新增直接运行的持久化测试须使用 `isolated_runtime()`；子进程不会继承 Python 路径补丁，必须显式设置其临时存储位置。自定义存储路径也必须位于测试临时目录。
- `python -m pytest tests/test_runtime_isolation.py -q` 验证默认日志、无 JSON 日志时的样品落盘、异常恢复路径，以及独立脚本不修改外层历史。
- 清理旧污染须先备份，并按可核验的测试来源与精确运行 ID 处理；不得仅凭 `test`、失败状态、短耗时或空配方名删除。真实预充属于批次维护历史，应保留。

### 4.2 前端构建产物

[Vite 配置](../frontend/vite.config.ts)默认清空并重建 `src/web/static/`，该目录被 Git 忽略，在用的源码服务可能直接读取它。验证时按第 10.1 节指定新的输出目录。隔离构建通过、静态文件发布、服务实际加载和桌面安装分别核验。仅测试、提交或推送时，不覆盖正式目录、不重启服务。

### 4.3 提交前检查

至少执行一次：

```bash
git status --short
```

确认：

- 没有临时脚本误入提交
- 没有测试日志误入提交
- 没有无关文档或产物混入

`.gitignore` 按根目录用途排除 `/data/`、`/logs/`、`/reports/`、`/output/` 等运行数据，不按 CSV/XLSX/XLS 或日志扩展名隐藏受控样例；`tests/fixtures/` 和厂家资料中的这类文件应可见，提交前仍需核对来源及内容。私有 `.env`/`.env.*` 与 `config/local_config.yaml`/`.yml` 保持忽略，`.env.example`/`.env.*.example` 可审查；`packaging/desktop/heat.spec` 是明确保留的打包源码。规则回归可运行 `python -m unittest discover -s tests -p test_gitignore.py`。

### 4.4 Windows 桌面产物

桌面构建使用 `scripts/build_desktop.ps1`，在 `output/desktop/venv` 建立独立 Python 3.10 x64 环境，产物与发行清单位于 `output/desktop/`，不进入源码提交。随包 WebView2 必须是通过微软签名验证的完整 x64 离线安装程序；发行资源清单不得包含现场配置、实验历史或工作区目录。

路径、迁移、退出及打包软件回归，与干净 Windows 11 x64 离线安装、升级卸载和实机退出验收分别记录。测试命令及待验收清单见 [desktop_app.md](desktop_app.md)；构建成功不能代替虚拟机或真实设备验收。

---

## 5. 推荐 commit message 风格

推荐简洁、行为导向的前缀：

- `fix:` 修复问题
- `docs:` 文档更新
- `feat:` 新能力
- `refactor:` 重构
- `test:` 测试更新

示例：

```text
fix: harden experiment stop flow and sync docs
docs: reorganize documentation by audience
feat: add pump wait timeout handling
```

---

## 6. 提交与推送流程

### 6.1 本地提交

```bash
git add <files>
git commit -m "fix: your message"
```

### 6.2 推送当前分支

取得推送授权后，先用 `git remote` 核对目标，再用 `git ls-remote <remote> refs/heads/master refs/heads/<branch>` 分别读取两端的实时引用。核对提交关系，遇到意外分叉先查清原因。推送后逐端再读目标引用，与本地提交的完整 SHA 比对。

当前仓库常用双远程：

- `origin`：Gitee
- `github`：GitHub

推送示例：

```bash
git push origin <branch>
git push github <branch>
```

### 6.3 代理排查与临时重试

Git HTTPS 出现连接重置、空响应或无法连接，而浏览器可以访问时，应检查 Git 的代理路径。一个远程成功、另一个失败时分别报告，只重试失败的远程。

1. 检查 Git 当前有效的代理配置及其来源、代理环境变量和 Windows 系统代理。系统代理只作参考，不能假定 Git 自动使用它；输出配置时避免暴露认证信息。
2. 查找实际运行的 Clash/Mihomo 核心进程，从命令行的 `-f`（配置文件）、`-d`（工作目录）等参数定位正在使用的配置。进程名可能因版本而异，例如 `verge-mihomo.exe`、`mihomo.exe` 或 Clash 核心。不要固定某个厂商的 AppData 目录，也不要从遗留配置或上次成功记录直接复用端口。
3. 只读取该活动配置中相关的 `mixed-port`、`port`、`socks-port` 等字段，并用该核心 PID 对应的实际监听端口交叉验证。若配置与监听不一致，以运行状态继续排查；多实例或无法确认活动配置时，不猜端口。HTTP/混合代理使用 `http://`，纯 SOCKS 代理使用 `socks5h://`，地址应匹配已验证的本机监听地址。
4. 使用本次确认的代理 URL 执行单次只读请求；成功后，继续原来已获授权的 fetch/push 操作。默认不修改仓库级或全局 Git 代理设置，不把端口固化到配置中；代理重启或状态变化后重新发现并验证。

下列为诊断示例，`<core-PID>`、`<verified-proxy-url>`、`<failed-remote>` 和 `<branch>` 均需替换为当前核验值：

```powershell
Get-CimInstance Win32_Process -Filter "Name LIKE '%mihomo%' OR Name LIKE '%clash%'" | Select-Object ProcessId, Name, CommandLine
Get-NetTCPConnection -State Listen -OwningProcess <core-PID> | Select-Object LocalAddress, LocalPort
git -c http.proxy="<verified-proxy-url>" ls-remote <failed-remote>
```

只读检查成功且推送已获授权时，才执行：

```powershell
git -c http.proxy="<verified-proxy-url>" push <failed-remote> <branch>
```

代理重试成功说明这次故障在网络/代理路由，不能据此推断所有网络错误都由代理引起。若核心未运行或监听不可用，先报告实际情况，不通过改写仓库内容或固定旧端口来解决。

---

## 7. 合并前最终检查

合并前最后确认：

- 按验证矩阵选定的测试通过
- 涉及前端源码时，对应测试和生产构建通过；纯文档/规则不要求构建
- 文档已同步
- 本次改动已提交，切换到 `master` 合并前确认工作区干净。保留无关改动，避免覆盖用户文件。
- 未跟踪文件不是临时脚本或运行产物
- 涉及硬件控制时，单列用户或实验室的确认范围和待验事项。触及设备时序时，合并前至少完成一轮对应的实机 smoke test。

---

## 8. 什么时候不该 merge

以下情况不建议直接合并：

- 设备返回值失败仍被当作成功
- stop / timeout 语义不明确
- 文档与真实行为冲突
- 工作区混入无关产物
- 仅做了“页面层面验证”，但改动实际触及硬件控制语义

---

## 9. 分支管理规则

当前仓库正式采用任务分支制：

- `master` 是唯一长期保留的稳定主线
- 代码、测试、文档、规则和 skill 均不得直接在 `master` 上修改；`master` 只用于合并已验证分支及发布、核验操作，例外情况必须事先取得用户明确同意
- 创建新的本地分支或 worktree 前，必须说明原因并取得用户明确同意；仅要求修改、提交、合并或推送不等于同意创建分支
- 每个独立项目或功能从最新 `master` 切出新分支
- 一个分支只承载一个明确主题
- 合并进 `master` 后，任务分支先打附注归档标签并同步到所有已配置远程，核验通过后再删除本地和远程分支引用；归档失败时保留分支

代理任务默认使用 `codex/<topic>`。其他常用命名如下。

- `feature/<topic>`
- `fix/<topic>`
- `docs/<topic>`

示例：

- `feature/device-integration`
- `fix/experiment-stop-flow`
- `docs/branch-policy`

只有在以下情况，才允许保留阶段性集成分支：

- 大项目拆成多个子功能并行推进
- 短期内不适合频繁直接合入 `master`
- 分支创建时已经写明用途、生命周期和删除条件

### 9.1 标准生命周期

确认建分支授权和主线基线后，可按下例创建任务分支。提交与推送分别按第 6 节执行。合并前按第 7 节核验，确认合并授权，优先快进。无法快进时先核对分叉，保留各方提交。

```bash
git checkout master
git pull --ff-only <remote> master
git checkout -b codex/<topic>
```

合并回 `master` 后，先归档再删除分支。以下命令为占位示例，不应整段未经核验执行；每一步失败即停止清理：

1. 记录任务分支最终提交的完整 SHA，确认其全部提交已包含在 `master`，工作区干净，且所有已配置远程的 `master` 都已同步。不能只凭“关键提交已包含”删除仍有未合并提交的分支。
2. 在记录的分支尖端创建附注标签，命名为 `archive/<YYYY-MM-DD>/<branch-name>`。日期为归档当天，保留原分支名中的 `/`；标签说明记录原分支名及合并后的 `master` 提交。例如分支 `feature/example` 对应 `archive/<YYYY-MM-DD>/feature/example`。

```bash
git tag -a archive/<YYYY-MM-DD>/<branch-name> <branch-tip-SHA> -m "Archive <branch-name>; merged into master <master-SHA>"
```

归档标签长期保留，不移动或强制覆盖。同名标签已存在时，核验它是否为指向同一提交的附注标签；一致可复用，否则用追加提交短 SHA 等方式选择新名称。历史归档标签无需重命名。

3. 只推送本次归档标签到所有已配置远程（本仓库通常为 `origin`、`github`），不要使用 `--tags` 批量发布其他标签：

```bash
git push origin refs/tags/archive/<YYYY-MM-DD>/<branch-name>
git push github refs/tags/archive/<YYYY-MM-DD>/<branch-name>
```

4. 通过 `git ls-remote --tags` 核验各远程该标签的标签对象及解引用后的提交（`^{}`），应与本地附注标签和已记录的分支尖端一致。任一推送或核验失败，保留所有分支引用，只重试失败的远程。没有推送授权时，停在本地归档，不删除分支。
5. 标签全部核验通过后，重新检查待删除的远程分支没有新增未合并提交，仅删除实际存在的分支。远程删除使用刚核验的 SHA 作为 lease，避免误删并发更新后的分支；最后以 `git branch -d` 删除本地分支，不使用强制删除：

```bash
git push origin --force-with-lease=refs/heads/<branch-name>:<verified-origin-tip-SHA> --delete <branch-name>
git push github --force-with-lease=refs/heads/<branch-name>:<verified-github-tip-SHA> --delete <branch-name>
git branch -d <branch-name>
```

### 9.2 当前仓库的收尾判定

一个阶段分支满足以下条件后，才进入分支清理：

- `master` 已包含该分支全部提交
- 工作区干净
- 所有已配置远程的 `master` 已同步
- 分支最终提交的附注归档标签已在本地及所有已配置远程核验一致
- 该分支不再承担长期集成职责

## 10. Codex `/git` 判断式流程

`/git` 按 [heat-git](../.codex/skills/heat-git/SKILL.md) 完成验证、必要的文档同步和本地提交。推送和合并各自需要明确授权，同一请求已覆盖的步骤无需重复询问。

### 10.1 按变更类型选择验证

按[验证矩阵](../AGENTS.md#6-validation-matrix)选用以下命令。仅改文档、规则或技能时，运行 `git diff --check -- <paths>`，检查相对链接和规则一致性。新增文件另查内容，提交前运行 `git diff --cached --check`。未影响运行行为时无需全量测试或构建。

**Python 后端**。先确认解释器和项目依赖，例如本机的 `heat` 环境。以下命令从仓库根目录运行。按变更范围选择模块和行为用例，最后两行用于 Campaign。

```powershell
python tests\test_metadata.py
python -c "import src.web.app; import src.web.api.experiments; import src.web.api.ws"
python -c "import src.web.api.campaigns; import src.campaigns.store; import src.ml.planner"
python -m pytest tests\test_campaigns.py -q
```

直接运行 `tests\test_campaigns.py` 不会执行 pytest fixture 测试。需要完整回归时运行 `python -m pytest -q tests`。若缺少必要依赖，按 AGENTS.md 的授权规则处理。项目测试依赖可用 `python -m pip install -e ".[test]"` 安装。实验数据隔离见第 4.1 节。

**前端源码**。在 `frontend` 目录运行相关 Node 测试和隔离生产构建。示例运行全部前端测试，构建脚本包含 TypeScript 检查。每次使用新的输出目录，避免覆盖已有产物。

```powershell
node --import tsx --test 'tests/*.test.ts'
$buildDir = '../output/frontend-check-' + [guid]::NewGuid().ToString('N')
npm run build -- --mode production --outDir $buildDir
```

界面验证使用模拟数据和隔离接口。Vite 默认会将 `/api` 和 `/ws` 转到本机 8000 端口，详见[日常开发说明](daily_development.md)。构建后即使指定了隔离目录，也要检查第 10.4 节的生成声明。

### 10.2 文档同步对应关系

- [AGENTS.md](../AGENTS.md) 维护代理行为、安全与授权边界，以及文档对应表和验证矩阵。
- [项目上下文](../context/PROJECT_CONTEXT.md) 保存带日期的项目快照、证据来源、历史记录与待确认事项。更新快照时保留历史原文，旧授权仅说明当时的操作。
- [heat-git](../.codex/skills/heat-git/SKILL.md) 维护代理执行 Git 任务的步骤和失败处理。
- 本文维护开发者使用的验证命令、提交、合并与归档流程。变更流程时同步检查相关入口和引用。

### 10.3 PowerShell 性能约定

当前 Windows 工作区中，宽泛 PowerShell 输出可能明显变慢。默认优先使用：

- `rg` / `rg --files`
- `git status --short -- <paths>`
- `git diff -- <paths>`
- Node `spawnSync` 或定向文件读取处理大输出

避免把递归目录扫描、大 diff、无路径限定的 `git status`、大 `Format-Table` 输出作为默认路径。

### 10.4 推送与清理

- `frontend/auto-imports.d.ts` 和 `frontend/components.d.ts` 是生成声明文件，提交前先看内容 diff 和 EOL 状态。
- Git 提示 unreachable loose objects 通常是对象积累，不是代码错误；不放入 `/git` 默认流程。需要维护时单独执行 `git count-objects -v` 和 `git gc`，更激进的 `git gc --prune=now` 需用户确认。
