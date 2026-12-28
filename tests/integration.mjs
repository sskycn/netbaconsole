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
  const list=await call('GET','directory?page=1&size=10&q=ada')
  assert.equal(list.total,1)
  assert.equal(list.rows[0].username,'ada.l')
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
  const filtered='directory?page=1&size=10&role='+role.id
  assert.equal((await call('GET',filtered)).total,1)
  await server.restart()
  await login()
  assert.equal((await call('GET','directory?page=1&size=10')).total,2)
  assert.equal((await call('GET',filtered)).rows[0].id,account.id)
  await call('DELETE',membership,undefined,204)
  assert.equal((await call('GET',filtered)).total,0)
  await call('POST','sessions/logout',{},204)
  await call('GET','context',undefined,401)
  await login('ada.l')
  await call('GET','roles',undefined,403)
  await call('GET','directory?page=1&size=10',undefined,403)
  await call('POST','directory',{username:'denied',password},403)
  await http.dispose()
})
