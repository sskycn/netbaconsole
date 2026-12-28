import { target, post } from './api.js'
import { enhance } from './form.js'

document.documentElement.dataset.nbTheme = localStorage.theme || 'light'
const form = enhance(document.querySelector('form'),async (values,{signal}) => {
  await post('authentication/login',values,signal)
  if (!signal.aborted) location.replace(target(new URLSearchParams(location.search).get('next')))
})
addEventListener('pagehide',()=>form.destroy(),{once:true})
addEventListener('pageshow',event => { if (event.persisted) location.reload() })
