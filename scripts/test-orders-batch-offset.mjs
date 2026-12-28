// node scripts/test-orders-batch-offset.mjs
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

// Each test run owns a fresh in-memory prototype database, including on module reload.
let stored
let failWrite = false
function read(value) {
  const request = {}
  queueMicrotask(() => {
    request.result = structuredClone(value)
    request.onsuccess()
  })
  return request
}
globalThis.indexedDB = {
  open() {
    const request = { result: {
      close() {},
      transaction() {
        const transaction = {
          objectStore: () => ({
            get: () => read(stored),
            getAll: () => read([]),
            put(value) {
              queueMicrotask(() => {
                if (failWrite) {
                  transaction.error = new Error('test write failure')
                  transaction.onerror()
                  return
                }
                stored = structuredClone(value)
                transaction.oncomplete()
              })
            },
          }),
        }
        return transaction
      },
    } }
    queueMicrotask(() => request.onsuccess())
    return request
  },
}

const output = path.resolve('node_modules/.cache/orders-batch-offset-' + process.pid + '.mjs')
try {
  await build({ stdin: { contents: `
    export * from './src/views/orders/prototypeService.ts'
    export * from './src/views/orders/batchOffset.ts'
    export { buildBillCopyText } from './src/views/orders/components/billAmountText.ts'
  `, resolveDir: process.cwd() }, outfile: output,
    bundle: true, platform: 'node', format: 'esm', external: ['vue', 'dayjs'] })
  const url = pathToFileURL(output).href
  let service = await import(url)
  const detail = async id => (await service.getReceiveDetail(id)).data
  const bill = async (...ids) => (await service.postReceiveBatchBill(ids)).data
  const batch = async id => (await bill(id)).bill_overview.list[0].batchOffset
  const pair = (cny, usd) => ({ cny, usd })
  const save = (group, selected, cny, usd) => service.saveBatchOffset({
    group, selected, amount: pair(cny, usd), operator: '测试商务', remark: '客户确认本批抵消',
  })
  function checkBasics(row, status, cny, usd) {
    assert.equal(row.bill[0].basic_bill_status, status)
    assert.equal(Number(row.task_basic.basic_entry_amount_cny), cny)
    assert.equal(Number(row.task_basic.basic_entry_amount_usd), usd)
  }
  function checkTail(row, status, cny, usd) {
    assert.equal(row.bill[0].payment_status, status)
    assert.equal(Number(row.bill[0].arrears_amount), cny)
    assert.equal(Number(row.bill[0].arrears_usd_amount), usd)
  }

  // A. TASK-SETTLE-NONEED-001 in the user's example has a basic surplus.
  const original = await detail(9001)
  await service.saveReceiveBillStatus({
    task_id: original.id, actual_receivable_amount: original.actual_receivable_amount,
    basic_bill_status: 3, basic_entry_amount_cny: 620, basic_entry_amount_usd: 85,
    payment_status: 2, arrears_amount: '60.00', arrears_usd_amount: '8',
    remark: '', marked_business: original.bill[0].marked_business,
  })
  const a = await batch(9001)
  const selected = ['basic', '9001']
  assert.deepEqual(a.net, pair(560, 77))
  assert.equal(service.formatBatchNet(a.net), '富余 ¥560.00 / $77.00')
  let draft = service.createBatchOffsetDraft(a)
  draft.manual = pair(10.25, 0)
  draft = service.selectBatchLines(draft, ['basic'])
  assert.deepEqual(draft.amount, pair(0, 0))
  draft = service.selectBatchLines(draft, selected)
  assert.deepEqual(draft.amount, pair(10.25, 0), 'reselecting must not discard a partial or zero amount')
  assert.deepEqual(service.selectBatchLines(draft, selected, {}).amount, pair(60, 8))
  const before = structuredClone(stored)
  await assert.rejects(save(a, selected, 60.01, 8))
  await assert.rejects(save(a, selected, 60, 9))
  await assert.rejects(save(a, selected, -1, 0))
  await assert.rejects(save(a, selected, 0.001, 0))
  await assert.rejects(save(a, ['basic', '9001', '9001'], 10, 0))
  await assert.rejects(save(a, selected, 0, 0))
  await assert.rejects(save(a, ['basic', '9001', '1'], 10, 0))
  await assert.rejects(save(a, ['basic'], 10, 0))
  failWrite = true
  await assert.rejects(save(a, selected, 10.25, 0), /test write failure/)
  failWrite = false
  assert.deepEqual(stored, before, 'invalid or failed saves must leave both sides and history intact')

  await save(a, selected, 10.25, 0)
  await assert.rejects(save(a, selected, 10.25, 0), 'stale preview still fits but must not post twice')
  const partial = await detail(9001)
  checkBasics(partial, 3, 609.75, 85)
  checkTail(partial, 2, 49.75, 8)
  await save(await batch(9001), selected, 49.75, 0)
  const usdDebt = await detail(9001)
  checkTail(usdDebt, 2, 0, 8)
  assert.match(service.buildBillCopyText([usdDebt.bill[0]], true), /需补 8美元\n账单合计：需补 8美元/)
  assert.match(service.buildBillCopyText([usdDebt.bill[0],
    { payment_status: 3, arrears_amount: '10.00', arrears_usd_amount: '3' },
  ], true), /账单合计：需退 10.00 元 \/ 需补 5美元/)
  await save(await batch(9001), selected, 0, 8)
  service = await import(url + '?reload')
  const settled = await detail(9001)
  checkBasics(settled, 3, 560, 77)
  checkTail(settled, 4, 0, 0)
  assert.deepEqual((await batch(9001)).net, a.net)
  assert.equal(settled.task_basic.actual_cny_amount, original.task_basic.actual_cny_amount)
  assert.equal(settled.task_basic.actual_usd_amount, original.task_basic.actual_usd_amount)
  assert.equal(settled.bill_details.income_flow_amount, original.bill_details.income_flow_amount)
  assert.equal(settled.bill_details.refund_amount, original.bill_details.refund_amount)
  assert.equal(settled.bill_details.settled_amount, original.bill_details.settled_amount)
  const pending = await service.getReceiveList({ keyword: original.task_no, settlement_status: 2 })
  assert.equal(pending.data.total, 1, 'cleared tail must not mark an outstanding basic balance as settled')
  const flows = (await bill(9001)).flow_links
  assert.equal(flows.length, 3)
  assert.ok(flows.every(flow => flow.transaction_type_label === '本批抵消'))
  assert.equal(flows[0].batchOffset.operator, '测试商务')
  assert.equal(flows[0].batchOffset.changes.length, 2)
  assert.deepEqual(flows.map(flow => [Number(flow.cny_amount), Number(flow.usd_amount)])
    .sort(([a], [b]) => a - b), [[0, 8], [10.25, 0], [49.75, 0]])

  // B. Opening just one task must still count the group's shared basic debt only once.
  const b = await batch(1)
  assert.deepEqual(b.net, pair(-660, -94))
  await save(b, ['basic', '2'], 30.25, 2)
  for (const id of [1, 2, 3]) checkBasics(await detail(id), 2, 569.75, 83)
  checkTail(await detail(1), 2, 120, 18)
  checkTail(await detail(2), 3, 29.75, 7)
  assert.equal((await bill(1, 2, 3)).flow_links.length, 1)

  // C. Use only the two tails. The unselected shared debt must not take priority.
  const c = await batch(2)
  assert.deepEqual(c.net, b.net)
  await save(c, ['1', '2'], 29.75, 7)
  for (const id of [1, 2, 3]) checkBasics(await detail(id), 2, 569.75, 83)
  checkTail(await detail(1), 2, 90.25, 11)
  checkTail(await detail(2), 4, 0, 0)
  checkTail(await detail(3), 1, 0, 0)
  assert.deepEqual((await batch(3)).net, b.net)
  assert.equal((await bill(1, 2, 3)).flow_links.length, 2)

  // One currency remains on each side. No cross-currency conversion is permitted.
  const makeCase = (cny, usd, debt, debtUsd) => service.saveReceiveBillStatus({
    task_id: 9002, actual_receivable_amount: '800', basic_bill_status: 3,
    basic_entry_amount_cny: cny, basic_entry_amount_usd: usd, payment_status: 2,
    arrears_amount: String(debt), arrears_usd_amount: String(debtUsd), remark: '', marked_business: '',
  })
  await makeCase(20.15, 11.5, 30, 9)
  const mixed = await batch(9002)
  assert.deepEqual(mixed.limit, pair(20.15, 9))
  assert.equal(service.formatBatchNet(mixed.net), '待收 ¥9.85 / 富余 $2.50')
  await save(mixed, ['basic', '9002'], 20.15, 9)
  checkBasics(await detail(9002), 3, 0, 2.5)
  checkTail(await detail(9002), 2, 9.85, 0)
  const crossed = await batch(9002)
  assert.deepEqual(crossed.limit, pair(0, 0))
  await assert.rejects(save(crossed, ['basic', '9002'], 1, 0))
  await makeCase(20, 5, 20, 5)
  const exact = await batch(9002)
  assert.deepEqual(exact.net, pair(0, 0))
  await save(exact, ['basic', '9002'], 20, 5)
  checkBasics(await detail(9002), 1, 0, 0)
  checkTail(await detail(9002), 4, 0, 0)
  assert.deepEqual((await batch(9002)).lines, [])
  console.log('PASS: same-batch offsets A/B/C, currency isolation, net, history, persistence and rejected saves')
} finally {
  await rm(output, { force: true })
}
