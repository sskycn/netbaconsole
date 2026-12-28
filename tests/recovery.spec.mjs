import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'

const base='https://console.test/'
const roles=Array.from({length:11},(_,i)=>({id:String(i+1),name:'role-'+(i+1)}))
const permissions=['read','export','print'].map((key,i)=>({id:String(31+i),name:'reports.'+key}))
const button=(page,name)=>page.getByRole('button',{name,exact:true})
function batch(rows,key,url){
  const start=Number(url.searchParams.get('after'))
  const end=start+Number(url.searchParams.get('limit'))
  return {[key]:rows.slice(start,end),has_more:end<rows.length,next:end<rows.length?String(end):null}
}

// Serve this build and deterministic API responses without touching an IAM catalog.
test.beforeEach(async({page})=>{
  await page.route(base+'**',async route=>{
    const url=new URL(route.request().url())
    const path=url.pathname.slice(1)
    if (!path.startsWith('api/')) {
      const contentType={js:'text/javascript',html:'text/html',css:'text/css'}[path.split('.').pop()]
      if (!contentType) return route.fulfill({status:404})
      return route.fulfill({body:await readFile('dist/'+path),contentType})
    }
    const key=path.slice(7)
    if (key==='context') return route.fulfill({json:{username:'demo',id:'98',roles:[],
      rights:['iam.authorization.manage','iam.identities.read','iam.identities.manage']}})
    if (key==='roles') return route.fulfill({json:batch(roles,'roles',url)})
    if (key==='permissions') return route.fulfill({json:batch(permissions,'permissions',url)})
    if (/^roles\/\d+\/permissions$/.test(key)) return route.fulfill({json:batch([],'permissions',url)})
    const role=roles.find(r=>key==='roles/'+r.id)
    return role ? route.fulfill({json:role}) : route.fulfill({status:404})
  })
})

async function save(page){
  await page.locator('#save').click()
  await button(page,'确认保存').click()
}

test('部分授权成功且回读失败时只允许核对，保留其他管理员的变更',async({page})=>{
  const writes=[]
  let unavailable=false
  const assigned=[]
  await page.route('**/roles/1/permissions/*',route=>{
    const id=route.request().url().split('/').pop()
    writes.push(id)
    if (writes.length===2) {unavailable=true;return route.fulfill({status:503})}
    assigned.push(permissions.find(p=>p.id===id))
    return route.fulfill({status:204})
  })
  await page.route('**/roles/1/permissions?*',route=>unavailable
    ? route.fulfill({status:503}) : route.fulfill({json:{permissions:assigned,has_more:false}}))
  await page.goto(base+'permissions.html?role=1')
  for (const p of permissions.slice(0,2)) await page.getByText(p.name,{exact:true}).click()
  await save(page)
  await expect(page.locator('#save-error')).toBeVisible()
  await expect(page.locator('#save')).toBeDisabled()
  await expect(page.locator('#undo')).toBeDisabled()
  await button(page,'重新核对').click()
  await expect(button(page,'重新核对')).toBeEnabled()
  assigned.push(permissions[2])
  unavailable=false
  await button(page,'重新核对').click()
  await expect(page.locator('#changes')).toHaveText('＋ reports.export')
  await expect(page.locator('#count')).toHaveText('已选 3 / 3')
  expect(writes).toEqual(['31','32'])
  await save(page)
  await expect(page.locator('#changes')).toContainText('没有待保存')
  expect(writes).toEqual(['31','32','32'])
})

for (const outcome of ['conflict','forbidden','confirmed']) {
  test('授权回读 '+outcome,async({page})=>{
    await page.goto(base+'permissions.html?role=1')
    await page.getByText('reports.read',{exact:true}).click()
    await page.route('**/roles/1/permissions/31',route=>route.fulfill({status:outcome==='confirmed'?503:204}))
    if (outcome!=='conflict') await page.route('**/roles/1/permissions?*',route=>outcome==='forbidden'?
      route.fulfill({status:403}):route.fulfill({json:{permissions:[permissions[0]],has_more:false}}))
    await save(page)
    if (outcome==='confirmed') await expect(page.locator('#changes')).toContainText('没有待保存')
    else await expect(page.locator('#save-error')).toContainText(outcome==='forbidden'?'只读':'重新选择')
    await expect(page.locator('#save')).toBeDisabled()
    if (outcome==='forbidden') await expect(page.locator('#new-permission')).toBeDisabled()
  })
}

async function selected(page,id){
  await expect(page.locator('#role-name')).toHaveText('role-'+id+' · 全局权限')
  await expect(page.locator('#grants')).toHaveAttribute('href','permissions.html?role='+id)
  await expect(page.locator('#view-users')).toHaveAttribute('href','users.html?role='+id)
  await expect(page).toHaveURL(base+'roles.html?role='+id)
}

test('角色翻页、详情失败重试和空结果同步更新操作目标',async({page})=>{
  await page.goto(base+'roles.html')
  await selected(page,1)
  await button(page,'下一页').click()
  await selected(page,11)
  await button(page,'上一页').click()
  await selected(page,1)
  await page.route('**/roles/2',r=>r.fulfill({status:503}),{times:1})
  await button(page,'role-2').click()
  await expect(page.locator('#grants')).toBeHidden()
  await button(page,'重试加载角色').click()
  await selected(page,2)
  const search=page.getByRole('searchbox')
  await search.fill('absent')
  await search.press('Enter')
  await expect(page.locator('#detail')).toBeHidden()
  await expect(page).toHaveURL(base+'roles.html')
})

test('角色直达与快速切换',async({page})=>{
  await page.goto(base+'roles.html?role=11')
  await selected(page,11)
  await expect(page.getByText('当前角色不在本页')).toBeVisible()
  let release
  const gate=new Promise(resolve=>{release=resolve})
  await page.route('**/roles/1',async r=>{await gate;await r.fallback()})
  await Promise.all([page.waitForRequest('**/roles/1'),button(page,'role-1').click()])
  await button(page,'role-2').click()
  await selected(page,2)
  release()
  await expect(page.getByText('当前角色不在本页')).toBeHidden()
  await selected(page,2)
  await page.goto(base+'roles.html?role=99999')
  await expect(page.locator('#state')).toContainText('404')
})

test('角色加载失败时保留目录筛选和游标，单独重试后可以切换角色',async({page})=>{
  const queries=[]
  await page.route('**/directory?*',r=>{
    const q=new URL(r.request().url()).searchParams
    queries.push([q.get('role'),q.get('after')])
    return r.fulfill({json:{rows:[{id:'7',username:'ada',roles:[q.get('role')],status:'active'}],has_more:false}})
  })
  await page.route('**/roles?*',r=>r.fulfill({status:503}),{times:1})
  await page.goto(base+'users.html?limit=10&after=opaque&role=3')
  await expect(page.locator('tbody')).toContainText('ada')
  await expect(page.locator('tbody')).toContainText('#3')
  await button(page,'重新加载角色').click()
  await expect(page.locator('tbody')).toContainText('role-3')
  await expect(page.getByLabel('全局角色').locator('option:checked')).toHaveText('role-3')
  await page.getByLabel('全局角色').selectOption({label:'role-4'})
  await expect(page.locator('tbody')).toContainText('role-4')
  expect(queries).toEqual([['3','opaque'],['4',null]])
})

test('用户目录不等待角色目录完成',async({page})=>{
  let release
  const gate=new Promise(resolve=>{release=resolve})
  await page.route('**/roles?*',async r=>{await gate;await r.fallback()})
  await page.route('**/directory?*',r=>r.fulfill({json:{rows:[{id:'7',username:'ada',roles:['2'],status:'active'}],has_more:false}}))
  await page.goto(base+'users.html')
  await expect(page.locator('tbody')).toContainText('#2')
  release()
  await expect(page.locator('tbody')).toContainText('role-2')
})

test('成员写入期间锁定操作，刷新失败后仅重读',async({page})=>{
  let writes=0, reads=0, release
  const hold=new Promise(resolve=>{release=resolve})
  await page.route('**/identities/7',r=>r.fulfill({json:{id:'7',username:'ada',status:'active'}}))
  await page.route('**/identities/7/profile',r=>r.fulfill({json:{display_name:null}}))
  await page.route('**/identities/7/roles?*',r=>++reads===2?r.fulfill({status:503}):
    r.fulfill({json:{roles:writes?[roles[0]]:[],has_more:false}}))
  await page.route('**/identities/7/roles/1',async r=>{
    writes++
    await hold
    await r.fulfill({status:204})
  })
  await page.goto(base+'user.html?id=7')
  await button(page,'分配角色').click()
  await Promise.all([page.waitForRequest('**/identities/7/roles/1'),button(page,'确认').click()])
  await expect(button(page,'分配角色')).toBeDisabled()
  await page.locator('#assign').dispatchEvent('submit')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  release()
  await expect(page.locator('#reload-message')).toContainText('角色已更新')
  await expect(button(page,'分配角色')).toBeDisabled()
  await button(page,'重新加载用户').click()
  await expect(page.locator('#memberships')).toContainText('role-1')
  await expect(button(page,'分配角色')).toBeEnabled()
  expect(writes).toBe(1)
})

test('角色和资料的并发修改阻止覆盖并保留草稿',async({page})=>{
  const writes=[]
  page.on('request',req=>{if (req.method()!=='GET') writes.push(req.method())})
  await page.goto(base+'roles.html')
  await selected(page,1)
  await button(page,'编辑').first().click()
  await page.locator('#editor [name=name]').fill('draft')
  await page.route('**/roles/1',r=>r.fulfill({json:{id:'1',name:'changed'}}))
  await button(page,'保存').click()
  await expect(page.locator('#editor .nb-error')).toContainText('changed')
  await expect(page.locator('#editor [name=name]')).toHaveValue('draft')
  let name='original'
  await page.route('**/identities/98/profile',r=>r.fulfill({json:{display_name:name}}))
  await page.goto(base+'profile.html')
  await expect(page.locator('#profile input')).toHaveValue(name)
  name='elsewhere'
  await page.locator('#profile input').fill('local')
  await button(page,'保存资料').click()
  await expect(page.locator('#profile .nb-error')).toContainText(name)
  await expect(page.locator('#profile input')).toHaveValue('local')
  expect(writes).toEqual([])
})
