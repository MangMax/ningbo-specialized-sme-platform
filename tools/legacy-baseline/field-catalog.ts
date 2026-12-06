export type FieldDisposition =
  | 'target_module'
  | 'public_relation'
  | 'derived'
  | 'pending_review'

export type FieldDomainBoundary =
  | 'identity'
  | 'qualification'
  | 'cultivation'
  | 'lead_source'
  | 'economic_indicator'
  | 'innovation_profile'
  | 'mentoring_legacy_shadow'
  | 'contact_pii'
  | 'sync_meta'

export type FieldValueKind =
  | 'exact'
  | 'interval'
  | 'mixed_exact_and_interval'
  | 'text'
  | 'code'
  | 'boolean'
  | 'date'
  | 'pending'

export type FieldNullability =
  | 'not_null'
  | 'nullable'
  | 'all_null_deferred'
  | 'default_zero_unreliable'

export type FieldUnit =
  | 'wan_cny'
  | 'percent'
  | 'count'
  | 'year'
  | 'date'
  | 'none'
  | 'pending_unit'

export interface FieldYearBasis {
  kind: 'none' | 'relative_to_stat_year' | 'fixed_year' | 'multi_year_span' | 'pending'
  /** For 2026 statistical year: -3=2023(last2year), -2=2024(lastyear), -1=2025(thisyear), 0=2026(nextyear), +1=2027(next2year) */
  relativeOffset?: -3 | -2 | -1 | 0 | 1
  spanLengthYears?: number
  basisStatus: 'none' | 'actual' | 'unspecified_pending' | 'pending_formula'
}

export interface LegacyFieldSpec {
  ordinal: number
  sourceColumn: string
  sourceType: string
  disposition: FieldDisposition
  targetModule: string
  targetBinding: string
  targetType: string
  nullability: FieldNullability
  unit: FieldUnit
  yearBasis: FieldYearBasis
  valueKind: FieldValueKind
  domainBoundary: FieldDomainBoundary
  exportHeader: string | null
  pendingItems: readonly string[]
}

export interface JoinedExportExtraFieldSpec {
  sourceTable: 'enterprise_mentoring_detail_ai' | 'enterprise_cultivation_info'
  tableAlias: 'r1' | 'r2' | 'r3' | 'eci'
  sourceColumn: string
  exportHeader: string
  commentedOutInLegacySql: boolean
  disposition: FieldDisposition
  targetModule: string
  targetBinding: string
  targetType: string
  roundNumber?: 1 | 2 | 3
  selectionRule: string
  pendingItems: readonly string[]
}

export function resolveStatisticalWindow(statisticalYear = 2026): readonly [number, number, number, number, number] {
  return [
    statisticalYear - 3,
    statisticalYear - 2,
    statisticalYear - 1,
    statisticalYear,
    statisticalYear + 1,
  ]
}

export function resolveFieldYear(yearBasis: FieldYearBasis, statisticalYear = 2026): number | null {
  if (yearBasis.relativeOffset === undefined) return null
  return statisticalYear + yearBasis.relativeOffset
}

const NO_YEAR: FieldYearBasis = { kind: 'none', basisStatus: 'none' }

function relYear(
  relativeOffset: -3 | -2 | -1 | 0 | 1,
  basisStatus: FieldYearBasis['basisStatus'] = 'actual',
): FieldYearBasis {
  return { kind: 'relative_to_stat_year', relativeOffset, basisStatus }
}

function spanYear(
  relativeOffset: -1,
  spanLengthYears: number,
  basisStatus: FieldYearBasis['basisStatus'],
): FieldYearBasis {
  return { kind: 'multi_year_span', relativeOffset, spanLengthYears, basisStatus }
}

type CompactRow = [
  ordinal: number,
  sourceColumn: string,
  sourceType: string,
  disposition: FieldDisposition,
  targetModule: string,
  targetBinding: string,
  targetType: string,
  nullability: FieldNullability,
  unit: FieldUnit,
  yearBasis: FieldYearBasis,
  valueKind: FieldValueKind,
  domainBoundary: FieldDomainBoundary,
  exportHeader: string | null,
  pendingItems: readonly string[],
]

const RAW_147_ROWS: readonly CompactRow[] = [
  [1, 'id', 'int', 'target_module', 'sync-metadata', 'external_sync_record.source_pk', 'bigint', 'not_null', 'none', NO_YEAR, 'exact', 'sync_meta', null, []],
  [2, 'county', 'text', 'target_module', 'core', 'enterprise_directory.district_code', 'text', 'nullable', 'none', NO_YEAR, 'code', 'identity', '区县', ['non_ningbo_and_dirty_values_to_exception']],
  [3, 'region', 'text', 'target_module', 'core', 'enterprise_directory.township_code', 'text', 'nullable', 'none', NO_YEAR, 'code', 'identity', '乡镇街道', ['cross_district_township_must_validate_parent_code']],
  [4, 'enterprise_name', 'varchar(255)', 'target_module', 'core', 'enterprise.name', 'text', 'nullable', 'none', NO_YEAR, 'text', 'identity', '企业名称', []],
  [5, 'credit_code', 'varchar(255)', 'target_module', 'core', 'enterprise.uscc_norm', 'text', 'nullable', 'none', NO_YEAR, 'code', 'identity', '统一社会信用代码', ['missing_and_invalid_uscc_stay_pending']],
  [6, 'main_products', 'text', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.main_products', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '主要产品', []],
  [7, 'industry_code', 'varchar(255)', 'target_module', 'core', 'enterprise_directory.industry_code', 'text', 'nullable', 'none', NO_YEAR, 'code', 'identity', '行业代码', ['non_4_digit_gb_codes_to_exception']],
  [8, 'industry_name', 'varchar(255)', 'derived', 'core', 'enterprise_directory.industry_code -> enterprise_industry.name', 'text', 'nullable', 'none', NO_YEAR, 'text', 'identity', '行业名称', []],
  [9, 'registered_place', 'varchar(200)', 'target_module', 'core', "enterprise_address.address (kind='registered')", 'text', 'nullable', 'none', NO_YEAR, 'text', 'identity', '注册地址', []],
  [10, 'ip_type_i', 'varchar(500)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.class1_ip_summary', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', 'I类知识产权', []],
  [11, 'honors', 'varchar(500)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.honors_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '荣誉', []],
  [12, 'contact_number', 'varchar(50)', 'target_module', 'core-contact', 'enterprise_contact.telephone', 'text', 'nullable', 'none', NO_YEAR, 'text', 'contact_pii', '联系电话', ['pii_isolated_storage_and_redaction']],
  [13, 'financing', 'varchar(500)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.financing_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '融资情况', []],
  [14, 'external_investment', 'varchar(500)', 'pending_review', 'pending', 'deferred_all_null_column', 'pending', 'all_null_deferred', 'none', NO_YEAR, 'pending', 'innovation_profile', null, ['all_null_in_frozen_copy_confirm_before_creating_column']],
  [15, 'first_set', 'varchar(500)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.first_set_equipment_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '首台套', []],
  [16, 'first_edition', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.first_edition_software_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '首版次', []],
  [17, 'first_batch', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.first_batch_material_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '首批次', []],
  [18, 'is_introduced', 'varchar(10)', 'target_module', 'cultivation', 'cultivation_assessment.is_attraction_project', 'boolean', 'nullable', 'none', NO_YEAR, 'boolean', 'cultivation', '是否招引', []],
  [19, 'pinzhi_mark', 'varchar(100)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.zhejiang_made_certification_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '品字标', []],
  [20, 'revised_standard_quantity', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.revised_standard_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '修订标准数量', []],
  [21, 'listed_institutions', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.listing_status_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'innovation_profile', '上市及辅导机构', []],
  [22, 'R&D_name', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.rd_institution_summary', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', null, []],
  [23, 'R&D_count', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.rd_institution_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '研发机构数量', []],
  [24, 'R&D_count_national', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.national_rd_institution_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '国家级研发机构数量', []],
  [25, 'R&D_count_provincial', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.provincial_rd_institution_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '省级研发机构数量', []],
  [26, 'R&D_count_city', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.municipal_rd_institution_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '市级研发机构数量', []],
  [27, 'R&D_count_district', 'int', 'pending_review', 'pending', 'deferred_all_null_column', 'pending', 'all_null_deferred', 'count', NO_YEAR, 'pending', 'innovation_profile', null, ['all_null_in_frozen_copy_confirm_district_rd_stat']],
  [28, 'R&D_count_self_built', 'int unsigned', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.self_built_rd_institution_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', null, []],
  [29, 'asset_liability_ratio_thisyear', 'varchar(255)', 'pending_review', 'economic-indicators', "enterprise_indicator_value (metric='debtToAssetRatio', year=statYear-1)", 'numeric', 'nullable', 'pending_unit', relYear(-1, 'unspecified_pending'), 'exact', 'economic_indicator', '资产负债率（%）', ['mixed_decimal_and_percent_scale_needs_cleaning_rule', 'confirm_year_and_negative_or_gt100_rules']],
  [30, 'investment_project', 'decimal(20,2)', 'pending_review', 'innovation-profile', 'enterprise_innovation_profile.reported_investment_amount', 'numeric', 'nullable', 'pending_unit', NO_YEAR, 'exact', 'innovation_profile', null, ['confirm_currency_unit_wan_cny_vs_usd_and_max_vs_sum_aggregation']],
  [31, 'crets', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.authoritative_certifications_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '国外权威认证', []],
  [32, 'data_source', 'varchar(255)', 'pending_review', 'sync-metadata', 'external_sync_record.source_origin_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'sync_meta', null, ['confirm_undocumented_enum_code_4']],
  [33, 'enterprise_type', 'varchar(255)', 'public_relation', 'sme-roster', 'sme-roster public qualification read + pending non-roster labels', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'qualification', '企业类型', ['distinguish_qualification_from_cultivation', 'confirm_non_roster_labels_large_enterprise_and_single_champion']],
  [34, 'project_list', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.sci_tech_projects_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '科技项目', []],
  [35, 'high_tech_year', 'varchar(20)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.high_tech_designation_year', 'integer', 'nullable', 'year', { kind: 'fixed_year', basisStatus: 'unspecified_pending' }, 'exact', 'qualification', '高企年份', ['confirm_designation_year_vs_review_year']],
  [36, 'is_zjtx_catalog', 'varchar(10)', 'target_module', 'cultivation', 'cultivation_assessment.matches_development_catalog', 'boolean', 'nullable', 'none', NO_YEAR, 'boolean', 'cultivation', '是否在发展目录', []],
  [37, 'is_high_tech', 'varchar(255)', 'pending_review', 'pending', 'do_not_import_default_zero_column', 'pending', 'default_zero_unreliable', 'none', NO_YEAR, 'pending', 'qualification', null, ['all_rows_default_0_contradicts_high_tech_year']],
  [38, 'ip_type_examination', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.patent_substantive_examination_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '实质审查数量', []],
  [39, 'clue_source_1', 'varchar(255)', 'public_relation', 'lead-lists', 'lead-lists public export (verified row -> version.channel_code -> channel.name)', 'text', 'nullable', 'none', NO_YEAR, 'text', 'lead_source', '来源处室', ['do_not_fabricate_department_when_pool_unmatched']],
  [40, 'clue_source_2', 'text', 'public_relation', 'lead-lists', 'lead-lists public export (verified row -> version.series & source.file_id)', 'text', 'nullable', 'none', NO_YEAR, 'text', 'lead_source', '来源表名', ['multi_source_aggregation_rule_for_one_row_per_enterprise']],
  [41, 'enterprise_grade', 'varchar(30)', 'target_module', 'cultivation', "cultivation_assessment_grade (stage_kind='initial', grade_code)", 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', null, ['multi_value_fullwidth_comma_split_into_child_table']],
  [42, 'enterprise_grade_zfb', 'varchar(30)', 'target_module', 'cultivation', "cultivation_assessment_grade (stage_kind='visit', grade_code)", 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', null, []],
  [43, 'enterprise_grade_last', 'varchar(30)', 'derived', 'cultivation', 'derived from cultivation_membership excluding application library (5)', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', '企业分档（培育）', ['confirm_whether_purely_derived_or_allows_manual_override']],
  [44, 'remark', 'varchar(255)', 'target_module', 'cultivation', 'cultivation_assessment.remark', 'text', 'nullable', 'none', NO_YEAR, 'text', 'cultivation', '备注', []],
  [45, 'throw_exception', 'text', 'pending_review', 'pending', 'deferred_all_null_column', 'pending', 'all_null_deferred', 'none', NO_YEAR, 'pending', 'cultivation', null, ['all_null_in_frozen_copy_confirm_exception_workflow']],
  [46, 'confirm_exception', 'varchar(30)', 'pending_review', 'cultivation', 'cultivation_assessment.municipal_decision (conditional)', 'text', 'all_null_deferred', 'none', NO_YEAR, 'pending', 'cultivation', '市局判断结果', ['all_null_in_frozen_copy_confirm_municipal_decision_workflow']],
  [47, 'ip_type_i_quantity', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.class1_ip_count', 'integer', 'default_zero_unreliable', 'count', NO_YEAR, 'exact', 'innovation_profile', 'I类知识产权数量', ['default_0_must_not_overwrite_ip_type_i_text_evidence']],
  [48, 'revenue_scale_last2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear-3)", 'numeric', 'nullable', 'wan_cny', relYear(-3, 'actual'), 'exact', 'economic_indicator', '2023营收规模（万）', []],
  [49, 'revenue_scale_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear-2)", 'numeric', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'exact', 'economic_indicator', '2024营收规模（万）', []],
  [50, 'mainbusinessincome_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenue', year=statYear-2)", 'numeric', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, []],
  [51, 'revenue_growth_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenueGrowth', year=statYear-2)", 'numeric', 'nullable', 'percent', relYear(-2, 'actual'), 'exact', 'economic_indicator', '2024营收增幅%', []],
  [52, 'rd_cost_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpense', year=statYear-2)", 'numeric', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'exact', 'economic_indicator', '2024年研发费用', []],
  [53, 'R&D_percentage_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdRatio', year=statYear-2)", 'numeric', 'nullable', 'percent', relYear(-2, 'actual'), 'exact', 'economic_indicator', '2024年研发费用占比（%）', []],
  [54, 'revenue_scale_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear-1)", 'numeric', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'exact', 'economic_indicator', '2025营收规模（万）', []],
  [55, 'mainbusinessincome_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenue', year=statYear-1)", 'numeric', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, []],
  [56, 'revenue_growth_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenueGrowth', year=statYear-1)", 'numeric', 'nullable', 'percent', relYear(-1, 'actual'), 'exact', 'economic_indicator', '2025营收增幅%', []],
  [57, 'rd_cost_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpense', year=statYear-1)", 'numeric', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'exact', 'economic_indicator', '2025年研发费用', []],
  [58, 'R&D_percentage_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdRatio', year=statYear-1)", 'numeric', 'nullable', 'percent', relYear(-1, 'actual'), 'exact', 'economic_indicator', '2025年研发费用占比（%）', []],
  [59, 'insured_count', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.insured_employee_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '参保人数', []],
  [60, 'registered_capital', 'decimal(20,2)', 'pending_review', 'core-registration', 'enterprise_registration.registered_capital_amount + currency_code', 'numeric', 'nullable', 'pending_unit', NO_YEAR, 'exact', 'identity', '注册资本', ['confirm_currency_and_unit_wan_vs_yuan']],
  [61, 'industry_university', 'varchar(100)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.industry_academia_partners', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', '产学研合作单位', []],
  [62, 'industry_university_count', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.industry_academia_partner_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '产学研合作单位数量', []],
  [63, 'contact_person', 'varchar(30)', 'target_module', 'core-contact', 'enterprise_contact.contact_name', 'text', 'nullable', 'none', NO_YEAR, 'text', 'contact_pii', null, ['pii_isolated_storage_and_redaction']],
  [64, 'mobile', 'varchar(30)', 'target_module', 'core-contact', 'enterprise_contact.mobile_phone', 'text', 'nullable', 'none', NO_YEAR, 'text', 'contact_pii', null, ['pii_isolated_storage_and_redaction']],
  [65, 'brand_count', 'int', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.owned_brand_count', 'integer', 'nullable', 'count', NO_YEAR, 'exact', 'innovation_profile', '自主品牌数量', []],
  [66, 'avg_income_growth_2years', 'decimal(20,2)', 'pending_review', 'economic-indicators', "enterprise_indicator_value (metric='revenueTwoYearAverageGrowth')", 'numeric', 'nullable', 'percent', spanYear(-1, 2, 'pending_formula'), 'exact', 'economic_indicator', null, ['confirm_span_years_and_average_growth_formula']],
  [67, 'compound_revenue_growth_2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenueTwoYearCagr')", 'numeric', 'nullable', 'percent', spanYear(-1, 2, 'unspecified_pending'), 'exact', 'economic_indicator', '营收两年复合增长率', ['preserve_reported_value_do_not_overwrite_with_recalculation']],
  [68, 'submit_source', 'varchar(50)', 'pending_review', 'lead-lists', 'verified lead-list material type (conditional extension)', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'lead_source', '填报来源', ['confirm_conditional_extension_in_lead_list_contract']],
  [69, 'establish_date', 'date', 'target_module', 'core-registration', 'enterprise_registration.established_on', 'date', 'nullable', 'date', NO_YEAR, 'date', 'identity', '企业成立时间', []],
  [70, 'business_income_lastyear', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear-2, interval)", 'interval_code', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'interval', 'economic_indicator', '2024年营业收入（区间）', ['confirm_interval_endpoint_inclusivity']],
  [71, 'business_income_growth_lastyear', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenueGrowth', year=statYear-2, interval)", 'interval_code', 'nullable', 'percent', relYear(-2, 'actual'), 'interval', 'economic_indicator', '2024年营业收入增长率（区间）', ['confirm_interval_endpoint_inclusivity']],
  [72, 'business_income_thisyear', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear-1, interval)", 'interval_code', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'interval', 'economic_indicator', '2025年营业收入（区间）', ['confirm_interval_endpoint_inclusivity']],
  [73, 'business_income_growth_thisyear', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenueGrowth', year=statYear-1, interval)", 'interval_code', 'nullable', 'percent', relYear(-1, 'actual'), 'interval', 'economic_indicator', '2025年营业收入增长率（区间）', ['confirm_interval_endpoint_inclusivity']],
  [74, 'two_year_average_revenue_growth', 'varchar(30)', 'pending_review', 'pending', 'source_retained_pending_formula_verification', 'pending', 'nullable', 'pending_unit', spanYear(-1, 2, 'pending_formula'), 'pending', 'economic_indicator', null, ['contradicts_col66_and_mostly_matches_col67_confirm_formula_before_mapping']],
  [75, 'asset_liability_ratio_thisyear_interval', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='debtToAssetRatio', year=statYear-1, interval)", 'interval_code', 'nullable', 'percent', relYear(-1, 'actual'), 'interval', 'economic_indicator', '2025年资产负债率（区间）', []],
  [76, 'two_year_average_revenue_growth_interval', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenueTwoYearCagr', interval)", 'interval_code', 'nullable', 'percent', spanYear(-1, 2, 'unspecified_pending'), 'interval', 'economic_indicator', '营收两年复合增长率（区间）', ['confirm_span_years_for_cagr_interval']],
  [77, 'RD_expenses_lastyear', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpense', year=statYear-2, interval)", 'interval_code', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'interval', 'economic_indicator', '2024年研发费用（区间）', []],
  [78, 'RD_expenses_thisyear', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpense', year=statYear-1, interval)", 'interval_code', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'interval', 'economic_indicator', '2025年研发费用（区间）', []],
  [79, 'RD_percentage_thisyear_interval', 'varchar(255)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdRatio', year=statYear-1, interval)", 'interval_code', 'nullable', 'percent', relYear(-1, 'actual'), 'interval', 'economic_indicator', '2025年研发费用占比（区间）', []],
  [80, 'RD_percentage_lastyear_interval', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdRatio', year=statYear-2, interval)", 'interval_code', 'nullable', 'percent', relYear(-2, 'actual'), 'interval', 'economic_indicator', '2024年研发费用占比（区间）', []],
  [81, 'category_1', 'varchar(20)', 'pending_review', 'lead-lists', 'lead_list_row prefill status (conditional extension)', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'lead_source', '分类1（数据预填情况）', ['confirm_conditional_extension_on_lead_list_row']],
  [82, 'category_2', 'varchar(20)', 'pending_review', 'lead-lists', 'lead_list_version distribution batch (conditional extension)', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'lead_source', '分类2（名单下发批次）', ['confirm_conditional_extension_on_lead_list_version']],
  [83, 'source_clue', 'text', 'derived', 'lead-lists', 'derived query summary from lead-lists and enterprise features (legacy text read-only reference)', 'text', 'nullable', 'none', NO_YEAR, 'text', 'lead_source', '来源线索/优质特征', ['confirm_dynamic_composition_formula_vs_legacy_text']],
  [84, 'chain_rating', 'varchar(20)', 'target_module', 'cultivation', 'cultivation_assessment.industry_chain_rating_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', '链品评级', []],
  [85, 'local_judgement', 'varchar(255)', 'target_module', 'cultivation', 'cultivation_assessment.local_judgement_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'cultivation', '属地判断结果', []],
  [86, 'chain_product_attribute', 'varchar(10)', 'pending_review', 'cultivation', 'cultivation_assessment.industry_chain_attribute_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', null, ['confirm_business_meaning_of_enum_A_and_B']],
  [87, 'tags', 'varchar(255)', 'target_module', 'cultivation', 'cultivation_assessment.has_risk_warning', 'boolean', 'nullable', 'none', NO_YEAR, 'boolean', 'cultivation', null, []],
  [88, 'belong_to_library', 'varchar(255)', 'target_module', 'cultivation', 'cultivation_membership.program_id -> cultivation_program.id', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', null, ['distinguish_cultivation_from_qualification', 'confirm_abnormal_library_code_45_rows']],
  [89, 'belong_gradient', 'varchar(255)', 'pending_review', 'cultivation', 'deferred_all_null_column (cultivation_stage.id)', 'pending', 'all_null_deferred', 'none', NO_YEAR, 'pending', 'cultivation', null, ['all_null_in_frozen_copy_confirm_gradient_feature_scope']],
  [90, 'rd_expense_2year', 'varchar(30)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpenseTwoYearTotal', year=statYear-1, span=2)", 'numeric', 'nullable', 'wan_cny', spanYear(-1, 2, 'actual'), 'mixed_exact_and_interval', 'economic_indicator', '两年研究开发费合计', ['contains_both_exact_numbers_and_interval_buckets']],
  [91, 'declaration_type', 'varchar(30)', 'pending_review', 'cultivation', 'cultivation_assessment.reported_application_type_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', '申报类型', ['confirm_canonical_enum_mapping_for_11_legacy_values_and_em_discrepancy']],
  [92, 'mentor_in_charge', 'varchar(50)', 'target_module', 'cultivation', 'cultivation_assessment.reported_advisor_name', 'text', 'nullable', 'none', NO_YEAR, 'text', 'cultivation', '辅导负责人', ['advisor_person_name_subject_to_privacy_redaction']],
  [93, 'potential_level', 'varchar(50)', 'target_module', 'cultivation', 'cultivation_assessment.potential_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'cultivation', '潜力等级', []],
  [94, 'cooperation_degree', 'varchar(50)', 'target_module', 'cultivation', 'cultivation_assessment.cooperation_level_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', '企业配合度', ['slash_placeholder_maps_to_null_or_exception']],
  [95, 'mentoring_time_r1', 'date', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r1.mentoring_time from mentoring_session', 'timestamptz', 'nullable', 'date', NO_YEAR, 'date', 'mentoring_legacy_shadow', null, []],
  [96, 'existing_problems_r1', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r1.issue_description from mentoring_session', 'text', 'nullable', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [97, 'next_step_suggestions_r1', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r1.next_step_suggestion from mentoring_session', 'text', 'nullable', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [98, 'organizer_opinion_r1', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r1.organizer_opinion from mentoring_session', 'text', 'nullable', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [99, 'office_opinion_r1', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r1.department_opinion from mentoring_session', 'text', 'all_null_deferred', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [100, 'mentoring_time_r2', 'date', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r2.mentoring_time from mentoring_session', 'timestamptz', 'nullable', 'date', NO_YEAR, 'date', 'mentoring_legacy_shadow', null, []],
  [101, 'existing_problems_r2', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r2.issue_description from mentoring_session', 'text', 'nullable', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [102, 'next_step_suggestions_r2', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r2.next_step_suggestion from mentoring_session', 'text', 'nullable', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [103, 'organizer_opinion_r2', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r2.organizer_opinion from mentoring_session', 'text', 'nullable', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [104, 'office_opinion_r2', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r2.department_opinion from mentoring_session', 'text', 'all_null_deferred', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [105, 'mentoring_time_r3', 'date', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r3.mentoring_time from mentoring_session', 'timestamptz', 'all_null_deferred', 'date', NO_YEAR, 'date', 'mentoring_legacy_shadow', null, []],
  [106, 'existing_problems_r3', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r3.issue_description from mentoring_session', 'text', 'all_null_deferred', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [107, 'next_step_suggestions_r3', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r3.next_step_suggestion from mentoring_session', 'text', 'all_null_deferred', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [108, 'organizer_opinion_r3', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r3.organizer_opinion from mentoring_session', 'text', 'all_null_deferred', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [109, 'office_opinion_r3', 'text', 'derived', 'cultivation-mentoring', 'legacy shadow only; export reads r3.department_opinion from mentoring_session', 'text', 'all_null_deferred', 'none', NO_YEAR, 'text', 'mentoring_legacy_shadow', null, []],
  [110, 'appraisal', 'varchar(255)', 'target_module', 'cultivation', 'cultivation_assessment.appraisal_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'cultivation', '鉴定', []],
  [111, 'is_manufacturing', 'varchar(20)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.is_manufacturer', 'boolean', 'nullable', 'none', NO_YEAR, 'boolean', 'innovation_profile', null, []],
  [112, 'scale', 'varchar(20)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.industrial_scale_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'innovation_profile', null, []],
  [113, 'workLinkage', 'int', 'pending_review', 'pending', 'read enterprise_linkage_record instead of all-null ezs int column', 'pending', 'all_null_deferred', 'none', NO_YEAR, 'pending', 'cultivation', null, ['all_null_int_in_frozen_copy_use_enterprise_linkage_record']],
  [114, 'trigger_level', 'varchar(100)', 'target_module', 'cultivation', 'cultivation_assessment.miit_alert_level_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', '工信部触发级别', []],
  [115, 'has_potential_risk', 'varchar(100)', 'target_module', 'cultivation', 'cultivation_assessment.miit_risk_type_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', '工信部提示是否存在潜在风险', ['do_not_coerce_risk_category_text_to_boolean']],
  [116, 'technology_description', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.sci_tech_innovation_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', null, []],
  [117, 'techbology_rating', 'varchar(255)', 'target_module', 'cultivation', 'cultivation_assessment.innovation_grade_code', 'enum_code', 'nullable', 'none', NO_YEAR, 'code', 'cultivation', null, []],
  [118, 'highlights', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.highlights_note', 'text', 'nullable', 'none', NO_YEAR, 'text', 'innovation_profile', null, []],
  [119, 'main_income_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenue', year=statYear-2, supplement source)", 'numeric', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, ['preserve_separate_source_candidate_from_col50']],
  [120, 'main_income_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenue', year=statYear-1, supplement source)", 'numeric', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, ['preserve_separate_source_candidate_from_col55']],
  [121, 'isNationalScienceAwards', 'varchar(255)', 'target_module', 'innovation-profile', 'enterprise_innovation_profile.has_national_science_award', 'boolean', 'nullable', 'none', NO_YEAR, 'boolean', 'innovation_profile', null, []],
  [122, 'rd_staff_count_last2year', 'int unsigned', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdStaff', year=statYear-3)", 'integer', 'nullable', 'count', relYear(-3, 'actual'), 'exact', 'economic_indicator', null, []],
  [123, 'rd_staff_count_lastyear', 'int unsigned', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdStaff', year=statYear-2)", 'integer', 'nullable', 'count', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, []],
  [124, 'rd_staff_count_thisyear', 'int unsigned', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdStaff', year=statYear-1)", 'integer', 'nullable', 'count', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, []],
  [125, 'rd_staff_ratio_last2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdStaffShare', year=statYear-3)", 'numeric', 'nullable', 'percent', relYear(-3, 'actual'), 'exact', 'economic_indicator', null, []],
  [126, 'rd_staff_ratio_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdStaffShare', year=statYear-2)", 'numeric', 'nullable', 'percent', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, []],
  [127, 'rd_staff_ratio_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdStaffShare', year=statYear-1)", 'numeric', 'nullable', 'percent', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, []],
  [128, 'main_revenue_ratio_last2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueShare', year=statYear-3)", 'numeric', 'nullable', 'percent', relYear(-3, 'actual'), 'exact', 'economic_indicator', null, []],
  [129, 'main_revenue_ratio_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueShare', year=statYear-2)", 'numeric', 'nullable', 'percent', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, []],
  [130, 'main_revenue_ratio_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueShare', year=statYear-1)", 'numeric', 'nullable', 'percent', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, []],
  [131, 'main_revenue_growth_last2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueGrowth', year=statYear-3)", 'numeric', 'nullable', 'percent', relYear(-3, 'actual'), 'exact', 'economic_indicator', null, []],
  [132, 'main_revenue_growth_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueGrowth', year=statYear-2)", 'numeric', 'nullable', 'percent', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, []],
  [133, 'main_revenue_growth_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueGrowth', year=statYear-1)", 'numeric', 'nullable', 'percent', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, []],
  [134, 'asset_total_last2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='assets', year=statYear-3)", 'numeric', 'nullable', 'wan_cny', relYear(-3, 'actual'), 'exact', 'economic_indicator', null, []],
  [135, 'asset_total_lastyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='assets', year=statYear-2)", 'numeric', 'nullable', 'wan_cny', relYear(-2, 'actual'), 'exact', 'economic_indicator', null, []],
  [136, 'asset_total_thisyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='assets', year=statYear-1)", 'numeric', 'nullable', 'wan_cny', relYear(-1, 'actual'), 'exact', 'economic_indicator', null, []],
  [137, 'revenue_scale_nextyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear, basis=unspecified)", 'numeric', 'nullable', 'wan_cny', relYear(0, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_actual_vs_forecast_basis_for_nextyear']],
  [138, 'revenue_scale_next2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='revenue', year=statYear+1, basis=unspecified)", 'numeric', 'all_null_deferred', 'wan_cny', relYear(1, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_forecast_basis_for_next2year']],
  [139, 'mainbusinessincome_nextyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenue', year=statYear, basis=unspecified)", 'numeric', 'nullable', 'wan_cny', relYear(0, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_actual_vs_forecast_basis_for_nextyear']],
  [140, 'mainbusinessincome_next2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenue', year=statYear+1, basis=unspecified)", 'numeric', 'nullable', 'wan_cny', relYear(1, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_forecast_basis_for_next2year']],
  [141, 'main_revenue_ratio_nextyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueShare', year=statYear, basis=unspecified)", 'numeric', 'all_null_deferred', 'percent', relYear(0, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_actual_vs_forecast_basis_for_nextyear']],
  [142, 'main_revenue_ratio_next2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='mainRevenueShare', year=statYear+1, basis=unspecified)", 'numeric', 'nullable', 'percent', relYear(1, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_forecast_basis_for_next2year']],
  [143, 'asset_liability_ratio_nextyear', 'varchar(255)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='debtToAssetRatio', year=statYear, basis=unspecified)", 'numeric', 'all_null_deferred', 'percent', relYear(0, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_actual_vs_forecast_basis_for_nextyear']],
  [144, 'asset_liability_ratio_next2year', 'varchar(255)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='debtToAssetRatio', year=statYear+1, basis=unspecified)", 'numeric', 'nullable', 'percent', relYear(1, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_forecast_basis_for_next2year']],
  [145, 'rd_cost_nextyear', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpense', year=statYear, basis=unspecified)", 'numeric', 'nullable', 'wan_cny', relYear(0, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_actual_vs_forecast_basis_for_nextyear']],
  [146, 'rd_cost_next2year', 'decimal(20,2)', 'target_module', 'economic-indicators', "enterprise_indicator_value (metric='rdExpense', year=statYear+1, basis=unspecified)", 'numeric', 'all_null_deferred', 'wan_cny', relYear(1, 'unspecified_pending'), 'exact', 'economic_indicator', null, ['confirm_forecast_basis_for_next2year']],
  [147, 'recommended_batch', 'int', 'target_module', 'cultivation', 'cultivation_assessment.recommended_batch_number', 'integer', 'nullable', 'none', NO_YEAR, 'exact', 'cultivation', null, ['does_not_auto_generate_official_declaration_or_recognition']],
]

export const LEGACY_147_FIELD_CATALOG: readonly LegacyFieldSpec[] = RAW_147_ROWS.map(([
  ordinal,
  sourceColumn,
  sourceType,
  disposition,
  targetModule,
  targetBinding,
  targetType,
  nullability,
  unit,
  yearBasis,
  valueKind,
  domainBoundary,
  exportHeader,
  pendingItems,
]) => ({
  ordinal,
  sourceColumn,
  sourceType,
  disposition,
  targetModule,
  targetBinding,
  targetType,
  nullability,
  unit,
  yearBasis,
  valueKind,
  domainBoundary,
  exportHeader,
  pendingItems,
}))

const MENTORING_ROUND_FIELDS = [
  { col: 'mentoring_time', target: 'mentoring_session.conducted_at', type: 'timestamptz', label: '辅导时间' },
  { col: 'issue_description', target: 'mentoring_session.issue_description', type: 'text', label: '存在问题' },
  { col: 'next_step_suggestion', target: 'mentoring_session.recommended_actions', type: 'text', label: '下一步辅导建议' },
  { col: 'organizer_opinion', target: 'mentoring_session.case_officer_opinion', type: 'text', label: '承办人意见' },
  { col: 'department_opinion', target: 'mentoring_session.department_opinion', type: 'text', label: '处室意见' },
] as const

const ROUND_LABELS: Record<1 | 2 | 3, string> = { 1: '第一轮', 2: '第二轮', 3: '第三轮' }

export const JOINED_EXPORT_EXTRA_FIELDS: readonly JoinedExportExtraFieldSpec[] = [
  ...([1, 2, 3] as const).flatMap((round) => {
    const alias = (`r${round}`) as 'r1' | 'r2' | 'r3'
    return MENTORING_ROUND_FIELDS.map(f => ({
      sourceTable: 'enterprise_mentoring_detail_ai' as const,
      tableAlias: alias,
      sourceColumn: f.col,
      exportHeader: `${f.label}（${ROUND_LABELS[round]}）`,
      commentedOutInLegacySql: false,
      disposition: 'target_module' as const,
      targetModule: 'cultivation-mentoring',
      targetBinding: `${f.target} (round=${round})`,
      targetType: f.type,
      roundNumber: round,
      selectionRule: 'latest enterprise_mentoring by (declare_year DESC, id DESC) then latest detail_ai by (mentoring_time DESC, id DESC)',
      pendingItems: [] as const,
    }))
  }),
  {
    sourceTable: 'enterprise_cultivation_info',
    tableAlias: 'eci',
    sourceColumn: 'little_giant_batch',
    exportHeader: '培育批次',
    commentedOutInLegacySql: true,
    disposition: 'pending_review',
    targetModule: 'cultivation',
    targetBinding: 'cultivation_membership / batch (requires one-enterprise-per-row aggregation)',
    targetType: 'text',
    selectionRule: 'commented out in legacy SQL; raw LEFT JOIN on eci.credit_code causes 1:N row expansion',
    pendingItems: ['define_multi_row_aggregation_before_re_enabling_export'],
  },
  {
    sourceTable: 'enterprise_cultivation_info',
    tableAlias: 'eci',
    sourceColumn: 'xiaojuren_remark',
    exportHeader: '小巨人备注',
    commentedOutInLegacySql: true,
    disposition: 'pending_review',
    targetModule: 'cultivation',
    targetBinding: 'cultivation_membership / remark (requires one-enterprise-per-row aggregation)',
    targetType: 'text',
    selectionRule: 'commented out in legacy SQL; raw LEFT JOIN on eci.credit_code causes 1:N row expansion',
    pendingItems: ['define_multi_row_aggregation_before_re_enabling_export'],
  },
]

export interface ExpectedExportProjectionColumn {
  ordinal: number
  tableAlias: 'ezs' | 'r1' | 'r2' | 'r3' | 'eci'
  sourceColumn: string
  exportHeader: string
  commentedOut: boolean
}

const EXPECTED_ACTIVE_PROJECTION_SPECS: readonly [tableAlias: 'ezs' | 'r1' | 'r2' | 'r3', sourceColumn: string, exportHeader: string][] = [
  ['ezs', 'county', '区县'],
  ['ezs', 'region', '乡镇街道'],
  ['ezs', 'enterprise_name', '企业名称'],
  ['ezs', 'credit_code', '统一社会信用代码'],
  ['ezs', 'chain_rating', '链品评级'],
  ['ezs', 'main_products', '主要产品'],
  ['ezs', 'industry_code', '行业代码'],
  ['ezs', 'industry_name', '行业名称'],
  ['ezs', 'registered_place', '注册地址'],
  ['ezs', 'revenue_scale_last2year', '2023营收规模（万）'],
  ['ezs', 'revenue_scale_lastyear', '2024营收规模（万）'],
  ['ezs', 'business_income_lastyear', '2024年营业收入（区间）'],
  ['ezs', 'revenue_growth_lastyear', '2024营收增幅%'],
  ['ezs', 'business_income_growth_lastyear', '2024年营业收入增长率（区间）'],
  ['ezs', 'revenue_scale_thisyear', '2025营收规模（万）'],
  ['ezs', 'business_income_thisyear', '2025年营业收入（区间）'],
  ['ezs', 'revenue_growth_thisyear', '2025营收增幅%'],
  ['ezs', 'business_income_growth_thisyear', '2025年营业收入增长率（区间）'],
  ['ezs', 'compound_revenue_growth_2year', '营收两年复合增长率'],
  ['ezs', 'two_year_average_revenue_growth_interval', '营收两年复合增长率（区间）'],
  ['ezs', 'rd_cost_lastyear', '2024年研发费用'],
  ['ezs', 'RD_expenses_lastyear', '2024年研发费用（区间）'],
  ['ezs', 'R&D_percentage_lastyear', '2024年研发费用占比（%）'],
  ['ezs', 'RD_percentage_lastyear_interval', '2024年研发费用占比（区间）'],
  ['ezs', 'rd_cost_thisyear', '2025年研发费用'],
  ['ezs', 'RD_expenses_thisyear', '2025年研发费用（区间）'],
  ['ezs', 'R&D_percentage_thisyear', '2025年研发费用占比（%）'],
  ['ezs', 'RD_percentage_thisyear_interval', '2025年研发费用占比（区间）'],
  ['ezs', 'rd_expense_2year', '两年研究开发费合计'],
  ['ezs', 'ip_type_i', 'I类知识产权'],
  ['ezs', 'ip_type_i_quantity', 'I类知识产权数量'],
  ['ezs', 'ip_type_examination', '实质审查数量'],
  ['ezs', 'honors', '荣誉'],
  ['ezs', 'contact_number', '联系电话'],
  ['ezs', 'financing', '融资情况'],
  ['ezs', 'first_set', '首台套'],
  ['ezs', 'first_edition', '首版次'],
  ['ezs', 'first_batch', '首批次'],
  ['ezs', 'is_introduced', '是否招引'],
  ['ezs', 'pinzhi_mark', '品字标'],
  ['ezs', 'revised_standard_quantity', '修订标准数量'],
  ['ezs', 'listed_institutions', '上市及辅导机构'],
  ['ezs', 'R&D_count', '研发机构数量'],
  ['ezs', 'R&D_count_national', '国家级研发机构数量'],
  ['ezs', 'R&D_count_provincial', '省级研发机构数量'],
  ['ezs', 'R&D_count_city', '市级研发机构数量'],
  ['ezs', 'asset_liability_ratio_thisyear', '资产负债率（%）'],
  ['ezs', 'asset_liability_ratio_thisyear_interval', '2025年资产负债率（区间）'],
  ['ezs', 'crets', '国外权威认证'],
  ['ezs', 'enterprise_type', '企业类型'],
  ['ezs', 'enterprise_grade_last', '企业分档（培育）'],
  ['ezs', 'project_list', '科技项目'],
  ['ezs', 'high_tech_year', '高企年份'],
  ['ezs', 'is_zjtx_catalog', '是否在发展目录'],
  ['ezs', 'clue_source_1', '来源处室'],
  ['ezs', 'clue_source_2', '来源表名'],
  ['ezs', 'registered_capital', '注册资本'],
  ['ezs', 'insured_count', '参保人数'],
  ['ezs', 'industry_university', '产学研合作单位'],
  ['ezs', 'industry_university_count', '产学研合作单位数量'],
  ['ezs', 'brand_count', '自主品牌数量'],
  ['ezs', 'submit_source', '填报来源'],
  ['ezs', 'establish_date', '企业成立时间'],
  ['ezs', 'category_1', '分类1（数据预填情况）'],
  ['ezs', 'category_2', '分类2（名单下发批次）'],
  ['ezs', 'source_clue', '来源线索/优质特征'],
  ['ezs', 'local_judgement', '属地判断结果'],
  ['ezs', 'remark', '备注'],
  ['ezs', 'confirm_exception', '市局判断结果'],
  ['ezs', 'declaration_type', '申报类型'],
  ['ezs', 'mentor_in_charge', '辅导负责人'],
  ['ezs', 'potential_level', '潜力等级'],
  ['ezs', 'cooperation_degree', '企业配合度'],
  ['r1', 'mentoring_time', '辅导时间（第一轮）'],
  ['r1', 'issue_description', '存在问题（第一轮）'],
  ['r1', 'next_step_suggestion', '下一步辅导建议（第一轮）'],
  ['r1', 'organizer_opinion', '承办人意见（第一轮）'],
  ['r1', 'department_opinion', '处室意见（第一轮）'],
  ['r2', 'mentoring_time', '辅导时间（第二轮）'],
  ['r2', 'issue_description', '存在问题（第二轮）'],
  ['r2', 'next_step_suggestion', '下一步辅导建议（第二轮）'],
  ['r2', 'organizer_opinion', '承办人意见（第二轮）'],
  ['r2', 'department_opinion', '处室意见（第二轮）'],
  ['r3', 'mentoring_time', '辅导时间（第三轮）'],
  ['r3', 'issue_description', '存在问题（第三轮）'],
  ['r3', 'next_step_suggestion', '下一步辅导建议（第三轮）'],
  ['r3', 'organizer_opinion', '承办人意见（第三轮）'],
  ['r3', 'department_opinion', '处室意见（第三轮）'],
  ['ezs', 'appraisal', '鉴定'],
  ['ezs', 'trigger_level', '工信部触发级别'],
  ['ezs', 'has_potential_risk', '工信部提示是否存在潜在风险'],
]

const EXPECTED_COMMENTED_PROJECTION_SPECS: readonly [tableAlias: 'eci', sourceColumn: string, exportHeader: string][] = [
  ['eci', 'little_giant_batch', '培育批次'],
  ['eci', 'xiaojuren_remark', '小巨人备注'],
]

export const EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION: readonly ExpectedExportProjectionColumn[] = EXPECTED_ACTIVE_PROJECTION_SPECS.map(
  ([tableAlias, sourceColumn, exportHeader], idx) => ({
    ordinal: idx + 1,
    tableAlias,
    sourceColumn,
    exportHeader,
    commentedOut: false,
  }),
)

export const EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION: readonly ExpectedExportProjectionColumn[] = EXPECTED_COMMENTED_PROJECTION_SPECS.map(
  ([tableAlias, sourceColumn, exportHeader], idx) => ({
    ordinal: idx + 1,
    tableAlias,
    sourceColumn,
    exportHeader,
    commentedOut: true,
  }),
)
