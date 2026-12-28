export function groups(items) {
  const roots = new Map()
  for (const {id,name} of items) {
    const label = name.includes('.') ? name.split('.')[0] : '其他'
    if (!roots.has(label)) roots.set(label,{id:'group:'+label,label,children:[]})
    roots.get(label).children.push({id,label:name})
  }
  return [...roots.values()]
}

// Only known exact permission IDs can be changed. Hidden or absent records stay intact.
export function changes(items, original, values) {
  const selected = new Set(values)
  return items.filter(p=>original.has(p.id)!==selected.has(p.id))
    .map(p=>({...p,add:selected.has(p.id)}))
}

// Acknowledged writes that have since changed require a fresh user decision.
export function reconcile(actual,pending,acknowledged) {
  const draft=new Set(actual), conflicts=[]
  for (const {id,name,add} of pending) {
    if (actual.has(id)===add) continue
    if (acknowledged.has(id)) conflicts.push(name)
    else if (add) draft.add(id)
    else draft.delete(id)
  }
  return {draft,conflicts}
}
