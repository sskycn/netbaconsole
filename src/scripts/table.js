import {api, batch, revision, windowOf} from './api.js'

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
      after=windowOf(await api('directory?'+reverse,{signal}),'rows',after,query.pageSize).nextCursor
    }
    const search=encode(query,after)
    const result=windowOf(await api('directory?'+search,{signal}),'rows',after,query.pageSize)
    signal.throwIfAborted()
    if (after && !cursor.startsWith('after:')) result.previousCursor='before:'+after
    if (result.nextCursor) result.nextCursor='after:'+result.nextCursor
    onResult(search)
    return result
  }
}

// IAM orders these catalogs by ID. Name search can stop at the first
// extra match. Global name ordering must examine every batch.
const maxCachedRows=16384
function startAfter(rows,follows) {
  let lo=0, hi=rows.length
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2)
    if (follows(rows[mid])) hi=mid
    else lo=mid+1
  }
  return lo
}

export function catalogSource(path) {
  const id=path==='roles'?row=>row.id:row=>row.client_id
  const name=path==='roles'?row=>row.name:row=>row.metadata.name
  let cache
  return async ({cursor,pageSize,search='',sort,filters},{signal})=>{
    const previous=cache
    cache=undefined
    if (!search && !sort) {
      const params=new URLSearchParams({limit:pageSize})
      if (cursor) params.set('after',cursor)
      return windowOf(await api(path+'?'+params,{signal}),path,cursor,pageSize)
    }
    const needle=search.toLowerCase()
    const key=row=>[sort?name(row):'',id(row)]
    function compare([a,x],[b,y]) {
      const order=a.localeCompare(b) || x.length-y.length || x.localeCompare(y)
      return sort?.direction==='desc' ? -order : order
    }
    const boundary=cursor && JSON.parse(cursor)
    const follows=row=>!boundary || compare(key(row),boundary)>0
    const order=(a,b)=>compare(key(a),key(b))
    const query=JSON.stringify([revision,search,sort,filters,pageSize])
    // Re-requesting the same position is a refresh. Never let a cancelled
    // traversal publish a partially filled or partially sorted cache.
    const scan=previous?.query===query && previous.cursor!==cursor ? previous :
      {query,rows:[],seen:new Set(),done:false}
    let overflow=false
    while (!scan.done && (sort || scan.rows.length-startAfter(scan.rows,follows)<=pageSize)) {
      const page=await batch(path,scan.after,scan.seen,signal)
      scan.after=page.nextCursor
      scan.done=!scan.after
      for (const row of page.rows) {
        if (!name(row).toLowerCase().includes(needle)) continue
        scan.rows.push(row)
      }
      if (scan.rows.length>maxCachedRows) {
        // Keep only candidates for this window. A later move can rebuild
        // from the stable boundary without retaining the entire catalog.
        overflow=true
        scan.rows=scan.rows.filter(follows)
        if (sort) scan.rows.sort(order)
        scan.rows=scan.rows.slice(0,pageSize+1)
      }
      if (sort && scan.done) scan.rows.sort(order)
    }
    signal.throwIfAborted()
    if (!overflow) {
      scan.cursor=cursor
      cache=scan
    }
    const start=startAfter(scan.rows,follows)
    const rows=scan.rows.slice(start,start+pageSize)
    if (start+pageSize<scan.rows.length) return {rows,nextCursor:JSON.stringify(key(rows.at(-1)))}
    return {rows}
  }
}
