import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,cpSync,readFileSync,readdirSync,rmSync,appendFileSync,existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { spawn,execFileSync,spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from '@playwright/test'
import { service } from './host.mjs'

const cli=resolve('node_modules/.bin/netbaui')
function digest(dir) {
  const hash=createHash('sha256')
  for (const file of readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name)).sort()){
    const code=readFileSync(file)
    assert.doesNotMatch(code.toString(),/\/Users\/|\/private\/tmp\/|node_modules|fixtures\/|@playwright|compiler\/src|<nb-/)
    hash.update(file.slice(dir.length)).update(code)
  }
  return hash.digest('hex')
}
test('reproducible production graph and external watch',async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'console-watch-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  for(const name of ['src','netbaui.config.json']) cpSync(name,join(cwd,name),{recursive:true})
  execFileSync(cli,['build'],{cwd})
  assert.equal(digest(join(cwd,'dist')),digest(resolve('dist')))
  const watcher=spawn(cli,['watch'],{cwd})
  t.after(()=>watcher.kill())
  const rebuilt=()=>once(watcher.stdout,'data',{signal:AbortSignal.timeout(12000)})
  await rebuilt()
  const ready=rebuilt()
  appendFileSync(join(cwd,'src/styles/console.css'),'\n.watch-test {color:red}')
  await ready
  assert.match(readFileSync(join(cwd,'dist/styles/console.css'),'utf8'),/watch-test/)
  watcher.kill()
  await once(watcher,'exit')
})
test('static files under root and /console/ with deep links and modules',async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'console-web-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  for(const name of ['src','netbaui.config.json']) cpSync(name,join(cwd,name),{recursive:true})
  execFileSync(cli,['build','--base','/','--out-dir','web'],{cwd})
  execFileSync(cli,['build','--base','/console/','--out-dir','sub'],{cwd})
  cpSync(join(cwd,'sub'),join(cwd,'web/console'),{recursive:true})
  const staticHost=spawn('python3',['-u','-m','http.server','18644','--bind','127.0.0.1','--directory','web'],{cwd})
  t.after(()=>staticHost.kill())
  await once(staticHost.stdout,'data',{signal:AbortSignal.timeout(5000)})
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  for (const base of ['/','/console/']){
    const origin='http://127.0.0.1:18644'+base
    const result=await page.goto(origin+'login.html')
    assert.equal(result.status(),200)
    await page.locator('button').click()
    await page.waitForSelector('.nb-error')
    assert.equal((await fetch(origin+'user.html?id=12')).status,200)
    assert.equal((await fetch(origin+'missing.html')).status,404)
    for (const [file,mime] of [['scripts/login.js','javascript'],['styles/console.css','css']]){
      assert.ok((await fetch(origin+file)).headers.get('content-type').includes(mime))
    }
  }
  assert.deepEqual(errors,[])
})
test('Rust subpath, TLS, static 404 and current identity',async t=>{
  const server=await service(18645,'/console/')
  t.after(()=>server.close())
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({ignoreHTTPSErrors:true})
  const chunks=readdirSync('dist/_netba',{recursive:true})
    .filter(name=>/^(?:c\/|chunks\/chunk-).+\.js$/.test(name))
  assert.ok(chunks.length)
  for(const name of chunks){
    const response=await page.request.get(server.url+'_netba/'+name+'?v=1')
    assert.equal(response.status(),200,name)
    assert.equal(response.headers()['cache-control'],'public, max-age=31536000, immutable',name)
    const hash=name.match(/([a-f0-9]{12})\.js$/)?.[1]
    if(hash) assert.equal(createHash('sha256').update(await response.body()).digest('hex').slice(0,12),hash)
  }
  for(const name of ['login.html','scripts/login.js','styles/console.css']){
    const response=await page.request.get(server.url+name)
    assert.equal(response.status(),200,name)
    assert.equal(response.headers()['cache-control'],'no-cache',name)
  }
  await page.goto(server.url)
  await page.waitForSelector('[name=username]')
  await page.fill('[name=username]','admin')
  await page.fill('[name=password]',server.password)
  await page.click('button[type=submit]')
  await page.waitForSelector('#content')
  await page.goto(server.url+'users.html')
  await page.waitForSelector('tbody a')
  await page.reload()
  await page.waitForSelector('tbody a')
  assert.equal((await page.goto(server.url+'missing.html')).status(),404)
})

test('failed initialization is retryable and existing homes are never replaced',t=>{
  const root=mkdtempSync(join(tmpdir(),'console-init-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const home=join(root,'test home')
  const env={...process.env,CONSOLE_HOME:home}
  const init=password=>spawnSync('scripts/init.sh',[],{env,input:password+'\n',encoding:'utf8'})
  assert.notEqual(init('short').status,0)
  assert.deepEqual(readdirSync(root),[])
  const result=init('test-initialization-password')
  assert.equal(result.status,0,result.stderr)
  const marker=readFileSync(join(home,'high-water'),'utf8')
  assert.ok(existsSync(join(home,'iam')))
  assert.notEqual(init('different-local-password').status,0)
  assert.equal(readFileSync(join(home,'high-water'),'utf8'),marker)
  assert.deepEqual(readdirSync(root),['test home'])
})

test('a running catalog refuses a second owner on another port',async t=>{
  const server=await service(18646)
  t.after(()=>server.close())
  const other=spawnSync(process.env.CONSOLE_BIN || 'target/debug/netba-console',[],{
    env:{...process.env,CONSOLE_HOME:server.home,PORT:'18647'},timeout:5000,encoding:'utf8'
  })
  assert.ifError(other.error)
  assert.notEqual(other.status,0)
  assert.match(other.stderr,/WouldBlock|locked|temporarily unavailable/i)
})
