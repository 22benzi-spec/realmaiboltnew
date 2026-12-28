<template>
  <section class="batch-panel">
    <div class="batch-heading">
      <a-select
        v-if="groups.length > 1" :value="draft.group.id" aria-label="选择抵消批次"
        :options="groups.map(group => ({ value: group.id, label: group.batchNumber }))"
        @change="changeGroup"
      />
      <strong v-else>{{ draft.group.batchNumber }}</strong>
      <span>整批 {{ draft.group.taskCount }} 个任务</span>
      <span class="net">本批净额 <strong>{{ draft.group.issue ? '待核对' : formatBatchNet(draft.group.net) }}</strong></span>
    </div>
    <a-alert v-if="blocked || draft.group.issue" type="warning" show-icon :message="blocked || draft.group.issue" />
    <a-alert v-else-if="!hasAmount(draft.group.limit)" type="info" show-icon message="本批暂无可互抵的同币种款项。" />
    <template v-else>
      <div class="amounts">
        <div v-for="unit in units" :key="unit.key" class="amount-field">
          <label :for="'offset-' + unit.key">本次抵消{{ unit.label }}</label>
          <span>可抵 {{ unit.symbol }}{{ plan.limit[unit.key].toFixed(2) }}</span>
          <a-input-number
            :id="'offset-' + unit.key" :value="draft.amount[unit.key]" :prefix="unit.symbol"
            :min="0" :precision="2" :controls="false" :disabled="!plan.limit[unit.key]"
            :status="draft.amount[unit.key] > plan.limit[unit.key] ? 'error' : undefined"
            @change="(value: number | null) => setAmount(unit.key, value)"
          />
        </div>
        <a-button type="link" size="small" @click="draft = selectBatchLines(draft, draft.selected, {})">全部抵消</a-button>
      </div>
      <div class="preview-heading">
        <strong>抵消后预览</strong>
        <span>仅处理勾选款项，先基础款，再按任务完成或截单时间依次抵消。</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>参与款项</th>
              <th>当前金额</th>
              <th>本次抵消</th>
              <th>抵消后剩余</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="line in plan.lines" :key="line.key" :class="{ excluded: !draft.selected.includes(line.key) }">
              <td>
                <a-checkbox :checked="draft.selected.includes(line.key)" @change="toggleLine(line.key)">
                  <span :class="line.side">{{ line.label }}</span>
                  <span v-if="line.taskNo" class="task-no">{{ line.taskNo }}</span>
                </a-checkbox>
              </td>
              <td>{{ formatBatchMoney(line.balance) }}</td>
              <td class="applied">{{ formatBatchMoney(line.applied) }}</td>
              <td>
                <strong v-if="hasAmount(line.remaining)">{{ formatBatchMoney(line.remaining) }}</strong>
                <a-tag v-else color="green">{{ line.key === 'basic' ? '已完成' : '已结清' }}</a-tag>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="plan.error" role="alert" class="debt">{{ plan.error }}</div>
      <div v-else class="summary">
        <span>本次抵消 <strong>{{ formatBatchMoney(draft.amount) }}</strong></span>
        <span>人民币、美元分别抵消，不产生实际收付款。</span>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  createBatchOffsetDraft, formatBatchMoney, formatBatchNet, hasAmount, planBatchOffset, selectBatchLines,
  type BatchMoney, type BatchOffsetDraft, type BatchOffsetGroup,
} from '../batchOffset'

const props = defineProps<{ groups: BatchOffsetGroup[]; blocked: string }>()
const draft = defineModel<BatchOffsetDraft>({ required: true })
const units = [
  { key: 'cny', label: '人民币', symbol: '¥' },
  { key: 'usd', label: '美元', symbol: '$' },
] as const
const plan = computed(() => planBatchOffset(draft.value.group, draft.value.selected, draft.value.amount))

function changeGroup(id: number) {
  const group = props.groups.find(item => item.id === id)
  if (group) draft.value = createBatchOffsetDraft(group)
}

function setAmount(unit: keyof BatchMoney, value: number | null) {
  draft.value.amount[unit] = value ?? 0
  draft.value.manual[unit] = value ?? 0
}

function toggleLine(key: string) {
  const { selected } = draft.value
  const next = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key]
  draft.value = selectBatchLines(draft.value, next)
}
</script>

<style scoped>
.batch-panel { display: grid; gap: 12px; min-width: 0; font-size: 13px; font-variant-numeric: tabular-nums; }
.batch-heading, .amounts, .summary, .preview-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; }
.batch-heading, .summary, .preview-heading { color: var(--eva-text-secondary, #6b7280); }
.batch-heading strong, .preview-heading strong { color: var(--eva-text, #1a1a2e); }
.batch-heading :deep(.ant-select) { min-width: 240px; }
.net { margin-left: auto; }
.net strong { margin-left: 6px; font-size: 15px; }
.amounts { background: var(--eva-bg-soft, #f8fafc); border-radius: 8px; padding: 12px 14px; align-items: flex-end; gap: 16px; }
.amount-field { flex: 1 1 190px; display: grid; grid-template-columns: auto 1fr; gap: 6px; align-items: center; }
.amount-field label { font-weight: 600; }
.amount-field span { text-align: right; color: var(--eva-text-secondary, #6b7280); font-size: 12px; }
.amount-field :deep(.ant-input-number-affix-wrapper) { grid-column: span 2; width: 100%; }
.amounts .ant-btn { margin-bottom: 4px; }
.preview-heading span { font-size: 12px; }
.table-scroll { overflow: auto; max-height: 32vh; border: 1px solid var(--eva-border, #e5e7eb); border-radius: 8px; }
table { width: 100%; min-width: 560px; border-collapse: collapse; }
th, td { text-align: right; padding: 10px; white-space: nowrap; }
th { position: sticky; top: 0; background: var(--eva-bg-soft, #f8fafc); z-index: 1; }
th:first-child, td:first-child { text-align: left; white-space: normal; }
td { border-top: 1px solid var(--eva-border-light, #f0f0f0); }
td .ant-tag { margin: 0; }
.task-no { display: block; font-size: 12px; color: var(--eva-text-secondary, #6b7280); overflow-wrap: anywhere; }
.credit, .applied, .summary strong { color: var(--eva-link, #2563eb); }
.debt { color: var(--ant-color-error, #dc2626); }
.excluded { opacity: .55; }
.summary { justify-content: space-between; }
.summary strong { font-size: 15px; }
</style>
