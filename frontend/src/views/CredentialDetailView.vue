<template>
  <section class="page detail-page" data-testid="credential-detail-page">
    <RouterLink to="/credential" class="back-link" data-testid="back-to-exchange">← 返回凭据交换工作台</RouterLink>

    <div v-if="notice" class="notice-banner" :class="notice.ok ? 'notice-ok' : 'notice-err'" data-testid="detail-notice" :data-ok="String(notice.ok)">
      <span class="notice-dot"></span>
      <span>{{ notice.text }}</span>
    </div>

    <div v-if="!trace" class="panel missing-panel" data-testid="detail-missing">
      <h2>找不到这张工具票</h2>
      <p class="page-desc">
        交接详情页按工具票号打开。若这是另一台手机，请先在柜侧导入对方发来的归还文件
        （文件会携带工具票快照），或在工作台载入 T7 演练场景。
      </p>
      <RouterLink class="btn primary" to="/credential">去凭据交换工作台</RouterLink>
    </div>

    <template v-else>
      <header class="detail-head">
        <div>
          <h2 data-testid="detail-ticket-id">{{ trace.ticket.ticketId }}</h2>
          <p class="page-desc">
            {{ trace.ticket.toolCode }} · {{ trace.ticket.toolName || '工具' }} ·
            第 {{ trace.ticket.round }} 轮借用 ·
            借用人 <b>{{ trace.ticket.borrower }}</b> · 库管 <b>{{ trace.ticket.keeper }}</b>
            <span v-if="trace.ticket.shift"> · {{ trace.ticket.shift }}</span>
          </p>
        </div>
        <div class="head-badges">
          <span class="status-pill" :class="reminderClass(trace.evaluation.reminderStatus)" data-testid="detail-reminder-status">
            催还：{{ trace.evaluation.reminderStatus }}
          </span>
          <span class="cred-state-big" :data-state="trace.evaluation.state" data-testid="detail-cred-state">
            {{ trace.evaluation.statusLabel }}
          </span>
        </div>
      </header>

      <!-- 另一半凭证兑现情况：两部手机重开此页都能查清 -->
      <section class="panel halves-panel" data-testid="halves-panel">
        <div class="panel-head">
          <h3>两份半签的兑现情况</h3>
          <span class="panel-tag">必须同一工具 + 同一次借出，且均为有效签字</span>
        </div>
        <div class="slots-grid">
          <article
            v-for="role in roles"
            :key="role"
            class="slot-card"
            :class="`slot-${role}-${trace.evaluation.slots[role].state}`"
            :data-testid="`slot-${role}`"
            :data-state="trace.evaluation.slots[role].state"
          >
            <header class="slot-head">
              <span class="role-badge" :class="role">{{ roleLabel(role) }}半签</span>
              <span class="slot-state" :class="slotStateClass(trace.evaluation.slots[role].state)">
                {{ slotStateText(trace.evaluation.slots[role].state) }}
              </span>
            </header>
            <template v-if="trace.evaluation.slots[role].half">
              <dl class="slot-meta">
                <dt>签字人</dt><dd>{{ trace.evaluation.slots[role].half!.signer }}</dd>
                <dt>签字时间</dt><dd>{{ fmtDateTime(trace.evaluation.slots[role].half!.signedAt) }}</dd>
                <dt>半签编号</dt><dd class="mono" data-testid="slot-half-id">{{ trace.evaluation.slots[role].half!.halfId }}</dd>
                <dt>签字值</dt><dd class="mono signature">{{ trace.evaluation.slots[role].half!.signature }}</dd>
                <dt>内容指纹</dt><dd class="mono">{{ trace.evaluation.slots[role].half!.hash }}</dd>
                <dt v-if="trace.evaluation.slots[role].half!.revokeReason">撤销原因</dt>
                <dd v-if="trace.evaluation.slots[role].half!.revokeReason" class="err-text">
                  {{ trace.evaluation.slots[role].half!.revokeReason }}（{{ fmtDateTime(trace.evaluation.slots[role].half!.revokedAt) }}）
                </dd>
              </dl>
              <div class="slot-actions">
                <button class="btn small" type="button" :data-testid="`export-${role}-file`" @click="exportRole(role)">
                  导出{{ roleLabel(role) }}归还文件
                </button>
                <button
                  v-if="trace.evaluation.slots[role].half!.status === 'valid'"
                  class="btn small danger"
                  type="button"
                  :data-testid="`revoke-${trace.evaluation.slots[role].half!.halfId}`"
                  @click="revokeCurrent(role)"
                >
                  撤销这份签字
                </button>
              </div>
            </template>
            <div v-else class="slot-empty">
              <p>本设备尚未收到{{ roleLabel(role) }}的有效半签。</p>
              <button class="btn primary small" type="button" :data-testid="`sign-export-${role}`" @click="signAndExport(ticketId, role)">
                本机{{ roleLabel(role) }}签字并导出文件
              </button>
            </div>
          </article>
        </div>
        <p v-if="trace.evaluation.blockers.length" class="blocker-box" data-testid="detail-blockers">
          <strong>合成阻断：</strong>{{ trace.evaluation.blockers.join('；') }}
        </p>
      </section>

      <!-- 核销回执 -->
      <section v-if="trace.redemption" class="panel redemption-panel" data-testid="redemption-card">
        <div class="panel-head">
          <h3>归还凭据核销回执（首次）</h3>
          <span class="panel-tag pill-ok">已核销 · 库存已登记</span>
        </div>
        <dl class="redemption-meta">
          <div><dt>核销回执号</dt><dd class="mono">{{ trace.redemption.redemptionId }}</dd></div>
          <div><dt>核销时间</dt><dd>{{ fmtDateTime(trace.redemption.redeemedAt) }}</dd></div>
          <div><dt>绑定库管半签</dt><dd class="mono">{{ trace.redemption.keeperHalfId }}</dd></div>
          <div><dt>绑定借用人半签</dt><dd class="mono">{{ trace.redemption.borrowerHalfId }}</dd></div>
          <div><dt>库存变动</dt><dd>{{ trace.redemption.stockBefore }} → {{ trace.redemption.stockAfter }}（+{{ trace.redemption.quantity }}）</dd></div>
        </dl>
      </section>

      <div class="grid-two">
        <!-- 本页接收交换 -->
        <section class="panel" data-testid="detail-import-panel">
          <div class="panel-head"><h3>在柜侧导入对方半签文件</h3></div>
          <div class="import-actions">
            <label class="btn primary file-label">
              选择归还文件
              <input class="file-input" type="file" multiple accept=".json,application/json" data-testid="detail-file-input" @change="onFilesPicked" />
            </label>
          </div>
          <div class="paste-box">
            <textarea v-model="pasteText" rows="4" placeholder="粘贴对方手机导出的归还文件 JSON" data-testid="detail-paste"></textarea>
            <button class="btn" type="button" data-testid="detail-import-paste" :disabled="!pasteText.trim()" @click="importPaste">粘贴导入</button>
          </div>
          <div v-if="localReceipts.length" class="receipt-list" data-testid="detail-receipt-list">
            <h4>本次接收回执</h4>
            <article v-for="r in localReceipts" :key="`${r.halfId}-${r.at}`" class="receipt-item" :data-testid="`detail-receipt-${r.halfId}`">
              <div class="receipt-head">
                <span class="role-badge" :class="r.role === 'unknown' ? 'borrower' : r.role">{{ roleLabel(r.role) }}</span>
                <strong>{{ r.signer }}</strong>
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

        <!-- 下一班发放核验 -->
        <section class="panel" data-testid="detail-gate-panel">
          <div class="panel-head"><h3>发给下一班前的原次核验</h3></div>
          <div class="gate-banner" :class="gate.allowed ? 'gate-ok' : 'gate-block'" data-testid="detail-gate" :data-allowed="String(gate.allowed)">
            <span>{{ gate.reason }}</span>
          </div>
          <div class="issue-row">
            <input v-model="nextBorrower" data-testid="detail-issue-borrower" placeholder="下一班借用人，如：李苗苗" />
            <input v-model="nextShift" data-testid="detail-issue-shift" placeholder="班次" />
          </div>
          <label class="force-line"><input type="checkbox" v-model="force" data-testid="detail-issue-force" /> 原次未核清也强制发放（留痕）</label>
          <button class="btn primary" type="button" data-testid="detail-issue-next" @click="issue">
            核验并发放 {{ trace.ticket.toolCode }}
          </button>
          <p v-if="issueMessage" class="issue-msg" :class="issueOk ? 'ok-text' : 'err-text'" data-testid="detail-issue-message">{{ issueMessage }}</p>
        </section>
      </div>

      <!-- 追溯：双方各自的有效签字 + 全部历史半签 -->
      <section class="panel" data-testid="trace-panel">
        <div class="panel-head">
          <h3>借单追溯：双方各自的有效签字</h3>
          <span class="panel-tag">含已撤销旧签与补传新签的完整轨迹</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>半签编号</th><th>方</th><th>签字人</th><th>签字时间</th><th>版本</th><th>状态</th><th>签字值</th></tr>
            </thead>
            <tbody>
              <tr v-for="h in trace.halves" :key="h.halfId" :data-testid="`sig-${h.halfId}`" :data-status="h.status">
                <td class="mono">{{ h.halfId }}</td>
                <td><span class="role-badge" :class="h.role">{{ roleLabel(h.role) }}</span></td>
                <td>{{ h.signer }}</td>
                <td>{{ fmtDateTime(h.signedAt) }}</td>
                <td>v{{ h.version }}<span v-if="h.replacesHalfId" class="sub-line">替代 {{ h.replacesHalfId }}</span></td>
                <td>
                  <span class="status-pill" :class="h.status === 'valid' ? 'pill-ok' : 'pill-revoked'">
                    {{ h.status === 'valid' ? '有效' : '已撤销' }}
                  </span>
                </td>
                <td class="mono signature-cell">{{ h.signature }}</td>
              </tr>
              <tr v-if="!trace.halves.length">
                <td colspan="7" class="empty-state">该工具票尚未收到任何半签</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h4 class="timeline-title">交接 / 交换事件时间线</h4>
        <ul class="trace-events" data-testid="trace-events">
          <li v-for="e in trace.events" :key="e.id" :data-testid="`trace-event-${e.type}`">
            <time>{{ fmtDateTime(e.at) }}</time>
            <span class="event-type">{{ e.type }}</span>
            <span>{{ e.message }}</span>
          </li>
          <li v-if="!trace.events.length" class="empty-state">暂无事件</li>
        </ul>

        <div v-if="trace.loans.length" class="related-loans">
          <h4 class="timeline-title">关联借单</h4>
          <ul>
            <li v-for="loan in trace.loans" :key="loan.loanId" :data-testid="`related-loan-${loan.loanId}`">
              <RouterLink class="link mono" :to="`/credential/ticket/${loan.ticketId}`">{{ loan.loanId }}</RouterLink>
              · {{ loan.borrower }} · 第 {{ loan.round }} 轮 · {{ loan.status }}
              <span :class="loan.gatePassed ? 'ok-text' : 'err-text'">（发放核验：{{ loan.gatePassed ? '通过' : '未通过/强制' }}）</span>
            </li>
          </ul>
        </div>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useCredentialLedger } from '@/composables/useCredentialLedger'
import { getTicketTrace, preIssueCheck, type ImportReceipt, type IssueGate, type PartyRole, type SlotEvaluation } from '@/domain/credential'
import { T7_NEXT_SHIFT_BORROWER } from '@/domain/credential-scenario'

const route = useRoute()
const {
  ledger, notice, signAndExport, revokeHalf, importText, importFiles, issueNext,
} = useCredentialLedger()

const ticketId = computed(() => String(route.params.ticketId ?? ''))
const roles: PartyRole[] = ['keeper', 'borrower']
const pasteText = ref('')
const localReceipts = ref<ImportReceipt[]>([])
const nextBorrower = ref(T7_NEXT_SHIFT_BORROWER)
const nextShift = ref('夜班')
const force = ref(false)
const issueMessage = ref('')
const issueOk = ref(false)

const trace = computed(() => getTicketTrace(ledger.value, ticketId.value))

const gate = computed<IssueGate>(() => {
  const toolCode = trace.value?.ticket.toolCode ?? ''
  return preIssueCheck(ledger.value, toolCode, { anchorTicketId: ticketId.value })
})

watch(ticketId, () => {
  localReceipts.value = []
  issueMessage.value = ''
})

function roleLabel(role: PartyRole | ImportReceipt['role']): string {
  if (role === 'keeper') return '库管'
  if (role === 'borrower') return '借用人'
  return '未知方'
}

function reminderClass(status: string): string {
  if (status === '已交清') return 'pill-ok'
  if (status === '已收部分') return 'pill-amber'
  return 'pill-warn'
}

function slotStateText(state: SlotEvaluation['state']): string {
  if (state === 'valid') return '已兑现 · 有效'
  if (state === 'revoked') return '签字已撤销 · 无效'
  return '另一半尚未到达'
}

function slotStateClass(state: SlotEvaluation['state']): string {
  if (state === 'valid') return 'slot-state-ok'
  if (state === 'revoked') return 'slot-state-revoked'
  return 'slot-state-missing'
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

function exportRole(role: PartyRole) {
  signAndExport(ticketId.value, role)
}

function revokeCurrent(role: PartyRole) {
  const half = trace.value?.evaluation.slots[role].half
  if (!half) return
  const reason = window.prompt(`撤销 ${roleLabel(role)} 半签 ${half.halfId} 的原因（可留空）`, '签字信息有误，主动撤销') ?? ''
  revokeHalf(half.halfId, reason.trim() || undefined)
}

async function onFilesPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (!files.length) return
  const results = await importFiles(files)
  localReceipts.value = results.flatMap((r) => r.receipts)
  input.value = ''
}

function importPaste() {
  const result = importText(pasteText.value)
  if (result) localReceipts.value = result.receipts
  pasteText.value = ''
}

function issue() {
  if (!trace.value) return
  const result = issueNext({
    toolCode: trace.value.ticket.toolCode,
    borrower: nextBorrower.value.trim() || '下一班领用人员',
    shift: nextShift.value.trim(),
    force: force.value,
    anchorTicketId: ticketId.value,
  })
  issueOk.value = result.ok
  issueMessage.value = result.message
}
</script>

<style scoped>
.detail-page { padding-bottom: 48px; }
.back-link { display: inline-block; margin-bottom: 12px; font-size: 13px; }
.notice-banner { display: flex; align-items: flex-start; gap: 10px; padding: 12px 16px; border-radius: 10px; margin: 0 0 12px; font-size: 13px; line-height: 1.6; border: 1px solid; }
.notice-ok { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
.notice-err { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.notice-dot { width: 9px; height: 9px; border-radius: 50%; margin-top: 7px; flex-shrink: 0; background: currentColor; }
.missing-panel { text-align: center; padding: 48px 24px; }
.missing-panel h2 { margin-bottom: 8px; }
.detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin: 8px 0 4px; }
.head-badges { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.cred-state-big { font-size: 13px; font-weight: 700; padding: 6px 14px; border-radius: 999px; background: #e6ede7; color: #344e40; }
.cred-state-big[data-state='redeemed'] { background: #dcfce7; color: #166534; }
.cred-state-big[data-state='complete'] { background: #e0ecff; color: #1d4ed8; }
.cred-state-big[data-state='partial'] { background: #fef3c7; color: #92400e; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 18px; margin: 16px 0; }
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.panel-head h3 { margin: 0; font-size: 17px; }
.panel-tag { font-size: 12px; color: #344e40; background: #e6ede7; border-radius: 999px; padding: 3px 10px; white-space: nowrap; }
.slots-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
.slot-card { border: 1px solid var(--border); border-radius: 12px; padding: 16px; background: #fbfdfb; display: flex; flex-direction: column; gap: 10px; }
.slot-valid { border-color: #86d3a3; background: #f4fdf7; }
.slot-revoked { border-color: #f0a8a0; background: #fef7f6; }
.slot-missing { border-style: dashed; background: #fafbf9; }
.slot-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.slot-state { font-size: 12px; font-weight: 700; border-radius: 999px; padding: 3px 10px; }
.slot-state-ok { background: #dcfce7; color: #166534; }
.slot-state-revoked { background: #fee2e2; color: #991b1b; }
.slot-state-missing { background: #eef2ef; color: #50665e; }
.slot-meta { display: grid; grid-template-columns: 76px 1fr; gap: 6px 10px; margin: 0; font-size: 12.5px; }
.slot-meta dt { color: var(--muted); }
.slot-meta dd { margin: 0; word-break: break-all; }
.signature { font-size: 11px; }
.slot-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; }
.btn.danger { color: #b42318; border-color: #f0a8a0; background: #fff; }
.btn.small { min-height: 32px; padding: 4px 12px; font-size: 12px; }
.slot-empty { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; font-size: 13px; color: var(--muted); }
.blocker-box { margin: 14px 0 0; padding: 10px 14px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; color: #92400e; font-size: 13px; line-height: 1.7; }
.redemption-panel { border-top: 3px solid #22c55e; }
.redemption-meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 18px; margin: 0; }
.redemption-meta dt { font-size: 12px; color: var(--muted); }
.redemption-meta dd { margin: 2px 0 0; font-size: 13.5px; }
.grid-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 16px; align-items: start; }
.grid-two .panel { margin: 16px 0; }
.import-actions { display: flex; gap: 10px; align-items: center; }
.file-label { cursor: pointer; display: inline-flex; align-items: center; }
.file-input { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
.paste-box { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.paste-box textarea { width: 100%; border: 1px solid #9eafa4; border-radius: 8px; padding: 10px; font: inherit; font-size: 12.5px; resize: vertical; }
.receipt-list { margin-top: 12px; border-top: 1px dashed var(--border); padding-top: 10px; }
.receipt-list h4 { margin: 0 0 8px; font-size: 13px; }
.receipt-item { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; background: #fbfdfb; }
.receipt-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.receipt-msg { margin: 6px 0 0; font-size: 12px; line-height: 1.6; color: #3f4f47; }
.role-badge { border-radius: 999px; padding: 2px 9px; font-size: 11.5px; font-weight: 700; }
.role-badge.keeper { background: #e0ecff; color: #1d4ed8; }
.role-badge.borrower { background: #e7f6ec; color: #15803d; }
.receipt-flags { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; }
.flag { font-style: normal; font-size: 11px; border-radius: 4px; padding: 1px 6px; }
.flag-ok { background: #dcfce7; color: #166534; }
.flag-dup { background: #fef3c7; color: #92400e; }
.flag-revoked { background: #fee2e2; color: #991b1b; }
.flag-mismatch { background: #f3e8ff; color: #6b21a8; }
.status-pill { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.pill-ok { background: #dcfce7; color: #166534; }
.pill-amber { background: #fef3c7; color: #92400e; }
.pill-warn { background: #fee2e2; color: #991b1b; }
.pill-revoked { background: #fee2e2; color: #991b1b; }
.mono { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 11.5px; color: var(--muted); word-break: break-all; }
.gate-banner { padding: 12px 14px; border-radius: 9px; font-size: 13px; line-height: 1.7; border: 1px solid; margin-bottom: 12px; }
.gate-ok { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
.gate-block { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.issue-row { display: flex; gap: 8px; flex-wrap: wrap; }
.issue-row input { flex: 1; min-width: 140px; min-height: 40px; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; font: inherit; font-size: 13px; }
.force-line { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--muted); margin: 10px 0; }
.issue-msg { font-size: 12.5px; line-height: 1.6; margin: 10px 0 0; }
.ok-text { color: #15803d; }
.err-text { color: #b42318; }
.timeline-title { margin: 18px 0 8px; font-size: 14px; }
.trace-events { list-style: none; margin: 0; padding: 0; max-height: 300px; overflow-y: auto; font-size: 12.5px; }
.trace-events li { display: grid; grid-template-columns: 150px 150px 1fr; gap: 10px; padding: 6px 0; border-bottom: 1px solid #f0f2f5; align-items: baseline; }
.trace-events time { color: var(--muted); font-family: monospace; font-size: 11.5px; }
.event-type { font-family: monospace; font-size: 11px; background: #eef2ef; border-radius: 4px; padding: 1px 6px; width: fit-content; color: #344e40; }
.related-loans ul { margin: 0; padding-left: 18px; font-size: 13px; line-height: 2; }
.sub-line { display: block; font-size: 11px; color: var(--muted); }
@media (max-width: 980px) {
  .grid-two { grid-template-columns: 1fr; }
  .trace-events li { grid-template-columns: 1fr; gap: 2px; }
}
</style>
