// Chromium control for the Console edit/reset benchmark, with no application scripts.
import {chromium} from '@playwright/test'
const browser=await chromium.launch()
try {
  const page=await browser.newPage()
  const cdp=await page.context().newCDPSession(page)
  await page.setContent('<form><input type="text" value="admin"></form>')
  async function sample(n){
    await cdp.send('HeapProfiler.collectGarbage')
    const counts=await cdp.send('Memory.getDOMCounters')
    const {usedSize}=await cdp.send('Runtime.getHeapUsage')
    console.log({n,...counts,usedSize})
  }
  await sample(0)
  for(let i=1;i<=1200;i++){
    await page.locator('input').fill('discard-'+i)
    await page.evaluate(()=>document.forms[0].reset())
    if ([10,50,100,200,500,1000,1200].includes(i)) await sample(i)
  }
} finally { await browser.close() }
