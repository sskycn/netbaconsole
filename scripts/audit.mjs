import {readFileSync,statSync} from 'node:fs'
const read=path=>readFileSync(path,'utf8')
const lines=text=>text.trimEnd().split('\n').length
const css=read('src/styles/console.css').split('\n')
// Desktop controller inventory and page-specific field / data bindings.
// Each list includes the ListPage, its table and pager. Each editor owns a dialog and a form.
const shell=3, editor=2, list=3
const pages=[
  ['login',1,2,/^\.(login|nb-auth)/],
  ['index',shell,0,/^\.(welcome|shortcut)/],
  ['users',shell+list+editor,5+1+2,/\.person/],
  ['user',shell+editor,2+1,/#assign/],
  ['roles',shell+list+editor,3+1+1],
  ['permissions',shell+editor+1,1+1,/#tree|#role-list|#changes/],
  ['profile',shell+2,3,/\.settings/],
  ['apps',shell+list+editor,6+1+2]
]
console.log('|页面|HTML 行|JS 行|专属 CSS 行|实例|配置|DOM|事件|直接 UI 导入|输出 HTML B|入口 JS B|')
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
for (const [page,instances,config,selector] of pages){
  const entry=page==='index'?'home':page
  const html=read('src/pages/'+page+'.html')
  const js=read('src/scripts/'+entry+'.js')
  const count=re=>(js.match(re)||[]).length
  const dom=count(/\$\(|\bnode\(|\bnew Option\(|\.(?:querySelector(?:All)?|append|prepend|setAttribute|replaceChildren|createElement)\(|\.(?:textContent|hidden|disabled|href|readOnly|nbTheme)\s*\+?=(?!=)/g)
  const handlers=count(/\baddEventListener\(|\.on\w+\s*=/g)
  const imports=count(/from ['"]@netba\/ui\//g)
  const styles=selector?css.filter(s=>selector.test(s)).length:0
  const sizes=[page+'.html','scripts/'+entry+'.js'].map(f=>statSync('dist/'+f).size)
  console.log('|'+[page,lines(html),lines(js),styles,instances,config,dom,handlers,imports,...sizes].join('|')+'|')
}
