import { createListPage } from '@netba/ui/list-page'
import { confirm } from '@netba/ui/components/confirm'
import { toast } from '@netba/ui/components/toast'
import { $, start, params, own, node, problem, life } from './app.js'
import { all, post } from './api.js'
import { userEditor } from './editor.js'
import { labels, options, directorySource } from './table.js'

start(async (me, can) => {
  const roles = can('policy') ? new Map((await all('roles',life.signal)).map(r=>[r.id,r.name])) : null
  const initial = options(params,roles)
  let current
  const source = directorySource(search=>{ current=search })
  $('#records').addEventListener('nb:load',()=>history.replaceState(null,'','?'+current),{signal:life.signal})
  const edit = userEditor(()=>list.refresh())
  $('#add').onclick = e => edit(null,e.currentTarget)
  const columns = [
    {field:'username',title:'用户名',sortable:true,searchable:true,render(name,row) {
      const link = node('a',name,'nb-link person')
      link.href = 'user.html?' + new URLSearchParams({...Object.fromEntries(current),id:row.id})
      link.prepend(node('span',name[0].toUpperCase(),'avatar'))
      return link
    }},
    {field:'id',title:'用户 ID',sortable:true},
    {field:'status',title:'账户状态',filter:{type:'select',options:[{value:'active',label:'启用'},{value:'disabled',label:'停用'}]},
      render:status=>status==='active' ? node('span','启用','nb-badge nb-badge-success nb-badge-dot') : node('span','停用','nb-badge nb-badge-danger nb-badge-dot')}
  ]
  if (roles) columns.push({field:'role',title:'全局角色',
    filter:{type:'select',options:Array.from(roles,([value,label])=>({value,label}))},
    format:(_,row)=>row.roles?.map(id=>roles.get(id) || '#'+id).join('、') || '—'})
  columns.push({field:'actions',title:'操作',align:'end',render(_,row) {
    const bar = node('div','','row-actions')
    if (can('manage')) {
      const button = node('button','编辑','nb-button nb-button-ghost nb-button-sm')
      button.onclick = () => edit(row,button)
      bar.append(button)
    }
    const active = row.status==='active'
    if (me.id!==row.id && can(active?'disable':'manage')) {
      const action = active ? '停用' : '启用'
      const button = node('button',action,'nb-button nb-button-ghost nb-button-sm')
      button.onclick = async () => {
        if (!await confirm({title:action+'账户？',message:row.username + (active?' 的现有会话将被撤销。':' 将可以重新登录。'),
          confirmText:action,cancelText:'取消',variant:active?'danger':'primary'})) return
        button.disabled = true
        try {
          await post('identities/'+row.id+(active?'/deactivate':'/activate'))
          toast.success('账户已'+action)
          await list.refresh()
        } catch(error) { problem(error); button.disabled = false }
      }
      bar.append(button)
    }
    return bar
  }})
  const list = own(createListPage('#records',{table:{
    ...initial,columns,rowKey:'id',labels,caption:'用户目录',toolbar:true,
    search:{placeholder:'搜索用户名或用户 ID'},
    dataSource:source
  }}))
})
