---
name: lead-list-ingestion
description: '用于本应用的名单分流、线索名单版本登记、名单行导入、向企业基础库手动单向补充与异步 CSV 导出。'
---

# 名单分流与线索名单入库

适用于接收外部或内部清单文件后的业务分流、线索名单登记与行导入、向平台企业基础库（共享内核）手动单向补充，以及线索版本 CSV 导出。

## 一、名单分流规则

| 文件特征 | 归属模块 | 使用技能 |
| --- | --- | --- |
| 经信局/工信部正式公布名单（认定、复核、取消）及工信部平台导出快照 | `sme-roster`（优质中小企业） | [roster-ingestion-pipeline](../roster-ingestion-pipeline/SKILL.md) |
| 纯企业清单（调研走访、外部推送、专项排查等不对应称号公布/平台快照的名单） | `lead-lists`（线索名单） | 本技能 |
| 平台需要经营其业务状态、需以企业为轴心建立业务子表的名单 | 对应业务模块 | 对应模块流程（名单毕业后按该模块的既有版本继续经营） |

**名单毕业的唯一条件**：平台需要经营该业务的状态、需要以企业为轴心建立业务子表（如称号之于 `sme-roster` 的 record/record_event）。数据形态——有无独立业务字段、是否逐年累积——不是分流依据。替换型与累积型名单同等进入线索池，录入侧不区分版本关系语义：每期替换下发（如半年一发的人工智能企业名单）与逐年累积下发的名单在登记时同样只按来源、名单类型、版本获取日期、所属系列确立版本，既不表达“本期替换上期”，也不表达“本期并入历年累积”。

**考虑过并拒绝：名单行物理分表**。名单行物理上集中于 `lead_list_row` 单表是现阶段的有意选择，不采用按名单类型或系列物理分表：量级小，单表读写无压力；同一期可追加原件，每件原始行一经接收即固定，行从不跨表流转；系列、名单类型与版本的逻辑隔离链条完备，业务互不串扰；原始证据由文件库承担，行数据本身不承担出处职责。后续若某类名单毕业为独立业务模块，业务状态落在该模块自己的业务子表中，线索行作为原始线索继续留存，无需物理搬迁。

## 二、线索版本登记与行导入

写入前查看运行中应用的 `/_openapi.json` 核对当前字段与写鉴权。自动化写入使用归属管理员签发的 `rest_automation` API Key；只读模式（`NUXT_DB_READONLY=1`）下停止写入。

1. **上传原件**：通过平台通用文件上传（tus `/api/uploads`）将原件登记入文件库，取得稳定的 `fileId`。线索版本通过 `fileId` 贡献文件引用数，防止原件被误隔离。
2. **核对字典**：通过 `GET /api/lead-lists/versions` 或 `GET /api/core/dictionaries/{kind}` 读取合法的来源渠道（`channel`）与名单类型（`listType`）；如需新增字典项，先通过 `POST /api/core/dictionaries/{kind}` 维护。
3. **提交版本与原始行**：调用 `POST /api/lead-lists/versions`，必填字段：
   - `series`：所属系列（非空，≤120 字符）
   - `channel`：来源渠道代码
   - `listType`：名单类型代码
   - `acquiredOn`：获取日期（ISO `YYYY-MM-DD`）
   - `sources`：首批 1–50 份原件，每项含 `fileId`、可选 `sourceLabel` 与 `acquiredOn`、原件内的 `rows`。建版时未填的原件日期取版本获取日期。每件 1–2000 行、整批最多 5000 行。每行含原件内唯一的 `rowNumber`、`name`，可选 `uscc`、`district`、`note`。
4. **后续追加**：同一期调用 `POST /api/lead-lists/versions/{id}/sources`，提交 `{ sources: [...] }`，逐件填写实际收到日期。相同原件和内容可重试，异内容冲突会整批回滚。更正文件作为新原件追加，在标签中注明更正。建版身份冲突时进入已有版本。
5. **读回核验**：目录返回每期的原件数、行数和关联数。详情 `GET /api/lead-lists/versions/{id}` 返回各原件统计和分页行，可传 `sourceId`、`linked=all|linked|unlinked`、`page`、`pageSize`。稳定顺序为原件 ID、原件内行号，按返回的 total 读全各页。通过 `GET /api/lead-lists/versions/{id}/sources/{sourceId}/download` 独立下载核对。

## 三、手动单向补充至企业基础库

企业主体身份与通用档案由 `core` 共享内核持有；数据**仅从业务模块单向流向企业基础库**，须经人工或代理核对后显式触发：

1. **身份核对**：调用 `GET /api/core/enterprises` 按归一化统一社会信用代码（优先）或归一化企业名称（缺统代时精确匹配）查询候选主体；存在多候选时交人工确认，不按名称相似自动合并。
2. **提交补充**：调用 `POST /api/lead-lists/versions/{id}/supplement`，逐行提交核对后的企业映射与显式指定的资料字段：
   - 已有企业提供目标 `enterpriseId` 与预期版本；新建企业提供现用名称；未显式指定的字段保留基础库现值。
   - 行政区划（区县/乡镇）与行业（2017 版四位码）须使用 `core` 字典代码；**注册地址（`registered`）与经营场所（`operating`）严格区分**，不把注册地址默认填成经营场所。
   - 平台在同一事务内写入企业资料与来源关联（`enterprise_source` / `enterprise_source_link`），按实际补充行的原件分组登记出处，并回填 `lead_list_row.enterprise_id`。回执逐行给出 `rowId`、`enterpriseId`、`versionSourceId` 与 `enterpriseSourceId`。批内重复新建或竞争修订时按错误指明的原件和行号重新核对。
3. **直接新增与移出语义**：不经线索版本直接新增企业时调用 `POST /api/core/enterprises`（自动登记 `direct` 来源）；从基础库移出或恢复通过 `PATCH /api/core/enterprises/{id}/membership` 执行，历史出处记录保留可查。

## 四、异步 Excel 导出（.xlsx）

1. 调用 `POST /api/lead-lists/exports`，传入 `{ versionId, clientRequestId }`（UUID，重试同一操作沿用同一 `clientRequestId` 去重）。
2. 通过任务中心（`GET /api/task-center/{jobId}`）确认任务进入 `done` 终态后，调用 `GET /api/lead-lists/exports/{jobId}/download` 下载整版 Excel 工作簿（`.xlsx`）。各行附对应原件的文件名、标签及实收日期，统一社会信用代码等标识列按纯文本格式输出。

## 约束

- 原文件、业务数据库、凭据与导出产物一律保存在 Git 外。
- 排查运行故障时，按 `GET /api/logs` 过滤 `module=lead-lists` 或 `module=core` 与 `requestId` / `taskId`。
