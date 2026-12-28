import { createForm } from '@netba/ui/form'
import { Failure } from './api.js'

export function enhance(element, save) {
  const alert = element.querySelector('[role=alert]')
  const button = element.querySelector('[type=submit]')
  const title = button.textContent
  function clear() { alert.hidden = true }
  element.addEventListener('nb:submitstart', () => { clear(); button.textContent = '提交中…' })
  for (const name of ['nb:submitsuccess','nb:submiterror','nb:formreset','input']) {
    element.addEventListener(name, () => { button.textContent = title })
  }
  element.addEventListener('nb:formreset', clear)
  return createForm(element, {
    messages:{valueMissing:'请填写此字段',patternMismatch:'请检查格式',typeMismatch:'请检查格式',tooShort:'输入过短'},
    async onSubmit(values, ctx) {
      try { return await save(values,ctx) }
      catch (e) {
        if (!ctx.signal.aborted) {
          alert.hidden = false
          alert.textContent = e instanceof Failure ? e.message : '暂时无法提交，请重试'
        }
        return false
      }
    }
  })
}
