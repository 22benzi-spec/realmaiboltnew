import { buildSettlementConfirmGroups } from './supplementDiffConfirm'

export type BatchMoney = { cny: number; usd: number }
export type BatchOffsetLine = {
  key: string
  label: string
  taskNo: string
  side: 'credit' | 'debt'
  balance: BatchMoney
}
export type BatchOffsetGroup = {
  id: number
  batchNumber: string
  lines: BatchOffsetLine[]
  net: BatchMoney
  limit: BatchMoney
  taskCount: number
  issue: string
}
export type BatchOffsetInput = {
  group: BatchOffsetGroup
  selected: string[]
  amount: BatchMoney
  remark: string
  operator: string
}
export type BatchOffsetDraft = Pick<BatchOffsetInput, 'group' | 'selected' | 'amount'> & {
  manual: Partial<BatchMoney>
}

export function createBatchOffsetDraft(group: BatchOffsetGroup): BatchOffsetDraft {
  return { group, selected: group.lines.map(line => line.key), amount: { ...group.limit }, manual: {} }
}

const currencies = ['cny', 'usd'] as const
const cents = (n: number) => Math.round(n * 100)
const zero = (): BatchMoney => ({ cny: 0, usd: 0 })
export const hasAmount = (money: BatchMoney) => money.cny > 0 || money.usd > 0

function validAmount(value: number) {
  return Number.isSafeInteger(cents(value)) && value >= 0 && cents(value) / 100 === value
}

// 两端分别累加分和美分。净额按整批计算，可抵消额只看勾选的同币种款项。
export function batchTotals(lines: BatchOffsetLine[]) {
  const totals = { credit: zero(), debt: zero() }
  for (const line of lines) {
    for (const unit of currencies) totals[line.side][unit] += cents(line.balance[unit])
  }
  const net = zero()
  const limit = zero()
  for (const unit of currencies) {
    net[unit] = (totals.credit[unit] - totals.debt[unit]) / 100
    limit[unit] = Math.min(totals.credit[unit], totals.debt[unit]) / 100
  }
  return { net, limit }
}

export function selectBatchLines(draft: BatchOffsetDraft, selected: string[], manual = draft.manual): BatchOffsetDraft {
  const { group } = draft
  const { limit } = batchTotals(group.lines.filter(line => selected.includes(line.key)))
  // 暂时取消勾选可能让额度降为零，重新勾选时仍须尊重每个币种的手填金额（包括零）。
  for (const unit of currencies) limit[unit] = Math.min(limit[unit], manual[unit] ?? limit[unit])
  return { group, selected, amount: limit, manual }
}

export function readBatchOffset(members: any[]): BatchOffsetGroup {
  const first = members[0]
  const id = Number(first.task_basic_id)
  const [group] = buildSettlementConfirmGroups(members)
  const lines: BatchOffsetLine[] = []
  let issue = ''
  const basicFields = ['basic_entry_amount_cny', 'basic_entry_amount_usd'] as const
  for (const order of members) {
    const bill = order.bill[0]
    const basic = order.task_basic
    const values = basicFields.map(field => basic[field])
    if (values.some(n => Number(n)) && Number(bill.basic_bill_status) !== Number(first.bill[0].basic_bill_status)) {
      issue = '组内基础入账状态不一致，请先核对。'
    }
    if (Number(order.task_basic_id) !== id || basicFields.some(field =>
      Number(basic[field] ?? 0) !== Number(first.task_basic[field] ?? 0))) {
      issue = '组内基础款信息不一致，请先核对。'
    }
    if ([2, 3].includes(Number(bill.payment_status))) values.push(bill.arrears_amount, bill.arrears_usd_amount)
    if (values.some(n => !validAmount(Number(n ?? 0)))) issue = '账款金额有误，请先核对本批金额。'
  }
  function add(key: string, taskNo: string, status: number, cny: number, usd: number) {
    if (![2, 3].includes(status) || !(cny || usd)) return
    const credit = status === 3
    const label = key === 'basic' ? (credit ? '基础富余' : '基础待收') : (credit ? '尾款余款' : '尾款欠款')
    lines.push({ key, label, taskNo, side: credit ? 'credit' : 'debt', balance: { cny, usd } })
  }
  // 与组账单的推荐顺序一致，基础款只占一行，尾款按完成或截单时间排序。
  if (group) {
    add('basic', '', group.basicStatus, group.basicCny, group.basicUsd)
    for (const task of group.tasks) add(task.id, task.taskNo, task.paymentStatus, task.amountCny, task.amountUsd)
  }
  return { id, batchNumber: first.task_basic.task_basics_no, taskCount: members.length, lines, issue, ...batchTotals(lines) }
}

export function planBatchOffset(group: BatchOffsetGroup, selected: string[], amount: BatchMoney) {
  const keys = new Set(selected)
  const chosen = group.lines.filter(line => keys.has(line.key))
  const { limit } = batchTotals(chosen)
  let error = group.issue
  if (!error) {
    if (chosen.length !== selected.length) error = '勾选的款项有误，请重新选择。'
    else if (!hasAmount(limit)) error = '请勾选同一币种下可互抵的两方款项。'
    else if (currencies.some(unit => !validAmount(amount[unit]) || amount[unit] > limit[unit])) {
      error = '金额须在可抵消范围内，最多保留两位小数。'
    } else if (!hasAmount(amount)) error = '请填写本次抵消金额。'
  }
  const budget = error ? zero() : { cny: cents(amount.cny), usd: cents(amount.usd) }
  const left = { credit: { ...budget }, debt: { ...budget } }
  const lines = group.lines.map(line => {
    const applied = zero()
    const remaining = { ...line.balance }
    if (keys.has(line.key)) {
      for (const unit of currencies) {
        const balance = cents(line.balance[unit])
        const use = Math.min(balance, left[line.side][unit])
        left[line.side][unit] -= use
        applied[unit] = use / 100
        remaining[unit] = (balance - use) / 100
      }
    }
    return { ...line, applied, remaining }
  })
  return { lines, limit, error }
}

export function formatBatchNet(net: BatchMoney) {
  if (net.cny * net.usd > 0) {
    const balance = { cny: Math.abs(net.cny), usd: Math.abs(net.usd) }
    return `${net.cny > 0 ? '富余' : '待收'} ${formatBatchMoney(balance)}`
  }
  const format = (value: number, symbol: string) =>
    value ? `${value > 0 ? '富余' : '待收'} ${symbol}${Math.abs(value).toFixed(2)}` : ''
  return [format(net.cny, '¥'), format(net.usd, '$')].filter(Boolean).join(' / ') || '净额为零'
}

export function formatBatchMoney(amount: BatchMoney) {
  return [amount.cny ? `¥${amount.cny.toFixed(2)}` : '', amount.usd ? `$${amount.usd.toFixed(2)}` : '']
    .filter(Boolean).join(' / ') || '—'
}
