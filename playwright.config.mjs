import {defineConfig} from '@playwright/test'
export default defineConfig({
  testDir:'./tests',testMatch:'*.spec.mjs',workers:1,timeout:60000,reporter:'line',
  use:{ignoreHTTPSErrors:true,viewport:{width:1440,height:900}},
  projects:['chromium','webkit','firefox'].map(browserName=>({name:browserName,use:{browserName}}))
})
