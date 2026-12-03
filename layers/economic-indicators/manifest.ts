import { ChartNoAxesColumn } from '@lucide/vue'
import { defineAppModule } from '../core/lib/core/module-registry'

export default defineAppModule({
  id: 'economic-indicators',
  name: '经济指标',
  dependsOn: ['core'],
  routes: ['/api/economic-indicators'],
  clientPages: [{ page: 'economic-indicators', paths: ['/economic-indicators'] }],
  nav: [{ title: '经济指标', url: '/economic-indicators', icon: ChartNoAxesColumn }],
})
