import assert from 'node:assert/strict'
import {service} from './host.mjs'

const records=Number(process.env.BENCH_USERS || 100)
const samples=Number(process.env.BENCH_SAMPLES || 20)
assert.ok(Number.isSafeInteger(records) && records>=20)
assert.ok(Number.isSafeInteger(samples) && samples>0)
const server=await service(18844)
try {
  const http=await server.http()
  const {password}=server
  assert.equal((await http.post('authentication/login',{data:{username:'admin',password}})).status(),200)
  const username=i=>'bench-'+String(i).padStart(10,'0')
  for (let i=0;i<records;i++) {
    const result=await http.post('directory',{data:{username:username(i),password}})
    assert.equal(result.status(),201)
    await result.dispose()
  }
  const timings={first:[],next:[],sparse:[]}
  async function read(key,q,after) {
    const params=new URLSearchParams({limit:10,q,sort:'username',order:'asc'})
    if (after) params.set('after',after)
    const start=performance.now()
    const res=await http.get('directory?'+params)
    assert.equal(res.status(),200)
    const page=await res.json()
    timings[key].push(performance.now()-start)
    await res.dispose()
    return page
  }
  for (let i=0;i<samples;i++) {
    const first=await read('first','bench-')
    assert.ok(first.has_more && first.next)
    assert.equal(first.rows[0].username,username(0))
    const next=await read('next','bench-',first.next)
    assert.equal(next.rows[0].username,username(10))
    const sparse=await read('sparse',username(records-1))
    assert.equal(sparse.rows.length,1)
    assert.equal(sparse.rows[0].username,username(records-1))
  }
  for (const [operation,times] of Object.entries(timings)) {
    times.sort((a,b)=>a-b)
    const percentile=p=>Number(times[Math.ceil(p*times.length)-1].toFixed(2))
    console.log(JSON.stringify({operation,records,samples,p50_ms:percentile(.5),p95_ms:percentile(.95)}))
  }
  await http.dispose()
} finally {await server.close()}
