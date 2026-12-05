import { ChartNoAxesColumn } from '@lucide/vue'
import { defineAppModule } from '../core/lib/core/module-registry'

export default defineAppModule({
  id: 'economic-indicators',
  name: '经济指标',
  dependsOn: ['core', 'sme-roster'],
  routes: ['/api/economic-indicators'],
  clientPages: [{ page: 'economic-indicators', paths: ['/economic-indicators'] }, { page: 'indicator-workbook', paths: ['/indicator-workbook'] }, { page: 'enterprise-panorama', paths: ['/enterprise-panorama'] }],
  nav: [{ title: '经济指标', url: '/economic-indicators', icon: ChartNoAxesColumn }, { title: '企业综合查询', url: '/enterprise-panorama', icon: ChartNoAxesColumn }],
})
