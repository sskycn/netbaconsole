import {test} from 'node:test'
import assert from 'node:assert/strict'
import {target,all} from '../src/scripts/api.js'
import {options,encode} from '../src/scripts/table.js'

test('only restore known local pages',()=>{
  for(const path of ['//example.org','https://example.org','../users.html','login.html','users.html#escape',null])
    assert.equal(target(path),'index.html')
  assert.equal(target('user.html?id=3'),'user.html?id=3')
})
test('restore valid table fields and reject unknown selections',()=>{
  const result=options(new URLSearchParams('q=name&size=-3&page=abc&role=2&status=disabled&sort=unknown'),new Map())
  assert.equal(result.pagination.page,1)
  assert.equal(encode({...result.pagination,...result.initialQuery}).toString(),'page=1&size=10&status=disabled&q=name')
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
