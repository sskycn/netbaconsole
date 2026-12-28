import { $, start, params, life, problem, node } from './app.js'
import { api, all, Failure } from './api.js'
import { userEditor } from './editor.js'

start(async (_,can) => {
  const id = params.get('id')
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new Failure(404)
  params.delete('id')
  $('#back').href += '?' + params
  const path = 'identities/'+id
  const edit = userEditor(()=>load().catch(problem))
  async function load() {
    const [user,profile,roles] = await Promise.all([api(path),api(path+'/profile'),can('policy')?all(path+'/roles',life.signal):[]])
    $('#name').textContent = user.username
    $('#id').textContent = user.id
    $('#display').textContent = profile.display_name || '—'
    $('#status').textContent = user.status==='active'?'启用':'停用'
    $('#memberships').replaceChildren(...roles.map(r=>node('span',r.name,'nb-tag nb-tag-primary')))
    if (!roles.length) $('#memberships').textContent = '未分配'
    $('#edit').onclick = () => edit(user)
  }
  await load()
})
