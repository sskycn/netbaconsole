import {api, all, Failure} from './api.js'

export const labels = {
  search:'搜索', clear:'重置筛选', refresh:'刷新', all:'全部', actions:'操作', noResults:'没有符合条件的记录',
  previous:'上一页', next:'下一页', pageSize:'每页', records:'条',
  loading:'正在加载…',refreshing:'正在刷新…',empty:'暂无记录',error:'加载失败',retry:'重试',pagination:'分页'
}
const pageSizes = [10,20,50,100]
export function pagination(size) {
  return {mode:'cursor',pageSize:pageSizes.includes(size)?size:10,pageSizes}
}
export function options(params,roles) {
  const size = Number(params.get('limit') || params.get('size'))
  const field = params.get('sort'), direction = params.get('order') || params.get('direction')
  const status = params.get('status'), role = params.get('role')
  const filters = {}
  if (['active','disabled'].includes(status)) filters.status = status
  if (roles?.has(role)) filters.role = role
  const sort = ['username','id'].includes(field)&&['asc','desc'].includes(direction) ? {field,direction}:null
  const after = params.get('after')
  const valid = pageSizes.includes(size) && (!field || sort) && (!role || filters.role) && (!status || filters.status)
  return {
    pagination:pagination(size),
    initialQuery:{search:params.get('q') || '',filters,sort,cursor:valid && after ? 'restore:'+after : undefined}
  }
}
export function encode({search,pageSize,filters,sort},after) {
  const params = new URLSearchParams({limit:pageSize,...filters})
  if (sort) {
    params.set('sort',sort.field)
    params.set('order',sort.direction)
  }
  if (after) params.set('after',after)
  if (search) params.set('q',search)
  return params
}

function windowOf(page,key,cursor) {
  if (!Array.isArray(page[key]) || typeof page.has_more!=='boolean' ||
    (page.has_more && (!page[key].length || typeof page.next!=='string' || !page.next || page.next===cursor))) {
    throw new Failure(502)
  }
  return {rows:page[key],nextCursor:page.has_more?page.next:undefined}
}

// DataTable remembers normal forward navigation. After a deep link or reload,
// resolve a missing predecessor lazily, using IAM's reverse order and the same
// exclusive boundary. Only the table sees the direction prefix. Both the
// shareable URL and the API always use the unmodified IAM cursor.
export function directorySource(onResult) {
  return async (query,{signal})=>{
    const {cursor}=query
    let after=cursor?.slice(cursor.indexOf(':')+1)
    if (cursor?.startsWith('before:')) {
      const sort={field:query.sort?.field || 'id',direction:query.sort?.direction==='desc'?'asc':'desc'}
      const reverse=encode({...query,sort},after)
      after=windowOf(await api('directory?'+reverse,{signal}),'rows',after).nextCursor
    }
    const search=encode(query,after)
    const result=windowOf(await api('directory?'+search,{signal}),'rows',after)
    signal.throwIfAborted()
    if (after && !cursor.startsWith('after:')) result.previousCursor='before:'+after
    if (result.nextCursor) result.nextCursor='after:'+result.nextCursor
    onResult(search)
    return result
  }
}

// IAM's roles and clients endpoints only support ID order. For a name
// query, filter the complete authorized catalog and resume by stable key.
export function catalogSource(path) {
  const id=path==='roles'?row=>row.id:row=>row.client_id
  const name=path==='roles'?row=>row.name:row=>row.metadata.name
  return async ({cursor,pageSize,search,sort},{signal})=>{
    if (!search && !sort) {
      const params=new URLSearchParams({limit:pageSize})
      if (cursor) params.set('after',cursor)
      return windowOf(await api(path+'?'+params,{signal}),path,cursor)
    }
    const needle=search.toLowerCase()
    const matches=(await all(path,signal)).filter(row=>name(row).toLowerCase().includes(needle))
    const key=row=>[sort?name(row):'',id(row)]
    function compare([a,x],[b,y]) {
      const order=a.localeCompare(b) || x.length-y.length || x.localeCompare(y)
      return sort?.direction==='desc' ? -order : order
    }
    if (sort) matches.sort((a,b)=>compare(key(a),key(b)))
    const boundary=cursor && JSON.parse(cursor)
    const rows=[]
    for (const row of matches) {
      if (boundary && compare(key(row),boundary)<=0) continue
      if (rows.length===pageSize) return {rows,nextCursor:JSON.stringify(key(rows.at(-1)))}
      rows.push(row)
    }
    return {rows}
  }
}
