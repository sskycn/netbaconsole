export const rights = {
  read:'iam.identities.read', manage:'iam.identities.manage', disable:'iam.identities.disable',
  policy:'iam.authorization.manage', clients:'oauth.clients.manage'
}
const pages = new Set(['index.html','users.html','user.html','roles.html','permissions.html','profile.html','apps.html'])
export function target(value) {
  const name = value?.split('?')[0]
  return pages.has(name) && !/[\\#\r\n]/.test(value) ? value : 'index.html'
}
export class Failure extends Error {
  constructor(status, message) {
    super(message ?? ({
      400:'请检查输入格式',401:'登录已失效，请重新登录',403:'没有执行此操作的权限',
      404:'未找到请求的资源',409:'该名称已被使用',429:'请求过于频繁，请稍后再试'
    }[status] ?? '服务暂不可用，请稍后重试'))
    this.status = status
  }
}
let leaving = false
export function signOut(restore = false) {
  if (leaving) return
  leaving = true
  const next = target(location.pathname.split('/').pop() + location.search)
  location.replace('login.html' + (restore ? '?next=' + encodeURIComponent(next) : ''))
}
export async function api(path, {method='GET',data,signal} = {}) {
  const login = path === 'authentication/login'
  const deadline = AbortSignal.timeout(20000)
  const write = method !== 'GET'
  const uncertain = write && !login ? '操作结果未确认，请先刷新核对记录' : undefined
  let response, result
  try {
    response = await fetch('api/v1/' + path, {
      method, headers:{'X-Netba-Console':'1', 'Content-Type':'application/json'},
      credentials:'same-origin', redirect:'error', cache:'no-store',
      body:data === undefined ? undefined : JSON.stringify(data),
      signal:signal ? AbortSignal.any([signal,deadline]) : deadline
    })
    if (response.status === 401 && !login && path !== 'credentials/password') signOut(true)
    if (response.ok && response.status !== 204) result = await response.json()
  } catch {
    signal?.throwIfAborted()
    throw new Failure(0, uncertain ?? (deadline.aborted ? '请求超时，请重试' : '无法连接服务，请检查网络'))
  }
  if (!response.ok) {
    const code = response.status
    throw new Failure(code, code === 401 && login ? '用户名或密码错误' :
      code === 401 && path === 'credentials/password' ? '当前密码错误或登录已失效' : code >= 500 ? uncertain : undefined)
  }
  return result
}
export const post = (path, data = {}, signal) => api(path, {method:'POST',data,signal})
export async function all(path, signal) {
  const rows = [], key = path.split('/').pop()
  let after
  do {
    const page = await api(path + '?limit=512' + (after ? '&after=' + encodeURIComponent(after) : ''), {signal})
    rows.push(...page[key])
    if (!page.has_more) return rows
    if (!page.next || after === page.next) throw new Failure(502)
    after = page.next
  } while (after)
}
