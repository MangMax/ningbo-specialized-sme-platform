COMMENT ON TABLE business.enterprise_demand IS '企业诉求原单，同企同日可有多单。';
COMMENT ON COLUMN business.enterprise_demand.source_id IS '诉求原单号。';
COMMENT ON COLUMN business.enterprise_demand.enterprise_id IS '所属企业，身份待核时为空。';
COMMENT ON COLUMN business.enterprise_demand.type_ids IS '原单选择的类型编号。';
COMMENT ON COLUMN business.enterprise_demand.type_names IS '对应类型名称，字典缺项保留编号。';
COMMENT ON COLUMN business.enterprise_demand.remark IS '具体诉求。';
COMMENT ON COLUMN business.enterprise_demand.handling_status IS '办理状态。';
COMMENT ON COLUMN business.enterprise_demand.created_at IS '建单时间，不代表提出时间。';
COMMENT ON COLUMN business.enterprise_demand.updated_at IS '原单更新时间。';

COMMENT ON TABLE business.training_task IS '培训任务，每次培训一条。';
COMMENT ON COLUMN business.training_task.source_id IS '原任务号。';
COMMENT ON COLUMN business.training_task.name IS '培训名称。';
COMMENT ON COLUMN business.training_task.scheduled_at IS '任务计划时间。';
COMMENT ON COLUMN business.training_task.place IS '任务地点。';

COMMENT ON TABLE business.training_assignment IS '企业培训任务明细，不推断报名或签到。';
COMMENT ON COLUMN business.training_assignment.source_id IS '企业培训明细原单号。';
COMMENT ON COLUMN business.training_assignment.enterprise_id IS '所属企业，待核时为空。';
COMMENT ON COLUMN business.training_assignment.task_id IS '源任务号，允许源端缺失关联。';
COMMENT ON COLUMN business.training_assignment.training_time IS '企业明细培训时间。';
COMMENT ON COLUMN business.training_assignment.completion_state IS '0 未完成，1 已完成，其他待核。';

COMMENT ON TABLE business.service_team_task IS '企业服务团任务。';
COMMENT ON COLUMN business.service_team_task.source_id IS '服务任务号。';
COMMENT ON COLUMN business.service_team_task.enterprise_id IS '所属企业，待核时为空。';
COMMENT ON COLUMN business.service_team_task.organization IS '服务团机构。';
COMMENT ON COLUMN business.service_team_task.content IS '服务内容。';
COMMENT ON COLUMN business.service_team_task.submitted_at IS '任务提交时间。';
COMMENT ON COLUMN business.service_team_task.status IS '任务审核状态。';

COMMENT ON TABLE business.service_team_round IS '服务团对接及反馈轮次。';
COMMENT ON COLUMN business.service_team_round.source_id IS '本轮记录号。';
COMMENT ON COLUMN business.service_team_round.enterprise_id IS '本轮与任务均确认的企业，否则为空。';
COMMENT ON COLUMN business.service_team_round.task_id IS '原任务号。';
COMMENT ON COLUMN business.service_team_round.contacted_at IS '服务对接时间，不代表反馈提交时间。';
COMMENT ON COLUMN business.service_team_round.feedback IS '服务团反馈。';
COMMENT ON COLUMN business.service_team_round.status IS '本轮审核状态。';
COMMENT ON COLUMN business.service_team_round.opinion IS '处室意见。';

COMMENT ON TABLE business.visit_transfer_order IS '本系统试点走访流转单，按接收人独立办理。';
COMMENT ON COLUMN business.visit_transfer_order.id IS '流转单号。';
COMMENT ON COLUMN business.visit_transfer_order.batch_id IS '同次发起的幂等批次。';
COMMENT ON COLUMN business.visit_transfer_order.enterprise_id IS '发起时核实的企业。';
COMMENT ON COLUMN business.visit_transfer_order.visit_id IS '原走访号。';
COMMENT ON COLUMN business.visit_transfer_order.district_code IS '发起时区县。';
COMMENT ON COLUMN business.visit_transfer_order.sender_id IS '发起账号标识。';
COMMENT ON COLUMN business.visit_transfer_order.receiver_id IS '接收账号标识。';
COMMENT ON COLUMN business.visit_transfer_order.items IS '发起时选定的服务事项。';
COMMENT ON COLUMN business.visit_transfer_order.status IS '办理状态。';
COMMENT ON COLUMN business.visit_transfer_order.version IS '最新操作序号。';

COMMENT ON TABLE business.visit_transfer_event IS '走访流转操作历史，随业务事务追加。';
COMMENT ON COLUMN business.visit_transfer_event.order_id IS '流转单号。';
COMMENT ON COLUMN business.visit_transfer_event.version IS '单内操作序号。';
COMMENT ON COLUMN business.visit_transfer_event.action IS '流转动作。';
COMMENT ON COLUMN business.visit_transfer_event.actor_id IS '会话操作者标识。';
COMMENT ON COLUMN business.visit_transfer_event.acted_at IS '操作时间。';
COMMENT ON COLUMN business.visit_transfer_event.note IS '提交事项、补正、退回或取消理由、审核结果。';
