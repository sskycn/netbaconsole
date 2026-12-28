export const labels = {
  search:'搜索', clear:'重置筛选', refresh:'刷新', all:'全部', actions:'操作', noResults:'没有符合条件的记录',
  first:'首页', previous:'上一页', next:'下一页', last:'末页', pageSize:'每页', page:'页', total:'/', records:'条',
  loading:'正在加载…',refreshing:'正在刷新…',empty:'暂无记录',error:'加载失败',retry:'重试',pagination:'分页'
}
export function options(params,roles) {
  const page = Number(params.get('page'))
  const size = Number(params.get('size'))
  const field = params.get('sort'), direction = params.get('direction')
  const status = params.get('status'), role = params.get('role')
  const filters = {}
  if (['active','disabled'].includes(status)) filters.status = status
  if (roles?.has(role)) filters.role = role
  return {
    pagination:{page:Number.isSafeInteger(page)&&page>0?page:1, pageSize:[10,20,50,100].includes(size)?size:10},
    initialQuery:{search:(params.get('q')||'').slice(0,64),filters,
      sort:['username','id'].includes(field)&&['asc','desc'].includes(direction) ? {field,direction}:null}
  }
}
export function encode({search,page,pageSize,filters,sort}) {
  const params = new URLSearchParams({page,size:pageSize,...filters,...(sort?{sort:sort.field,direction:sort.direction}:{})})
  if (search) params.set('q',search)
  return params
}
