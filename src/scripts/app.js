import { createAppLayout } from '@netba/ui/app-layout'
import { createMenu } from '@netba/ui/menu'
import { dropdown } from '@netba/ui/components/dropdown'
import { toast } from '@netba/ui/components/toast'
import { api, post, rights, signOut, Failure } from './api.js'

export const $ = selector => document.querySelector(selector)
export const params = new URLSearchParams(location.search)
export const life = new AbortController()
const resources = []
export function own(handle) { resources.push(handle); return handle }
export function node(name,text,cls='') {
  const el = document.createElement(name)
  el.className = cls
  el.textContent = text
  return el
}
export function problem(error) {
  if (!life.signal.aborted) toast.error(error instanceof Failure ? error.message : '操作失败，请重试')
}
export function theme() {
  document.documentElement.dataset.nbTheme = localStorage.theme === 'dark' ? 'dark' : 'light'
}
theme()
$('#theme').onclick = () => { localStorage.theme = localStorage.theme === 'dark' ? 'light' : 'dark'; theme() }
const shell = own(createAppLayout('.nb-app',{collapsed:localStorage.collapsed==='true',label:'导航',closeLabel:'关闭导航'}))
for (const event of ['sidebarcollapse','sidebarexpand']) {
  $('.nb-app').addEventListener('nb:'+event,()=>{ localStorage.collapsed = shell.getState().collapsed })
}
own(createMenu('.nb-menu',{active:document.body.dataset.nav,onNavigate:()=>shell.closeMobileMenu()}))
own(dropdown.init('#account',{target:$('#account-menu'),placement:'bottom-end'}))
$('#logout').onclick = async event => {
  const button = event.currentTarget
  button.disabled = true
  try {
    await post('sessions/logout')
    localStorage.signedOut = Date.now()
    signOut()
  } catch (error) { problem(error); button.disabled = false }
}
addEventListener('storage', e => {
  if (e.key==='signedOut') signOut()
  if (e.key==='theme') theme()
})
addEventListener('pagehide', () => {
  $('#content').hidden = true
  life.abort()
  for (const resource of resources.reverse()) resource.destroy()
},{once:true})
addEventListener('pageshow',event => { if (event.persisted) location.reload() })
export async function start(init) {
  const state = $('#state')
  for (const el of document.querySelectorAll('[data-right]')) el.hidden = true
  try {
    const user = await api('context',{signal:life.signal})
    const can = key => key==='any' || user.rights.includes(rights[key])
    for (const el of document.querySelectorAll('[data-right]')) el.hidden = !can(el.dataset.right)
    for (const el of document.querySelectorAll('.username')) el.textContent = user.username
    for (const el of document.querySelectorAll('.avatar')) el.textContent = user.username[0].toUpperCase()
    if (!can(document.body.dataset.access)) throw new Failure(403)
    await init(user,can)
    state.hidden = true
    $('#content').hidden = false
  } catch(error) {
    if (life.signal.aborted) return
    state.className = 'nb-card nb-card-body nb-stack'
    const known = [403,404].includes(error.status)
    state.replaceChildren(node('h1',known ? String(error.status) : '加载失败','nb-heading'),
      node('span',error instanceof Failure ? error.message : '页面暂时无法加载'))
    const link = node('a',known ? '返回工作台' : '重试','nb-link')
    link.href = known ? 'index.html' : location.href
    state.append(link)
    if (!(error instanceof Failure)) console.error(error.name)
  }
}
