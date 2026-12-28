import { confirm } from '@netba/ui/components/confirm'
import { toast } from '@netba/ui/components/toast'
import { $,  start, params, life, problem, node } from './app.js'
import { api, all, Failure } from './api.js'
import { userEditor } from './editor.js'

start(async (_,can) => {
  const id = params.get('id')
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new Failure(404)
  params.delete('id')
  $('#back').href += '?' + params
  const path = 'identities/'+id
  const edit = userEditor(()=>load().catch(problem))
  const catalog=can('policy')?await all('roles',life.signal):[]
  async function change(role,add) {
    if (!await confirm({title:add?'确认分配角色？':'确认移除角色？',message:role.name+' · '+$('#name').textContent,confirmText:'确认',cancelText:'取消'})) return
    try {
      await api(path+'/roles/'+role.id,{method:add?'PUT':'DELETE',data:add?{}:undefined})
      await load()
      toast.success('角色已更新')
    } catch (e) {problem(e)}
  }
  $('#assign').onsubmit=event=>{
    event.preventDefault()
    change(catalog.find(r=>r.id===$('#role').value),true)
  }
  async function load() {
    const [user,profile,roles] = await Promise.all([api(path),api(path+'/profile'),can('policy')?all(path+'/roles',life.signal):[]])
    $('#name').textContent = user.username
    $('#id').textContent = user.id
    $('#display').textContent = profile.display_name || '—'
    $('#status').textContent = user.status==='active'?'启用':'停用'
    const available=catalog.filter(r=>!roles.some(assigned=>assigned.id===r.id))
    $('#assign').hidden=!available.length
    $('#role').replaceChildren(...available.map(r=>new Option(r.name,r.id)))
    $('#memberships').replaceChildren(...roles.map(r=>{
      const remove=node('button',r.name+' ×','nb-button nb-button-sm nb-button-secondary')
      remove.setAttribute('aria-label','移除角色 '+r.name)
      remove.onclick=()=>change(r,false)
      return remove
    }))
    if (!roles.length) $('#memberships').textContent = '未分配'
    $('#edit').onclick = e => edit(user,e.currentTarget)
  }
  await load()
})
