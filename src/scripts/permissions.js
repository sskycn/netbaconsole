import {createTree} from '@netba/ui/tree'
import {confirm} from '@netba/ui/components/confirm'
import {toast} from '@netba/ui/components/toast'
import {api, all, post, Failure} from './api.js'
import {start, $, params, own, node, life} from './app.js'
import {editor} from './editor.js'
import {groups, changes} from './grants.js'

start(async () => {
  const [roles,items]=await Promise.all([all('roles',life.signal),all('permissions',life.signal)])
  const current = params.has('role') ? roles.find(r=>r.id===params.get('role')) : roles[0]
  if (params.has('role') && !current) throw new Failure(404)
  const path = current && 'roles/'+current.id+'/permissions'
  const read = async () => new Set((await all(path,life.signal)).map(p=>p.id))
  let original = current ? await read() : new Set()
  let delta = [], busy=false
  const roots=groups(items)
  const tree=own(createTree('#tree',{nodes:roots,value:[...original],label:'全局权限',
    checkable:true,leafOnly:true,strategy:'cascade',expanded:items.length<=200?roots.map(n=>n.id):[],
    onChange:refresh}))
  function refresh() {
    const values=tree.getValues()
    delta=changes(items,original,values)
    $('#count').textContent='已选 '+values.length+' / '+items.length
    $('#changes').textContent=delta.map(d=>(d.add?'＋ ':'− ')+d.name).join('　') || '没有待保存的修改'
    $('#save').disabled=$('#undo').disabled=busy || !delta.length
    $('#new-permission').disabled=busy || !!delta.length
  }
  addEventListener('beforeunload',event=>{
    if (delta.length || busy) {event.preventDefault();event.returnValue=true}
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
  $('#save').onclick=async () => {
    if (busy || !await confirm({title:'确认修改全局授权？',message:current.name+' · '+$('#changes').textContent,
      confirmText:'确认保存',cancelText:'取消'})) return
    busy=true
    tree.setDisabled(true)
    refresh()
    $('#save-error').hidden=true
    const pending=delta
    try {
      for(const {id,add} of pending){
        await api(path+'/'+id,{method:add?'PUT':'DELETE',data:add?{}:undefined,signal:life.signal})
      }
      original=await read()
      if (pending.some(d=>original.has(d.id)!==d.add)) throw new Failure(409,'授权已发生变化')
      tree.setValues([...original])
      toast.success('授权已保存并核对')
    } catch(e) {
      try {
        original=await read()
        const draft=new Set(original)
        for (const {id,add} of pending) add ? draft.add(id) : draft.delete(id)
        tree.setValues([...draft])
      } catch { /* Keep the last verified baseline. */ }
      $('#save-error').hidden=false
      $('#save-error').textContent=(e instanceof Failure?e.message:'授权保存失败')+'。部分更改可能已生效，请核对后重试。'
    } finally {
      busy=false
      tree.setDisabled(false)
      refresh()
    }
  }
})
