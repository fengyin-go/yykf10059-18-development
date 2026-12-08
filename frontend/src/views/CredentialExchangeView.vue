<template>
  <section class="page credential-page" data-testid="credential-page">
    <header class="page-head">
      <div>
        <h2>凭据交换 · 工具柜归还核销</h2>
        <p class="page-desc">
          柜侧无网络也能办：库管导出「柜侧点验凭证」，借用人把签字打包带回离线导入；
          同一把工具、同一次借出的两份有效半签齐备后自动合成归还凭据、登记库存并结清催还。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" type="button" data-testid="new-ticket" @click="openCreate">
          开立工具票
        </button>
        <button class="btn" type="button" data-testid="export-ledger" @click="exportLedgerBackup">
          导出台账备份
        </button>
        <button class="btn danger" type="button" data-testid="reset-ledger" @click="confirmReset">
          重置凭据台账
        </button>
      </div>
    </header>

    <div v-if="notice" class="notice-banner" :class="notice.ok ? 'notice-ok' : 'notice-err'" data-testid="credential-notice" :data-ok="String(notice.ok)">
      <span class="notice-dot"></span>
      <span>{{ notice.text }}</span>
    </div>

    <div class="stat-row">
      <article class="stat-card" data-testid="stat-tickets">
        <span class="stat-label">工具票（同次借出）</span>
        <strong class="stat-value">{{ stats.tickets }}</strong>
      </article>
      <article class="stat-card" data-testid="stat-reminding">
        <span class="stat-label">催还中</span>
        <strong class="stat-value warn">{{ stats.reminding }}</strong>
      </article>
      <article class="stat-card" data-testid="stat-partial">
        <span class="stat-label">已收部分（仅一方半签）</span>
        <strong class="stat-value amber">{{ stats.partial }}</strong>
      </article>
      <article class="stat-card" data-testid="stat-settled">
        <span class="stat-label">已交清 / 已核销</span>
        <strong class="stat-value ok">{{ stats.settled }}</strong>
      </article>
      <article class="stat-card" data-testid="stat-inventory">
        <span class="stat-label">柜侧在库件数</span>
        <strong class="stat-value">{{ stats.stock }}</strong>
      </article>
    </div>

    <!-- T7 剧本演练：逐段复现题述交割与迟到撤销签字 -->
    <section class="panel scenario-panel" data-testid="t7-scenario">
      <div class="panel-head">
        <div>
          <h3>T7 柜侧交割演练（可按顺序点击）</h3>
          <p class="panel-sub">每一步都走真实的离线文件导出 / 导入 / 核验引擎；也可以直接用下方导入区放入真实归还文件。</p>
        </div>
        <button class="btn primary small" type="button" data-testid="demo-seed-top" @click="runStep('seed')">
          ① 载入 T7 场景
        </button>
      </div>
      <ol class="step-grid">
        <li v-for="(step, index) in T7_DEMO_STEPS" :key="step.key" class="step-card" :data-testid="`step-card-${step.key}`">
          <div class="step-title">
            <span class="step-no">{{ index + 1 }}</span>
            <strong>{{ step.title }}</strong>
          </div>
          <p class="step-detail">{{ step.detail }}</p>
          <button class="btn small" type="button" :data-testid="step.testid" @click="runStep(step.key)">
            执行此步
          </button>
          <span v-if="demoLog[step.key]" class="step-result" :class="demoLog[step.key]?.ok ? 'ok-text' : 'err-text'">
            {{ demoLog[step.key]?.ok ? '已完成' : '已阻断 / 见提示' }}
          </span>
        </li>
      </ol>
      <div class="gate-banner" :class="t7Gate.allowed ? 'gate-ok' : 'gate-block'" data-testid="demo-gate-banner" :data-allowed="String(t7Gate.allowed)">
        <strong>发放前核验 · T7 → 下一班 {{ T7_NEXT_SHIFT_BORROWER }}：</strong>
        <span>{{ t7Gate.reason }}</span>
      </div>
      <ul v-if="demoEntries.length" class="demo-log" data-testid="demo-log">
        <li v-for="(entry, i) in demoEntries" :key="i" :class="entry.ok ? 'ok-text' : 'err-text'">
          <b>{{ entry.title }}</b>：{{ entry.message }}
        </li>
      </ul>
    </section>

    <div class="grid-two">
      <!-- 离线文件接收 -->
      <section class="panel" data-testid="import-panel">
        <div class="panel-head">
          <h3>离线归还文件接收</h3>
          <span class="panel-tag">无网络 · 文件 / 剪贴板</span>
        </div>
        <p class="panel-sub">
          库管导出的「柜侧点验凭证」与借用人打包的「签字包」都在此导入；重复导入只认首次回执，
          接收中断后可续办。
        </p>
        <div class="import-actions">
          <label class="btn primary file-label" data-testid="file-picker-label">
            选择归还文件（可多选）
            <input
              ref="fileInputRef"
              class="file-input"
              type="file"
              multiple
              accept=".json,application/json"
              data-testid="credential-file-input"
              @change="onFilesPicked"
            />
          </label>
          <button class="btn" type="button" data-testid="resume-batch" :disabled="!interruptedBatch" @click="resume">
            继续未完成接收{{ interruptedBatch ? `（${interruptedBatch.processed}/${interruptedBatch.total}）` : '' }}
          </button>
        </div>
        <div v-if="importProgress.active" class="progress-line" data-testid="import-progress">
          <div class="progress-bar"><div class="progress-fill" :style="{ width: progressPercent + '%' }"></div></div>
          <span>{{ importProgress.done }}/{{ importProgress.total }} · 正在接收 {{ importProgress.currentName }}</span>
        </div>
        <div class="paste-box">
          <textarea
            v-model="pasteText"
            rows="4"
            placeholder="也可以把对方手机导出的归还文件 JSON 粘贴到这里，再点「粘贴导入」"
            data-testid="credential-paste"
          ></textarea>
          <button class="btn" type="button" data-testid="credential-import-paste" :disabled="!pasteText.trim()" @click="importPaste">
            粘贴导入
          </button>
        </div>
        <div v-if="receipts.length" class="receipt-list" data-testid="receipt-list">
          <h4>本次回执</h4>
          <article v-for="r in receipts" :key="`${r.halfId}-${r.at}`" class="receipt-item" :data-testid="`receipt-${r.halfId}`" :data-state="receiptState(r)">
            <div class="receipt-head">
              <span class="role-badge" :class="r.role">{{ roleLabel(r.role) }}</span>
              <strong>{{ r.signer }}</strong>
              <span class="mono">{{ r.halfId }}</span>
              <span class="receipt-flags">
                <em v-if="r.duplicate" class="flag flag-dup">重复·认首次</em>
                <em v-else-if="r.accepted" class="flag flag-ok">首次回执</em>
                <em v-if="r.revoked" class="flag flag-revoked">已撤销</em>
                <em v-if="!r.matched" class="flag flag-mismatch">非同轮</em>
              </span>
            </div>
            <p class="receipt-msg">{{ r.message }}</p>
          </article>
        </div>
      </section>

      <!-- 催还待办 -->
      <section class="panel" data-testid="reminder-panel">
        <div class="panel-head">
          <h3>催还待办（随交割结果更新）</h3>
          <span class="panel-tag">{{ reminders.length }} 项</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>工具票</th><th>工具</th><th>借用人</th><th>应还</th><th>催还状态</th><th>已收签字</th></tr>
            </thead>
            <tbody>
              <tr v-for="todo in reminders" :key="todo.todoId" :data-testid="`reminder-row-${todo.ticketId}`" :data-status="todo.status">
                <td>
                  <RouterLink class="link" :to="`/credential/ticket/${todo.ticketId}`" :data-testid="`open-reminder-${todo.ticketId}`">
                    {{ todo.ticketId }}
                  </RouterLink>
                </td>
                <td>{{ todo.toolCode }}</td>
                <td>{{ todo.borrower }}</td>
                <td>{{ fmtDate(todo.dueAt) }}</td>
                <td><span class="status-pill" :class="reminderClass(todo.status)" data-testid="reminder-status">{{ todo.status }}</span></td>
                <td>{{ todo.receivedRoles.map((r) => roleLabel(r)).join('、') || '—' }}</td>
              </tr>
              <tr v-if="!reminders.length">
                <td colspan="6" class="empty-state">暂无催还待办，先开立工具票或载入 T7 场景</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <!-- 下一班发放核验 -->
    <section class="panel" data-testid="issue-panel">
      <div class="panel-head">
        <div>
          <h3>下一班领用 · 发放前核验原次交回</h3>
          <p class="panel-sub">选择工具后立即核清其最近一轮借出的双方有效签字；未成立时阻断发放，也可由库管强制发放并留痕。</p>
        </div>
      </div>
      <form class="issue-form" @submit.prevent="runGateCheck">
        <label class="field">
          <span>工具编号</span>
          <select v-model="gateTool" data-testid="gate-tool">
            <option v-for="code in toolCodes" :key="code" :value="code">{{ code }} · {{ inventory[code]?.toolName ?? code }}</option>
          </select>
        </label>
        <label class="field">
          <span>下一班借用人</span>
          <input v-model="nextBorrower" data-testid="issue-borrower" placeholder="如：李苗苗" />
        </label>
        <label class="field">
          <span>班次</span>
          <input v-model="nextShift" data-testid="issue-shift" placeholder="如：夜班" />
        </label>
        <label class="field checkbox-field">
          <input type="checkbox" v-model="forceIssue" data-testid="issue-force" />
          <span>原次未核清也强制发放（留痕）</span>
        </label>
        <button class="btn" type="submit" data-testid="gate-check">核验原次交回</button>
        <button class="btn primary" type="button" data-testid="issue-next" @click="runIssue">发放给下一班</button>
      </form>
      <div v-if="gateResult" class="gate-banner" :class="gateResult.allowed ? 'gate-ok' : 'gate-block'" data-testid="issue-gate" :data-allowed="String(gateResult.allowed)">
        <strong>{{ gateResult.allowed ? '核验通过' : '核验未通过' }}：</strong>
        <span>{{ gateResult.reason }}</span>
      </div>
    </section>

    <!-- 工具票 / 借单 -->
    <section class="panel" data-testid="ticket-panel">
      <div class="panel-head">
        <h3>工具票 / 借单（同一工具同一次借出）</h3>
        <span class="panel-tag">{{ tickets.length }} 张</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>工具票号</th><th>工具</th><th>借用人</th><th>库管</th><th>借出时间</th><th>轮次</th>
              <th>凭据状态</th><th>催还</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ticket in tickets" :key="ticket.ticketId" :data-testid="`ticket-row-${ticket.ticketId}`" :data-stage="ticket.stage">
              <td class="mono">{{ ticket.ticketId }}</td>
              <td>{{ ticket.toolCode }}<span v-if="ticket.toolName" class="sub-line">{{ ticket.toolName }}</span></td>
              <td>{{ ticket.borrower }}</td>
              <td>{{ ticket.keeper }}</td>
              <td>{{ fmtDateTime(ticket.borrowedAt) }}</td>
              <td>第 {{ ticket.round }} 轮</td>
              <td>
                <span class="cred-state" :data-state="ticketEval(ticket.ticketId)?.state">
                  {{ ticketEval(ticket.ticketId)?.statusLabel ?? ticket.stage }}
                </span>
              </td>
              <td><span class="status-pill" :class="reminderClass(ticketEval(ticket.ticketId)?.reminderStatus ?? '催还中')">{{ ticketEval(ticket.ticketId)?.reminderStatus ?? '催还中' }}</span></td>
              <td class="row-actions">
                <RouterLink class="link" :to="`/credential/ticket/${ticket.ticketId}`" :data-testid="`open-ticket-${ticket.ticketId}`">
                  交接详情
                </RouterLink>
              </td>
            </tr>
            <tr v-if="!tickets.length">
              <td colspan="9" class="empty-state">还没有工具票，点击「开立工具票」或载入 T7 演练场景</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 柜侧库存 -->
    <section class="panel" data-testid="inventory-panel">
      <div class="panel-head">
        <h3>柜侧工具库存（核销入库只加一次）</h3>
        <span class="panel-tag">{{ inventoryList.length }} 种工具</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>工具编号</th><th>名称</th><th>柜格</th><th>在库 / 台账</th><th>调整</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in inventoryList" :key="item.toolCode" :data-testid="`inventory-row-${item.toolCode}`">
              <td class="mono">{{ item.toolCode }}</td>
              <td>{{ item.toolName }}</td>
              <td>{{ item.location ?? '—' }}</td>
              <td><strong>{{ item.stock }}</strong> / {{ item.total }}</td>
              <td class="row-actions">
                <button class="btn small" type="button" :data-testid="`stock-in-${item.toolCode}`" @click="adjust(item.toolCode, 1, '柜侧盘点入库')">+1 入库</button>
                <button class="btn small" type="button" :data-testid="`stock-out-${item.toolCode}`" @click="adjust(item.toolCode, -1, '柜侧出库登记')">−1 出库</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 审计事件 -->
    <details class="panel events-panel" data-testid="events-panel">
      <summary><h3>交换与核销审计轨迹（{{ ledger.events.length }}）</h3></summary>
      <ul class="event-list" data-testid="event-list">
        <li v-for="event in recentEvents" :key="event.id" :data-testid="`event-${event.type}`">
          <time>{{ fmtDateTime(event.at) }}</time>
          <span class="event-type">{{ event.type }}</span>
          <span>{{ event.message }}</span>
        </li>
        <li v-if="!recentEvents.length" class="empty-state">暂无事件</li>
      </ul>
    </details>

    <!-- 开立工具票弹窗 -->
    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal" @click.self="showCreate = false">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>开立工具票（登记同一次借出）</h3>
        <label class="create-field"><span>工具编号 *</span>
          <input v-model="createForm.toolCode" required data-testid="ticket-field-toolCode" placeholder="如 T7" />
        </label>
        <label class="create-field"><span>工具名称</span>
          <input v-model="createForm.toolName" data-testid="ticket-field-toolName" placeholder="如 扭矩扳手" />
        </label>
        <label class="create-field"><span>借用人 *</span>
          <input v-model="createForm.borrower" required data-testid="ticket-field-borrower" placeholder="原借用人姓名" />
        </label>
        <label class="create-field"><span>库管</span>
          <input v-model="createForm.keeper" data-testid="ticket-field-keeper" placeholder="如 王秀兰" />
        </label>
        <div class="form-row">
          <label class="create-field"><span>班次</span>
            <input v-model="createForm.shift" data-testid="ticket-field-shift" placeholder="白班" />
          </label>
          <label class="create-field"><span>应还时间</span>
            <input v-model="createForm.dueAt" type="datetime-local" data-testid="ticket-field-dueAt" />
          </label>
        </div>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-ticket">确认开立</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useCredentialLedger } from '@/composables/useCredentialLedger'
import { evaluateTicket, preIssueCheck, type ImportExchangeResult, type IssueGate, type ImportReceipt } from '@/domain/credential'
import { T7_DEMO_STEPS, T7_NEXT_SHIFT_BORROWER, T7_TICKET_ID, T7_TOOL_CODE, type T7DemoStep } from '@/domain/credential-scenario'

const {
  ledger, notice, importProgress,
  resetLedger, loadT7Scenario, createTicket, importText, importFiles,
  resumeLatestBatch, checkGate, issueNext, adjustStock, exportLedgerBackup, runDemoStep,
} = useCredentialLedger()

const fileInputRef = ref<HTMLInputElement | null>(null)
const pasteText = ref('')
const receipts = ref<ImportReceipt[]>([])
const demoLog = ref<Partial<Record<T7DemoStep, { ok: boolean; message: string }>>>({})
const gateTool = ref(T7_TOOL_CODE)
const nextBorrower = ref(T7_NEXT_SHIFT_BORROWER)
const nextShift = ref('夜班')
const forceIssue = ref(false)
const gateResult = ref<IssueGate | null>(null)
const showCreate = ref(false)
const createForm = ref({ toolCode: '', toolName: '', borrower: '', keeper: '', shift: '', dueAt: '' })

const tickets = computed(() => Object.values(ledger.value.tickets).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
const reminders = computed(() => Object.values(ledger.value.todos).sort((a, b) => String(a.dueAt ?? '').localeCompare(String(b.dueAt ?? ''))))
const inventoryList = computed(() => Object.values(ledger.value.inventory).sort((a, b) => a.toolCode.localeCompare(b.toolCode)))
const inventory = computed(() => ledger.value.inventory)
const toolCodes = computed(() => {
  const codes = new Set<string>([...Object.keys(ledger.value.inventory), ...Object.values(ledger.value.tickets).map((t) => t.toolCode)])
  return [...codes].sort()
})
const recentEvents = computed(() => [...ledger.value.events].slice(-30).reverse())
const interruptedBatch = computed(() => Object.values(ledger.value.batches)
  .filter((b) => b.status === 'processing' || b.status === 'interrupted' || b.status === 'failed')
  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0])
const progressPercent = computed(() => importProgress.value.total ? Math.round((importProgress.value.done / importProgress.value.total) * 100) : 0)
const demoEntries = computed(() => T7_DEMO_STEPS.map((s) => ({ title: s.title, ...(demoLog.value[s.key] ?? { ok: true, message: '' }) })).filter((e) => e.message))

const stats = computed(() => {
  const todos = Object.values(ledger.value.todos)
  return {
    tickets: Object.keys(ledger.value.tickets).length,
    reminding: todos.filter((t) => t.status === '催还中').length,
    partial: todos.filter((t) => t.status === '已收部分').length,
    settled: todos.filter((t) => t.status === '已交清').length,
    stock: Object.values(ledger.value.inventory).reduce((sum, i) => sum + i.stock, 0),
  }
})

const t7Gate = computed<IssueGate>(() => preIssueCheck(ledger.value, T7_TOOL_CODE, { anchorTicketId: T7_TICKET_ID }))

function ticketEval(ticketId: string) {
  return evaluateTicket(ledger.value, ticketId)
}

function roleLabel(role: ImportReceipt['role']): string {
  if (role === 'keeper') return '库管'
  if (role === 'borrower') return '借用人'
  return '未知方'
}

function reminderClass(status: string): string {
  if (status === '已交清') return 'pill-ok'
  if (status === '已收部分') return 'pill-amber'
  return 'pill-warn'
}

function receiptState(r: ImportReceipt): string {
  if (r.duplicate) return 'duplicate'
  if (!r.matched) return 'mismatch'
  if (r.revoked) return 'revoked'
  if (r.accepted) return 'accepted'
  return 'rejected'
}

function fmtDate(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function fmtDateTime(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${fmtDate(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function openCreate() {
  createForm.value = { toolCode: '', toolName: '', borrower: '', keeper: '', shift: '', dueAt: '' }
  showCreate.value = true
}

function submitCreate() {
  const dueAt = createForm.value.dueAt ? new Date(createForm.value.dueAt).toISOString() : undefined
  const result = createTicket({
    toolCode: createForm.value.toolCode.trim(),
    toolName: createForm.value.toolName.trim(),
    borrower: createForm.value.borrower.trim(),
    keeper: createForm.value.keeper.trim(),
    shift: createForm.value.shift.trim(),
    dueAt,
  })
  if (result.ok) showCreate.value = false
}

async function onFilesPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (!files.length) return
  const results: ImportExchangeResult[] = await importFiles(files)
  receipts.value = results.flatMap((r) => r.receipts)
  input.value = ''
}

function importPaste() {
  const result = importText(pasteText.value)
  if (result) receipts.value = result.receipts
  pasteText.value = ''
}

function resume() {
  resumeLatestBatch()
}

function runGateCheck() {
  gateResult.value = checkGate(gateTool.value)
}

function runIssue() {
  if (!nextBorrower.value.trim()) {
    gateResult.value = checkGate(gateTool.value)
    return
  }
  const result = issueNext({
    toolCode: gateTool.value,
    borrower: nextBorrower.value.trim(),
    shift: nextShift.value.trim(),
    force: forceIssue.value,
  })
  if (result.gate) gateResult.value = result.gate
  if (result.ok) forceIssue.value = false
}

function adjust(toolCode: string, delta: number, reason: string) {
  adjustStock(toolCode, delta, reason)
}

function runStep(step: T7DemoStep) {
  const result = runDemoStep(step)
  demoLog.value = { ...demoLog.value, [step]: result }
}

function confirmReset() {
  if (window.confirm('确定清空本机全部凭据台账吗？T7 演练数据也会被清除（可重新载入场景）。')) {
    resetLedger()
    receipts.value = []
    demoLog.value = {}
    gateResult.value = null
  }
}
</script>

<style scoped>
.credential-page { padding-bottom: 40px; }
.page-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.btn.danger { color: #b42318; border-color: #f0a8a0; background: #fff; }
.btn.small { min-height: 32px; padding: 4px 12px; font-size: 12px; }
.notice-banner { display: flex; align-items: flex-start; gap: 10px; padding: 12px 16px; border-radius: 10px; margin: 12px 0; font-size: 13px; line-height: 1.6; border: 1px solid; }
.notice-ok { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
.notice-err { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.notice-dot { width: 9px; height: 9px; border-radius: 50%; margin-top: 7px; flex-shrink: 0; background: currentColor; }
.stat-value.warn { color: #b45309; }
.stat-value.amber { color: #d97706; }
.stat-value.ok { color: #15803d; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 18px; margin: 16px 0; }
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.panel-head h3 { margin: 0; font-size: 17px; }
.panel-sub { margin: 4px 0 0; color: var(--muted); font-size: 12.5px; line-height: 1.6; }
.panel-tag { font-size: 12px; color: #344e40; background: #e6ede7; border-radius: 999px; padding: 3px 10px; white-space: nowrap; }
.scenario-panel { border-top: 3px solid #708c70; }
.step-grid { list-style: none; margin: 14px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
.step-card { border: 1px solid var(--border); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #fafcf9; }
.step-title { display: flex; align-items: center; gap: 8px; font-size: 13.5px; }
.step-no { width: 22px; height: 22px; border-radius: 50%; background: #173c32; color: #fff; display: inline-grid; place-items: center; font-size: 12px; flex-shrink: 0; }
.step-detail { margin: 0; font-size: 12px; color: var(--muted); line-height: 1.6; flex: 1; }
.step-result { font-size: 12px; font-weight: 600; }
.gate-banner { margin-top: 14px; padding: 12px 14px; border-radius: 9px; font-size: 13px; line-height: 1.7; border: 1px solid; }
.gate-ok { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
.gate-block { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.demo-log { margin: 12px 0 0; padding-left: 18px; font-size: 12.5px; line-height: 1.8; max-height: 180px; overflow-y: auto; }
.ok-text { color: #15803d; }
.err-text { color: #b42318; }
.grid-two { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 0 16px; align-items: start; }
.grid-two .panel { margin: 16px 0; }
.import-actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 12px 0; }
.file-label { cursor: pointer; display: inline-flex; align-items: center; }
.file-input { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
.progress-line { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--muted); margin: 8px 0; }
.progress-bar { flex: 1; height: 8px; background: #e6ede7; border-radius: 999px; overflow: hidden; }
.progress-fill { height: 100%; background: #175849; transition: width .2s; }
.paste-box { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.paste-box textarea { width: 100%; border: 1px solid #9eafa4; border-radius: 8px; padding: 10px; font: inherit; font-size: 12.5px; resize: vertical; }
.receipt-list { margin-top: 14px; border-top: 1px dashed var(--border); padding-top: 10px; }
.receipt-list h4 { margin: 0 0 8px; font-size: 13px; }
.receipt-item { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; background: #fbfdfb; }
.receipt-item[data-state='duplicate'] { border-color: #e5c07b; background: #fffbeb; }
.receipt-item[data-state='revoked'] { border-color: #f0a8a0; background: #fef6f5; }
.receipt-item[data-state='mismatch'] { border-color: #d8b4fe; background: #faf5ff; }
.receipt-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.mono { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11.5px; color: var(--muted); }
.role-badge { border-radius: 999px; padding: 2px 9px; font-size: 11.5px; font-weight: 700; }
.role-badge.keeper { background: #e0ecff; color: #1d4ed8; }
.role-badge.borrower { background: #e7f6ec; color: #15803d; }
.receipt-flags { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; }
.flag { font-style: normal; font-size: 11px; border-radius: 4px; padding: 1px 6px; }
.flag-ok { background: #dcfce7; color: #166534; }
.flag-dup { background: #fef3c7; color: #92400e; }
.flag-revoked { background: #fee2e2; color: #991b1b; }
.flag-mismatch { background: #f3e8ff; color: #6b21a8; }
.receipt-msg { margin: 6px 0 0; font-size: 12px; line-height: 1.6; color: #3f4f47; }
.status-pill { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.pill-ok { background: #dcfce7; color: #166534; }
.pill-amber { background: #fef3c7; color: #92400e; }
.pill-warn { background: #fee2e2; color: #991b1b; }
.cred-state { font-size: 12px; font-weight: 600; color: #344e40; }
.cred-state[data-state='redeemed'] { color: #15803d; }
.cred-state[data-state='complete'] { color: #1d4ed8; }
.cred-state[data-state='partial'] { color: #b45309; }
.sub-line { display: block; font-size: 11px; color: var(--muted); font-weight: 400; }
.issue-form { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field input, .field select { min-height: 40px; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; font: inherit; min-width: 150px; }
.checkbox-field { flex-direction: row; align-items: center; gap: 8px; padding-bottom: 10px; }
.checkbox-field input { min-height: auto; width: 16px; height: 16px; }
.events-panel summary { cursor: pointer; }
.events-panel summary h3 { display: inline; }
.event-list { list-style: none; margin: 12px 0 0; padding: 0; max-height: 260px; overflow-y: auto; font-size: 12.5px; }
.event-list li { display: grid; grid-template-columns: 150px 150px 1fr; gap: 10px; padding: 6px 0; border-bottom: 1px solid #f0f2f5; align-items: baseline; }
.event-list time { color: var(--muted); font-family: monospace; font-size: 11.5px; }
.event-type { font-family: monospace; font-size: 11px; background: #eef2ef; border-radius: 4px; padding: 1px 6px; width: fit-content; color: #344e40; }
.form-row { display: flex; gap: 12px; }
.form-row .create-field { flex: 1; }
.modal h3 { margin-top: 0; }
@media (max-width: 980px) {
  .grid-two { grid-template-columns: 1fr; }
  .event-list li { grid-template-columns: 1fr; gap: 2px; }
}
</style>
