import {createListPage} from '@netba/ui/list-page'
import {api, all, post, Failure} from './api.js'
import {start, $, params, own, node, life} from './app.js'
import {editor} from './editor.js'
import {labels,pagination,catalogSource} from './table.js'

start(async () => {
  let selected=params.get('role'), editing, pending, saved
  let visible=new Set(), explicit=!!selected, initial=!!selected
  if (params.has('role') && !/^[1-9]\d{0,19}$/.test(selected)) throw new Failure(404)
  const source=catalogSource('roles')
  const records=$('#records')
  function clearDetail() {
    pending?.abort()
    $('#detail').hidden=true
    $('#detail-error').hidden=true
  }
  records.addEventListener('nb:querychange',()=>{
    explicit=initial=false
    clearDetail()
  },{signal:life.signal})
  records.addEventListener('nb:load',()=>{
    const id=explicit || visible.has(selected) ? selected : visible.values().next().value
    explicit=false
    if (initial) {
      initial=false
      $('#off-page').hidden=visible.has(id)
    } else if (id) detail(id)
    else {
      clearDetail()
      selected=null
      history.replaceState(null,'',location.pathname)
    }
  },{signal:life.signal})
  const open = editor(async ({name},{signal,setErrors})=>{
    try {
      let role
      if (editing) {
        const path='roles/'+editing.id
        const current=await api(path,{signal})
        if (current.name!==editing.name) return setErrors({name:'角色名称已变更为“'+current.name+'”，请刷新后重新编辑'})
        role=await api(path,{method:'PATCH',data:{name},signal})
      } else role=await post('roles',{name},signal)
      saved=role.id
    } catch (e) {
      if (e.status===409) return setErrors({name:'角色名称已被使用'})
      throw e
    }
  },async ()=>{
    initial=false
    selected=saved
    explicit=true
    clearDetail()
    return list.refresh()
  })
  $('#new-role').onclick = e=>{editing=null;open('新增角色',{},e.currentTarget)}
  $('#retry-role').onclick=()=>detail(selected)
  if (initial) await detail(selected,true)
  const list=own(createListPage('#records',{table:{
    labels,toolbar:true,caption:'全局角色',rowKey:'id',search:{placeholder:'搜索角色名称'},pagination:pagination(),
    async dataSource(query,ctx){
      const result=await source(query,ctx)
      if (!ctx.signal.aborted) visible=new Set(result.rows.map(row=>row.id))
      return result
    },
    columns:[
      {field:'name',title:'角色名称',searchable:true,sortable:true,render(name,row){
        const trigger=node('button',name,'nb-button nb-button-ghost nb-button-sm')
        trigger.onclick=()=>detail(row.id)
        return trigger
      }},
      {field:'id',title:'角色 ID'},
      {field:'action',title:'操作',align:'end',render(_,row){
        const bar=node('div','','row-actions')
        const edit=node('button','编辑','nb-button nb-button-ghost nb-button-sm')
        edit.onclick=()=>{editing=row;open('编辑角色',{name:row.name},edit)}
        const grants=node('a','分配权限','nb-button nb-button-ghost nb-button-sm')
        grants.href='permissions.html?role='+row.id
        bar.append(edit,grants)
        return bar
      }}
    ]
  }}))
  async function detail(id,deepLink=false) {
    clearDetail()
    selected=id
    const request=new AbortController()
    pending=request
    const signal=AbortSignal.any([pending.signal,life.signal])
    try {
      const [role,permissions]=await Promise.all([api('roles/'+id,{signal}),all('roles/'+id+'/permissions',signal)])
      if (signal.aborted) return
      $('#off-page').hidden=visible.has(id)
      history.replaceState(null,'','?role='+id)
      $('#detail').hidden=false
      $('#role-name').textContent=role.name+' · 全局权限'
      $('#permissions').replaceChildren(...permissions.map(p=>node('span',p.name,'nb-tag nb-tag-primary')))
      if (!permissions.length) $('#permissions').textContent='尚未分配权限'
      $('#grants').href='permissions.html?role='+id
      $('#view-users').href='users.html?role='+id
    } catch (e) {
      if (signal.aborted) return
      if (deepLink && e.status===404) throw e
      $('#detail-message').textContent='角色 '+id+' 加载失败'
      $('#detail-error').hidden=false
    } finally {
      if (pending===request) pending=null
    }
  }
})
