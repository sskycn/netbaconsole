import assert from 'node:assert/strict'

export async function seed(server) {
  const client=await server.http()
  async function write(path,data={},method='POST') {
    const response=await client.fetch(path,{method,data})
    assert.ok(response.ok(),path+' '+response.status())
    if (response.status()!==204) return response.json()
  }
  const password=server.password
  await write('authentication/login',{username:'admin',password})
  const roles=[]
  for(const name of ['operating-team','auditors','support','developers']){
    roles.push(await write('roles',{name}))
  }
  const permissions=[]
  for(const name of ['reports.read','reports.export','reports.publish','support.tickets.read','support.tickets.update']){
    permissions.push(await write('permissions',{name}))
  }
  const path='roles/'+roles[0].id+'/permissions/'
  for(const p of [permissions[0],permissions[3]]) await write(path+p.id,{},'PUT')
  const users=[]
  for(const username of ['lin.chen','mei.wang','nora.sun','kai.liu','qi.zhang','jun.wu','li.zhao','wen.yu','an.zhou','ian.ma','dan.xu','lily.he']){
    const user=await write('directory',{username,password})
    users.push(user)
    const identity='identities/'+user.id
    await write(identity+'/roles/'+roles[(users.length-1)%4].id,{},'PUT')
    if (users.length%5===0) await write(identity+'/deactivate')
  }
  await write('sessions/logout')
  await client.dispose()
  return {users,roles,permissions}
}
