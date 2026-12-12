-- business schema 目录注释：表与字段的中文说明。
-- 仅元数据，不改变列、约束、索引或数据；COMMENT ON 可重复执行。
-- 新建库由 bootstrap.sql 引用，已有库由 upgrade/pg/2026-11-catalog-comments/apply.sql 引用。

COMMENT ON TABLE business.service_credential IS '平台密钥配置：按模块命名空间保存服务端使用的密钥。';
COMMENT ON COLUMN business.service_credential.key IS '密钥键，格式为 <模块 id>.<key>，只写入模块清单登记过的键。';
COMMENT ON COLUMN business.service_credential.value IS '密钥值；仅服务端读取，不向前端或日志返回。';
COMMENT ON COLUMN business.service_credential.updated_at IS '最后更新时间。';

COMMENT ON TABLE business.enterprise IS '企业基础库：共享的企业主体身份与现用资料。';
COMMENT ON COLUMN business.enterprise.id IS '企业稳定 ID，名录、线索等模块以它引用主体。';
COMMENT ON COLUMN business.enterprise.uscc_norm IS '归一化统一社会信用代码；可空，非空时唯一。';
COMMENT ON COLUMN business.enterprise.name IS '企业现用名称。';
COMMENT ON COLUMN business.enterprise.name_norm IS '归一化企业名称，用于缺统代时的精确匹配。';
COMMENT ON COLUMN business.enterprise.district IS '区县显示名，保留来源原值。';
COMMENT ON COLUMN business.enterprise.city IS '城市显示名，保留来源原值。';
COMMENT ON COLUMN business.enterprise.reg_status IS '工商登记状态原值，不做统一状态推断。';
COMMENT ON COLUMN business.enterprise.quality_flags IS '资料质量标记 JSON 数组，如 uscc_missing。';

COMMENT ON TABLE business.enterprise_merge IS '企业合并记录：旧主体 ID 指向保留主体 ID。';
COMMENT ON COLUMN business.enterprise_merge.from_enterprise_id IS '被合并企业的 ID（旧主体）。';
COMMENT ON COLUMN business.enterprise_merge.into_enterprise_id IS '合并后保留企业的 ID。';
COMMENT ON COLUMN business.enterprise_merge.basis IS '合并依据。';
COMMENT ON COLUMN business.enterprise_merge.recorded_at IS '合并记录时间。';

COMMENT ON TABLE business.enterprise_region IS '行政区划字典，供区县与乡镇代码引用。';
COMMENT ON COLUMN business.enterprise_region.code IS '行政区划代码。';
COMMENT ON COLUMN business.enterprise_region.name IS '行政区划名称。';
COMMENT ON COLUMN business.enterprise_region.parent_code IS '上级行政区划代码。';
COMMENT ON COLUMN business.enterprise_region.level IS '层级：1 至 3。';

COMMENT ON TABLE business.enterprise_industry IS '行业字典，保存 2017 版行业代码。';
COMMENT ON COLUMN business.enterprise_industry.code IS '行业代码（2017 版四位代码）。';
COMMENT ON COLUMN business.enterprise_industry.input_id IS '导入时的原始行业标识，用于追溯字典来源。';
COMMENT ON COLUMN business.enterprise_industry.name IS '行业名称。';
COMMENT ON COLUMN business.enterprise_industry.parent_code IS '上级行业代码。';
COMMENT ON COLUMN business.enterprise_industry.level IS '层级：0 至 3。';
COMMENT ON COLUMN business.enterprise_industry.description IS '行业说明，可为空。';

COMMENT ON TABLE business.enterprise_directory IS '企业基础库在库状态：区划、行业归属与移出说明。';
COMMENT ON COLUMN business.enterprise_directory.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.enterprise_directory.district_code IS '区县代码，引用 enterprise_region。';
COMMENT ON COLUMN business.enterprise_directory.township_code IS '乡镇或街道代码，引用 enterprise_region。';
COMMENT ON COLUMN business.enterprise_directory.industry_code IS '行业代码，引用 enterprise_industry。';
COMMENT ON COLUMN business.enterprise_directory.removed_reason IS '移出基础库的原因；为空表示仍在库。';
COMMENT ON COLUMN business.enterprise_directory.revision IS '在库状态修订号。';

COMMENT ON TABLE business.enterprise_address IS '企业地址：登记住所与经营场所。';
COMMENT ON COLUMN business.enterprise_address.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.enterprise_address.kind IS '地址类型：registered 登记住所，operating 经营场所。';
COMMENT ON COLUMN business.enterprise_address.address IS '地址文本。';

COMMENT ON TABLE business.stored_file IS '文件内核：文件通用信息与生命周期，不含业务分类。';
COMMENT ON COLUMN business.stored_file.id IS '文件稳定 ID，其他模块以它引用文件。';
COMMENT ON COLUMN business.stored_file.rel_path IS '文件库内的相对路径，唯一。';
COMMENT ON COLUMN business.stored_file.display_name IS '显示名；为空时展示原始文件名。';
COMMENT ON COLUMN business.stored_file.filename IS '原始文件名。';
COMMENT ON COLUMN business.stored_file.ext IS '文件扩展名（不含点）。';
COMMENT ON COLUMN business.stored_file.bytes IS '文件字节数。';
COMMENT ON COLUMN business.stored_file.sha256 IS '文件内容的 SHA-256。';
COMMENT ON COLUMN business.stored_file.created_at IS '文件入库时间。';
COMMENT ON COLUMN business.stored_file.removed_at IS '移出文件库的时间；为空表示在库。';

COMMENT ON TABLE business.enterprise_source_channel IS '来源渠道字典，如直接添加、经信局、工信部。';
COMMENT ON COLUMN business.enterprise_source_channel.code IS '渠道代码。';
COMMENT ON COLUMN business.enterprise_source_channel.name IS '渠道显示名。';

COMMENT ON TABLE business.enterprise_source_list_type IS '名单类型字典，如公布名单、线索名单。';
COMMENT ON COLUMN business.enterprise_source_list_type.code IS '名单类型代码。';
COMMENT ON COLUMN business.enterprise_source_list_type.name IS '名单类型显示名。';

COMMENT ON TABLE business.enterprise_source IS '企业来源登记：一次名单或业务台账的出处。';
COMMENT ON COLUMN business.enterprise_source.id IS '来源 ID，企业与来源通过 ID 关联。';
COMMENT ON COLUMN business.enterprise_source.module IS '归属业务模块 id，如 sme-roster、lead。';
COMMENT ON COLUMN business.enterprise_source.business_table IS '对应业务表标识，指明来源版本落在哪张表。';
COMMENT ON COLUMN business.enterprise_source.version_key IS '业务来源版本键，与模块和业务表共同唯一。';
COMMENT ON COLUMN business.enterprise_source.channel_code IS '来源渠道代码，引用 enterprise_source_channel。';
COMMENT ON COLUMN business.enterprise_source.list_type_code IS '名单类型代码，引用 enterprise_source_list_type。';
COMMENT ON COLUMN business.enterprise_source.acquired_on IS '来源获取日期，保留原值。';
COMMENT ON COLUMN business.enterprise_source.series IS '所属系列，用于归组同一批名单。';
COMMENT ON COLUMN business.enterprise_source.file_id IS '原文件 ID；无原件时为空。';
COMMENT ON COLUMN business.enterprise_source.sha256 IS '来源内容哈希，用于校验原件与来源记录。';

COMMENT ON TABLE business.enterprise_source_link IS '企业与来源的关联。';
COMMENT ON COLUMN business.enterprise_source_link.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.enterprise_source_link.source_id IS '来源 ID。';

COMMENT ON TABLE business.enterprise_kernel_completion IS '共享企业内核的导入完成标记与字典内容哈希。';
COMMENT ON COLUMN business.enterprise_kernel_completion.id IS '固定为 1 的单行标记。';
COMMENT ON COLUMN business.enterprise_kernel_completion.version IS '内核完成版本。';
COMMENT ON COLUMN business.enterprise_kernel_completion.region_sha256 IS '行政区划字典导入内容的 SHA-256。';
COMMENT ON COLUMN business.enterprise_kernel_completion.industry_sha256 IS '行业字典导入内容的 SHA-256。';

COMMENT ON TABLE business.enterprise_alias IS '企业别名与曾用名断言，保留来源与确认状态。';
COMMENT ON COLUMN business.enterprise_alias.id IS '别名记录 ID。';
COMMENT ON COLUMN business.enterprise_alias.enterprise_id IS '所属企业 ID。';
COMMENT ON COLUMN business.enterprise_alias.name IS '别名或曾用名的原文。';
COMMENT ON COLUMN business.enterprise_alias.name_norm IS '归一化别名，用于匹配。';
COMMENT ON COLUMN business.enterprise_alias.source_kind IS '来源类型：platform_business、platform_apply、announcement 或 manual。';
COMMENT ON COLUMN business.enterprise_alias.source_ref_id IS '来源记录 ID；直接添加为 0。';
COMMENT ON COLUMN business.enterprise_alias.valid_from IS '别名有效起始，可为空。';
COMMENT ON COLUMN business.enterprise_alias.valid_to IS '别名有效结束，可为空。';
COMMENT ON COLUMN business.enterprise_alias.verification_status IS '确认状态：pending、confirmed 或 withdrawn。';
COMMENT ON COLUMN business.enterprise_alias.note IS '备注。';
COMMENT ON COLUMN business.enterprise_alias.created_at IS '创建时间。';
COMMENT ON COLUMN business.enterprise_alias.version IS '修订号。';
COMMENT ON COLUMN business.enterprise_alias.original_name IS '更正前的名称原文。';
COMMENT ON COLUMN business.enterprise_alias.original_source_kind IS '更正前的来源类型。';
COMMENT ON COLUMN business.enterprise_alias.original_source_ref_id IS '更正前的来源记录 ID。';

COMMENT ON TABLE business.enterprise_former_name IS '曾用名的专用信息：统代与改名年份。';
COMMENT ON COLUMN business.enterprise_former_name.alias_id IS '所属别名记录 ID。';
COMMENT ON COLUMN business.enterprise_former_name.uscc IS '曾用名对应的统一社会信用代码。';
COMMENT ON COLUMN business.enterprise_former_name.renamed_year IS '改名年份；未知为空，不猜测。';

COMMENT ON TABLE business.enterprise_alias_audit IS '企业别名操作审计，保留变更前后值。';
COMMENT ON COLUMN business.enterprise_alias_audit.id IS '审计记录 ID。';
COMMENT ON COLUMN business.enterprise_alias_audit.alias_id IS '被操作的别名记录 ID。';
COMMENT ON COLUMN business.enterprise_alias_audit.enterprise_id IS '所属企业 ID。';
COMMENT ON COLUMN business.enterprise_alias_audit.action IS '操作类型。';
COMMENT ON COLUMN business.enterprise_alias_audit.actor IS '操作人。';
COMMENT ON COLUMN business.enterprise_alias_audit.basis IS '操作依据。';
COMMENT ON COLUMN business.enterprise_alias_audit.idempotency_key IS '幂等键，与别名 ID 共同唯一。';
COMMENT ON COLUMN business.enterprise_alias_audit.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.enterprise_alias_audit.before IS '变更前内容 JSON。';
COMMENT ON COLUMN business.enterprise_alias_audit.after IS '变更后内容 JSON。';
COMMENT ON COLUMN business.enterprise_alias_audit.created_at IS '记录时间。';

COMMENT ON TABLE business.enterprise_profile_audit IS '企业资料变更审计。';
COMMENT ON COLUMN business.enterprise_profile_audit.id IS '审计记录 ID。';
COMMENT ON COLUMN business.enterprise_profile_audit.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.enterprise_profile_audit.idempotency_key IS '幂等键，唯一。';
COMMENT ON COLUMN business.enterprise_profile_audit.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.enterprise_profile_audit.before_version IS '变更前资料版本。';
COMMENT ON COLUMN business.enterprise_profile_audit.after_version IS '变更后资料版本。';
COMMENT ON COLUMN business.enterprise_profile_audit.before IS '变更前资料 JSON。';
COMMENT ON COLUMN business.enterprise_profile_audit.after IS '变更后资料 JSON。';
COMMENT ON COLUMN business.enterprise_profile_audit.actor IS '操作人。';
COMMENT ON COLUMN business.enterprise_profile_audit.basis IS '操作依据。';
COMMENT ON COLUMN business.enterprise_profile_audit.retained_alias_id IS '本次保留的别名记录 ID。';
COMMENT ON COLUMN business.enterprise_profile_audit.alias_created IS '本次是否新增别名：1 是，0 否。';
COMMENT ON COLUMN business.enterprise_profile_audit.created_at IS '记录时间。';

COMMENT ON TABLE business.stored_file_audit IS '文件显示名变更历史。';
COMMENT ON COLUMN business.stored_file_audit.id IS '审计记录 ID。';
COMMENT ON COLUMN business.stored_file_audit.stored_file_id IS '文件 ID。';
COMMENT ON COLUMN business.stored_file_audit.old_display_name IS '变更前显示名。';
COMMENT ON COLUMN business.stored_file_audit.new_display_name IS '变更后显示名。';
COMMENT ON COLUMN business.stored_file_audit.created_at IS '变更时间。';

COMMENT ON TABLE business.file_maintenance_audit IS '文件维护审计：更新、移出与恢复的修订历史。';
COMMENT ON COLUMN business.file_maintenance_audit.id IS '审计记录 ID。';
COMMENT ON COLUMN business.file_maintenance_audit.file_id IS '文件 ID。';
COMMENT ON COLUMN business.file_maintenance_audit.revision IS '该文件的维护修订号，与文件 ID 共同唯一。';
COMMENT ON COLUMN business.file_maintenance_audit.action IS '维护动作：update、remove 或 restore。';
COMMENT ON COLUMN business.file_maintenance_audit.idempotency_key IS '幂等键，唯一。';
COMMENT ON COLUMN business.file_maintenance_audit.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.file_maintenance_audit.mode IS '入口模式：legacy 或 versioned。';
COMMENT ON COLUMN business.file_maintenance_audit.actor IS '操作人；历史入口可为空。';
COMMENT ON COLUMN business.file_maintenance_audit.basis IS '操作依据。';
COMMENT ON COLUMN business.file_maintenance_audit.before_json IS '维护前状态 JSON。';
COMMENT ON COLUMN business.file_maintenance_audit.after_json IS '维护后状态 JSON。';
COMMENT ON COLUMN business.file_maintenance_audit.created_at IS '记录时间。';

COMMENT ON TABLE business.file_physical_intent IS '文件物理删除或恢复的意图、幂等回执与状态。';
COMMENT ON COLUMN business.file_physical_intent.id IS '意图 ID。';
COMMENT ON COLUMN business.file_physical_intent.file_id IS '文件 ID。';
COMMENT ON COLUMN business.file_physical_intent.rel_path IS '目标文件在文件库中的相对路径。';
COMMENT ON COLUMN business.file_physical_intent.sha256 IS '目标文件内容 SHA-256。';
COMMENT ON COLUMN business.file_physical_intent.bytes IS '目标文件字节数。';
COMMENT ON COLUMN business.file_physical_intent.state IS '物理状态：pending、quarantined、recovering 或 recovered。';
COMMENT ON COLUMN business.file_physical_intent.delete_key IS '删除请求幂等键，唯一。';
COMMENT ON COLUMN business.file_physical_intent.delete_hash IS '删除请求哈希。';
COMMENT ON COLUMN business.file_physical_intent.delete_receipt IS '删除执行回执。';
COMMENT ON COLUMN business.file_physical_intent.recover_key IS '恢复请求幂等键，唯一。';
COMMENT ON COLUMN business.file_physical_intent.recover_hash IS '恢复请求哈希。';
COMMENT ON COLUMN business.file_physical_intent.recover_receipt IS '恢复执行回执。';
COMMENT ON COLUMN business.file_physical_intent.created_at IS '意图创建时间。';

COMMENT ON TABLE business.lead_list_version IS '线索名单版本：按系列、来源、类型和获取日期识别的一期名单。';
COMMENT ON COLUMN business.lead_list_version.id IS '版本 ID。';
COMMENT ON COLUMN business.lead_list_version.series IS '所属系列。';
COMMENT ON COLUMN business.lead_list_version.channel_code IS '来源渠道代码。';
COMMENT ON COLUMN business.lead_list_version.list_type_code IS '名单类型代码。';
COMMENT ON COLUMN business.lead_list_version.acquired_on IS '名单获取日期。';
COMMENT ON TABLE business.lead_list_version_source IS '同一期名单分批收到的原件。';
COMMENT ON COLUMN business.lead_list_version_source.id IS '原件登记 ID。';
COMMENT ON COLUMN business.lead_list_version_source.version_id IS '所属版本 ID。';
COMMENT ON COLUMN business.lead_list_version_source.source_label IS '区县或提交单位标识。';
COMMENT ON COLUMN business.lead_list_version_source.acquired_on IS '该原件实收日期。';
COMMENT ON COLUMN business.lead_list_version_source.request_hash IS '原件与原始行的规范化请求哈希。';
COMMENT ON COLUMN business.lead_list_version_source.created_at IS '原件登记时间。';
COMMENT ON COLUMN business.lead_list_version_source.file_id IS '名单原文件 ID。';
COMMENT ON COLUMN business.lead_list_version_source.file_sha256 IS '原文件内容 SHA-256。';
COMMENT ON COLUMN business.lead_list_version.request_hash IS '首批建版请求哈希。';
COMMENT ON COLUMN business.lead_list_version.created_at IS '创建时间。';

COMMENT ON TABLE business.lead_list_row IS '线索名单行：原文件中的企业行与核对关联。';
COMMENT ON COLUMN business.lead_list_row.id IS '行 ID。';
COMMENT ON COLUMN business.lead_list_row.version_id IS '所属线索名单版本 ID。';
COMMENT ON COLUMN business.lead_list_row.source_id IS '行所属原件登记 ID。';
COMMENT ON COLUMN business.lead_list_row.row_number IS '原文件中的行号，与原件登记 ID 共同唯一。';
COMMENT ON COLUMN business.lead_list_row.name IS '名单中的企业名称原文。';
COMMENT ON COLUMN business.lead_list_row.uscc IS '名单中的统一社会信用代码原文。';
COMMENT ON COLUMN business.lead_list_row.district IS '名单中的区县原文。';
COMMENT ON COLUMN business.lead_list_row.note IS '备注。';
COMMENT ON COLUMN business.lead_list_row.enterprise_id IS '核对后关联的企业基础库 ID。';
COMMENT ON COLUMN business.lead_list_row.review_hash IS '核对请求哈希；与企业 ID 同时为空或同时存在。';
COMMENT ON COLUMN business.lead_list_row.review_actor IS '核对操作人。';
COMMENT ON COLUMN business.lead_list_row.review_basis IS '核对依据。';
COMMENT ON COLUMN business.lead_list_row.reviewed_at IS '核对时间。';

COMMENT ON TABLE business.ocr_result IS 'OCR 页结果：识别原文与校对后正文。';
COMMENT ON COLUMN business.ocr_result.id IS '结果 ID。';
COMMENT ON COLUMN business.ocr_result.file_id IS '文件 ID，文件删除时级联删除。';
COMMENT ON COLUMN business.ocr_result.page_no IS '页码，与文件 ID 共同唯一。';
COMMENT ON COLUMN business.ocr_result.revision IS '该页 OCR 修订号。';
COMMENT ON COLUMN business.ocr_result.page_rel_path IS '页图在文件库中的相对路径。';
COMMENT ON COLUMN business.ocr_result.markdown IS '校对后的正文 Markdown。';
COMMENT ON COLUMN business.ocr_result.raw IS '识别引擎的原始输出。';
COMMENT ON COLUMN business.ocr_result.engine IS '识别引擎名称，默认 paddleocr。';
COMMENT ON COLUMN business.ocr_result.model IS '识别模型标识。';
COMMENT ON COLUMN business.ocr_result.channel IS '采集或校对通道。';
COMMENT ON COLUMN business.ocr_result.created_at IS '写入时间。';

COMMENT ON TABLE business.lead_list_export IS '线索名单导出：任务产物与内容。';
COMMENT ON COLUMN business.lead_list_export.job_id IS '导出任务 ID，任务删除时级联删除。';
COMMENT ON COLUMN business.lead_list_export.version_id IS '导出的线索名单版本 ID。';
COMMENT ON COLUMN business.lead_list_export.content IS '导出文件内容。';

COMMENT ON TABLE business.job IS '后台任务外壳：排队、领取、取消与结果摘要。';
COMMENT ON COLUMN business.job.id IS '任务 ID。';
COMMENT ON COLUMN business.job.kind IS '任务种类，由所属模块注册。';
COMMENT ON COLUMN business.job.params IS '任务参数 JSON。';
COMMENT ON COLUMN business.job.state IS '任务状态：queued、running、done、failed 或 cancelled。';
COMMENT ON COLUMN business.job.progress IS '进度 JSON，含已完成数与总数。';
COMMENT ON COLUMN business.job.result IS '有界结果摘要 JSON。';
COMMENT ON COLUMN business.job.error IS '失败信息，不含原始错误正文。';
COMMENT ON COLUMN business.job.created_at IS '创建时间。';
COMMENT ON COLUMN business.job.started_at IS '开始执行时间。';
COMMENT ON COLUMN business.job.finished_at IS '结束时间。';
COMMENT ON COLUMN business.job.claim_token IS '领取令牌，用于并发领取与续期。';
COMMENT ON COLUMN business.job.cancel_requested IS '是否已请求取消。';
COMMENT ON COLUMN business.job.request_key IS '幂等请求键。';
COMMENT ON COLUMN business.job.input_snapshot IS '任务输入快照。';
COMMENT ON COLUMN business.job.initiated_by_type IS '首次发起主体类型：admin 或 service；历史未归属行保持 NULL。';
COMMENT ON COLUMN business.job.initiated_by_id IS '首次发起主体标识（管理员 userId 或 scheduler:<kind>）；历史未归属行保持 NULL。';
COMMENT ON COLUMN business.job.initiated_via IS '首次发起渠道：session、api_key 或 nitro_schedule；历史未归属行保持 NULL。';
COMMENT ON COLUMN business.job.last_reopened_by_id IS '最近一次原地重试授权的管理员 userId；未重试行保持 NULL。';
COMMENT ON COLUMN business.job.last_reopened_via IS '最近一次原地重试授权渠道：session 或 api_key；未重试行保持 NULL。';

COMMENT ON TABLE business.platform_batch_segment IS '平台批量查询任务的分段结果。';
COMMENT ON COLUMN business.platform_batch_segment.job_id IS '所属任务 ID，任务删除时级联删除。';
COMMENT ON COLUMN business.platform_batch_segment.item_id IS '批次内单项 ID。';
COMMENT ON COLUMN business.platform_batch_segment.segment_index IS '分段序号，从 0 开始。';
COMMENT ON COLUMN business.platform_batch_segment.payload IS '该分段的载荷 JSON。';

COMMENT ON TABLE business.title IS '称号字典：平台三类称号。';
COMMENT ON COLUMN business.title.code IS '称号代码，如 little_giant、specialized_sme、innovative_sme。';
COMMENT ON COLUMN business.title.name_zh IS '称号中文名。';
COMMENT ON COLUMN business.title.level IS '称号级别：national 或 municipal。';
COMMENT ON COLUMN business.title.rank IS '排序名次，越小等级越高。';

COMMENT ON TABLE business.source_document IS '公布文件声明：正式名单文件的标题与路径。';
COMMENT ON COLUMN business.source_document.id IS '文件声明 ID。';
COMMENT ON COLUMN business.source_document.source IS '发布方：jxj 或 miit。';
COMMENT ON COLUMN business.source_document.title IS '文件标题。';
COMMENT ON COLUMN business.source_document.doc_number IS '文号。';
COMMENT ON COLUMN business.source_document.issue_date IS '发布日期原值。';
COMMENT ON COLUMN business.source_document.path IS '文件原始路径。';

COMMENT ON TABLE business.record IS '企业×称号×发布方容器，承接名单与事件。';
COMMENT ON COLUMN business.record.id IS '记录 ID。';
COMMENT ON COLUMN business.record.enterprise_id IS '企业基础库 ID。';
COMMENT ON COLUMN business.record.title_code IS '称号代码。';
COMMENT ON COLUMN business.record.source IS '发布方：jxj 或 miit。';
COMMENT ON COLUMN business.record.district IS '名单原文属地。';
COMMENT ON COLUMN business.record.uscc_raw IS '名单原文统一社会信用代码。';
COMMENT ON COLUMN business.record.name_raw IS '名单原文企业名称。';
COMMENT ON COLUMN business.record.quality_flags IS '资料质量标记 JSON 数组。';

COMMENT ON TABLE business.record_event IS '认定、复核、维护与培育事件。';
COMMENT ON COLUMN business.record_event.id IS '事件 ID。';
COMMENT ON COLUMN business.record_event.record_id IS '所属记录 ID。';
COMMENT ON COLUMN business.record_event.event_type IS '事件类型：award、review、maintain 或 nurture。';
COMMENT ON COLUMN business.record_event.year IS '业务年度；缺失表示未知。';
COMMENT ON COLUMN business.record_event.batch_seq IS '批次序号。';
COMMENT ON COLUMN business.record_event.sort_key IS '同一记录内的稳定排序键。';
COMMENT ON COLUMN business.record_event.review_outcome IS '复核结论：passed 或 failed。';
COMMENT ON COLUMN business.record_event.decided_year IS '结论年度，区别于被复核的原认定年。';
COMMENT ON COLUMN business.record_event.revision IS '事件修订号。';
COMMENT ON COLUMN business.record_event.formal_validity IS '正式有效性判定 JSON，含依据与期间。';

COMMENT ON TABLE business.record_evidence IS '事件出处：名单文件内的坐标。';
COMMENT ON COLUMN business.record_evidence.id IS '出处 ID。';
COMMENT ON COLUMN business.record_evidence.record_event_id IS '所属事件 ID。';
COMMENT ON COLUMN business.record_evidence.source_file IS '出处文件路径或标识。';
COMMENT ON COLUMN business.record_evidence.attachment IS '附件或分节标识。';
COMMENT ON COLUMN business.record_evidence.list_no IS '名单序号。';
COMMENT ON COLUMN business.record_evidence.page IS '页码。';

COMMENT ON TABLE business.official_evidence_row_revision IS '公布名单出处行修订：原值、坐标与来源绑定。';
COMMENT ON COLUMN business.official_evidence_row_revision.evidence_id IS '出处行稳定 ID。';
COMMENT ON COLUMN business.official_evidence_row_revision.revision IS '该出处行的修订号。';
COMMENT ON COLUMN business.official_evidence_row_revision.format_version IS '出处行格式版本，当前固定为 1。';
COMMENT ON COLUMN business.official_evidence_row_revision.event_id IS '关联的认定事件 ID。';
COMMENT ON COLUMN business.official_evidence_row_revision.captured_record_id IS '捕获时的记录 ID。';
COMMENT ON COLUMN business.official_evidence_row_revision.captured_enterprise_id IS '捕获时的企业 ID。';
COMMENT ON COLUMN business.official_evidence_row_revision.name_raw IS '名单原文企业名称。';
COMMENT ON COLUMN business.official_evidence_row_revision.uscc_raw IS '名单原文统一社会信用代码。';
COMMENT ON COLUMN business.official_evidence_row_revision.district_raw IS '名单原文属地。';
COMMENT ON COLUMN business.official_evidence_row_revision.source_document_id IS '公布文件声明 ID。';
COMMENT ON COLUMN business.official_evidence_row_revision.stored_file_id IS '原文件 ID。';
COMMENT ON COLUMN business.official_evidence_row_revision.path IS '出处文件路径。';
COMMENT ON COLUMN business.official_evidence_row_revision.sha256 IS '出处内容 SHA-256。';
COMMENT ON COLUMN business.official_evidence_row_revision.bytes IS '出处内容字节数。';
COMMENT ON COLUMN business.official_evidence_row_revision.attachment IS '附件或分节标识。';
COMMENT ON COLUMN business.official_evidence_row_revision.section_key IS '分节键，用于定位出处。';
COMMENT ON COLUMN business.official_evidence_row_revision.list_no IS '名单序号。';
COMMENT ON COLUMN business.official_evidence_row_revision.page IS '页码。';
COMMENT ON COLUMN business.official_evidence_row_revision.source_binding_known IS '来源绑定是否已知：1 已知，0 未知。';
COMMENT ON COLUMN business.official_evidence_row_revision.actor IS '操作人 JSON，含 type 与 id。';
COMMENT ON COLUMN business.official_evidence_row_revision.basis IS '操作依据。';
COMMENT ON COLUMN business.official_evidence_row_revision.command_kind IS '写入命令：import 或 evidence_correction。';
COMMENT ON COLUMN business.official_evidence_row_revision.import_batch_id IS '导入批次 ID；命令为导入时存在。';
COMMENT ON COLUMN business.official_evidence_row_revision.correction_batch_key IS '出处更正批次键；命令为更正时存在。';
COMMENT ON COLUMN business.official_evidence_row_revision.created_at IS '写入时间。';
COMMENT ON COLUMN business.official_evidence_row_revision.name_raw_json IS '含 U+0000 时保留企业名称原值的 JSON 字符串。';
COMMENT ON COLUMN business.official_evidence_row_revision.uscc_raw_json IS '含 U+0000 时保留统代原值的 JSON 字符串。';
COMMENT ON COLUMN business.official_evidence_row_revision.district_raw_json IS '含 U+0000 时保留属地原值的 JSON 字符串。';

COMMENT ON TABLE business.event_correction_audit IS '认定事件更正审计。';
COMMENT ON COLUMN business.event_correction_audit.id IS '审计记录 ID。';
COMMENT ON COLUMN business.event_correction_audit.event_id IS '被更正的事件 ID。';
COMMENT ON COLUMN business.event_correction_audit.batch_id IS '更正批次 ID。';
COMMENT ON COLUMN business.event_correction_audit.record_id IS '所属记录 ID。';
COMMENT ON COLUMN business.event_correction_audit.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.event_correction_audit.before IS '更正前内容 JSON。';
COMMENT ON COLUMN business.event_correction_audit.after IS '更正后内容 JSON。';
COMMENT ON COLUMN business.event_correction_audit.evidence IS '更正依据凭据 JSON。';
COMMENT ON COLUMN business.event_correction_audit.source_identity IS '来源身份标识。';
COMMENT ON COLUMN business.event_correction_audit.actor_type IS '操作者类型。';
COMMENT ON COLUMN business.event_correction_audit.actor_id IS '操作者 ID。';
COMMENT ON COLUMN business.event_correction_audit.basis IS '更正依据。';
COMMENT ON COLUMN business.event_correction_audit.corrected_at IS '更正时间。';

COMMENT ON TABLE business.evidence_correction_batch IS '出处更正批次：幂等计划与结果回执。';
COMMENT ON COLUMN business.evidence_correction_batch.idempotency_key IS '幂等键。';
COMMENT ON COLUMN business.evidence_correction_batch.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.evidence_correction_batch.plan_hash IS '更正计划哈希。';
COMMENT ON COLUMN business.evidence_correction_batch.receipt IS '批次结果回执 JSON。';
COMMENT ON COLUMN business.evidence_correction_batch.created_at IS '创建时间。';

COMMENT ON TABLE business.evidence_correction_audit IS '出处更正审计。';
COMMENT ON COLUMN business.evidence_correction_audit.id IS '审计记录 ID。';
COMMENT ON COLUMN business.evidence_correction_audit.evidence_id IS '被更正的出处行 ID。';
COMMENT ON COLUMN business.evidence_correction_audit.event_id IS '关联事件 ID。';
COMMENT ON COLUMN business.evidence_correction_audit.batch_key IS '更正批次键。';
COMMENT ON COLUMN business.evidence_correction_audit.entry_point IS '入口：correction 或 legacy_pages。';
COMMENT ON COLUMN business.evidence_correction_audit.actor IS '操作人。';
COMMENT ON COLUMN business.evidence_correction_audit.basis IS '更正依据。';
COMMENT ON COLUMN business.evidence_correction_audit.before IS '更正前内容 JSON。';
COMMENT ON COLUMN business.evidence_correction_audit.after IS '更正后内容 JSON。';
COMMENT ON COLUMN business.evidence_correction_audit.created_at IS '记录时间。';

COMMENT ON TABLE business.enterprise_fact_revision IS '企业主体事实修订历史。';
COMMENT ON COLUMN business.enterprise_fact_revision.id IS '修订记录 ID。';
COMMENT ON COLUMN business.enterprise_fact_revision.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.enterprise_fact_revision.fact_id IS '事实稳定 ID。';
COMMENT ON COLUMN business.enterprise_fact_revision.revision IS '事实修订号。';
COMMENT ON COLUMN business.enterprise_fact_revision.status IS '状态：pending、confirmed、replaced 或 withdrawn。';
COMMENT ON COLUMN business.enterprise_fact_revision.fact IS '事实内容 JSON。';
COMMENT ON COLUMN business.enterprise_fact_revision.replaces IS '被替换的修订 ID。';
COMMENT ON COLUMN business.enterprise_fact_revision.action IS '写入动作。';
COMMENT ON COLUMN business.enterprise_fact_revision.actor IS '操作人。';
COMMENT ON COLUMN business.enterprise_fact_revision.basis IS '操作依据。';
COMMENT ON COLUMN business.enterprise_fact_revision.created_at IS '记录时间。';

COMMENT ON TABLE business.enterprise_fact_receipt IS '企业主体事实命令的幂等回执。';
COMMENT ON COLUMN business.enterprise_fact_receipt.idempotency_key IS '幂等键。';
COMMENT ON COLUMN business.enterprise_fact_receipt.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.enterprise_fact_receipt.receipt IS '命令结果回执 JSON。';

COMMENT ON TABLE business.title_cycle_disposition_revision IS '称号周期处置修订：未申报、未推荐或正式失败。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.revision_id IS '修订记录 ID。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.id IS '处置业务 ID，与修订号共同唯一。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.revision IS '处置修订号。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.title_code IS '称号代码，当前仅 little_giant。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.cycle_event_id IS '关联的资格周期事件 ID。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.status IS '状态：pending、confirmed、replaced 或 withdrawn。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.kind IS '处置类型：not_applied、not_recommended 或 formal_failure。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.source_file_id IS '依据文件 ID。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.source_sha256 IS '依据文件内容 SHA-256。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.cycle_revision IS '周期修订号。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.effective_precision IS '生效时间精度，如 year、month 或 day。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.effective_value IS '生效时间原值。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.fact IS '处置事实 JSON。';
COMMENT ON COLUMN business.title_cycle_disposition_revision.audit IS '处置审计 JSON。';

COMMENT ON TABLE business.title_cycle_disposition_receipt IS '称号周期处置命令的幂等回执。';
COMMENT ON COLUMN business.title_cycle_disposition_receipt.key IS '幂等键。';
COMMENT ON COLUMN business.title_cycle_disposition_receipt.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.title_cycle_disposition_receipt.receipt IS '命令结果回执 JSON。';

COMMENT ON TABLE business.roster_announcement_intake IS '公布名单收件：一次公告请求的摘要与回执。';
COMMENT ON COLUMN business.roster_announcement_intake.id IS '收件 ID。';
COMMENT ON COLUMN business.roster_announcement_intake.idempotency_key IS '幂等键，唯一。';
COMMENT ON COLUMN business.roster_announcement_intake.digest IS '请求摘要。';
COMMENT ON COLUMN business.roster_announcement_intake.request IS '收件请求 JSON。';
COMMENT ON COLUMN business.roster_announcement_intake.removed_reason IS '移除原因。';
COMMENT ON COLUMN business.roster_announcement_intake.supplement_digest IS '补充材料摘要。';
COMMENT ON COLUMN business.roster_announcement_intake.reviewed_request IS '核对后的请求 JSON。';
COMMENT ON COLUMN business.roster_announcement_intake.receipt IS '处理回执 JSON。';

COMMENT ON TABLE business.roster_legacy_member IS '历史在库成员标记。';
COMMENT ON COLUMN business.roster_legacy_member.enterprise_id IS '企业 ID。';

COMMENT ON TABLE business.roster_announcement_member IS '公布名单收件中的企业成员。';
COMMENT ON COLUMN business.roster_announcement_member.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.roster_announcement_member.intake_id IS '所属收件 ID。';

COMMENT ON TABLE business.roster_file_classification IS '名录业务给文件附加的分类与解析状态。';
COMMENT ON COLUMN business.roster_file_classification.file_id IS '文件 ID。';
COMMENT ON COLUMN business.roster_file_classification.source IS '发布方：jxj 或 miit。';
COMMENT ON COLUMN business.roster_file_classification.kind IS '文件类别：announcement 公布名单或 export 导出表。';
COMMENT ON COLUMN business.roster_file_classification.year IS '公布或导出年度。';
COMMENT ON COLUMN business.roster_file_classification.batch IS '批次。';
COMMENT ON COLUMN business.roster_file_classification.title_code IS '称号代码。';
COMMENT ON COLUMN business.roster_file_classification.category_state IS '分类状态：set、inferred 或 unset。';
COMMENT ON COLUMN business.roster_file_classification.parse_state IS '解析状态：unparsed、parsed 或 failed。';

COMMENT ON TABLE business.stored_file_part IS '名录文件分段：按称号与事件拆分的派生部分。';
COMMENT ON COLUMN business.stored_file_part.id IS '分段 ID。';
COMMENT ON COLUMN business.stored_file_part.file_id IS '文件 ID。';
COMMENT ON COLUMN business.stored_file_part.title_code IS '称号代码。';
COMMENT ON COLUMN business.stored_file_part.event_kind IS '事件类型：award、review、maintain 或 nurture。';
COMMENT ON COLUMN business.stored_file_part.year IS '业务年度。';
COMMENT ON COLUMN business.stored_file_part.batch IS '批次。';
COMMENT ON COLUMN business.stored_file_part.attachment IS '附件或分节标识。';
COMMENT ON COLUMN business.stored_file_part.row_count IS '分段行数。';
COMMENT ON COLUMN business.stored_file_part.origin IS '分段来源：derived、agent 或 legacy。';
COMMENT ON COLUMN business.stored_file_part.has_conflict IS '是否存在冲突：1 是，0 否。';

COMMENT ON TABLE business.file_declaration_669 IS '名录文件声明版本：分段与页码范围。';
COMMENT ON COLUMN business.file_declaration_669.declaration_id IS '声明 ID。';
COMMENT ON COLUMN business.file_declaration_669.file_id IS '文件 ID。';
COMMENT ON COLUMN business.file_declaration_669.revision IS '声明修订号，大于 0。';
COMMENT ON COLUMN business.file_declaration_669.active IS '是否有效：1 有效，0 已撤回。';
COMMENT ON COLUMN business.file_declaration_669.sha256 IS '声明时文件内容 SHA-256。';
COMMENT ON COLUMN business.file_declaration_669.content_version IS '页码范围依据的文件内容版本。';
COMMENT ON COLUMN business.file_declaration_669.part IS '分段标识。';
COMMENT ON COLUMN business.file_declaration_669.page_ranges IS '页码范围 JSON。';
COMMENT ON COLUMN business.file_declaration_669.display_sequence IS '展示顺序。';

COMMENT ON TABLE business.file_parse_audit_105 IS '文件解析维护审计。';
COMMENT ON COLUMN business.file_parse_audit_105.id IS '审计记录 ID。';
COMMENT ON COLUMN business.file_parse_audit_105.file_id IS '文件 ID。';
COMMENT ON COLUMN business.file_parse_audit_105.idempotency_key IS '幂等键。';
COMMENT ON COLUMN business.file_parse_audit_105.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.file_parse_audit_105.operation IS '操作：replace 或 status。';
COMMENT ON COLUMN business.file_parse_audit_105.actor IS '操作人。';
COMMENT ON COLUMN business.file_parse_audit_105.reason IS '操作原因。';
COMMENT ON COLUMN business.file_parse_audit_105.before IS '操作前状态 JSON。';
COMMENT ON COLUMN business.file_parse_audit_105.after IS '操作后状态 JSON。';
COMMENT ON COLUMN business.file_parse_audit_105.created_at IS '记录时间。';

COMMENT ON TABLE business.import_batch IS '导入批次账本：预检、提交状态与有界结果摘要。';
COMMENT ON COLUMN business.import_batch.id IS '导入批次 ID。';
COMMENT ON COLUMN business.import_batch.idempotency_key IS '幂等键。';
COMMENT ON COLUMN business.import_batch.source_kind IS '导入来源种类。';
COMMENT ON COLUMN business.import_batch.source_identity IS '来源身份标识。';
COMMENT ON COLUMN business.import_batch.source_sha256 IS '来源内容 SHA-256。';
COMMENT ON COLUMN business.import_batch.status IS '批次状态，默认 preflight。';
COMMENT ON COLUMN business.import_batch.preflight_result IS '预检结果 JSON。';
COMMENT ON COLUMN business.import_batch.item_results IS '逐项结果摘要 JSON。';
COMMENT ON COLUMN business.import_batch.summary IS '批次摘要 JSON。';
COMMENT ON COLUMN business.import_batch.error IS '失败信息。';
COMMENT ON COLUMN business.import_batch.created_at IS '创建时间。';
COMMENT ON COLUMN business.import_batch.committed_at IS '提交时间。';

COMMENT ON TABLE business.import_receipt IS '导入回执：提交尝试、结果与请求指纹。';
COMMENT ON COLUMN business.import_receipt.id IS '回执 ID。';
COMMENT ON COLUMN business.import_receipt.batch_id IS '所属导入批次 ID。';
COMMENT ON COLUMN business.import_receipt.operation IS '操作种类。';
COMMENT ON COLUMN business.import_receipt.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.import_receipt.historical_projection IS '是否为历史投影回执。';
COMMENT ON COLUMN business.import_receipt.status IS '回执状态。';
COMMENT ON COLUMN business.import_receipt.summary IS '结果摘要 JSON。';
COMMENT ON COLUMN business.import_receipt.item_results IS '逐项结果摘要 JSON。';
COMMENT ON COLUMN business.import_receipt.created_at IS '创建时间。';
COMMENT ON COLUMN business.import_receipt.completed_at IS '完成时间。';

COMMENT ON TABLE business.difference_reason IS '名单差异决定：原因、措施、证据引用与生命周期。';
COMMENT ON COLUMN business.difference_reason.id IS '差异决定 ID。';
COMMENT ON COLUMN business.difference_reason.enterprise_id IS '企业 ID。';
COMMENT ON COLUMN business.difference_reason.title_code IS '称号代码。';
COMMENT ON COLUMN business.difference_reason.direction IS '差异方向：missing_in_miit 名录有平台无，extra_in_miit 平台有名录无。';
COMMENT ON COLUMN business.difference_reason.status IS '处理状态，如 not_queried、query_failed、no_record 或 confirmed_reason。';
COMMENT ON COLUMN business.difference_reason.reason_code IS '差异原因代码，如 moved_out、renamed 或 platform_stale。';
COMMENT ON COLUMN business.difference_reason.reason_note IS '差异原因说明。';
COMMENT ON COLUMN business.difference_reason.measure_code IS '处置措施代码，如 keep_history 或 manual_review。';
COMMENT ON COLUMN business.difference_reason.measure_note IS '处置措施说明。';
COMMENT ON COLUMN business.difference_reason.evidence_query_id IS '证据查询 ID。';
COMMENT ON COLUMN business.difference_reason.evidence_relation_id IS '证据关联行 ID。';
COMMENT ON COLUMN business.difference_reason.original_evidence_relation_public_id IS '原证据关联公开 ID，用于历史引用。';
COMMENT ON COLUMN business.difference_reason.original_evidence_query_public_id IS '原证据查询公开 ID，用于历史引用。';
COMMENT ON COLUMN business.difference_reason.moved_in_city IS '迁入城市原值。';
COMMENT ON COLUMN business.difference_reason.moved_in_title_code IS '迁入时所持称号代码。';
COMMENT ON COLUMN business.difference_reason.moved_in_year IS '迁入年度。';
COMMENT ON COLUMN business.difference_reason.moved_in_batch IS '迁入批次。';
COMMENT ON COLUMN business.difference_reason.verification_status IS '确认状态：confirmed 或 pending。';
COMMENT ON COLUMN business.difference_reason.recorded_at IS '业务记录时间。';
COMMENT ON COLUMN business.difference_reason.created_at IS '创建时间。';
COMMENT ON COLUMN business.difference_reason.lifecycle_action IS '生命周期动作：replace 或 withdraw。';
COMMENT ON COLUMN business.difference_reason.previous_id IS '被替换或被撤回的前一条决定 ID。';
COMMENT ON COLUMN business.difference_reason.actor IS '操作人。';
COMMENT ON COLUMN business.difference_reason.basis IS '决定依据。';
COMMENT ON COLUMN business.difference_reason.rule_version IS '判定规则版本。';
COMMENT ON COLUMN business.difference_reason.effective_at IS '生效时间。';
COMMENT ON COLUMN business.difference_reason.idempotency_key IS '幂等键。';
COMMENT ON COLUMN business.difference_reason.request_hash IS '请求载荷哈希。';
COMMENT ON COLUMN business.difference_reason.current_qualification IS '作出决定时的当前资格判定 JSON。';
COMMENT ON COLUMN business.difference_reason.fact_references IS '引用事实列表 JSON。';
COMMENT ON COLUMN business.difference_reason.retired_evidence_validity IS '退役证据有效性：valid、evidence_changed 或 premise_invalid。';
COMMENT ON COLUMN business.difference_reason.retired_evidence_reviewed IS '退役证据是否已复核。';





COMMENT ON TABLE business.platform_collection IS '平台采集元数据头：一次查询的条件、范围、状态与预算。';
COMMENT ON COLUMN business.platform_collection.id IS '采集内部 ID。';
COMMENT ON COLUMN business.platform_collection.public_id IS '对外公开的查询 ID，历史深链继续可用。';
COMMENT ON COLUMN business.platform_collection.interface IS '平台接口：business_list、apply_list 或 recognized_list。';
COMMENT ON COLUMN business.platform_collection.query_key IS '查询键，与接口和称号范围共同确定一次查询。';
COMMENT ON COLUMN business.platform_collection.rdjb IS '查询的称号范围原值（认定级别，逗号分隔）。';
COMMENT ON COLUMN business.platform_collection.title_code IS '由查询范围归一出的称号代码。';
COMMENT ON COLUMN business.platform_collection.queried_at IS '上游查询时间，保留原值。';
COMMENT ON COLUMN business.platform_collection.created_at IS '本地入库时间。';
COMMENT ON COLUMN business.platform_collection.last_collected_at IS '最近一次采集该查询的时间。';
COMMENT ON COLUMN business.platform_collection.status IS '查询状态：success、failed、no_record、not_queried 或 partial。';
COMMENT ON COLUMN business.platform_collection.failure_reason IS '失败原因摘要。';
COMMENT ON COLUMN business.platform_collection.source IS '上游来源标识，如 queryList、businessList 或 queryBusList。';
COMMENT ON COLUMN business.platform_collection.evidence_status IS '上游采集状态原值。';
COMMENT ON COLUMN business.platform_collection.completed_at IS '上游采集完成时间。';
COMMENT ON COLUMN business.platform_collection.completeness IS '范围完整性：complete、partial、not_queried 或 unknown。';
COMMENT ON COLUMN business.platform_collection.full_range IS '是否覆盖完整范围：1 是，0 否。';
COMMENT ON COLUMN business.platform_collection.fetched_count IS '实际取得行数。';
COMMENT ON COLUMN business.platform_collection.declared_total IS '上游声明的总数。';
COMMENT ON COLUMN business.platform_collection.scope_mode IS '称号范围口径：source_default 或 selected。';
COMMENT ON COLUMN business.platform_collection.provenance_state IS '证据来源状态：captured、legacy_supplement、unknown 或 conflict。';
COMMENT ON COLUMN business.platform_collection.parse_state IS '解析状态：valid、invalid 或 absent。';
COMMENT ON COLUMN business.platform_collection.rule_version IS '采集与投影规则版本。';
COMMENT ON COLUMN business.platform_collection.error_code IS '上游错误码。';
COMMENT ON COLUMN business.platform_collection.error_message IS '上游错误说明。';
COMMENT ON COLUMN business.platform_collection.max_requests IS '本次查询允许的最大请求数。';
COMMENT ON COLUMN business.platform_collection.max_rows IS '本次查询允许的最大行数。';
COMMENT ON COLUMN business.platform_collection.max_duration_ms IS '本次查询允许的最长耗时（毫秒）。';
COMMENT ON COLUMN business.platform_collection.page_size IS '分页大小。';
COMMENT ON COLUMN business.platform_collection.recognized_scope IS '认定目录查询的有效年份与维护年份条件及捕获状态 JSON。';
COMMENT ON COLUMN business.platform_collection.source_coverage IS '采集覆盖元数据 JSON，不含行数据。';
COMMENT ON COLUMN business.platform_collection.condition_facts IS '实际查询条件值 JSON。';
COMMENT ON COLUMN business.platform_collection.unfinished_positions IS '未完成的来源位置列表 JSON。';
COMMENT ON COLUMN business.platform_collection.raw_response_sha256 IS '原始响应载荷 SHA-256。';
COMMENT ON COLUMN business.platform_collection.reusable_content_sha256 IS '可复用采集内容的 SHA-256。';
COMMENT ON COLUMN business.platform_collection.evidence_sha256 IS '证据载荷 SHA-256。';
COMMENT ON COLUMN business.platform_collection.source_bytes IS '原始采集内容字节数。';

COMMENT ON TABLE business.platform_collection_page IS '平台采集页：页码、覆盖区间与位置核验状态。';
COMMENT ON COLUMN business.platform_collection_page.id IS '页记录 ID。';
COMMENT ON COLUMN business.platform_collection_page.collection_id IS '所属采集 ID。';
COMMENT ON COLUMN business.platform_collection_page.ordinal IS '页在本次采集中的顺序，从 0 开始。';
COMMENT ON COLUMN business.platform_collection_page.source IS '本页上游来源标识。';
COMMENT ON COLUMN business.platform_collection_page.rdjb IS '本页称号原值。';
COMMENT ON COLUMN business.platform_collection_page.page_no IS '上游页码，从 1 开始。';
COMMENT ON COLUMN business.platform_collection_page.max_page IS '上游给出的最大页码。';
COMMENT ON COLUMN business.platform_collection_page.max_page_present IS '上游是否实际给出最大页码：1 是，0 否。';
COMMENT ON COLUMN business.platform_collection_page.fetched_count IS '本页取得行数。';
COMMENT ON COLUMN business.platform_collection_page.declared_total IS '上游声明的总数。';
COMMENT ON COLUMN business.platform_collection_page.status IS '本页查询状态。';
COMMENT ON COLUMN business.platform_collection_page.error_code IS '本页错误码。';
COMMENT ON COLUMN business.platform_collection_page.error_message IS '本页错误说明。';
COMMENT ON COLUMN business.platform_collection_page.sequence_start IS '本页对应的首选观察序号。';
COMMENT ON COLUMN business.platform_collection_page.sequence_end IS '本页对应的末选观察序号。';
COMMENT ON COLUMN business.platform_collection_page.position_state IS '位置核验状态：verified、unknown 或 conflict。';

COMMENT ON TABLE business.platform_query_title_scope IS '查询的称号范围成员索引。';
COMMENT ON COLUMN business.platform_query_title_scope.collection_id IS '采集 ID。';
COMMENT ON COLUMN business.platform_query_title_scope.rdjb IS '该次查询包含的称号认定级别原值。';

COMMENT ON TABLE business.platform_business_record IS '平台业务记录身份：接口加平台业务编号。';
COMMENT ON COLUMN business.platform_business_record.id IS '业务记录 ID。';
COMMENT ON COLUMN business.platform_business_record.interface IS '平台接口：business_list、apply_list 或 recognized_list。';
COMMENT ON COLUMN business.platform_business_record.platform_key IS '平台业务编号，如申报编号或办理编号。';
COMMENT ON COLUMN business.platform_business_record.identity_rule_version IS '业务身份判定规则版本。';
COMMENT ON COLUMN business.platform_business_record.created_at IS '创建时间。';

COMMENT ON TABLE business.platform_business_record_version IS '平台业务记录内容版本，同内容复用。';
COMMENT ON COLUMN business.platform_business_record_version.id IS '内容版本 ID。';
COMMENT ON COLUMN business.platform_business_record_version.record_id IS '所属平台业务记录 ID。';
COMMENT ON COLUMN business.platform_business_record_version.business_fields IS '类型化业务字段 JSON。';
COMMENT ON COLUMN business.platform_business_record_version.hash_algorithm IS '内容哈希算法。';
COMMENT ON COLUMN business.platform_business_record_version.content_hash IS '规范化内容哈希，忽略对象键序、保留数组顺序与值类型。';
COMMENT ON COLUMN business.platform_business_record_version.created_at IS '创建时间。';

COMMENT ON TABLE business.platform_business_observation IS '平台行观察：某次采集中的一行及其身份、内容与位置状态。';
COMMENT ON COLUMN business.platform_business_observation.id IS '观察内部 ID。';
COMMENT ON COLUMN business.platform_business_observation.public_id IS '对外公开的观察 ID，历史深链继续可用。';
COMMENT ON COLUMN business.platform_business_observation.collection_id IS '所属采集 ID。';
COMMENT ON COLUMN business.platform_business_observation.sequence_no IS '采集内的行序号，从 1 开始。';
COMMENT ON COLUMN business.platform_business_observation.page_id IS '所属采集页 ID。';
COMMENT ON COLUMN business.platform_business_observation.page_row_no IS '页内行号，从 1 开始。';
COMMENT ON COLUMN business.platform_business_observation.position_state IS '位置核验状态：verified、unknown 或 conflict。';
COMMENT ON COLUMN business.platform_business_observation.source_relation_key IS '来源业务编号，如办理编号或申报编号。';
COMMENT ON COLUMN business.platform_business_observation.record_id IS '解析出的平台业务记录 ID。';
COMMENT ON COLUMN business.platform_business_observation.version_id IS '解析出的平台业务记录内容版本 ID。';
COMMENT ON COLUMN business.platform_business_observation.identity_state IS '身份状态：resolved、missing_key、conflict 或 not_indexed。';
COMMENT ON COLUMN business.platform_business_observation.content_state IS '内容状态：verified、unverifiable 或 not_indexed。';
COMMENT ON COLUMN business.platform_business_observation.key_source IS '业务键来源：relation_key、raw_id、both 或 none。';
COMMENT ON COLUMN business.platform_business_observation.projection_rule_version IS '投影规则版本。';
COMMENT ON COLUMN business.platform_business_observation.input_fingerprint IS '投影输入指纹。';
COMMENT ON COLUMN business.platform_business_observation.indexed_at IS '完成索引的时间。';
COMMENT ON COLUMN business.platform_business_observation.batch_id IS '所属导入批次 ID。';
COMMENT ON COLUMN business.platform_business_observation.candidate_scope_mask IS '称号候选位掩码（0 至 7），按认定级别 1、2、3 置位。';
COMMENT ON COLUMN business.platform_business_observation.identity_only_source IS '是否为仅用于身份判断的来源行。';
COMMENT ON COLUMN business.platform_business_observation.source_raw_bytes IS '该观察来源内容的原始字节数。';
COMMENT ON COLUMN business.platform_business_observation.recognized_position IS '认定目录行的位置与匹配状态 JSON。';
COMMENT ON COLUMN business.platform_business_observation.source_values IS '来源字段原值 JSON，保留原始类型。';
COMMENT ON COLUMN business.platform_business_observation.source_created_at IS '上游记录创建时间。';
COMMENT ON COLUMN business.platform_business_observation.business_fields IS '旧协议内联业务字段；存在内容版本时为空。';

COMMENT ON TABLE business.platform_observation_assignment IS '观察的企业归属修订。';
COMMENT ON COLUMN business.platform_observation_assignment.observation_id IS '观察 ID。';
COMMENT ON COLUMN business.platform_observation_assignment.revision IS '归属修订号，从 1 开始。';
COMMENT ON COLUMN business.platform_observation_assignment.enterprise_id IS '归属的企业 ID；未归属时为空。';
COMMENT ON COLUMN business.platform_observation_assignment.match_basis IS '匹配依据：uscc、alias、manual 或 none。';
COMMENT ON COLUMN business.platform_observation_assignment.verification_status IS '确认状态：confirmed 或 pending。';
COMMENT ON COLUMN business.platform_observation_assignment.uscc_raw IS '来源中的统代原值。';
COMMENT ON COLUMN business.platform_observation_assignment.name_raw IS '来源中的企业名称原值。';
COMMENT ON COLUMN business.platform_observation_assignment.alias_name_raw IS '用于匹配的别名原值。';
COMMENT ON COLUMN business.platform_observation_assignment.actor IS '操作人；迁移归属为空。';
COMMENT ON COLUMN business.platform_observation_assignment.basis IS '归属依据。';
COMMENT ON COLUMN business.platform_observation_assignment.command_receipt_id IS '归属命令回执 ID。';
COMMENT ON COLUMN business.platform_observation_assignment.recorded_at IS '归属记录时间；迁移归属为空。';
COMMENT ON COLUMN business.platform_observation_assignment.origin IS '归属来源：migrated_current 或 command。';

COMMENT ON TABLE business.platform_apply_projection IS '申报记录的类型化业务投影。';
COMMENT ON COLUMN business.platform_apply_projection.id IS '投影 ID。';
COMMENT ON COLUMN business.platform_apply_projection.version_id IS '平台业务记录内容版本 ID。';
COMMENT ON COLUMN business.platform_apply_projection.record_id IS '平台业务记录 ID。';
COMMENT ON COLUMN business.platform_apply_projection.declare_kind IS '申报事项类型原值（sblx）。';
COMMENT ON COLUMN business.platform_apply_projection.declaration_year IS '申报业务年度。';
COMMENT ON COLUMN business.platform_apply_projection.applied_at IS '申报时间原值（sqsj）。';
COMMENT ON COLUMN business.platform_apply_projection.status IS '申报状态原值（cszt）。';
COMMENT ON COLUMN business.platform_apply_projection.title_raw IS '平台称号原值。';
COMMENT ON COLUMN business.platform_apply_projection.name_raw IS '企业名称原值。';
COMMENT ON COLUMN business.platform_apply_projection.uscc_raw IS '统一社会信用代码原值。';
COMMENT ON COLUMN business.platform_apply_projection.rule_version IS '投影规则版本。';
COMMENT ON COLUMN business.platform_apply_projection.created_at IS '创建时间。';

COMMENT ON TABLE business.platform_business_projection IS '关联办理记录的类型化业务投影。';
COMMENT ON COLUMN business.platform_business_projection.id IS '投影 ID。';
COMMENT ON COLUMN business.platform_business_projection.version_id IS '平台业务记录内容版本 ID。';
COMMENT ON COLUMN business.platform_business_projection.record_id IS '平台业务记录 ID。';
COMMENT ON COLUMN business.platform_business_projection.declare_kind IS '办理事项类型原值。';
COMMENT ON COLUMN business.platform_business_projection.business_year IS '办理业务年度。';
COMMENT ON COLUMN business.platform_business_projection.applied_at IS '办理时间原值。';
COMMENT ON COLUMN business.platform_business_projection.status IS '办理状态原值。';
COMMENT ON COLUMN business.platform_business_projection.batch IS '维护批次原值（whpc）。';
COMMENT ON COLUMN business.platform_business_projection.award_batch_label IS '原认定批次标签。';
COMMENT ON COLUMN business.platform_business_projection.province IS '省份原值。';
COMMENT ON COLUMN business.platform_business_projection.title_raw IS '平台称号原值。';
COMMENT ON COLUMN business.platform_business_projection.name_raw IS '企业名称原值。';
COMMENT ON COLUMN business.platform_business_projection.uscc_raw IS '统一社会信用代码原值。';
COMMENT ON COLUMN business.platform_business_projection.rule_version IS '投影规则版本。';
COMMENT ON COLUMN business.platform_business_projection.created_at IS '创建时间。';

COMMENT ON TABLE business.platform_recognized_projection IS '认定目录记录的类型化业务投影。';
COMMENT ON COLUMN business.platform_recognized_projection.id IS '投影 ID。';
COMMENT ON COLUMN business.platform_recognized_projection.version_id IS '平台业务记录内容版本 ID。';
COMMENT ON COLUMN business.platform_recognized_projection.record_id IS '平台业务记录 ID。';
COMMENT ON COLUMN business.platform_recognized_projection.title_raw IS '行级平台称号原值（rdjb）；查询称号范围另存。';
COMMENT ON COLUMN business.platform_recognized_projection.name_raw IS '企业名称原值（qymc）。';
COMMENT ON COLUMN business.platform_recognized_projection.uscc_raw IS '统一社会信用代码原值（tyshxydm）。';
COMMENT ON COLUMN business.platform_recognized_projection.district IS '行属地原值（szq），不是查询筛选代码。';
COMMENT ON COLUMN business.platform_recognized_projection.award_note IS '平台认定说明原值（rdxx）。';
COMMENT ON COLUMN business.platform_recognized_projection.source_recognized_at IS '认定时间原值（rdtime），保留日期精度。';
COMMENT ON COLUMN business.platform_recognized_projection.source_valid_flag IS '有效标记原值（sfyx），保留原类型。';
COMMENT ON COLUMN business.platform_recognized_projection.source_invalidated_at IS '失效时间原值（sxsj）。';
COMMENT ON COLUMN business.platform_recognized_projection.source_invalidation_reason IS '失效原因原值（sxyy）。';
COMMENT ON COLUMN business.platform_recognized_projection.source_province_name IS '省份名称原值（szsfmc）。';
COMMENT ON COLUMN business.platform_recognized_projection.source_city_name IS '城市名称原值（szsmc）。';
COMMENT ON COLUMN business.platform_recognized_projection.source_district_name IS '区县名称原值（szqmc），不由区划代码推断。';
COMMENT ON COLUMN business.platform_recognized_projection.validity_date_raw IS '有效期原值（rddqrq），不解析为日期或年度。';
COMMENT ON COLUMN business.platform_recognized_projection.maintenance_year IS '维护年度原值（whpcyear），仅接受显式正整数。';
COMMENT ON COLUMN business.platform_recognized_projection.maintenance_batch IS '维护批次原值（whpc）。';
COMMENT ON COLUMN business.platform_recognized_projection.source_validity_date IS '来源有效期原值（rddqrq）的保真副本。';
COMMENT ON COLUMN business.platform_recognized_projection.source_maintenance_batch IS '来源维护批次原值（whpc）的保真副本。';
COMMENT ON COLUMN business.platform_recognized_projection.source_maintenance_year_absent IS '来源是否缺少维护年度（whpcyear 为空或缺失）：1 是，0 否。';
COMMENT ON COLUMN business.platform_recognized_projection.qualification_fields_rule IS '资格字段捕获规则版本。';
COMMENT ON COLUMN business.platform_recognized_projection.rule_version IS '投影规则版本。';
COMMENT ON COLUMN business.platform_recognized_projection.created_at IS '创建时间。';

COMMENT ON TABLE business.platform_export_batch IS '平台导出快照批次：一次导出表的来源与导入状态。';
COMMENT ON COLUMN business.platform_export_batch.id IS '批次 ID。';
COMMENT ON COLUMN business.platform_export_batch.title_code IS '称号代码。';
COMMENT ON COLUMN business.platform_export_batch.year IS '导出年度。';
COMMENT ON COLUMN business.platform_export_batch.collected_on IS '采集日期。';
COMMENT ON COLUMN business.platform_export_batch.original_filename IS '原始文件名。';
COMMENT ON COLUMN business.platform_export_batch.sha256 IS '文件内容 SHA-256。';
COMMENT ON COLUMN business.platform_export_batch.row_count IS '数据行数。';
COMMENT ON COLUMN business.platform_export_batch.import_status IS '导入状态，如 pending 或 imported。';
COMMENT ON COLUMN business.platform_export_batch.source_document_id IS '关联的公布文件声明 ID。';
COMMENT ON COLUMN business.platform_export_batch.import_batch_id IS '导入批次 ID。';
COMMENT ON COLUMN business.platform_export_batch.replaced_batch_id IS '被本批次替换的旧批次 ID。';
COMMENT ON COLUMN business.platform_export_batch.created_at IS '创建时间。';

COMMENT ON TABLE business.platform_export_row IS '平台导出快照行：原表行与字段原值。';
COMMENT ON COLUMN business.platform_export_row.id IS '行 ID。';
COMMENT ON COLUMN business.platform_export_row.batch_id IS '所属导出批次 ID。';
COMMENT ON COLUMN business.platform_export_row.source_row_no IS '原表行号。';
COMMENT ON COLUMN business.platform_export_row.uscc_raw IS '统一社会信用代码原值。';
COMMENT ON COLUMN business.platform_export_row.name_raw IS '企业名称原值。';
COMMENT ON COLUMN business.platform_export_row.district IS '区县原值。';
COMMENT ON COLUMN business.platform_export_row.province IS '省份原值。';
COMMENT ON COLUMN business.platform_export_row.city IS '城市原值。';
COMMENT ON COLUMN business.platform_export_row.reg_status IS '登记状态原值。';
COMMENT ON COLUMN business.platform_export_row.raw_fields IS '整行原值 JSON。';
COMMENT ON COLUMN business.platform_export_row.created_at IS '创建时间。';

SELECT to_regclass('business.enterprise_indicator_value') IS NOT NULL AS has_indicator_tables \gset
\if :has_indicator_tables
\ir economic-indicator-comments.sql
\ir indicator-calculation-comments.sql
\endif

SELECT to_regclass('business.auth_user') IS NOT NULL AS has_auth_tables \gset
\if :has_auth_tables
\ir auth-catalog-comments.sql
\endif

SELECT to_regclass('business.enterprise_visit') IS NOT NULL AS has_enterprise_history \gset
\if :has_enterprise_history
\ir enterprise-history-comments.sql
\endif

SELECT to_regclass('business.cultivation_application') IS NOT NULL AS has_cultivation \gset
\if :has_cultivation
\ir cultivation-comments.sql
\endif

SELECT EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'business' AND table_name = 'enterprise_indicator_value' AND column_name = 'source_uscc') AS has_indicator_source \gset
\if :has_indicator_source
\ir indicator-source-comments.sql
\endif
