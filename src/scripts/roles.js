import {createListPage} from '@netba/ui/list-page'
import {api, all, post} from './api.js'
import {start, $, params, own, node, problem, life} from './app.js'
import {editor} from './editor.js'
import {labels,pagination,catalogSource} from './table.js'

start(async () => {
  let selected, editId, pending
  const source=catalogSource('roles')
  let firstId
  $('#records').addEventListener('nb:load',()=>{
    if (!selected && !pending && firstId) detail(firstId).catch(problem)
  },{signal:life.signal})
  const open = editor(async ({name},{signal,setErrors})=>{
    try {
      const role = editId ? await api('roles/'+editId,{method:'PATCH',data:{name},signal}) : await post('roles',{name},signal)
      if (!signal.aborted) selected = role.id
    } catch (e) {
      if (e.status===409) return setErrors({name:'角色名称已被使用'})
      throw e
    }
  },async ()=>{
    try {
      await Promise.all([list.refresh(),detail(selected)])
    } catch(e) {problem(e)}
  })
  $('#new-role').onclick = e=>{editId=null;open('新增角色',{},e.currentTarget)}
  const list=own(createListPage('#records',{table:{
    labels,caption:'全局角色',rowKey:'id',search:{placeholder:'搜索角色名称'},pagination:pagination(),
    async dataSource(query,ctx){
      const result=await source(query,ctx)
      if (!ctx.signal.aborted) firstId=result.rows[0]?.id
      return result
    },
    columns:[
      {field:'name',title:'角色名称',searchable:true,sortable:true,render(name,row){
        const trigger=node('button',name,'nb-button nb-button-ghost nb-button-sm')
        trigger.onclick=()=>detail(row.id).catch(problem)
        return trigger
      }},
      {field:'id',title:'角色 ID'},
      {field:'action',title:'操作',align:'end',render(_,row){
        const bar=node('div','','row-actions')
        const edit=node('button','编辑','nb-button nb-button-ghost nb-button-sm')
        edit.onclick=()=>{editId=row.id;open('编辑角色',{name:row.name},edit)}
        const grants=node('a','分配权限','nb-button nb-button-ghost nb-button-sm')
        grants.href='permissions.html?role='+row.id
        bar.append(edit,grants)
        return bar
      }}
    ]
  }}))
  async function detail(id) {
    pending?.abort()
    pending=new AbortController()
    const signal=AbortSignal.any([pending.signal,life.signal])
    try {
      const [role,permissions]=await Promise.all([api('roles/'+id,{signal}),all('roles/'+id+'/permissions',signal)])
      if (signal.aborted) return
      selected=id
      history.replaceState(null,'','?role='+id)
      $('#detail').hidden=false
      $('#role-name').textContent=role.name+' · 全局权限'
      $('#permissions').replaceChildren(...permissions.map(p=>node('span',p.name,'nb-tag nb-tag-primary')))
      if (!permissions.length) $('#permissions').textContent='尚未分配权限'
      $('#grants').href='permissions.html?role='+id
      $('#view-users').href='users.html?role='+id
    } catch (e) { if (!signal.aborted) throw e }
  }
  const id=params.get('role')
  if (id && /^\d+$/.test(id)) await detail(id)
})
