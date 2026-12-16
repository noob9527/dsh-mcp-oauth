# DSH MCP OAuth

[![npm latest](https://img.shields.io/npm/v/%40noob9527/dsh-mcp-oauth/latest?label=npm%20latest)](https://www.npmjs.com/package/@noob9527/dsh-mcp-oauth)
[![npm next](https://img.shields.io/npm/v/%40noob9527/dsh-mcp-oauth/next?label=npm%20next)](https://www.npmjs.com/package/@noob9527/dsh-mcp-oauth?activeTab=versions)
[![CI](https://github.com/noob9527/dsh-mcp-oauth/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/noob9527/dsh-mcp-oauth/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

为未经修改的官方 DeepSeek Harness 提供 OAuth MCP 工具、资源及技能接入。插件自行管理 MCP 连接，通过官方工具、凭据、授权及插件页面接口集成。

[English](README.md)

## 状态与兼容性

本项目是独立社区插件，并非 DeepSeek 官方产品。npm 0.1.0 仅支持本机回调；0.2.0-rc.2 新增远程个人实例回调和手动粘贴授权响应。

| 客户端 | 验证状态 |
| --- | --- |
| 官方 DSH 0.3.0-rc.2 Headless，本机 macOS | 已通过插件安装包、OAuth、真实模型调用、技能和资源读取验证 |
| 官方 DSH 0.2.2-rc.3 和 0.3.0-rc.2 Web，本机 macOS | 已验证 OAuth、真实模型工具调用、技能、原生资源读取及右侧预览 |
| 官方 DSH 0.2.1-alpha.3 / 0.2.2-rc.1 Web，本机 macOS | 当前候选包：已验证浏览器 CIMD 授权和真实聊天调用 |
| 官方 Desktop | 计划支持，尚待验收 |
| 其他 DSH 版本 | 未声明兼容 |
| 远程个人 DSH，0.2.0-rc.2 | HTTPS 代理 fixture 已验证，实际部署仍需验收 |
| 多人共享 DSH | 不支持 |

插件要求 DSH `>=0.2.1-alpha.3`。[兼容矩阵](docs/compatibility.md)覆盖选定的 0.2.x 版本，并从 npm 自动发现已发布的 0.3.x 版本。2026-12-16 的测试中，0.3.0-alpha.1、0.3.0-rc.1 和 0.3.0-rc.2 均通过自动化检查。最低版本限制无法保证未来版本的兼容性。

插件连接每个 MCP 服务时先尝试 `server/discover`。旧服务无法识别该方法时，插件会回退到 `initialize` 握手。现代连接会订阅服务端声明支持的工具列表变更；旧版连接可通过服务端的 SSE 流接收变更。每次收到通知，插件都会重新拉取完整工具目录，包括描述和输入 schema。

对于支持工具列表通知的服务，在「连接」列展开「工具更新详情」，可查看协商的协议版本、本次连接收到的工具列表通知次数，以及最近一次通知和成功同步的时间。

现代工具订阅中断或未获确认时，插件会保留已注册的工具和在途调用，在同一客户端上重试订阅。设置页会提示目录可能已过期。订阅恢复后，插件重新拉取完整目录。短时间内反复断流共用配置的重试次数，直到订阅持续达到最大重连间隔。重试耗尽后，可在服务设置中点击「重新连接」刷新目录。

## 读取 MCP 资源

当服务声明资源能力且当前配置加载了 DSH 原生 MCP 资源服务时，将服务 ID 作为 `server` 参数，即可调用 `list_mcp_resources`、`list_mcp_resource_templates` 和 `read_mcp_resource`。仅提供资源的服务即使工具数为零也能使用。OAuth 和 Bearer 连接均复用当前服务的凭据。

工具结果会向模型展示内嵌文本，以及资源链接的服务 ID、名称、URI 和服务端提供的描述、MIME 类型。链接不会自动下载。即使 URI 未列在资源列表中，也可以使用服务 ID 和 URI 调用 `read_mcp_resource` 读取。二进制数据仅保留在程序调用结果中。对于声明技能能力的服务，请通过下方技能流程读取技能文件。

在 Web 回复下方点击资源名称旁的**预览**，即可在原生右侧面板查看正文。同一轮中，同一服务的相同 URI 只显示一次。点击时，插件通过与原生资源工具共用的已认证连接读取最新内容。面板支持 Markdown、可无损格式化的 JSON 和纯文本，不支持二进制文件。

插件在新的工具结果中保留结构化链接信息，并在配置目录的 `mcp-oauth/skill-approvals.sqlite` 中记录链接摘要。预览时会核对会话、工具调用、服务 ID、服务地址和 URI。重启后仍可从历史会话打开预览。升级前的会话缺少这些信息，需要重新调用工具才能生成按钮。原生工具卡片和 Markdown 链接的点击行为保持不变。

## 使用远端技能

照常连接服务。如果服务端声明支持 Skills over MCP，且当前配置已加载 DSH 技能注册表，远端技能就会出现在 DSH 技能目录中。技能名包含服务标识及由技能 URI 派生的后缀。列目录时只获取元数据。

在服务卡片中展开 **技能**。默认可在技能行右侧批准或撤销该版本。勾选 **信任此 MCP 服务提供的技能** 后，会话可以直接加载该完整端点当前和将来的顶层技能及其更新。嵌套技能仍需单独批准。切回按版本批准时，之前单独批准的版本仍有效，已有文件读取句柄失效。两种选择都可跨重连和重启保留。清除授权或删除服务会撤销该端点的两类批准。

对于已连接且声明支持 Skills over MCP 的服务，点击「技能」列中的数量可管理加载方式和已单独批准的版本。连接时，点击「审阅」可查看技能 URI、版本、经校验的 SKILL.md、文件清单和文本附件，不会批准或激活技能。展开「技能」后，可在同一列表查看批准状态，按服务信任的技能只显示「审阅」。点击目录中的文件可预览内容；展开「文件信息」可查看 URI、大小和摘要。「保存副本」可将预览的文本下载到本机，用编辑器打开。列表右上角的「刷新」可重新读取目录。点击「撤销」会撤销该版本并使已有文件读取句柄失效。如果仍按服务批准，符合条件的技能依然可以加载。撤销无法移除已进入聊天记录的内容。

两种模式都会在返回内容前按照当前文件清单校验文件大小和 SHA-256 摘要，均不支持动态清单。两种批准方式下，`preview_shipment` 等普通工具均沿用宿主原有的工具权限。若会话中已加载的技能版本未经单独批准，调用已知的宿主代码执行工具或通过技能文件读取器跨服务读取时，插件会额外请求确认。如果安装了其他能执行本地代码的工具，请将其注册名加入插件配置的 `additionalExecutionTools`。

资源列表变更通知会刷新技能目录。仅正文或附属文件变更时，服务端重新加载目录后，客户端会在下次加载技能或读取附属文件时发现更新。

## 从 npm 安装

需要 Node 24.9+ 和满足 `>=0.2.1-alpha.3` 的未经修改官方 DSH。公开包名为 `@noob9527/dsh-mcp-oauth`。

`0.2.0-rc.10` 为通过 `next` 分发的候选版本；`latest` 用于安装稳定版。

安装已发布的预览版：

```sh
dsh plugin --profile web add @noob9527/dsh-mcp-oauth@next
```

无 scope 的 `dsh-mcp-oauth` 属于其他项目。从本地旧包迁移时，先移除旧插件条目，再安装新包，不要同时启用两者。使用相同 DSH profile 和 home，以保留本机服务配置和授权记录。

## 从源码安装

需要 Node **24.9+**、pnpm **12.5.1**，以及满足 **`>=0.2.1-alpha.3`** 的未经修改官方 DSH。克隆本仓库后，在仓库目录运行：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run typecheck
pnpm test
pnpm pack --pack-destination artifacts
dsh plugin --profile web add "$(pwd)/artifacts/noob9527-dsh-mcp-oauth-0.2.0-rc.10.tgz"
```

测试需要支持 `req -addext` 的 OpenSSL；自动化测试不需要模型 API Key 或业务 MCP 服务。DSH 提示需要重启时，重启后继续。如果使用自定义 `DSH_HOME`，安装插件和启动 DSH 时必须使用相同值。通过 npm 安装时，如无法解析包名，请检查 `npm config get registry`；公开 registry 为 `https://registry.npmjs.org/`。

Desktop 使用独立 profile，目前尚未完成其安装和 OAuth 验收。

## 登录

在「添加服务」中可填写此 MCP URL 的 Bearer token，留空则使用 OAuth 登录。编辑时直接显示当前令牌的明文，更改后保存即可更新令牌，清空后保存则切换到 OAuth。

进入“Plugins → Built-in plugin settings → OAuth MCP”（当前官方扩展位把设置入口放在这个分组中），添加服务、保存并点击“登录”，随后打开授权页面。本机模式下，浏览器必须运行在 DSH 所在的电脑上；远程个人实例模式下，管理员配置 HTTPS 回调代理后，可在自己的浏览器登录。回调页只确认已收到授权响应；最终授权状态和工具连接状态分别显示在 DSH 中。

## 配置

候选版本支持“本机”“远程个人实例”自动回调和“手动粘贴授权响应”三种回调方式。远程模式配置公网 HTTPS 回调 URL 和内部监听端口（默认 6274），监听地址固定为 `127.0.0.1`。代理必须与实例共享网络命名空间，每人拥有独立 Host、profile 和凭据存储。部署步骤、CIMD 模板及降级限制见[远程个人实例指南](docs/remote-personal-instances.zh.md)。

默认服务列表为空。文档中的 `https://mcp.example.com/mcp` 仅为占位地址。

- 自动模式优先使用已配置的预注册身份，其次使用服务端支持的 CIMD，最后尝试 DCR。
- 插件提供公共 CIMD 文档，声明 `127.0.0.1` 和 `localhost` 两种本机回调；用户仍可替换文档地址。
- 默认回调为 `http://127.0.0.1/oauth/callback`。本机模式未填写端口时，登录前由系统分配空闲端口，授权请求和 token 交换使用同一个实际地址；授权服务器须支持 RFC 8252 原生客户端 loopback 端口匹配。已有显式端口配置保持固定，冲突时仍报错；手动模式原样使用已登记的回调 URL，允许 HTTP 回环地址省略端口。远程 HTTPS 回调和手动响应仍精确匹配。
- 客户端密钥单独保存；编辑表单留空表示保留已有值。清除授权会删除包含密钥的本机授权记录。
- 超时与重连默认值：连接超时 30 秒、授权超时 5 分钟、工具总时限 10 分钟、提前 60 秒刷新、最多重连 5 次且间隔不超过 30 秒。

无法反代回调时，可选择“手动粘贴授权响应”。浏览器授权后，将完整回调 URL 粘贴到该服务的待登录表单；插件不启动监听器，仍校验 PKCE、一次性 state 和已登记回调地址。详见[手动授权指南](docs/manual-authorization.zh.md)。

## 凭据与失败处理

服务配置保存在当前 profile 的 `mcp-oauth/servers.json`。授权信息通过 DSH 凭据服务保存，按 profile 的真实目录和服务标识区分。默认存储为本地文件，不是系统钥匙串。修改服务地址、客户端身份、权限范围或回调配置后需要重新授权。

停用保留凭据；清除授权断开连接并删除本机凭据；删除服务同时删除配置和凭据。这些操作不代表已在授权服务器撤销 token。卸载包保留持久化数据，如需清理，请先清除授权并删除服务。首版不支持多个 DSH 进程同时使用同一 profile。

刷新 token 不主动中断已受理的长调用。HTTP 401 最多触发一次 SDK 认证后重发；断线或超时不会自动重放工具调用。出现“结果未知”时，先核查服务端执行情况，再决定是否重试。

候选版本支持本机及远程个人 Web 实例；Desktop 仍待验收。不支持多人共享 Host、旧版 SSE/stdio、MCP Tasks、通用资源浏览和提示词浏览。

## 升级与卸载

使用 `dsh plugin --profile web add @noob9527/dsh-mcp-oauth@<version>` 安装指定版本后重启 DSH。升级前先确认该版本声明的 DSH 兼容范围。

卸载命令为 `dsh plugin --profile web remove @noob9527/dsh-mcp-oauth`，完成后重启 DSH。若需同时清除本机服务配置和授权，请在卸载前通过插件设置页删除服务。以上操作始终使用相同 `DSH_HOME`。

## 开发与验收

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run typecheck
pnpm test
pnpm run build
pnpm pack
pnpm exec tsx tests/serve-fixture.ts
```

本地测试服务提供确定性搜索、延迟返回和调用计数。CIMD 测试启动独立 HTTPS 文档服务，授权服务器在同意授权前实际抓取并校验客户端身份和回调地址。OpenSSL 为每次测试生成临时证书，仅测试授权服务器显式信任，TLS 校验保持开启。运行 `pnpm exec tsx tests/serve-cimd.ts` 可进行浏览器验收；这不代表验证了公网托管或第三方授权服务器。官方客户端验收步骤和已完成项目见 [验收说明](docs/acceptance.md)。

## 贡献与发布

开发流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，敏感问题报告见 [SECURITY.md](SECURITY.md)，源码与包的发布步骤见[发布指南](docs/releasing.md)。GitHub CI 不需要模型凭据；CI 通过不代表完成 Desktop 或真实聊天验收。

认证恢复失败会注销受影响服务的工具并提示重新登录。响应丢失或超时会报告结果未知，不会自动重放 tools/call；重连仅重新初始化连接和发现工具。关闭连接会拒绝新调用并等待已受理工作结束。[故障验收矩阵](docs/acceptance.md#high--and-medium-priority-failure-acceptance)区分自动化测试与真实页面证据。

## 许可证

[MIT](LICENSE)。依赖保留各自的许可证。

### Host OAuth 诊断日志

OAuth 登录和刷新失败会向 Host 标准错误输出 JSON `mcp_oauth_failure` 记录。容器部署请查看 Host/容器日志，而非聊天记录。日志包含服务标识摘要、失败阶段，以及最多六层允许输出的错误分类、网络错误码和 HTTP 状态码。阶段包括 `callback_setup`、`resource_challenge`、`discovery_and_registration`、`authorization_callback`、`token_exchange`、`credential_persistence` 和 `refresh`；发现阶段包含 SDK 管理的客户端注册。未知错误保留为 `UnknownError`，未识别原因不表示成功。代理隧道拒绝状态从已识别的错误文本中提取，原始文本不会保留。

日志不包含原始消息、堆栈、URL、服务显示名称、请求或响应正文、请求头、授权码、state 或凭据，也不进入 Client 状态和会话事件。UI 错误码保持不变。服务标识摘要用于关联错误，不是访问凭据。

新增服务时，服务标识默认为空，占位文字展示根据显示名称生成的标识。保存时使用手动填写的标识，留空则使用自动生成值；清空手动填写的标识可恢复自动生成。非 ASCII 字母使用 Unicode 码点片段。标识重复时拒绝保存，请修改服务标识。已有服务保留原标识，编辑时不可修改，重命名也不会改变标识。

新增服务在 **OAuth settings → Client metadata document URL** 中预填[公开客户端元数据文档](https://noob9527.github.io/dsh-mcp-oauth/oauth/client-metadata.json)，允许修改或清空。已有服务保留原值，包括空值。该文档支持两种本机主机名、`/oauth/callback` 路径和动态端口；其他路径或远程回调需要使用匹配的文档。

Scopes（权限范围）位于 OAuth 设置，默认留空以自动发现；多个权限用空格分隔。已有配置的权限范围保持不变。

编辑表单顶部显示服务名称和只读服务标识。OAuth 设置包含注册方式、凭据、回调及权限范围。「OAuth 设置」和「超时与重连」均默认折叠。保存失败时，表单展开包含错误的分组并聚焦第一个无效字段；每项修正提示会在对应值有效后消失。

每个配置项旁都有说明按钮，支持悬停、键盘聚焦或点击查看中英文用途提示；点击外部或按 Escape 可关闭。

OAuth 设置中的字段按注册模式显示：自动模式显示客户端 ID、客户端密钥和元数据文档 URL；CIMD 仅显示文档 URL；预注册显示客户端 ID 和密钥；DCR 隐藏这三项。切换模式时保留草稿值；保存 DCR 或预注册配置时清空不适用的元数据文档 URL，隐藏的客户端身份值保持不变。本机回调或当前注册身份使用默认托管文档时隐藏回调 URL，保留已保存的值。默认文档仅支持本机回调；远程或手动回调需要相匹配的客户端元数据和回调配置。
