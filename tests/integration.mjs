import {request} from 'node:https'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { service } from './host.mjs'

test('IAM HTTP login, account write, filtered list, authorization, persistence and logout', async t=>{
  const server = await service()
  t.after(()=>server.close())
  const http = await server.http()
  const call = async (method,path,data,expected=200) => {
    const response=await http.fetch(path,{method,data})
    assert.equal(response.status(),expected,method+' '+path+' returned '+response.status())
    if (response.ok() && expected!==204) return response.json()
  }
  const password=server.password
  const login=(username='admin')=>call('POST','authentication/login',{username,password})
  await call('GET','context',undefined,401)
  const admin=await login()
  assert.equal(admin.username,'admin')
  assert.equal(admin.access_token,undefined)
  assert.equal((await call('GET','context')).id,admin.id)
  const account=await call('POST','directory',{username:'ada',password},201)
  await call('POST','directory',{username:'ada',password},409)
  const record='identities/'+account.id
  await call('PATCH',record,{username:'ada.l'})
  const list=await call('GET','directory?limit=10&include_total=true&q=ada')
  assert.equal(list.total,1)
  assert.equal(list.rows[0].username,'ada.l')
  const first=await call('GET','directory?limit=1&sort=username')
  assert.equal(first.rows[0].username,'ada.l')
  assert.equal(first.total,undefined)
  assert.equal(first.has_more,true)
  const second=await call('GET','directory?limit=1&sort=username&after='+encodeURIComponent(first.next))
  assert.equal(second.rows[0].id,admin.id)
  assert.equal(second.has_more,false)
  assert.equal(second.next,null)
  const desc=await call('GET','directory?limit=1&order=desc')
  assert.equal(desc.rows[0].id,account.id)
  assert.equal((await call('GET','directory?limit=1&order=desc&after='+desc.next)).rows[0].id,admin.id)
  await call('GET','directory?page=2',undefined,400)
  await call('GET','directory?after=invalid',undefined,400)
  await call('POST',record+'/deactivate',{})
  assert.equal((await call('GET',record)).status,'disabled')
  await call('POST',record+'/activate',{})
  await call('PUT',record+'/profile',{display_name:'Ada'},204)
  assert.equal((await call('GET',record+'/profile')).display_name,'Ada')
  await call('DELETE',record+'/profile',undefined,204)
  assert.equal((await call('GET',record+'/profile')).display_name,null)
  const role=await call('POST','roles',{name:'reviewers'},201)
  const membership=record+'/roles/'+role.id
  await call('PUT',membership,{},204)
  const filtered='directory?limit=10&include_total=true&role='+role.id
  assert.equal((await call('GET',filtered)).total,1)
  await server.restart()
  await login()
  assert.equal((await call('GET','directory?limit=10&include_total=true')).total,2)
  assert.equal((await call('GET',filtered)).rows[0].id,account.id)
  await call('DELETE',membership,undefined,204)
  assert.equal((await call('GET',filtered)).total,0)
  await call('POST','sessions/logout',{},204)
  await call('GET','context',undefined,401)
  await login('ada.l')
  await call('GET','roles',undefined,403)
  await call('GET','directory?limit=10&include_total=true',undefined,403)
  await call('POST','directory',{username:'denied',password},403)
  await call('POST','sessions/logout',{},204)
  await login()
  const {permissions}=await call('GET','permissions?limit=10')
  const read=permissions.find(p=>p.name==='iam.identities.read')
  await call('PUT','roles/'+role.id+'/permissions/'+read.id,{},204)
  await call('PUT',membership,{},204)
  await call('POST','sessions/logout',{},204)
  await login('ada.l')
  const publicPage=await call('GET','directory?limit=1')
  assert.equal(publicPage.has_more,true)
  assert.equal(Object.hasOwn(publicPage.rows[0],'roles'),false)
  await call('GET',filtered,undefined,403)
  await http.dispose()
})

test('drain an accepted write before closing IAM and verify the new ID after restart',async t=>{
  const server=await service(18444)
  t.after(()=>server.close())
  const http=await server.http()
  t.after(()=>http.dispose())
  const login=async()=>{
    const response=await http.post('authentication/login',{data:{username:'admin',password:server.password}})
    assert.equal(response.status(),200)
  }
  await login()
  const {cookies}=await http.storageState()
  const data=JSON.stringify({username:'drain.test',password:server.password})
  const req=request(server.url+'api/v1/directory',{method:'POST',rejectUnauthorized:false,headers:{
    Origin:server.origin,'X-Netba-Console':'1', 'Content-Type':'application/json',
    'Content-Length':Buffer.byteLength(data),Expect:'100-continue',
    Cookie:cookies.map(c=>c.name+'='+c.value).join('; ')
  }})
  t.after(()=>req.destroy())
  const accepted=once(req,'continue',{signal:AbortSignal.timeout(5000)})
  const response=once(req,'response',{signal:AbortSignal.timeout(15000)})
  req.flushHeaders()
  await accepted
  const stopping=server.stop()
  // Delay the body until the server has received SIGINT.
  await delay(100)
  req.end(data)
  const [[res]]=await Promise.all([response,stopping])
  assert.equal(res.statusCode,201)
  let body=''
  for await (const chunk of res) body+=chunk
  const saved=JSON.parse(body)
  await server.start()
  await login()
  const record=await http.get('identities/'+saved.id)
  assert.equal((await record.json()).username,'drain.test')
  const next=await http.post('directory',{data:{username:'after.restart',password:server.password}})
  assert.equal(next.status(),201)
  assert.ok(BigInt((await next.json()).id)>BigInt(saved.id))
})
