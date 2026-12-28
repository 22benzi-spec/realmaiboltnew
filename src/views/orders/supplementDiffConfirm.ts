/** 组账单二次确认：基础未完成/富余 + 尾款有欠/有余；按完成/截单时间推荐勾选。（lyx 2026-11-24 改） */

export type SettlementConfirmMode = 'supplement' | 'refund' | 'offset'

export type SettlementConfirmTask = {
  id: string
  taskNo: string
  asin: string
  finishedAt: string
  paymentStatus: number
  /** 绝对值 */
  amountCny: number
  amountUsd: number
  selected: boolean
  /** 本次冲减绝对值；未设且已选=整笔；部分冲时小于 amount */
  applyCny?: number
  applyUsd?: number
}

export type SettlementConfirmGroup = {
  key: string
  batchNumber: string
  customerName: string
  /** 组内最早完成/截单时间，用于基础款排序 */
  earliestFinishedAt: string
  basicStatus: number
  /** 待收/富余绝对值 */
  basicCny: number
  basicUsd: number
  basicSelected: boolean
  /** 基础款本次冲减绝对值；未设且已选=整笔 */
  basicApplyCny?: number
  basicApplyUsd?: number
  tasks: SettlementConfirmTask[]
}

export type SettlementConfirmState = {
  groups: SettlementConfirmGroup[]
  activeGroupKey: string
  enteredCny: number
  enteredUsd: number
  mode: SettlementConfirmMode
}

function asNumber(value: unknown) {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

function asText(value: unknown) {
  return String(value ?? '').trim()
}

/** 完成/截单时间：优先 finished_at，否则已完成/截单用 created_at */
export function resolveTaskFinishedAt(order: {
  finished_at?: unknown
  created_at?: unknown
  status?: unknown
  status_label?: unknown
}) {
  const finished = asText(order.finished_at)
  if (finished) return finished
  const status = Number(order.status)
  const label = asText(order.status_label)
  if (status === 3 || status === 5 || label === '已完成' || label === '已截单') {
    return asText(order.created_at) || '1970-01-01 00:00:00'
  }
  return asText(order.created_at) || '1970-01-01 00:00:00'
}

function compareTimeAsc(a: string, b: string) {
  return a.localeCompare(b)
}

/** 符号：需补/欠款为负，富余/余款为正（与确认页展示一致） */
export function signedBasicAmounts(basicStatus: number, cny: number, usd: number) {
  if (basicStatus === 2) return { cny: -Math.abs(cny), usd: -Math.abs(usd) }
  if (basicStatus === 3) return { cny: Math.abs(cny), usd: Math.abs(usd) }
  return { cny: 0, usd: 0 }
}

export function signedTailAmounts(paymentStatus: number, cny: number, usd: number) {
  if (paymentStatus === 2) return { cny: -Math.abs(cny), usd: -Math.abs(usd) }
  if (paymentStatus === 3) return { cny: Math.abs(cny), usd: Math.abs(usd) }
  return { cny: 0, usd: 0 }
}

export function canSelectBasic(basicStatus: number) {
  return basicStatus === 2 || basicStatus === 3
}

export function isTailDiffStatus(paymentStatus: unknown) {
  const status = Number(paymentStatus)
  return status === 2 || status === 3
}

function groupKeyOf(order: any) {
  return String(order?.task_basic_id ?? order?.task_basic?.id ?? order?.task_basic?.task_basics_no ?? order?.id)
}

function batchNumberOf(order: any) {
  return String(order?.task_basic?.task_basics_no || order?.task_basics_no || '-')
}

function clampApply(apply: number | undefined, fullAbs: number, selected: boolean) {
  if (!selected) return 0
  if (apply == null || !Number.isFinite(apply)) return Math.max(0, fullAbs)
  return Math.max(0, Math.min(fullAbs, apply))
}

function signedFromApply(fullSigned: number, applyAbs: number) {
  if (Math.abs(fullSigned) < 1e-9 || applyAbs <= 1e-9) return 0
  return fullSigned < 0 ? -applyAbs : applyAbs
}

/** 已选基础款的本次冲减（带符号） */
export function appliedBasicSigned(group: SettlementConfirmGroup) {
  if (!group.basicSelected || !canSelectBasic(group.basicStatus)) return { cny: 0, usd: 0 }
  const full = signedBasicAmounts(group.basicStatus, group.basicCny, group.basicUsd)
  const applyCny = clampApply(group.basicApplyCny, group.basicCny, true)
  const applyUsd = clampApply(group.basicApplyUsd, group.basicUsd, true)
  return {
    cny: signedFromApply(full.cny, applyCny),
    usd: signedFromApply(full.usd, applyUsd),
  }
}

/** 已选尾款的本次冲减（带符号） */
export function appliedTailSigned(task: SettlementConfirmTask) {
  if (!task.selected) return { cny: 0, usd: 0 }
  const full = signedTailAmounts(task.paymentStatus, task.amountCny, task.amountUsd)
  const applyCny = clampApply(task.applyCny, task.amountCny, true)
  const applyUsd = clampApply(task.applyUsd, task.amountUsd, true)
  return {
    cny: signedFromApply(full.cny, applyCny),
    usd: signedFromApply(full.usd, applyUsd),
  }
}

export function basicRemainAbs(group: SettlementConfirmGroup) {
  if (!canSelectBasic(group.basicStatus)) return { cny: 0, usd: 0 }
  if (!group.basicSelected) return { cny: group.basicCny, usd: group.basicUsd }
  return {
    cny: Math.max(0, group.basicCny - clampApply(group.basicApplyCny, group.basicCny, true)),
    usd: Math.max(0, group.basicUsd - clampApply(group.basicApplyUsd, group.basicUsd, true)),
  }
}

export function tailRemainAbs(task: SettlementConfirmTask) {
  if (!task.selected) return { cny: task.amountCny, usd: task.amountUsd }
  return {
    cny: Math.max(0, task.amountCny - clampApply(task.applyCny, task.amountCny, true)),
    usd: Math.max(0, task.amountUsd - clampApply(task.applyUsd, task.amountUsd, true)),
  }
}

export function isBasicPartialApply(group: SettlementConfirmGroup) {
  if (!group.basicSelected || !canSelectBasic(group.basicStatus)) return false
  const remain = basicRemainAbs(group)
  return remain.cny > 0.009 || remain.usd > 0.009
}

export function isTailPartialApply(task: SettlementConfirmTask) {
  if (!task.selected) return false
  const remain = tailRemainAbs(task)
  return remain.cny > 0.009 || remain.usd > 0.009
}

export function groupHasSettlementApply(group: SettlementConfirmGroup) {
  if (group.basicSelected && canSelectBasic(group.basicStatus)) {
    const applied = appliedBasicSigned(group)
    if (Math.abs(applied.cny) > 0.009 || Math.abs(applied.usd) > 0.009) return true
  }
  return group.tasks.some((task) => {
    if (!task.selected) return false
    const applied = appliedTailSigned(task)
    return Math.abs(applied.cny) > 0.009 || Math.abs(applied.usd) > 0.009
  })
}

/** 调整后组差额：未选保留原值，已选按冲减后剩余（同号） */
export function groupAdjustedNet(group: SettlementConfirmGroup) {
  let cny = 0
  let usd = 0
  if (canSelectBasic(group.basicStatus)) {
    const full = signedBasicAmounts(group.basicStatus, group.basicCny, group.basicUsd)
    if (!group.basicSelected) {
      cny += full.cny
      usd += full.usd
    } else {
      const remain = basicRemainAbs(group)
      cny += signedFromApply(full.cny, remain.cny)
      usd += signedFromApply(full.usd, remain.usd)
    }
  }
  for (const task of group.tasks) {
    const full = signedTailAmounts(task.paymentStatus, task.amountCny, task.amountUsd)
    if (!task.selected) {
      cny += full.cny
      usd += full.usd
    } else {
      const remain = tailRemainAbs(task)
      cny += signedFromApply(full.cny, remain.cny)
      usd += signedFromApply(full.usd, remain.usd)
    }
  }
  return { cny, usd }
}

export function groupAdjustedCleared(group: SettlementConfirmGroup) {
  if (!groupHasSettlementApply(group)) return false
  const net = groupAdjustedNet(group)
  return Math.abs(net.cny) <= 0.009 && Math.abs(net.usd) <= 0.009
}

/** 从组账单本地行生成确认页分组；只收基础未完成/富余或尾款有欠/有余 */
export function buildSettlementConfirmGroups(orders: any[]): SettlementConfirmGroup[] {
  const map = new Map<string, SettlementConfirmGroup>()
  for (const order of orders) {
    const key = groupKeyOf(order)
    const finishedAt = resolveTaskFinishedAt(order)
    const basicStatus = Number(order._groupBillingStatus || order.bill?.[0]?.basic_bill_status || 1)
    let group = map.get(key)
    if (!group) {
      group = {
        key,
        batchNumber: batchNumberOf(order),
        customerName: String(order.task_basic?.customer_name || order.employee?.name || order.customer?.name || '-'),
        earliestFinishedAt: finishedAt,
        basicStatus,
        basicCny: Math.abs(asNumber(order._groupBasicEntryCny ?? order.task_basic?.basic_entry_amount_cny)),
        basicUsd: Math.abs(asNumber(order._groupBasicEntryUsd ?? order.task_basic?.basic_entry_amount_usd)),
        basicSelected: false,
        tasks: [],
      }
      map.set(key, group)
    }
    if (compareTimeAsc(finishedAt, group.earliestFinishedAt) < 0) group.earliestFinishedAt = finishedAt
    group.basicStatus = basicStatus
    group.basicCny = Math.abs(asNumber(order._groupBasicEntryCny ?? order.task_basic?.basic_entry_amount_cny))
    group.basicUsd = Math.abs(asNumber(order._groupBasicEntryUsd ?? order.task_basic?.basic_entry_amount_usd))

    const paymentStatus = Number(order._groupPaymentStatus || order.bill?.[0]?.payment_status || 1)
    if (!isTailDiffStatus(paymentStatus)) continue
    group.tasks.push({
      id: String(order.id),
      taskNo: String(order.task_no || order.id),
      asin: String(order.product?.asin || order.asin || '-'),
      finishedAt,
      paymentStatus,
      amountCny: Math.abs(asNumber(order._groupArrearsAmount ?? order.bill?.[0]?.arrears_amount)),
      amountUsd: Math.abs(asNumber(order._groupArrearsUsd ?? order.bill?.[0]?.arrears_usd_amount)),
      selected: false,
    })
  }

  return Array.from(map.values())
    .map((group) => ({
      ...group,
      tasks: group.tasks.slice().sort((a, b) => compareTimeAsc(a.finishedAt, b.finishedAt) || a.id.localeCompare(b.id)),
    }))
    .filter(group => canSelectBasic(group.basicStatus) || group.tasks.length > 0)
    .sort((a, b) => compareTimeAsc(a.earliestFinishedAt, b.earliestFinishedAt) || a.batchNumber.localeCompare(b.batchNumber))
}

function canAfford(
  nextCny: number,
  nextUsd: number,
  budgetCny: number,
  budgetUsd: number,
  constrainCny: boolean,
  constrainUsd: boolean,
) {
  const needCny = -Math.min(0, nextCny)
  const needUsd = -Math.min(0, nextUsd)
  if (constrainCny && needCny > budgetCny + 1e-9) return false
  if (constrainUsd && needUsd > budgetUsd + 1e-9) return false
  return true
}

type TryAddResult = {
  ok: boolean
  /** 冲减绝对值（与 delta 同币种分量） */
  applyCny: number
  applyUsd: number
  partial: boolean
}

/**
 * 自动勾选：先基础（按组最早时间），再尾款（按任务完成/截单时间早→晚）；
 * 余款/富余一并计入；预算不够整笔时仍勾选并部分冲减。
 * 只填人民币时不卡美元；只填美元时不卡人民币。
 */
export function applySettlementAutoSelect(
  groups: SettlementConfirmGroup[],
  enteredCny: number,
  enteredUsd: number,
  mode: SettlementConfirmMode = 'supplement',
) {
  const next: SettlementConfirmGroup[] = groups.map(group => ({
    ...group,
    basicSelected: false,
    basicApplyCny: undefined,
    basicApplyUsd: undefined,
    tasks: group.tasks.map(task => ({
      ...task,
      selected: false,
      applyCny: undefined,
      applyUsd: undefined,
    })),
  }))

  const budgetCny = Math.max(0, asNumber(enteredCny))
  const budgetUsd = Math.max(0, asNumber(enteredUsd))
  const constrainCny = budgetCny > 0 || budgetUsd <= 0
  const constrainUsd = budgetUsd > 0
  // 退款：预算覆盖「净可退」（正号一侧），把符号翻转后再用同一套「需补」判定
  const sign = mode === 'refund' ? -1 : 1
  let runCny = 0
  let runUsd = 0

  const tryAddFullOrPartial = (deltaCny: number, deltaUsd: number): TryAddResult => {
    const signedCny = deltaCny * sign
    const signedUsd = deltaUsd * sign
    const nextCny = runCny + signedCny
    const nextUsd = runUsd + signedUsd
    if (canAfford(nextCny, nextUsd, budgetCny, budgetUsd, constrainCny, constrainUsd)) {
      runCny = nextCny
      runUsd = nextUsd
      return {
        ok: true,
        applyCny: Math.abs(asNumber(deltaCny)),
        applyUsd: Math.abs(asNumber(deltaUsd)),
        partial: false,
      }
    }

    // 仅对「增加净需补」的方向做部分冲减；纯富余/余款装不下则跳过
    const needCny0 = -Math.min(0, runCny)
    const needUsd0 = -Math.min(0, runUsd)
    const roomCny = constrainCny ? Math.max(0, budgetCny - needCny0) : Number.POSITIVE_INFINITY
    const roomUsd = constrainUsd ? Math.max(0, budgetUsd - needUsd0) : Number.POSITIVE_INFINITY

    let applyCny = 0
    let applyUsd = 0
    if (signedCny < -1e-9 && roomCny > 1e-9) {
      applyCny = Math.min(-signedCny, roomCny)
    }
    if (signedUsd < -1e-9 && roomUsd > 1e-9) {
      applyUsd = Math.min(-signedUsd, roomUsd)
    }
    if (applyCny <= 1e-9 && applyUsd <= 1e-9) {
      return { ok: false, applyCny: 0, applyUsd: 0, partial: false }
    }

    if (applyCny > 1e-9) runCny += -applyCny
    if (applyUsd > 1e-9) runUsd += -applyUsd

    const fullCny = Math.abs(asNumber(deltaCny))
    const fullUsd = Math.abs(asNumber(deltaUsd))
    const partial = applyCny + 1e-9 < fullCny || applyUsd + 1e-9 < fullUsd
    return { ok: true, applyCny, applyUsd, partial }
  }

  const basicItems = next
    .filter(group => canSelectBasic(group.basicStatus))
    .sort((a, b) => compareTimeAsc(a.earliestFinishedAt, b.earliestFinishedAt) || a.key.localeCompare(b.key))

  for (const group of basicItems) {
    const signed = signedBasicAmounts(group.basicStatus, group.basicCny, group.basicUsd)
    const result = tryAddFullOrPartial(signed.cny, signed.usd)
    if (!result.ok) continue
    group.basicSelected = true
    group.basicApplyCny = result.applyCny
    group.basicApplyUsd = result.applyUsd
  }

  const tails = next
    .flatMap(group => group.tasks.map(task => ({ group, task })))
    .sort((a, b) =>
      compareTimeAsc(a.task.finishedAt, b.task.finishedAt)
      || a.task.id.localeCompare(b.task.id),
    )

  for (const { task } of tails) {
    const signed = signedTailAmounts(task.paymentStatus, task.amountCny, task.amountUsd)
    const result = tryAddFullOrPartial(signed.cny, signed.usd)
    if (!result.ok) continue
    task.selected = true
    task.applyCny = result.applyCny
    task.applyUsd = result.applyUsd
  }

  return next
}

export function selectedSettlementNet(groups: SettlementConfirmGroup[]) {
  let cny = 0
  let usd = 0
  let groupCount = 0
  let taskCount = 0
  let basicCount = 0
  for (const group of groups) {
    let touched = false
    if (group.basicSelected && canSelectBasic(group.basicStatus)) {
      const applied = appliedBasicSigned(group)
      cny += applied.cny
      usd += applied.usd
      basicCount += 1
      touched = true
    }
    for (const task of group.tasks) {
      if (!task.selected) continue
      const applied = appliedTailSigned(task)
      cny += applied.cny
      usd += applied.usd
      taskCount += 1
      touched = true
    }
    if (touched) groupCount += 1
  }
  return { cny, usd, groupCount, taskCount, basicCount }
}

export function formatSignedMoney(value: number, empty = '—') {
  if (!Number.isFinite(value) || Math.abs(value) < 0.0005) return empty
  const abs = Math.abs(value).toFixed(2)
  return value > 0 ? `+${abs}` : `-${abs}`
}

export function formatMoneyPair(cny: number, usd: number) {
  const parts: string[] = []
  if (Math.abs(cny) >= 0.0005) parts.push(`¥${formatSignedMoney(cny, '0.00')}`)
  if (Math.abs(usd) >= 0.0005) parts.push(`$${formatSignedMoney(usd, '0.00')}`)
  return parts.join(' / ') || '—'
}

export function groupTailSelectedCount(group: SettlementConfirmGroup) {
  return group.tasks.filter(task => task.selected).length
}

export function groupCheckState(group: SettlementConfirmGroup): 'checked' | 'unchecked' | 'indeterminate' {
  const basicSelectable = canSelectBasic(group.basicStatus)
  const basicOn = basicSelectable ? group.basicSelected : true
  const total = group.tasks.length
  const picked = groupTailSelectedCount(group)
  const hasPartial = (basicSelectable && isBasicPartialApply(group))
    || group.tasks.some(task => isTailPartialApply(task))

  if (total === 0) {
    if (!basicSelectable) return 'unchecked'
    if (!group.basicSelected) return 'unchecked'
    // 冲不完：不能勾满
    return hasPartial ? 'indeterminate' : 'checked'
  }

  if ((!basicSelectable || !group.basicSelected) && picked === 0) return 'unchecked'
  if (basicOn && picked === total) {
    return hasPartial ? 'indeterminate' : 'checked'
  }
  return 'indeterminate'
}

/** 组勾选：基础（若可）+ 组下全部尾款任务；手动勾选按整笔（清掉部分冲标记） */
export function setGroupChecked(group: SettlementConfirmGroup, checked: boolean) {
  if (canSelectBasic(group.basicStatus)) {
    group.basicSelected = checked
    group.basicApplyCny = undefined
    group.basicApplyUsd = undefined
  }
  group.tasks.forEach((task) => {
    task.selected = checked
    task.applyCny = undefined
    task.applyUsd = undefined
  })
}

/** 单条尾款勾选变化时清掉部分冲标记（改为整笔语义） */
export function setTaskSelected(task: SettlementConfirmTask, checked: boolean) {
  task.selected = checked
  task.applyCny = undefined
  task.applyUsd = undefined
}

export function setBasicSelected(group: SettlementConfirmGroup, checked: boolean) {
  group.basicSelected = checked
  group.basicApplyCny = undefined
  group.basicApplyUsd = undefined
}

export function settlementSummaryText(groups: SettlementConfirmGroup[], enteredCny: number, enteredUsd: number) {
  const net = selectedSettlementNet(groups)
  const needCny = -Math.min(0, net.cny)
  const needUsd = -Math.min(0, net.usd)
  const enteredParts: string[] = []
  if (enteredCny > 0) enteredParts.push(`¥${enteredCny.toFixed(2)}`)
  if (enteredUsd > 0) enteredParts.push(`$${enteredUsd.toFixed(2)}`)
  const needParts: string[] = []
  if (needCny > 0) needParts.push(`¥${needCny.toFixed(2)}`)
  if (needUsd > 0) needParts.push(`$${needUsd.toFixed(2)}`)
  return {
    enteredText: enteredParts.join(' / ') || '¥0.00',
    needText: needParts.join(' / ') || '¥0.00',
    net,
  }
}

/** 兼容旧调用：只含尾款行时的打开状态 */
export function buildSupplementDiffOpenState(orders: any[]) {
  const groups = buildSettlementConfirmGroups(orders)
  const recommended = applySettlementAutoSelect(groups, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 'supplement')
  const rows = recommended.flatMap(group => group.tasks.filter(task => task.selected).map(task => ({
    id: task.id,
    dateText: task.finishedAt.slice(0, 10) || '-',
    asin: task.asin,
    paymentStatus: task.paymentStatus,
    amountCny: task.amountCny,
    amountUsd: String(task.amountUsd || ''),
  })))
  return {
    rows,
    selectedIds: rows.map(row => row.id),
  }
}

export function selectAllDiffIds(ids: string[]) {
  return [...ids]
}

export function invertDiffIds(ids: string[], selected: string[]) {
  const picked = new Set(selected)
  return ids.filter(id => !picked.has(id))
}

export function checkedDiffSummaryText(
  rows: { id: string, amountCny: unknown, amountUsd: unknown }[],
  selected: string[],
) {
  const picked = new Set(selected)
  const checked = rows.filter(row => picked.has(row.id))
  return `已选${checked.length}任务`
}

export function billTaskIds(rows: { id: string }[], selected: string[]) {
  const picked = new Set(selected)
  const ids: number[] = []
  for (const row of rows) {
    if (!picked.has(row.id)) continue
    const id = Number(row.id)
    if (!Number.isInteger(id) || id <= 0 || ids.includes(id)) continue
    ids.push(id)
  }
  return ids
}

export function selectedTaskIdsFromGroups(groups: SettlementConfirmGroup[]) {
  const ids: number[] = []
  for (const group of groups) {
    for (const task of group.tasks) {
      if (!task.selected) continue
      const id = Number(task.id)
      if (!Number.isInteger(id) || id <= 0 || ids.includes(id)) continue
      ids.push(id)
    }
  }
  return ids
}

export function selectedBasicGroupKeys(groups: SettlementConfirmGroup[]) {
  return groups.filter(group => group.basicSelected && canSelectBasic(group.basicStatus)).map(group => group.key)
}
