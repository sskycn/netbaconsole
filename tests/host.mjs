import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { request } from '@playwright/test'

export async function service(port=18443,base='/') {
  const root = mkdtempSync(join(tmpdir(),'netba-console-'))
  const env = {...process.env,PORT:String(port),BASE:base,CONSOLE_HOME:join(root,'home')}
  const password = randomUUID()
  const origin = 'https://127.0.0.1:'+port
  const url = origin + base
  const http = () => request.newContext({baseURL:url+'api/v1/',ignoreHTTPSErrors:true,
    extraHTTPHeaders:{Origin:origin,'X-Netba-Console':'1'}})
  let processHandle
  async function stop() {
    if (processHandle?.exitCode===null && !processHandle.signalCode) {
      const done = once(processHandle,'exit')
      processHandle.kill('SIGINT')
      const [code,signal]=await done
      if (code!==0) throw Error('宿主未正常停止 '+(signal || code))
    }
  }
  async function start() {
    processHandle = spawn(env.CONSOLE_BIN || 'target/debug/netba-console',[],{env,stdio:['ignore','ignore','pipe']})
    let log = ''
    processHandle.stderr.on('data',buf=>{log=(log+buf).slice(-1200)})
    await new Promise((resolve,reject)=>{
      const timeout = setTimeout(()=>reject(Error('启动超时 '+log)),30000)
      processHandle.once('error',reject)
      processHandle.once('exit',()=>{clearTimeout(timeout); reject(Error('启动失败 '+log))})
      processHandle.stderr.on('data',()=>{ if (log.includes('event=listening')) {clearTimeout(timeout);resolve()} })
    })
  }
  const close = async () => { await stop(); rmSync(root,{recursive:true,force:true}) }
  try {
    execFileSync('scripts/init.sh',[],{env,input:password+'\n',stdio:'pipe'})
    await start()
    return {http,url,origin,password,close,stop,start,home:env.CONSOLE_HOME,restart:async()=>{await stop(); await start()}}
  } catch(e) { await close(); throw e }
}
