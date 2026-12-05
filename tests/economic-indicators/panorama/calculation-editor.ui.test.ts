// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Editor from '../../../layers/economic-indicators/app/components/PanoramaExpressionEditor.vue'
import { calculationResult, joinPanoramaExpression, readCalculation, splitPanoramaExpression } from '../../../layers/economic-indicators/lib/panorama-calculation'
import { parseExpression } from '../../../layers/economic-indicators/lib/panorama-expression'

const comparison = '([营业收入 2025 年] - [营业收入 2024 年]) / ([营业收入 2024 年] + [营业收入 2023 年]) > 10 / 100'

it('reopens a ratio with independently editable numerator, denominator and percentage threshold', async () => {
  const editor = mount(Editor, { props: { id: 'calculation', year: 2026, modelValue: comparison } })
  try {
    const toggles = editor.findAll('button[aria-controls^="calculation-step-"]')
    expect(toggles.slice(0, 2).map(toggle => toggle.attributes('aria-expanded') === 'true')).toEqual([false, false])
    await toggles[0]!.trigger('click')
    expect(toggles.slice(0, 2).map(toggle => toggle.attributes('aria-expanded') === 'true')).toEqual([true, false])
    await toggles[1]!.trigger('click')
    expect(toggles.slice(0, 2).map(toggle => toggle.attributes('aria-expanded') === 'true')).toEqual([false, true])
    expect(editor.get('[aria-label="步骤 1 左项"]').text()).toBe('营业收入')
    expect(editor.get('[aria-label="步骤 3 左项"]').text()).toBe('步骤 1 的结果')
    expect(editor.get('[aria-label="比较右侧"]').text()).toBe('百分比')
    expect(editor.get('[aria-label="算式预览"]').text()).toBe('(2025 年营业收入 − 2024 年营业收入) ÷ (2024 年营业收入 + 2023 年营业收入) > 10%')
    expect(editor.findAll('[aria-label^="删除步骤"]')).toHaveLength(3)
    const threshold = editor.get<HTMLInputElement>('input[aria-label="比较右侧输入值"]')
    expect(threshold.element.value).toBe('10')
    await threshold.setValue('15')
    expect(editor.emitted('update:modelValue')).toBeUndefined()
    await editor.findAll('button').find(b => b.text() === '完成算式')!.trigger('click')
    expect(editor.emitted('update:modelValue')?.[0]).toEqual([comparison.replace('10 / 100', '15 / 100')])
    expect(editor.emitted('done')).toHaveLength(1)
  } finally { editor.unmount() }
})

it('lets users undo deletion of a referenced step and leave without applying a change', async () => {
  const editor = mount(Editor, { props: { id: 'calculation', year: 2026, modelValue: comparison } })
  try {
    await editor.get('[aria-label="删除步骤 1"]').trigger('click')
    expect(editor.get('[role="alert"]').text()).toContain('引用的步骤已删除')
    await editor.findAll('button').find(b => b.text() === '撤销删除')!.trigger('click')
    expect(editor.find('[role="alert"]').exists()).toBe(false)
    await editor.findAll('button').find(b => b.text() === '放弃算式')!.trigger('click')
    expect(editor.emitted('cancel')).toHaveLength(1)
    expect(editor.emitted('update:modelValue')).toBeUndefined()
  } finally { editor.unmount() }
})

it('keeps grouping, quoted text, comparisons between two calculated results and fixed historic years', () => {
  const source = '(("宁波" = [企业名称] 或 [区县] != "A\\"B") 且 [营业收入 2019 年] > -5) 或 ' + comparison
  const reopened = splitPanoramaExpression(source)
  expect(parseExpression(joinPanoramaExpression(reopened))).toEqual(parseExpression(source))
  const binary = '[营业收入 2020 年] / (1 + 2) < [研发费用 2022 年] * (5 - 3)'
  expect(parseExpression(calculationResult(readCalculation(binary, 2026)))).toEqual(parseExpression(binary))
})
