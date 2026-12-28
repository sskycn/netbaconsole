import {test} from 'node:test'
import assert from 'node:assert/strict'
import {target,all,post} from '../src/scripts/api.js'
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
import {changes,groups,reconcile} from '../src/scripts/grants.js'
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

test('reject malformed responses and longer cycles before publishing a partial catalog',async t=>{
  const roles=[{id:'1'}]
  const invalid=[null,{}, {roles}, {roles:[null],has_more:false}, {roles,has_more:0},
    {roles:[],has_more:true,next:'a'}, {roles,has_more:true}, {roles,has_more:true,next:3}]
  let response
  t.mock.method(globalThis,'fetch',async()=>Response.json(response))
  for (response of invalid) await assert.rejects(all('roles'),{status:502})
  const tokens=['A','B','A']
  globalThis.fetch.mock.mockImplementation(async()=>Response.json({roles,next:tokens.shift(),has_more:true}))
  await assert.rejects(all('roles'),{status:502})
  assert.equal(globalThis.fetch.mock.callCount(),invalid.length+3)
})

const context=()=>({signal:new AbortController().signal})
function catalogFixture(t,path,length=10000,format=i=>'staff-'+String(i).padStart(5,'0')){
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const params=new URL(url,'https://console.test').searchParams
    calls.push(params.get('after'))
    const start=Number(params.get('after')?.slice(3) || 0)
    const end=Math.min(length,start+Number(params.get('limit')))
    const rows=Array.from({length:end-start},(_,n)=>{
      const id=String(start+n+1), name=format(start+n)
      return path==='roles'?{id,name}:{client_id:id,metadata:{name}}
    })
    return Response.json({[path]:rows,next:'A+/'+end,has_more:end<length})
  })
  return calls
}

for (const path of ['roles','clients']) test(path+' search reuses batches and refreshes the same position',async t=>{
  const calls=catalogFixture(t,path)
  const read=catalogSource(path)
  const query={search:'STAFF',pageSize:10}
  const first=await read(query,context())
  const next={...query,cursor:first.nextCursor}
  const second=await read(next,context())
  assert.equal(second.rows[0].id ?? second.rows[0].client_id,'11')
  assert.deepEqual((await read(query,context())).rows,first.rows)
  assert.equal(calls.length,1)
  await read(query,context())
  await read({...query,pageSize:20},context())
  await read({...query,search:'staff-0'},context())
  assert.deepEqual(calls,[null,null,null,null])
})

test('sorted search scans 10000 rows once and keeps deterministic name ties',async t=>{
  const calls=catalogFixture(t,'roles',10000,()=> 'staff')
  const read=catalogSource('roles')
  const query={search:'',sort:{field:'name',direction:'desc'},pageSize:10}
  const first=await read(query,context())
  assert.equal(first.rows[0].id,'10000')
  const second=await read({...query,cursor:first.nextCursor},context())
  assert.equal(second.rows[0].id,'9990')
  assert.equal(calls.length,20)
  assert.equal(calls[1],'A+/512')
  assert.equal((await read({...query,sort:{field:'name',direction:'asc'}},context())).rows[0].id,'1')
  assert.equal(calls.length,40)
})

test('sparse search follows opaque cursors until a match beyond the visible window',async t=>{
  const calls=catalogFixture(t,'roles',2500,i=>i%1200?'other':'match')
  const read=catalogSource('roles')
  const first=await read({search:'match',pageSize:2},context())
  assert.deepEqual(first.rows.map(r=>r.id),['1','1201'])
  const last=await read({search:'match',pageSize:2,cursor:first.nextCursor},context())
  assert.deepEqual(last.rows.map(r=>r.id),['2401'])
  assert.equal(last.nextCursor,undefined)
  assert.deepEqual(calls,[null,'A+/512','A+/1024','A+/1536','A+/2048'])
})

test('oversized sorted catalog falls back to re-reading by stable boundary',async t=>{
  const calls=catalogFixture(t,'roles',17000)
  const read=catalogSource('roles')
  const q={pageSize:10,sort:{field:'name',direction:'desc'}}
  const first=await read(q,context())
  const next=await read({...q,cursor:first.nextCursor},context())
  assert.equal(first.rows[0].id,'17000')
  assert.equal(next.rows[0].id,'16990')
  assert.equal(calls.length,68)
})

test('catalog cache is discarded on writes and aborted reads',async t=>{
  const calls=catalogFixture(t,'roles')
  const source=catalogSource('roles')
  const q={pageSize:10,search:'staff'}
  const first=await source(q,context())
  await post('roles',{name:'new-role'})
  const second=await source({...q,cursor:first.nextCursor},context())
  assert.equal(calls.length,3)
  await assert.rejects(source({...q,cursor:second.nextCursor},{signal:AbortSignal.abort()}),{name:'AbortError'})
  const third=await source({...q,cursor:second.nextCursor},context())
  assert.equal(third.rows[0].id,'21')
  assert.equal(calls.length,4)
})

test('reconciliation preserves unrelated grants and flags acknowledged removals that reappeared',()=>{
  const actual=new Set(['1','2','external'])
  const pending=[{id:'1',name:'one',add:false},{id:'2',name:'two',add:false},{id:'3',name:'three',add:true}]
  const {draft,conflicts}=reconcile(actual,pending,new Set(['1']))
  assert.deepEqual(conflicts,['one'])
  assert.deepEqual(draft,new Set(['1','3','external']))
  assert.deepEqual(actual,new Set(['1','2','external']))
})
