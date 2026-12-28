import {test} from 'node:test'
import assert from 'node:assert/strict'
import {target,all} from '../src/scripts/api.js'
import {options,encode,directorySource,catalogSource} from '../src/scripts/table.js'

test('only restore known local pages',()=>{
  for(const path of ['//example.org','https://example.org','../users.html','login.html','users.html#escape',null])
    assert.equal(target(path),'index.html')
  assert.equal(target('user.html?id=3'),'user.html?id=3')
})
test('restore valid table fields and reject unknown selections',()=>{
  const result=options(new URLSearchParams('q=name&size=-3&page=abc&role=2&status=disabled&sort=unknown'),new Map())
  assert.equal(result.pagination.mode,'cursor')
  assert.equal(result.initialQuery.cursor,undefined)
  assert.equal(encode({...result.pagination,...result.initialQuery}).toString(),'limit=10&status=disabled&q=name')
})
test('cursor requests keep full string ids',async t=>{
  const id='18446744073709551615'
  const calls=[]
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path)
    return Response.json({roles:[{id}],has_more:calls.length===1,next:id})
  })
  assert.equal((await all('roles')).length,2)
  assert.equal(calls[1],'api/v1/roles?limit=512&after='+id)
})
import {changes,groups} from '../src/scripts/grants.js'
test('grant delta ignores hidden records outside the authorized catalog',()=>{
  const items=[{name:'app.write',id:'1'},{name:'app.read',id:'2'}]
  assert.equal(groups(items)[0].children.length,2)
  assert.deepEqual(changes(items,new Set(['1','hidden']),['1','2']),[{id:'2',name:'app.read',add:true}])
})

test('directory encodes opaque cursors and restores the same query without a total',async t=>{
  const cursor='chen:18446744073709551615'
  const params=new URLSearchParams({limit:'20',role:'9',sort:'username',order:'desc',after:cursor,q:'a+b'})
  const {pagination,initialQuery}=options(params,new Map([['9','staff']]))
  const query={...pagination,...initialQuery}
  const calls=[]
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path)
    return Response.json({rows:[{id:'1'}],next:null,has_more:false})
  })
  let current
  const load=directorySource(search=>{current=search})
  const ctx={signal:new AbortController().signal}
  const result=await load(query,ctx)
  assert.equal(result.nextCursor,undefined)
  assert.equal(current.toString(),params.toString())
  const first=await load({...query,cursor:result.previousCursor},ctx)
  assert.equal(first.previousCursor,undefined)
  assert.equal(current.has('after'),false)
  assert.equal(calls.length,3)
  assert.match(calls[1],/order=asc&after=chen%3A18446744073709551615/)
  assert.ok(calls.every(path=>!/[?&](page|offset|include_total)=/.test(path)))
})

test('a service cursor with a direction prefix is still an opaque next cursor',async t=>{
  const token='before:9+/='
  const calls=[]
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path)
    return Response.json({rows:[{id:String(calls.length)}],next:token,has_more:calls.length===1})
  })
  let current
  const load=directorySource(search=>{current=search})
  const ctx={signal:new AbortController().signal}
  const first=await load({pageSize:10},ctx)
  const last=await load({pageSize:10,cursor:first.nextCursor},ctx)
  assert.equal(current.get('after'),token)
  assert.equal(last.previousCursor,undefined)
  assert.deepEqual(calls,['api/v1/directory?limit=10','api/v1/directory?limit=10&after=before%3A9%2B%2F%3D'])
})

test('catalog uses the service cursor unchanged, rejects a stuck cursor and supports global search',async t=>{
  const calls=[]
  const roles=[{id:'9',name:'staff-b'},{id:'10',name:'staff-a'},{id:'11',name:'other'}]
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path)
    if (path.includes('limit=512')) return Response.json({roles,has_more:false})
    return Response.json({roles:[roles[0]],next:'A+/=',has_more:true})
  })
  const read=catalogSource('roles')
  const ctx={signal:new AbortController().signal}
  const query={pageSize:1,search:''}
  const first=await read(query,ctx)
  assert.equal(first.nextCursor,'A+/=')
  await assert.rejects(read({...query,cursor:first.nextCursor},ctx),{status:502})
  assert.deepEqual(calls,['api/v1/roles?limit=1','api/v1/roles?limit=1&after=A%2B%2F%3D'])
  const filtered={...query,search:'STAFF',sort:{field:'name',direction:'asc'}}
  const found=await read(filtered,ctx)
  assert.equal(found.rows[0].id,'10')
  const last=await read({...filtered,cursor:found.nextCursor},ctx)
  assert.deepEqual(last.rows,[roles[0]])
  assert.equal(last.nextCursor,undefined)
})
