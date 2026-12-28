import { createListPage } from '@netba/ui/list-page'
import { confirm } from '@netba/ui/components/confirm'
import { toast } from '@netba/ui/components/toast'
import { $, start, params, own, node, problem, life } from './app.js'
import { all, post, Failure } from './api.js'
import { userEditor } from './editor.js'
import { labels, options, directorySource } from './table.js'

start(async (me, can) => {
  const roles = can('policy') ? new Map() : null
  const role=params.get('role')
  if (role) {
    if (!roles) throw new Failure(403)
    if (!/^[1-9]\d{0,19}$/.test(role)) throw new Failure(400)
    roles.set(role,'#'+role)
  }
  const choices=Array.from(roles || [],([value,label])=>({value,label}))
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
  const roleNames=ids=>ids.map(id=>roles.get(id) || '#'+id).join('、') || '—'
  if (roles) columns.push({field:'role',title:'全局角色',filter:{type:'select',options:choices},
    render(_,row) {
      const cell=node('span',roleNames(row.roles || []))
      cell.dataset.roles=(row.roles || []).join(',')
      return cell
    }})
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
  if (roles) {
    // NetbaUI binds its select to the options array by index. Populate both
    // in place so a late response preserves cursor history and in-flight reads.
    const select=$('#records .nb-data-toolbar label:last-of-type select')
    const retry=$('#retry-roles')
    async function loadRoles() {
      retry.disabled=true
      try {
        const catalog=await all('roles',life.signal)
        for (const row of catalog) roles.set(row.id,row.name)
        const selected=list.getState().filters.role
        choices.length=0
        select.length=1
        for (const [value,label] of roles) {
          select.add(new Option(label,String(choices.length),false,value===selected))
          choices.push({value,label})
        }
        for (const cell of document.querySelectorAll('#records [data-roles]')) {
          if (cell.dataset.roles) cell.textContent=roleNames(cell.dataset.roles.split(','))
        }
        $('#roles-error').hidden=true
      } catch {
        if (!life.signal.aborted) $('#roles-error').hidden=false
      } finally { retry.disabled=false }
    }
    retry.onclick=loadRoles
    loadRoles()
  }
})
