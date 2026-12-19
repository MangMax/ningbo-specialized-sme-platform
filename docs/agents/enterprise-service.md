# 企业服务历史与走访流转

## 安装与只读拉取

新装随 bootstrap 初始化。已安装走访历史的 PostgreSQL 19 库备份后，以迁移角色运行 `psql -X -v ON_ERROR_STOP=1 -f upgrade/pg/2026-12-enterprise-service/apply.sql`，再执行[发布前检查](postgresql-deployment.md)。新表归属 business。旧系统不执行迁移。

旧源沿用受控 MySQL 连接。按启用的任务授予只读账号对应表的 SELECT。管理员在后台任务中发起，失败可在原任务重试。每项任务在一个快照中读取，成功后整体提交，不因来源缺行删除历史。

| 任务 | 旧源表 | 核对方式 |
| --- | --- | --- |
| 走访与流转同步 | enterprise_visit、visit_transfer | 旧单仅可查阅，缺失或冲突的走访不可作为关联依据 |
| 企业诉求同步 | enterprise_demand、demand_type_dict | 按原单号区分同企同日的诉求 |
| 专题培训同步 | enterprise_special_task、enterprise_special_training | 按任务号关联明细，完成状态 0 为未完成、1 为已完成 |
| 服务团反馈同步 | service_team_task、service_team_record | 同一任务下按原记录号保留各轮，企业或任务不符时待核 |

在企业基础库选择企业，打开「企业服务历史」。用同一来源重拉后按原单号和状态核对。源读取失败时仍可查阅上次成功结果。

## 开通和撤销试点

遵循[职责决定](../adr/2026-12-12-visit-transfer-pilot.md)。业务负责人核准本人账号、岗位、区县，运维用登录账号 ID 和区县字典代码逐人配置。管理员资格、API 密钥和旧系统账号不会自动得到办理权。

设置服务进程的 `VISIT_TRANSFER_GRANTS_FILE` 为受控 JSON 文件绝对路径。Compose 可在仓外覆盖文件中给 app 只读挂载专用目录，通过 ROSTER_ENV_FILE 设置容器内文件路径。仅运维可写，禁止置于上传目录、公开路径或仓库内。以下为停写状态的合成示例。

```json
{
  "writable": false,
  "handedOver": [],
  "grants": [
    { "adminId": "example-sender", "districtCode": "330203", "role": "sender" },
    { "adminId": "example-receiver", "districtCode": "330203", "role": "receiver" }
  ]
}
```

- 每个岗位和区县各一项。sender 是走访人员，receiver 是中小企业处经办人。仅能选择同区县在用的其他指定经办人。删除某一项即可撤销对应范围的权限。各实例应使用同一份配置，在同一目录内原子替换文件。
- 未设置路径时无人获权。文件损坏或不可读时拒绝试点访问，旧单仍可查。核对各实例的授权后才可将 writable 设为 true。部署只读时仍禁止提交。
- 发起人在「企业服务历史」核对正常、有日期的走访并发起。双方在「我的走访流转」或 `/visit-transfers` 查阅本人参与的单据、版本记录和结果。按人独立登录，验证直接办结、退回后补正及越区拒绝。
- 异常时先在所有实例设 writable 为 false，核对停写后清点未结单并逐单确认移交。将已移交的本系统流转单 UUID 永久保留在 handedOver 数组中，恢复其他业务写入前核实这些单据仍为只读。不可把旧系统原单号写入该数组。旧系统办理结果由原系统负责。
