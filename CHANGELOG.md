# 更新日志 (Changelog)

> 本项目**版本历史的正主（single source of truth）**：每次发版在此追加条目。
> 桌面 / Android 四平台发布资产见 [GitHub Releases](https://github.com/ROM4n2/DeLector/releases)；
> 开发决策细节见 `docs/plans/archive/` 与 `docs/adr/`。

<!--
格式规则（agent 与人类均 MUST 遵守；tests/test_release_docs_gate.py 机械校验 1-3 条）：
1. 降序排列：最新版本在最上。新条目插在本注释块之后、当前第一个 `## vX.Y.Z` 之前。
2. 每版固定结构：`## vX.Y.Z - YYYY-MM-DD` → `### 新增` / `### 修复` / `### 内部` / `### 文档`
   （按需，至少一个）→ `### 已知限制（Known Limitations）` → `### 回滚（Rollback）`；
   版本之间用一行 `---` 分隔。
3. 不使用 emoji；不写相对表述（如「上一版之后累积」），只写本版做了什么。
4. v5.22.1 及更早版本的小节标题保留历史格式，不要为了统一而重写历史正文。
5. README.md 的「版本历史」表只保留最近 3 版，旧版只进本文件。
-->

## v5.24.4 - 2026-12-17

### 修复

- **嵌入式关系从句**（#440）：主句在关系从句后继续时，保留主句谓语的右框；真正后置的关系从句仍放在后场。内置示例已重建，旧文章的解析缓存按需刷新为 `3.6.2`，不改原文。
- **旧解析提示**（#441）：刷新失败时仍保留可读文章，明确提示当前显示的是旧解析，提供重试按钮。
- **应用内更新校验和**（#442）：允许 GitHub 的 `.sha256` 下载重定向，仍要求最终请求成功且 SHA-256 匹配。
- **桌面与窄屏精读布局**（#443）：文库提前，文章入口支持键盘操作，标题可换行；区分估算词汇难度与文章标题，明确保存到本地复习队列与导出 Anki 是两步。

### 已知限制（Known Limitations）

- **从 v5.24.2 / v5.24.3 首次升级请手动下载**。这些正式包仍使用旧更新逻辑，可能无法跟随校验和重定向。请从 GitHub Releases 下载正确的平台包和配套 `.sha256`，核对 SHA-256 后再安装。
- 修复已覆盖重定向成功和失败场景，未验证旧版 Windows 公开发布包到新版的完整升级。精读布局已在 Chromium 验证，不等于 Windows WebView2 或 Android 真机验收；macOS 仍通过 Release 页安装。

### 回滚（Rollback）

- **代码 / 产物**：可从 GitHub Releases 下载同平台 v5.24.3 产物回退。
- **Android**：`versionCode` 从 `52403` 升到 `52404`；系统不允许覆盖降级，先备份学习数据，再卸载安装旧 APK。
- **数据与 Schema**：目录和 SQLite 结构不变；文章原文不变，解析缓存按需更新至 `3.6.2`，沿用既有缓存快照。
- **配置与渠道**：没有新增必需配置，保留原渠道和用户数据目录。

---

## v5.24.3 - 2026-12-17

### 修复

- **精读句法拓扑**（#438）：修正文章后续句子的词位偏移；逗号后的 `zu` 不定式组按句法子树划入后场，保留主句成分在中场，也不会把 `zu Hause` 当成不定式。内置示例已重建，存量文章打开时按需重算解析缓存，不改原文。
- **SW 缓存条目无上限**：`static/sw.js` 增加 `MAX_CACHE_ENTRIES = 160` 与 FIFO 逐出，补上 v5.24.2 未包含的 T4 遗漏项；新增先红后绿的行为探针（含变异自证）。

### 内部

- 依赖升级（dependabot，5 个 PR #393 / #391 / #390 / #380 / #392）：annotated-doc 0.0.6、smart-open 9.0.4、markdown-it-py 4.3.0、pyinstaller-hooks-contrib 2026.10、typer 0.29.1；lock 重算与 requirements pin 一致。
- **Windows Portable Smoke 只读取证采样**（TODO-CI-02）：Build 前每 15s 记录进程与监听端口，Verify 后 `if: always()` 打印尾部与当场快照；不改命令、退出码与 `timeout-minutes`。3 轮 `workflow_dispatch` 未复现 30 分钟卡死，采样器已常驻。

### 文档

- 对外口径收口（#403）：FEATURES 冻结声明、README Tests 徽章时点、应用内更新未验证披露。
- 健康度注释与口径漂移（#404）：`ci.yml` 分片/探针/判定器数字、vocab 计划 Step 1 说明、docstring。

### 已知限制（Known Limitations）

- 桌面与 Android 应用内更新的完整真机升级仍未验证；更新失败时从 GitHub Releases 手动下载。macOS 继续走 Release 页。
- 未覆盖 Windows 本机交互式 WebView2 启动；远程测试环境曾报 `E_ABORT`，问题由 v5.24.2 正式包的本地网页复现，不能据此推断本机正常双击的表现。

### 回滚（Rollback）

- **代码 / 产物**：可从 GitHub Releases 手动下载 v5.24.2，桌面用旧安装包或便携包回退。
- **Android**：`versionCode` 从 `52402` 升到 `52403`，系统不允许覆盖降级；先备份学习数据，再卸载并安装旧 APK。
- **数据与 Schema**：目录和 SQLite 结构不变；仅解析缓存版本变为 `3.6.1`，沿用已有快照与按需重算机制。
- **配置与渠道**：没有新增必需配置；请按原平台渠道安装，不改已有用户目录。

---

## v5.24.2 - 2026-11-18

### 修复

- **发版链路三处判据缺陷**（均表现为空退出码或竞态，不是产物逻辑问题）：
  1. `Install Inno Setup` 以 `$LASTEXITCODE -ne 0` 判定成败；安装器把工作交给子进程后父进程即退，退出码为空被判成失败。改为有界轮询 `ISCC.exe` 落盘并跑 `ISCC.exe /?` 探针，退出码只记日志；
  2. `Verify Installer` 同样以退出码判定静默安装；改为等待完成信号（`inno.log` 的 `Installation process succeeded`，兜底为卸载器已生成 + 文件数不少于源目录且连续两次采样稳定）；
  3. 安装完成判定曾只等 `DeLector.exe` 出现，导致验包与安装赛跑，误报缺 `_internal/webview`、`pythonnet`。根因已用分段验包证实：`dist → zip` PASS、`zip → 解压` PASS、问题在安装未完成就验包。
- **发版工作流语法错误**：Android 的 `Derive Version from Git Tag` 步骤 `if | -z "$CODE"` 缺方括号，任何 tag 发版都会解析失败（2026-11-13 引入）。
- **手动验证入口**：`workflow_dispatch` 增加 `target`（`all` / `windows-installer`），可在不打 tag 的前提下单独验安装器链路；发布作业仍只认真 tag。

### 内部

- 新增 `tools/diagnose_windows_payload.ps1`（只读）：打印 zip 条目、`_internal` 子目录计数、`webview`/`pythonnet` 的扩展名分布与 hidden/system/reparse 属性、`DeLector.iss` 的 `[Files]` 原文。
- 新增两段验包：打包后对 zip 解包目录验一次（`dist → zip`），安装器作业在 `Expand-Archive` 后、ISCC 前验一次（`zip → 解压`）。
- **本版为重新发版**：`v5.24.0` 与 `v5.24.1` 两个 tag 均已推送，但分别因上述脚本缺陷未产出任何 Release 资产；两版代码内容与本版一致。两个旧 tag 保留不动，不删除、不移动。
- 版本面同步：`version.py`（`5.24.2`）、`build.gradle` fallback（`52402`）、`sw.js`、两处顶栏、installer 注释示例、钉版本测试、README、PROJECT_OVERVIEW。

### 已知限制（Known Limitations）

- 应用内更新的真机安装仍未验证：Android 系统确认、Windows 静默覆盖安装、便携版换目录、Linux 切换后启动均未在真实设备执行。
- 本版只跑更新相关对点测试与版本/发版守卫，未跑全量 pytest。
- Companion 伴学服务无并发上限与排队：每个 `/api/companion/chat` 直接执行一次 RunLoop，服务只监听 `127.0.0.1`（ReadTimeout 60s / WriteTimeout 120s）；本机单用户、无外层反向代理，判定不加队列。
- 阅读页对超长文稿仍一次性 `innerHTML` 渲染，DOM 节点数随分词数增长、无分段或虚拟滚动上限；本机单用户判定可接受，分层渲染另开设计稿。

### 回滚（Rollback）

- 同 v5.24.0：桌面重装上一版安装包或覆盖解压上一版便携包；Android 需先卸载再装旧版；Linux 受管布局把符号链接指回上一版目录。

---

## v5.24.1 - 2026-11-18

> **本版 tag 已推送但未产出 Release**：卡在 `Install Inno Setup` 的空退出码判据（见 v5.24.2 修复条目），资产未生成。功能内容与 v5.24.2 一致，以 v5.24.2 为准。

### 修复

- **发版工作流语法错误**：Android 的「Derive Version from Git Tag」步骤写成 `if | -z "$CODE"`，缺方括号，bash 解析整个 `if` 复合命令时报 `syntax error near unexpected token '|'`，任何 tag 发版都会在该步中断。该笔误由 2026-11-13 的隐私清理提交引入，v5.23.5 的 tag 早于它，所以此前未暴露。现改为 `if [ -z "$CODE" ]; then`，其余分支逻辑未动。

### 内部

- **本版为重新发版**：v5.24.0 的 tag 已推送，但因上述缺陷未产出任何 Release 资产；本版代码内容与 v5.24.0 一致，仅补 CI 修复并重排版本号。`v5.24.0` tag 保留不动，不删除、不移动。
- 版本面同步：`version.py`（`5.24.1`）、`build.gradle` fallback（name / code `52401`）、`sw.js` 的 `CACHE_NAME`、`index.html` 与 `layout/header.html` 顶栏、installer 注释示例；CHANGELOG 与 README 回填。

### 已知限制（Known Limitations）

- 与 v5.24.0 相同：Android 系统安装确认、Windows 静默覆盖安装、便携版目录替换、Linux 切换后启动均未做真机/真装验证。
- 本版只跑更新相关对点测试与版本/发版文档守卫，未跑全量 pytest。

### 回滚（Rollback）

- 与 v5.24.0 相同：桌面重装上一版安装包或覆盖解压上一版便携包；Android 需先卸载再装旧版（versionCode 更低会被拒绝）；Linux 受管布局把符号链接指回上一版目录。

---

## v5.24.0 - 2026-11-18

> **本版 tag 已推送但未产出 Release**：CI 脚本缺陷（见 v5.24.1 的修复条目）导致发版中断，资产未生成。功能内容与 v5.24.1 一致，以 v5.24.1 为准。

### 新增

- **跨平台应用内更新**（ADR-0034）：检查到新版本后可下载、校验并分平台安装，不再只能跳 Release 网页。Windows 安装版拉起 Inno 安装器（静默参数 + Restart Manager 关闭占用），Windows 便携版退出后由 PowerShell helper 换目录并在失败时回滚，Linux 采用版本目录 + 符号链接原子切换并保留上一版，Android 走 `PackageInstaller` 系统确认并做包名/versionCode/签名预检。macOS 维持原状，仍只提供 Release 页。
- **Release 校验和**：CI 为每个发布资产生成同名 `.sha256`，应用下载后先比字节数再比 sha256；缺校验和资产时报 `checksum_missing` 并拒绝下载，不降级为无校验。
- **资产元数据端点** `GET /api/update/artifact`：按平台/形态/架构精确匹配资产名，返回独立 12 键契约与独立缓存；失败不返回任何可下载字段。
- **更新动作端点**：`POST /api/update/download`、`GET /api/update/download/status`、`POST /api/update/download/cancel`、`POST /api/update/install`，全部挂本机闸，只接受空请求体（URL/大小/校验和由后端自行解析）。
- **更新面板**：用户点击「应用内更新」后才出现，展示进度与可取消；失败给「空间不足 / 安装包校验失败 / 下载不完整 / 安装失败请手动安装 / 已取消」等人话，并保留 Release 页退路。顶栏 `System · vX.Y.Z` 自证串仍不承载更新状态。

### 内部

- 下载器为零全局状态纯函数组合：仅接受 `https://`、断点续传（206）、忽略服务端 200 的 Range、字节数与 sha256 双重校验、可取消；失败原因区分 `rate_limited` / `not_found` / `network` / `timeout`。
- 更新会话单进程单实例，重入返回 `busy`；状态机为 `idle → downloading → verifying → ready → installing`，失败统一落 `failed`。
- 新增测试全部登记进 `tools/ci_shards.py` 分片；前端检查走 tsc 窄口径，行为探针改用标准三键输出契约。
- 遮蔽/占位守卫对齐：Protocol 方法标 `@abstractmethod`，两处 `except pass` 补 `silent-ok` 说明。

### 已知限制（Known Limitations）

- **应用内安装未做真机/真装验证**：Android 系统安装确认、Windows 静默覆盖安装、便携版目录替换、Linux 切换后启动均只由单测与静态守卫覆盖，未在真实设备执行；本版发布后需按验证方案补点验。
- 本轮只跑更新相关对点测试与文档/前端契约闸，未跑全量 pytest；Tests badge 沿用上次全量口径，不代表本版实测。
- 安装器与 Android 包仍未做代码签名之外的平台签名校验（Windows 未签名、APK 用固定 keystore），系统安全提示属预期。

### 回滚（Rollback）

- 安装版/便携版：重新运行上一版 `Setup.exe` 或解压上一版便携包覆盖即可，用户数据目录不受影响。
- Android：安装上一版 APK 会因 versionCode 更低被系统拒绝，需先卸载再装；卸载会清应用私有数据，必要时先导出备份。
- Linux：受管布局下把符号链接指回 `versions/<上一版>` 即可；非受管布局不受本版自动替换影响。

---

## v5.23.5 - 2026-11-13

### 修复

- **还原备份会抹掉并发写入**（2026-11-13 整体健康度审计 P1）：还原拆成 4 段独立事务，`_db_snapshot_guard` 的 `yield` 期间不持锁；任一步失败时整库回写快照，会把间隙里其它请求提交的合法写入（新存词卡、`PUT /api/wb/state`）一并抹掉。现在还原期间对所有 HTTP 请求置写屏障：新请求立即 503 + `Retry-After`（不排队），等在途请求排空后才开始；「检查屏障 + 登记在途」在同一把锁内原子完成，另加 owner 互斥保证同时只有一次还原，`finally` 无条件复位状态。
- **数据目录迁移静默重建空进度库**（审计 P1）：迁移闸只看 `delector.db`，新位置已有非空主库就提前放行，`progress.db` 被留在旧位置，`study_log` / `quiz_log` / `exam_trials` 在新位置重建为空。现在逐库判定，缺任一库即 fail-loud 并打印可复制的拷贝命令。
- **覆盖安装后可能跑旧前端资源**（审计 P1）：Service Worker 的 `networkFirst` catch 无条件 `caches.match`，会跨 cache 命中上一版本资源并当 200 交付。现在只从当前 `CACHE_NAME` 回落；导航请求仍回落应用外壳——实测 Android 首帧（≈0.5s）早于进程内服务就绪（≈1.4s），不回落会直接停在 `net::ERR_FAILED`。
- **写路径事务边界**（审计 P2）：wb 投影 `SELECT → INSERT`、FSRS 复习 `SELECT → 计算 → UPDATE` 补显式 `BEGIN IMMEDIATE`；跨 `progress.db` 写失败改显式 500，不再静默半写；11 处裸 `with get_db()` 改为确定性 `close()`。
- **导出失败不再假成功**：`exportAndReport` 外层补 try/catch，两个导出按钮的 click 链补 `.catch()`，失败一律走 `error` toast；写盘中途失败不再留下半截 JSON，500 的 detail 不再回传绝对路径。
- **Android 启动失败终态**：就绪预算耗尽后文案改为「…已停止连接。」并给出独立「重试」按钮——此前重试监听挂在 `setTextIsSelectable(true)` 的文本上，首次触摸被文本选择态吞掉，用户要点两下才生效。
- **首屏「句子解剖台」冷启动报「本地引擎暂不可用」**：页面约 2.9s 就绘制完成，而进程内 uvicorn 约 9.7s 才监听，窗口内 `/api/*` 全是网络层 `Failed to fetch`；该卡片此前失败只报错、不自动恢复。现在把「服务还没监听」与「服务回了错误」分开提示，并把待重试状态挂到宿主就绪钩子，服务就绪后自动补一次（不再要求手点重试）。
- **阅读页状态机**：占位标题不再被自身写回成永久「⏳ 载入中…」；503 退避定时器保存句柄并在切换文章 / `pagehide` 时撤销；消费后端 `processed_stale` 显示「分词正在升级」提示。
- **NLP 加载失败负缓存**：无下载加载失败后写 TTL 负缓存，TTL 内不再每个请求重跑三级回退。
- **运行时静默降级**：`.env` 不再覆盖显式注入的环境变量（`override=False`）；实例锁降级为无互斥句柄时打可见告警。

### 内部

- 新增机械闸：`requirements.lock.txt` 可解性（`pip install --dry-run`）、`master` 直推范围闸、发布侧验包硬截止与心跳、pytest 分片注册补齐、空扫描面退 2、CHANGELOG 格式规则 2。
- 判据从「字符串在场断言」改为行为探针：前端守卫 15 场景、模块图真链接整张图、wb 导出切片括号配平、Android 就绪策略；并补「删掉保护物必红」的变异自证。
- 新增 `tools/install_apk.py`：真机安装时自动点掉 MIUI 的 USB 安装确认页（否则 `adb install` 恒报 `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user`）。
- Android 增加 **debug-only** 故障注入开关（`--ez delector_fake_stuck[_once] true`），用于点验启动失败终态与重试接线；release 包由 R8 折叠，不含该路径。
- 依赖：`pydantic 2.14.2→2.14.3` 且 `pydantic-core 2.50.2→2.50.4`（2.14.3 要求 core 精确 2.50.4，lock 同步；Android 侧仍用 `pydantic<2.0.0`，不受影响）。
- 删除跨进程量级比较的基准断言（同机相邻两次可差 2 倍，曾随机打红 `master`）、清理死代码、活文档版本/数字口径收口。

### 已知限制（Known Limitations）

- **Android 点检口径（本版实测）**：arm64 真机（Redmi Note 8 / Android 11）做了 `v5.23.4 → v5.23.5` 覆盖安装验证——不白屏、首页完整渲染、`ttfd` 3.6s、零 `FATAL` / `ERR_FAILED`、`ready_notify` 链路正常。**阅读页未在真机点开**：Android 侧文本导入受 `_require_localhost` 限制（设计如此），空库设备上没有可读文章；该页由 pytest 与 node 探针覆盖，**不算真机已验证**。
- **Windows 冻结 exe（本版实测）**：打包产物能启动、渲染桌面版界面、`/api/health` 返回 `nlp: ready`、`POST /api/wb/backup/save` 真实落盘（77 字节，内容与请求一致）。**WebView2 中点击导出按钮的链路未驱动验证**；导出主路径已不经浏览器下载（走服务端落盘），只有 blob 兜底才涉及 WebView2 的下载处理器。
- **覆盖安装后第一次启动仍是旧页面**：新资产在**下次启动**解包，而首次打开时页面可能来自上一版 Service Worker 缓存，界面仍显示旧版本（本次实测为 `V5.23.4`），需点「立即刷新」或再启动一次；全新安装不受影响。
- **macOS / Linux 未验证**（与历史版本一致）。
- **首页 LIVE 演示卡冷启动时可能显示「本地引擎暂不可用」**：页面首帧（≈3.6s）早于 Python 服务就绪（≈12s），该卡自动请求必然失败。**v5.23.4 在同一设备上表现完全相同**（已对照确认），不是本版回归；待下一版定位。
- **本地未跑全量 pytest**（按 2026-11-13 起的约束只跑对点）：README 徽章的 `3040 passed / 3054 collected` 仍是 **v5.23.4 时点**的实测记录，本版未复跑，不得当作本版实测。

### 回滚（Rollback）

- 代码回滚：`git revert` 本版合并提交，或检出 `v5.23.4` tag 重新打包。
- 数据面：本版只改事务边界与迁移闸，**无 schema 变更、无 DDL**，回滚不需要数据库迁移。
- 覆盖安装回滚：Android 上 `versionCode` 递减（52305→52304）会被系统拒绝，需 `adb install -r -d`（允许降级）或先卸载；**卸载会清数据**，优先用前者。

---

## v5.23.4 - 2026-11-11

### 修复

- **桌面壳导出「假成功」**（PR #344）：桌面版点导出时磁盘上没有文件，界面却弹「已导出」。根因是 pywebview / WebView2 默认不放行下载（`ALLOW_DOWNLOADS` 为假时 `DownloadStarting` 被静默取消），前端 `download()` 后无条件报成功。改为 `POST /api/wb/backup/save` 由 Python 显式落盘并返回真实 path / bytes，前端只在拿到 path 时提示成功；Android 仍保持 501 回退系统下载。
- **`requirements.lock.txt` 装不上**（PR #352）：两个依赖冲突让锁文件不可解——`numpy==2.5.4` 要求 Python>=3.12 而项目 `.venv` 固定 3.11，`pydantic-core==2.50.4` 与 `pydantic==2.14.2` 精确要求的 `2.50.2` 冲突。已分别回退到 `2.4.6` 与 `2.50.2`。

### 内部

- **批量依赖升级**（PR #351）：fastapi 0.162.0→0.162.2、click 8.5.0→8.5.1、typer 0.27.3→0.28.0、typing-inspection 0.4.4→0.4.5；`actions/cache` v4→v6（8 处）。六个 dependabot PR 合成一笔，避免逐个把 lock 文件整文件重写。
- **依赖治理**：`.github/dependabot.yml` 对 numpy 暂缓 minor/major（解除条件=项目最低 Python 升到 3.12）。dependabot 对 `requirements*.txt` 的单包升级不做整体一致性求解，CI 又只装 `requirements.txt`（不读 lock），因此合并此类 PR 前必须真跑 `uv pip install --dry-run -r requirements.lock.txt`。
- **新增守卫**：`tools/wb_export_probe.mjs`（5 场景，钉「无 path 不报成功」）+ `tests/test_wb_export_save.py`（6 用例）。

### 已知限制（Known Limitations）

- **桌面导出只在 `desktop.py` 实跑验证**：冻结后的 exe、真实磁盘写失败路径、macOS / Linux 均未验证。
- **arm64 真机仍未点检**：v5.23.3 的两处修复（阅读页模板、退出重进补载）只在 x86_64 模拟器（`emulator` 渠道 debug 包）验证；本版 Android 侧无功能变化，但含 `static/` 改动 ⇒ 仍需覆盖安装才生效。
- **本地测试环境有既有噪声**：本机全量为 3040 passed，另有 2 failed + 3 errors 属环境问题——`test_frontend_layers` 的 GBK 控制台解码，以及 `test_player_tray_probe` / `test_probe_json_contract`（在未改动的 master 上同样失败）。CI 上全部通过。
- **重复卡存量未合并**：写入侧已幂等，未建 UNIQUE，历史重复仍在库中。

### 回滚（Rollback）

- **代码 / 产物**：可回退至 `v5.23.3` 发布包（`v5.23.1` 白屏、`v5.23.2` 阅读页不可用，均不宜作为回退目标）；`build-release.yml` 由 tag 触发。
- **Android**：`versionCode` 由 `52303` 升至 `52304`，不可回滚；只能卸载重装旧 APK（会清应用私有数据，须先备份）；`versionCode` 不得回拨。
- **数据位置 / 格式**：未搬移数据目录、未改变数据文件格式。
- **Schema**：零 DDL、零迁移，旧版可直接读同一 SQLite。
- **配置 / 发布通道**：无新增必需配置或密钥；git revert 可回退代码。桌面导出改由 Python 落盘后，回退版本会恢复「导出假成功」的旧行为。

---


## v5.23.3 及更早（表格化）

> **2026-11-13 精简**：`v5.23.5` 与 `v5.23.4` 保留完整发布说明；更早版本只留一行，里程碑取各版条目里作者自己写的加粗小标题（未做句子截断、未重写历史正文）。
> 完整原文（含各版「已知限制」「回滚」小节与全部论证）可 `git show <tag>:CHANGELOG.md` 取回。

| 版本 | 发布日期 | 里程碑 |
| :--- | :--- | :--- |
| **v5.23.3** | 2026-11-11 | 点开文章毫无反应：阅读页模板引用了已删除的变量 · Android 退出重进后停在「Webpage not available」 · arm64 真机仍未点检 · 模拟器包与正式包不同源 · 等 12 项 |
| **v5.23.2** | 2026-11-10 | v5.23.1 全平台白屏：前端模块图在解析期即崩溃 · 新增机械守卫 · v5.23.1 应视为不可用版本 · arm64 真机未覆盖 · 等 12 项 |
| **v5.23.1** | 2026-11-10 | 阅读页把「尚未就绪」显示成「加载错误」（问题形态由 Android 真机点验定位；本版修复未在真机复验） · 快速切换文章时的标题串台 · 零副作用就绪探针 · 快退边界只对预热生效 · 等 17 项 |
| **v5.23.0** | 2026-11-10 | Android 冷启动静态壳（PR #330 / #331） · 桌面页面提前加载（ADR-0033 B2，PR #333） · 存卡反馈语义（#334 / #335） · 伴学落卡事务边界（#332） · 等 21 项 |
| **v5.22.1** | 2026-11-09 | 文章详情响应体去重（-57%） · Android 启动系列（TTFD 口径与 splash 根因修复） · 词卡写入幂等（部分修复） · 制度闸（把约定变成机械检查） · 文档与跨平台说明 |
| **v5.22.0** | 2026-11-08 | 发布收口：v5.21.1 之后累积的用户可见修复 |
| **v5.21.1** | 2026-11-03 | 伴学 SSE 跨 chunk 分帧修复（PR #199） · Go RunLoop 与 submitPrompt 内部重构（行为不变） |
| **v5.21.0** | 2026-11-03 | 伴学 Agent 页面级能力分区、HITL 生词提议闭环与跨页历史恢复 · 卡盒测验 choice 模式缺释义空白选项修复 · PWA 安装图标补齐 · 桌宠眨眼眼球错位修复与 README 产品图刷新（PR #197） |
| **v5.20.2** | 2026-11-01 | 自然段排版重塑 + CEFR 视力透视胶囊 + 句法抽屉实时联动同步与 CI 极限加速 |
| **v5.20.1** | 2026-11-01 | Android 桌宠拖拽手势修复 + 句法默认显示清除 + CI Pytest Matrix 矩阵提速 |
| **v5.20.0** | 2026-11-01 | 伴学导学 Agent 运行时 + SQLite 业务持久化 + 洋葱中间件与安卓可调工作台（PR #179） |
| **v5.19.0** | 2026-10-22 | 桌面单实例锁 + 端口顺延 + 前端继续解耦（PR #172 · #164~#166） |
| **v5.18.0** | 2026-10-19 | 架构与前端单体彻底解耦 + 交互式智能体闭环 + 六道自动化机械闸（PR #131~#161） |
| **v5.17.0** | 2026-10-11 | 首个原生桌面壳 + 首次数据落点外置 + 发版门（PR #111~#129） |
| **v5.16.0** | 2026-10-06 | 修掉一个长期潜伏的性能缺陷 + 三处守卫加固（PR #108/#109/#110） |
| **v5.15.0** | 2026-10-05 | 登记项收口第二轮：三条新守卫 + 降级串味修复 + LAN posture 裁决（PR #103~#107） |
| **v5.14.0** | 2026-10-05 | 韧性 / 前端竞态 / KARTEI 去复习化（swarm 审计 5 子计划 + 清债轮，PR #93~#102） |
| **v5.13.0** | 2026-10-03 | 统一词库池（ADR-0016）+ P0 数据真相修复（PR #73/#74/#75/#88） |
| **v5.12.1** | 2026-09-26 | 已发版内容（供参考）：Docker 数据目录迁移闸（fail-loud） |

---

## 早期路线图（已归档）

> v1.0 ~ v4.7.0 / Phase 2b 的路线图与已完成清单（79 项）已移至 `WORKMEMORY/archive/changelog-legacy-roadmap.md`（正文逐字保留）。
