import {createListPage} from '@netba/ui/list-page'
import {confirm} from '@netba/ui/components/confirm'
import {toast} from '@netba/ui/components/toast'
import {start, $, own, node, problem} from './app.js'
import {api, post, Failure} from './api.js'
import {editor} from './editor.js'
import {labels,pagination,catalogSource} from './table.js'

start(async ()=>{
  let selected
  const reload=()=>list.refresh()
  const open=editor(async ({name,uri},{signal})=>{
    if (!selected) return post('clients',{client_name:name,redirect_uris:[uri],scope:'openid profile',
      grant_types:['authorization_code'],token_endpoint_auth_method:'none'},signal)
    const path='clients/'+selected.client_id
    const current=await api(path,{signal})
    if (JSON.stringify(current)!==JSON.stringify(selected)) throw new Failure(409,'应用配置已变更，请刷新后重试')
    const {metadata,options}=current
    metadata.name=name
    metadata.redirect_uris[0]=uri
    await api(path,{method:'PUT',data:{metadata,options},signal})
  },reload)
  $('#register').onclick=e=>{ selected=null; open('注册公共客户端',{},e.currentTarget) }
  const list=own(createListPage('#records',{table:{
    labels,toolbar:true,caption:'OAuth 客户端',rowKey:'client_id',dataSource:catalogSource('clients'),pagination:pagination(),search:{placeholder:'搜索应用名称'},
    columns:[
      {field:'name',title:'应用名称',value:r=>r.metadata.name,searchable:true},
      {field:'client_id',title:'客户端 ID'},
      {field:'kind',title:'类型',value:r=>r.metadata.kind==='public'?'公共':'机密'},
      {field:'uris',title:'回调地址',value:r=>r.metadata.redirect_uris.join('、')},
      {field:'enabled',title:'状态',format:v=>v?'启用':'停用'},
      {field:'actions',title:'操作',render(_,row){
        if (!row.enabled) return '—'
        const bar=node('div','','row-actions')
        if (row.metadata.kind==='public'){
          const edit=node('button','编辑','nb-button nb-button-ghost nb-button-sm')
          edit.onclick=()=>{selected=row;open('编辑公共客户端',{name:row.metadata.name,uri:row.metadata.redirect_uris[0]},edit)}
          bar.append(edit)
        }
        const disable=node('button','停用','nb-button nb-button-ghost nb-button-sm')
        disable.onclick=async()=>{
          if (!await confirm({title:'永久停用客户端？',message:row.metadata.name+' 将无法再使用，现有会话会失效。',confirmText:'停用',cancelText:'取消',variant:'danger'})) return
          disable.disabled=true
          try {
            await api('clients/'+row.client_id,{method:'DELETE'})
            toast.success('已停用客户端')
            await reload()
          } catch(e){disable.disabled=false;problem(e)}
        }
        bar.append(disable)
        return bar
      }}
    ]
  }}))
})
