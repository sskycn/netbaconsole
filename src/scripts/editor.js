import { dialog } from '@netba/ui/components/dialog'
import { confirm } from '@netba/ui/components/confirm'
import { toast } from '@netba/ui/components/toast'
import { $, own } from './app.js'
import { enhance } from './form.js'
import { api, post } from './api.js'

export function editor(save, refresh) {
  const host = $('#editor'), panel = own(dialog.init(host))
  const form = own(enhance(host.querySelector('form'),save))
  host.addEventListener('nb:beforeclose', async event => {
    if (form.isSubmitting()) return event.preventDefault()
    if (!form.isDirty()) return
    event.preventDefault()
    if (await confirm({title:'放弃修改？',message:'尚未保存的内容将丢失。',confirmText:'放弃',cancelText:'继续编辑'})) {
      form.reset()
      panel.close()
    }
  })
  host.addEventListener('nb:submitsuccess', () => {
    panel.close()
    toast.success('已保存')
    refresh()
  })
  host.addEventListener('nb:close',()=>form.load({}))
  return (title,values) => {
    $('#edit-title').textContent = title
    host.querySelector('[role=alert]').hidden = true
    form.load(values)
    panel.open()
  }
}

export function userEditor(refresh) {
  let id
  const open = editor(async (values,{setErrors,signal}) => {
    if (!id && [...values.password].length < 15) return setErrors({password:'密码至少需要 15 个字符'})
    try {
      if (id) await api('identities/'+id,{method:'PATCH',data:{username:values.username},signal})
      else await post('directory',values,signal)
    } catch(e) {
      if (e.status===409) return setErrors({username:'用户名已被使用'})
      throw e
    }
  },refresh)
  return user => {
    id = user?.id
    $('#password-field').hidden = !!id
    $('#password-field input').disabled = !!id
    open(id ? '编辑用户' : '新增用户',{username:user?.username || '',password:''})
  }
}
