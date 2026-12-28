import {readdirSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
for (const dir of ['src','tests']) for(const file of readdirSync(dir,{recursive:true})){
  if (!/\.m?js$/.test(file)) continue
  const path=dir+'/'+file
  execFileSync(process.execPath,['--check',path])
  if (dir==='src') assert.doesNotMatch(readFileSync(path,'utf8'),/innerHTML|insertAdjacentHTML|\beval\(|@netba\/ui\/(src|dist)\//)
}
