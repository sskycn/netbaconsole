import {toast} from '@netba/ui/components/toast'
import {api,post,signOut} from './api.js'
import {start, $, own} from './app.js'
import {enhance} from './form.js'

start(async (user,can)=>{
  $('#roles').textContent=user.roles.join('、') || '未分配'
  if (can('read')){
    const path='identities/'+user.id+'/profile'
    const profile=await api(path)
    $('#profile input').readOnly=!can('manage')
    const form=own(enhance($('#profile'),async ({display_name},{signal,setErrors})=>{
      const name=display_name.trim()
      if (!can('manage')) return false
      if (new TextEncoder().encode(name).length>160) return setErrors({display_name:'名称最多 160 个 UTF-8 字节'})
      await api(path,{method:name?'PUT':'DELETE',data:name?{display_name:name}:undefined,signal})
      if (!signal.aborted) toast.success('资料已保存')
    }))
    form.load({display_name:profile.display_name || ''})
  }
  own(enhance($('#password'),async (values,{signal,setErrors})=>{
    if ([...values.new_password].length<15) return setErrors({new_password:'至少需要 15 个字符'})
    await post('credentials/password',values,signal)
    localStorage.signedOut=Date.now()
    signOut()
  }))
})
