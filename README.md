# 巡检随手记

巡检员在厂区离线记录设备检查、隐患拍照和读数抄表，回到办公区后核对本机留存的巡检日志。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 巡检区域 | `area` | 巡检区域 | 区域编号、区域名称、所属厂区 |
| 巡检路线 | `route` | 巡检路线 | 路线名称、起始点位、终点点位 |
| 设备清册 | `equipment` | 设备 | 设备编号、设备名称、型号规格 |
| 签到记录 | `checkin` | 签到记录 | 签到时间、签到位点、巡检人员 |
| 读数抄表 | `reading` | 读数记录 | 抄表时间、仪表编号、当前读数 |
| 缺陷登记 | `defect` | 缺陷记录 | 发现时间、缺陷部位、严重等级 |
| 现场拍照 | `photo` | 照片索引 | 拍摄时间、拍摄对象、所在区域 |
| 温度记录 | `temp` | 温度记录 | 测量时间、测点位置、温度数值 |
| 振动检测 | `vibration` | 振动检测 | 检测时间、测点编号、振动值 |
| 润滑记录 | `lubrication` | 润滑记录 | 润滑时间、润滑点号、油脂型号 |
| 清洁记录 | `clean` | 清洁记录 | 清洁时间、清洁对象、清洁方式 |
| 备件核对 | `spare` | 备件核对 | 核对时间、备件编号、账面数量 |
| 工具借还 | `tool` | 工具借还 | 工具编号、借出时间、借出人员 |
| 随手笔记 | `note` | 随手笔记 | 记录时间、记录地点、简要描述 |
| 离线草稿 | `draft` | 离线草稿 | 草稿标题、创建时间、关联区域 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、复核意见 |
| 巡检日报 | `report` | 巡检日报 | 日报日期、巡检区域、异常项数 |
| 班次交接 | `handover` | 班次交接 | 交出人员、接班人员、未完成项 |
| 告警推送 | `alert` | 告警推送 | 告警级别、告警内容、涉及设备 |
| 巡检汇总 | `bundle` | 巡检汇总 | 汇总日期、覆盖区域、完成率 |

## 凭据交换（工具柜离线归还）

工具柜旁没有网络时，借用人与库管各自的离线签字无法在原有的通用记录里合成可核销的归还凭据。
新增独立的「凭据交换」功能，入口在左侧导航 **凭据交换**（路由 `/credential`），
每张工具票的交接详情页为 `/credential/ticket/:ticketId`（两部手机可按同一票号重新打开，
查看另一半半签是否已经兑现）。

- 纯领域引擎：`frontend/src/domain/credential.ts`（无 DOM / Vue 依赖，可直接单测）；
  T7 题述剧本在 `frontend/src/domain/credential-scenario.ts`；
  本机台账持久化在 `frontend/src/data/credential-store.ts`（localStorage 键
  `patrol-notes:credential-ledger:v1`）；页面为 `src/views/CredentialExchangeView.vue`
  与 `src/views/CredentialDetailView.vue`，状态动作集中在
  `src/composables/useCredentialLedger.ts`。
- 交换物是标准 JSON 归还文件（`format: tool-cabinet-return-credential`）：
  库管导出「柜侧点验凭证」（role=`keeper` 的半签，可交给下一班下载），
  借用人把手中签字打包（role=`borrower` 的半签）在柜侧离线导入；
  页面支持多选文件导入、粘贴 JSON 导入、下载文件与台账备份。
- 核销规则：两份半签必须 `toolCode`（同一把工具）与 `ticketId/loanId`（同一次借出）
  同时匹配且均为 `valid`；任一签字 `revoked`（撤销 / 撤回）都不计入有效签字。
  只有一方签字时催还待办保持「已收部分」并保留已收角色，绝不显示「已交清」；
  另一轮借用的半签不能补齐本轮。
- 幂等与续办：半签按编号 / 内容指纹去重，重复导入库管签字只认首次回执，
  每张工具票至多一条核销记录，库存只加一次；多文件接收以批次暂存原文，
  中断后可「继续未完成接收」，失败文件续办重试。
- 发放闸门：把工具发给下一班前，`preIssueCheck` 核清锚定工具票的原次交回是否成立
  （仅有一方 / 撤销签字迟到时阻断，库管可强制发放并留痕）；
  已发出的借单可通过交接详情页 / `getLoanTrace` 追溯双方各自的有效签字与撤销旧签轨迹。
- 工作台内置「T7 柜侧交割演练」，按题述顺序提供 7 个可点击步骤
  （载入场景 → 库管先导入 → 已撤销借用人半签迟到 → 发放阻断 → 补传新签核销
  （T7 库存 0→1、催还已交清）→ 重复导入不重复加库存 → 核验通过发放下一班 L2），
  每一步都走真实的文件导入 / 核验引擎路径。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `patrol-notes:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
