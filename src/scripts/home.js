import { $, start, life } from './app.js'
import { api } from './api.js'

start((user, can) => {
  $('#roles').textContent = '全局角色 · ' + (user.roles.join('、') || '未分配')
  if (!can('read')) return
  async function count() {
    $('#retry').hidden = true
    try { $('#total').textContent = (await api('directory?page=1&size=1',{signal:life.signal})).total }
    catch { $('#total').textContent = '—'; $('#retry').hidden = false }
  }
  $('#retry').onclick = count
  count()
})
