import {createTree} from '@netba/ui/tree'
import {confirm} from '@netba/ui/components/confirm'
import {toast} from '@netba/ui/components/toast'
import {api, all, post, Failure} from './api.js'
import {start, $, params, own, node, life} from './app.js'
import {editor} from './editor.js'
import {groups, changes, reconcile} from './grants.js'

start(async () => {
  const [roles,items]=await Promise.all([all('roles',life.signal),all('permissions',life.signal)])
  const current = params.has('role') ? roles.find(r=>r.id===params.get('role')) : roles[0]
  if (params.has('role') && !current) throw new Failure(404)
  const path = current && 'roles/'+current.id+'/permissions'
  const read = async () => new Set((await all(path,life.signal)).map(p=>p.id))
  let original = current ? await read() : new Set()
  let delta = [], state='edit', pending, acknowledged
  const roots=groups(items)
  const tree=own(createTree('#tree',{nodes:roots,value:[...original],label:'全局权限',
    checkable:true,leafOnly:true,strategy:'cascade',expanded:items.length<=200?roots.map(n=>n.id):[],
    onChange:refresh}))
  function refresh() {
    const values=tree.getValues()
    delta=changes(items,original,values)
    $('#count').textContent='已选 '+values.length+' / '+items.length
    $('#changes').textContent=delta.map(d=>(d.add?'＋ ':'− ')+d.name).join('　') || '没有待保存的修改'
    const busy=state!=='edit'
    $('#save').disabled=$('#undo').disabled=busy || !delta.length
    $('#new-permission').disabled=busy || !!delta.length
  }
  addEventListener('beforeunload',event=>{
    if (state!=='readonly' && (delta.length || state!=='edit')) {event.preventDefault();event.returnValue=true}
  })
  const open=editor(async (data,{signal,setErrors})=>{
    try {await post('permissions',data,signal)}
    catch(e){if(e.status===409)return setErrors({name:'权限标识已存在'});throw e}
  },()=>location.reload())
  $('#new-permission').onclick=e=>open('新增权限',{},e.currentTarget)
  for (const role of roles) {
    const link=node('a',role.name,'nb-menu-item')
    link.href='permissions.html?role='+role.id
    if (role===current) link.setAttribute('aria-current','page')
    $('#role-list').append(link)
  }
  $('#filter').oninput=e=>{
    for (const link of $('#role-list').children) link.hidden=!link.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase())
  }
  $('#find').oninput=e=>tree.search(e.target.value)
  $('#undo').onclick=()=>{tree.setValues([...original]);$('#save-error').hidden=true;refresh()}
  if (!current) {tree.setDisabled(true);return}
  $('#role').textContent=current.name
  refresh()
  function transition(next,message='',progress='') {
    state=next
    tree.setDisabled(state!=='edit')
    $('#save-error').textContent=message
    $('#save-error').hidden=!message
    $('#progress').textContent=progress
    $('#progress').hidden=!progress
    $('#verify').hidden=state!=='unverified'
    $('#leave').hidden=!['unverified','readonly'].includes(state)
    refresh()
  }
  function denied() {
    transition('readonly','管理权限已变化，当前页面只读。请返回工作台重新获取权限。')
  }
  async function verify(error) {
    transition('reading','','正在核对授权…')
    let actual
    try {
      actual=await read()
    } catch(e) {
      if (life.signal.aborted) return
      if (e.status===403) return denied()
      return transition('unverified','无法核对授权，部分更改可能已生效。请重新核对后再保存。')
    }
    if (life.signal.aborted) return
    const {draft,conflicts}=reconcile(actual,pending,acknowledged)
    original=actual
    tree.setValues([...draft])
    const messages=[]
    if (conflicts.length) messages.push('授权已再次变化，请重新选择 '+conflicts.join('、'))
    if (changes(items,actual,draft).length) {
      const reason=error instanceof Failure && error.status>0 && error.status<500 ? error.message+'。' : ''
      messages.push(reason+'已核对当前授权，请确认剩余修改后再保存。')
    }
    transition('edit',messages.join('。'))
    if (!messages.length) toast.success('授权已保存并核对')
  }
  $('#verify').onclick=()=>{if (state==='unverified') verify()}
  $('#save').onclick=async () => {
    if (state!=='edit' || !delta.length) return
    pending=delta
    acknowledged=new Set()
    transition('confirming')
    if (!await confirm({title:'确认修改全局授权？',message:current.name+' · '+$('#changes').textContent,
      confirmText:'确认保存',cancelText:'取消'})) return transition('edit')
    transition('writing','','正在保存…')
    try {
      for (const {id,add} of pending) {
        $('#progress').textContent='正在保存 '+(acknowledged.size+1)+' / '+pending.length
        await api(path+'/'+id,{method:add?'PUT':'DELETE',data:add?{}:undefined,signal:life.signal})
        acknowledged.add(id)
      }
    } catch(e) {
      if (life.signal.aborted) return
      if (e.status===403) return denied()
      return verify(e)
    }
    await verify()
  }
})
