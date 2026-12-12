import { taskCenterUiKey } from '#core/app/task-center-ui'
import { rosterTaskUi } from '#sme-roster/app/task-center-ui'
import { installApplicationUi } from '../../lib/install-application-ui'

export default defineNuxtPlugin({
  name: 'app-modules',
  enforce: 'pre',
  setup({ vueApp }) {
    installApplicationUi()
    vueApp.provide(taskCenterUiKey, { 'sme-roster': rosterTaskUi })
  },
})
