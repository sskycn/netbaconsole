import { chromium, expect } from '@playwright/test'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { gzipSync,brotliCompressSync } from 'node:zlib'
import {service} from './host.mjs'
import {seed} from './seed.mjs'

const qa=await service(18843)
const browser=await chromium.launch()
const out={pages:{},times:{},cycles:[],heap:[],fixtures:[]}
const folder='docs/screenshots'
mkdirSync(folder,{recursive:true})
const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}})
const cdp=await page.context().newCDPSession(page)
page.setDefaultTimeout(10000)
page.on('pageerror',e=>{throw e})
await page.addInitScript(()=>{
  window.long=[]
  new PerformanceObserver(list=>window.long.push(...list.getEntries().map(t=>t.duration))).observe({type:'longtask'})
})
const save=()=>writeFileSync('docs/cursor-measurements.json',JSON.stringify(out,null,2)+'\n')
const click=selector=>page.locator(selector).first().click()
const wait=selector=>page.locator(selector).first().waitFor()
const shot=async name=>{
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:folder+'/'+name+'.png',animations:'disabled'})
}
const timing=async (name,fn)=>{
  const start=performance.now()
  await fn()
  const ms=+(performance.now()-start).toFixed(1)
  ;(out.times[name]??=[]).push(ms)
}
async function profile(name){
  const metrics=await page.evaluate(()=>{
    const entries=[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')]
    const requests=entries.map(e=>({file:new URL(e.name).pathname.slice(1),transfer:e.transferSize,
      ms:+e.duration.toFixed(2),wait:+(e.responseStart-e.requestStart).toFixed(2),server:e.serverTiming[0]?.duration || 0}))
    return {requests,ms:+performance.now().toFixed(1),nodes:document.querySelectorAll('*').length,longTasks:window.long}
  })
  const sizes={}
  for(const {file} of metrics.requests) {
    const ext=file.split('.').pop()
    if (!['html','css','js'].includes(ext)) continue
    const bytes=readFileSync('dist/'+file)
    const size=sizes[ext]??={raw:0,gzip:0,br:0,count:0}
    size.raw+=bytes.length
    size.gzip+=gzipSync(bytes).length
    size.br+=brotliCompressSync(bytes).length
    size.count++
  }
  const after=await cpu()
  const browserMs=Object.fromEntries(['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration']
    .map(key=>[key,+((after[key]-before[key])*1000).toFixed(2)]))
  out.pages[name]={...metrics,sizes,browserMs}
  save()
}
let before={}
async function cpu(){
  return Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
}
async function visit(name,selector='#content') {
  before=await cpu()
  await page.goto(qa.url+name+'.html')
  await wait(selector)
}
async function login(){
  await page.fill('[name=username]','admin')
  await page.fill('[name=password]',qa.password)
  await click('[type=submit]')
  await expect(page.locator('#total')).toHaveText('13')
}
const edit='tbody tr:nth-child(2) button'
const dialog='#editor[open]'
const close=async ()=>{await page.keyboard.press('Escape');await page.locator(dialog).waitFor({state:'hidden'})}
const rows='tbody a'
const refresh=async fn=>{
  const result=page.waitForResponse(r=>r.url().includes('directory?'))
  await fn()
  await result
  await wait(rows)
}
async function sample(n){
  await cdp.send('HeapProfiler.collectGarbage')
  const {usedSize}=await cdp.send('Runtime.getHeapUsage')
  const counts=await cdp.send('Memory.getDOMCounters')
  out.heap.push({n,usedSize,...counts,attached:await page.locator('*').count()})
}
try{
  const {roles}=await seed(qa)
  console.log('seeded')
  await cdp.send('Performance.enable')
  await visit('login','[name=username]')
  await profile('login')
  await shot('login')
  before=await cpu()
  await timing('login',login)
  await profile('home')
  await shot('home')
  await timing('userList',()=>visit('users',rows))
  await profile('users')
  await shot('users')
  await timing('userListWarm',()=>visit('users',rows))
  await profile('usersWarm')
  await refresh(()=>click('[data-page=next]'))
  await expect(page.locator('[data-page=next]')).toBeDisabled()
  await shot('users-next')
  await refresh(()=>click('[data-page=previous]'))
  await expect(page.locator('[data-page=previous]')).toBeDisabled()
  await timing('create',()=>click('#add'))
  await timing('close',close)
  await timing('edit',()=>click(edit))
  await shot('edit')
  await close()
  await click('#theme')
  await shot('dark')
  await click('#theme')
  await page.setViewportSize({width:390,height:844})
  await shot('mobile')
  await click('[data-nb-sidebar-toggle]')
  await shot('menu')
  await close()
  await page.setViewportSize({width:1440,height:900})
  await timing('detail',async()=>{await click('tbody tr:nth-child(2) a');await wait('#name')})
  await shot('detail')
  await timing('roles',()=>visit('roles','#role-name'))
  await shot('roles')
  const grants=async(id=roles[0].id)=>{
    await page.goto(qa.url+'permissions.html?role='+id)
    await wait('[role=treeitem]')
  }
  await timing('tree',grants)
  await shot('permissions')
  await visit('profile','#profile')
  await shot('profile')
  await visit('apps','[data-page=next]')
  await shot('apps')
  await visit('users',rows)
  await timing('filter',()=>refresh(()=>page.locator('.nb-data-toolbar select').first().selectOption('0')))
  await refresh(()=>page.locator('.nb-data-toolbar select').first().selectOption(''))
  await sample(0)
  let requests=0
  const count=r=>{if (r.url().includes('directory?'))requests++}
  page.on('request',count)
  for(let i=1;i<=50;i++){
    await timing('edit',()=>click(edit))
    await page.locator('[name=username]').fill('discard-'+i)
    await click('[type=reset]')
    await expect(page.locator('[name=username]')).toHaveValue('lin.chen')
    await timing('close',close)
    await refresh(()=>page.getByRole('button',{name:'刷新'}).click())
    if (i%10===0) await sample(i)
  }
  page.off('request',count)
  await page.waitForTimeout(1200)
  await sample('idle')
  expect(requests).toBe(50)
  out.refreshRequests=requests
  save()
  for(let i=0;i<10;i++){
    const start=performance.now()
    if (i) await visit('users',rows)
    const search=page.getByRole('searchbox')
    await timing('search',()=>refresh(async()=>{await search.fill('mei');await search.press('Enter')}))
    await refresh(async()=>{await search.fill('');await search.press('Enter')})
    await timing('page',()=>refresh(()=>click('[data-page=next]')))
    await timing('previous',()=>refresh(()=>click('[data-page=previous]')))
    await refresh(()=>click('[data-page=next]'))
    await click(rows)
    await wait('#name')
    await click('#back')
    await wait(rows)
    await click('tbody button')
    await page.fill('[name=username]','cycled-'+i)
    await refresh(()=>click('#editor [type=submit]'))
    await visit('roles','#role-name')
    await timing('roleSwitch',async()=>{
      await click('tbody tr:nth-child(2) button')
      await expect(page.locator('#role-name')).toContainText(roles[0].name)
    })
    await click('#grants')
    await wait('[role=treeitem]')
    await timing('select',()=>page.getByText('reports.export',{exact:true}).click())
    await click('#save')
    await page.getByText('确认保存',{exact:true}).click()
    await expect(page.locator('#changes')).toContainText('没有待保存')
    await visit('index','#total')
    await click('#account')
    await click('#logout')
    await wait('[name=password]')
    await timing('relogin',login)
    out.cycles.push(+(performance.now()-start).toFixed(1))
    save()
  }
  console.log('cycles complete')
  // Only the scale series intercepts lists. Authentication remains real.
  let users=100,roleCount=10,permissionCount=100
  const records=(n,kind)=>Array.from({length:n},(_,i)=>({id:String(i+1),name:kind+Math.floor(i/100)+'.read'+i}))
  await page.route('**/api/v1/**',async route=>{
    const url=new URL(route.request().url())
    const path=url.pathname.split('/').pop()
    const p=url.searchParams
    if (path==='directory'){
      const from=Number(p.get('after')||0)
      const end=Math.min(users,from+Number(p.get('limit')))
      const rows=Array.from({length:end-from},(_,i)=>({id:String(from+i+1),username:'fixture-'+(from+i),roles:[],status:'active'}))
      return route.fulfill({json:{rows,next:end<users?String(end):null,has_more:end<users}})
    }
    if (url.pathname.includes('/roles/') && /^\d+$/.test(path)) {
      return route.fulfill({json:records(roleCount,'r')[Number(path)-1]})
    }
    if (['roles','permissions'].includes(path)){
      const start=Number(p.get('after')||0)
      const list=path==='roles'?records(roleCount,'r'):url.pathname.includes('/roles/')?[]:records(permissionCount,'p')
      const end=start+Number(p.get('limit'))
      return route.fulfill({json:{[path]:list.slice(start,end),next:end<list.length?String(end):null,has_more:end<list.length}})
    }
    return route.continue()
  })
  for(users of [100,1000,10000,100000]){
    const start=performance.now()
    await visit('users',rows)
    await refresh(()=>click('[data-page=next]'))
    await expect(page.locator('tbody')).toContainText('fixture-19')
    await refresh(()=>click('[data-page=previous]'))
    await expect(page.locator('tbody')).toContainText('fixture-0')
    out.fixtures.push({users,loadAndRoundTrip:Math.round(performance.now()-start),rows:await page.locator('tbody tr').count()})
  }
  save()
  for (roleCount of [10,100,1000]){
    permissionCount=roleCount*10
    const start=performance.now()
    await visit('roles','tbody button')
    const roleMs=performance.now()-start
    await grants('1')
    const treeMs=performance.now()-start-roleMs
    await page.fill('#find','read99')
    const select=performance.now()
    await page.getByText('p0.read99',{exact:true}).click()
    out.fixtures.push({roleCount,permissionCount,roleMs:Math.round(roleMs),treeMs:Math.round(treeMs),selectMs:Math.round(performance.now()-select)})
    await click('#undo')
    save()
  }
}finally{await browser.close();await qa.close()}
