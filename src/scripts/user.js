import { confirm } from '@netba/ui/components/confirm'
import { toast } from '@netba/ui/components/toast'
import { $, start, params, life, problem, node } from './app.js'
import { api, all, Failure } from './api.js'
import { userEditor } from './editor.js'

start(async (_,can) => {
  const id = params.get('id')
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new Failure(404)
  params.delete('id')
  $('#back').href += '?' + params
  const path = 'identities/'+id
  let busy=false, reading
  const edit=userEditor(()=>reload('用户名已保存，但详情加载失败。'))
  const catalog=can('policy')?await all('roles',life.signal):[]
  function lock(value) {
    busy=value
    for (const button of document.querySelectorAll('#assign button,#role,#memberships button,#edit')) {
      button.disabled=value
    }
  }
  async function reload(message) {
    lock(true)
    $('#retry-user').disabled=true
    try {
      if (await load()) {
        $('#reload-error').hidden=true
        lock(false)
      }
    } catch {
      if (life.signal.aborted) return
      $('#reload-message').textContent=message
      $('#reload-error').hidden=false
      $('#retry-user').disabled=false
    }
  }
  $('#retry-user').onclick=()=>reload($('#reload-message').textContent)
  async function change(role,add) {
    if (busy || !role) return
    lock(true)
    if (!await confirm({title:add?'确认分配角色？':'确认移除角色？',message:role.name+' · '+$('#name').textContent,confirmText:'确认',cancelText:'取消'})) {
      lock(false)
      return
    }
    try {
      await api(path+'/roles/'+role.id,{method:add?'PUT':'DELETE',data:add?{}:undefined,signal:life.signal})
    } catch(e) {
      if (life.signal.aborted) return
      problem(e)
      if (e.status===0 || e.status>=500) return reload('角色更新结果未确认，请重新加载用户核对。')
      lock(false)
      return
    }
    toast.success('角色已更新')
    await reload('角色已更新，但详情加载失败。')
  }
  $('#assign').onsubmit=event=>{
    event.preventDefault()
    change(catalog.find(r=>r.id===$('#role').value),true)
  }
  async function load() {
    reading?.abort()
    reading=new AbortController()
    const signal=AbortSignal.any([reading.signal,life.signal])
    const result=await Promise.all([api(path,{signal}),api(path+'/profile',{signal}),
      can('policy')?all(path+'/roles',signal):[]]).catch(error=>{
      if (!signal.aborted) throw error
    })
    if (signal.aborted) return false
    const [user,profile,roles]=result
    $('#name').textContent = user.username
    $('#id').textContent = user.id
    $('#display').textContent = profile.display_name || '—'
    $('#status').textContent = user.status==='active'?'启用':'停用'
    const assigned=new Set(roles.map(r=>r.id))
    const available=catalog.filter(r=>!assigned.has(r.id))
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
    return true
  }
  await load()
})
