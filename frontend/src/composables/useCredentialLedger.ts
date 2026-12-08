import { ref, shallowRef } from 'vue'
import {
  CredentialExchange,
  createLedger,
  importExchangeFile,
  parseCredentialFile,
  type CredentialLedger,
  type ImportExchangeResult,
  type IssueGate,
  type IssueNextShiftInput,
  type CreateTicketInput,
} from '@/domain/credential'
import {
  buildT7ScenarioFiles,
  createT7SeedLedger,
  T7_NEXT_SHIFT_BORROWER,
  T7_KEEPER,
  T7_TICKET_ID,
  T7_TOOL_CODE,
  type T7DemoStep,
} from '@/domain/credential-scenario'
import {
  clearCredentialLedger,
  emitCredentialLedgerChange,
  loadCredentialLedger,
  saveCredentialLedger,
  subscribeCredentialLedger,
} from '@/data/credential-store'

export interface Notice {
  text: string
  ok: boolean
  at: number
}

export interface ImportProgress {
  active: boolean
  done: number
  total: number
  currentName: string
  batchId: string
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** 读取文件文本：优先 Blob.text()，旧 WebView / 测试环境回退 FileReader */
function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text()
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('归还文件读取失败'))
    reader.readAsText(file)
  })
}

export function downloadTextFile(filename: string, content: string, mime = 'application/json;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

// 单例台账：列表页与交接详情页共享同一份响应式状态
const ledger = ref<CredentialLedger>(loadCredentialLedger())
const notice = ref<Notice | null>(null)
const importProgress = ref<ImportProgress>({ active: false, done: 0, total: 0, currentName: '', batchId: '' })
const lastGate = shallowRef<IssueGate | null>(null)
let noticeTimer: number | undefined

function notify(text: string, ok = true): void {
  notice.value = { text, ok, at: Date.now() }
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    notice.value = null
  }, 6000)
}

function persist(): void {
  saveCredentialLedger(ledger.value)
  emitCredentialLedgerChange(ledger.value)
}

/** 在引擎上执行变更并落盘；返回执行结果 */
function commit<T>(mutator: (state: CredentialLedger) => T): T {
  const result = mutator(ledger.value)
  persist()
  return result
}

function reloadFromStorage(): void {
  ledger.value = loadCredentialLedger()
}

// 跨标签页 / 跨手机同浏览器场景：存储事件触发重载
if (typeof window !== 'undefined') {
  subscribeCredentialLedger((next) => {
    ledger.value = next
  })
}

export function useCredentialLedger() {
  const engine = new CredentialExchange(ledger.value)

  function resetLedger(): void {
    clearCredentialLedger()
    ledger.value = createLedger()
    persist()
    lastGate.value = null
    notify('凭据台账已清空，可重新载入 T7 演练场景或开立工具票')
  }

  function loadT7Scenario(): void {
    ledger.value = createT7SeedLedger()
    persist()
    lastGate.value = null
    notify('已载入 T7 柜侧演练场景：T7 第 1 轮借出在途，催还待办跟踪中')
  }

  function createTicket(input: CreateTicketInput) {
    const result = commit((state) => new CredentialExchange(state).createTicket(input))
    notify(result.message, result.ok)
    return result
  }

  /** 签字并导出离线归还文件（库管点验凭证 / 借用人签字包） */
  function signAndExport(ticketId: string, role: 'keeper' | 'borrower', signer?: string): { filename: string; content: string } | null {
    const result = commit((state) => new CredentialExchange(state).exportHalfFile({ ticketId, role, signer }))
    if (!result.ok) {
      notify(result.message, false)
      return null
    }
    downloadTextFile(result.filename, result.content)
    notify(`${result.message}，文件已开始下载，可通过离线方式交给对方手机导入`)
    return { filename: result.filename, content: result.content }
  }

  /** 仅导出已有 / 新签的文件内容（不触发下载，供页面展示或复制） */
  function buildExport(ticketId: string, role: 'keeper' | 'borrower') {
    return commit((state) => new CredentialExchange(state).exportHalfFile({ ticketId, role }))
  }

  function revokeHalf(halfId: string, reason?: string): boolean {
    const result = commit((state) => new CredentialExchange(state).revokeHalf(halfId, reason))
    notify(result.message, result.ok)
    return result.ok
  }

  /** 导入粘贴的 JSON 文本 */
  function importText(text: string, fileName = '粘贴导入的归还文件.json'): ImportExchangeResult | null {
    try {
      parseCredentialFile(text) // 提前给出可读错误
    } catch (error) {
      notify(error instanceof Error ? error.message : '文件解析失败', false)
      return null
    }
    const result = commit((state) => importExchangeFile(state, text, { fileName }))
    lastGate.value = null
    notify(result.message, result.ok)
    return result
  }

  /** 导入一个或多个文件，带进度与批次续办 */
  async function importFiles(files: File[]): Promise<ImportExchangeResult[]> {
    if (!files.length) return []
    const texts: Array<{ fileName: string; content: string }> = []
    for (const file of files) {
      texts.push({ fileName: file.name, content: await readFileText(file) })
    }
    const batchId = `BATCH-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const results: ImportExchangeResult[] = []
    importProgress.value = { active: true, done: 0, total: texts.length, currentName: texts[0]?.fileName ?? '', batchId }
    commit((state) => {
      const ex = new CredentialExchange(state)
      ex.startBatch(texts.map((t) => ({ fileName: t.fileName, content: t.content })), batchId)
    })
    for (let i = 0; i < texts.length; i += 1) {
      const item = texts[i]!
      importProgress.value = { ...importProgress.value, currentName: item.fileName, done: i }
      await tick()
      const result = commit((state) => {
        const outcome = new CredentialExchange(state).processNext(batchId)
        return outcome.result
      })
      if (result) results.push(result)
      importProgress.value = { ...importProgress.value, done: i + 1 }
      persist()
    }
    importProgress.value = { ...importProgress.value, active: false, currentName: '' }
    const summary = results
      .map((r) => r.message)
      .join('；')
    notify(summary || '文件接收完成', results.every((r) => r.ok))
    return results
  }

  /** 中断后继续最近一个未完成批次 */
  function resumeLatestBatch(): boolean {
    const batch = Object.values(ledger.value.batches)
      .filter((b) => b.status === 'processing' || b.status === 'interrupted' || b.status === 'failed')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    if (!batch) {
      notify('没有需要续办的接收批次', false)
      return false
    }
    commit((state) => new CredentialExchange(state).resumeBatch(batch.batchId))
    notify(`批次 ${batch.batchId} 已接着办完，重复内容凭首次回执跳过`)
    return true
  }

  function checkGate(toolCode: string): IssueGate {
    const gate = commit((state) => new CredentialExchange(state).preIssueCheck(toolCode))
    lastGate.value = gate
    return gate
  }

  function issueNext(input: IssueNextShiftInput) {
    const result = commit((state) => new CredentialExchange(state).issueNextShiftLoan(input))
    lastGate.value = result.gate ?? null
    notify(result.message, result.ok)
    return result
  }

  function adjustStock(toolCode: string, delta: number, reason: string) {
    const result = commit((state) => new CredentialExchange(state).adjustInventory(toolCode, delta, reason))
    notify(result.message, result.ok)
    return result
  }

  function exportLedgerBackup(): void {
    const content = JSON.stringify(ledger.value, null, 2)
    downloadTextFile(`凭据台账备份-${new Date().toISOString().slice(0, 10)}.json`, content)
    notify('凭据台账 JSON 备份已导出')
  }

  /** 执行 T7 剧本的一个步骤（全部走真实的文件导出 / 导入 / 核验引擎路径） */
  function runDemoStep(step: T7DemoStep): { ok: boolean; message: string } {
    const files = buildT7ScenarioFiles()
    switch (step) {
      case 'seed': {
        loadT7Scenario()
        return { ok: true, message: '场景已载入' }
      }
      case 'keeper-imported': {
        if (!ledger.value.tickets[T7_TICKET_ID]) loadT7Scenario()
        const result = commit((state) => importExchangeFile(state, files.keeperVoucher.content, {
          fileName: files.keeperVoucher.filename,
          at: '2026-12-08T10:06:00+08:00',
        }))
        notify(`【库管先导入】${result.message}；${result.redemptions.length ? '已核销' : '凭据仍缺借用人半签，催还保持「已收部分」'}`, result.ok)
        return { ok: result.ok, message: result.message }
      }
      case 'revoked-arrived': {
        const result = commit((state) => importExchangeFile(state, files.revokedBorrowerPack.content, {
          fileName: files.revokedBorrowerPack.filename,
          at: '2026-12-08T10:38:00+08:00',
        }))
        const revoked = result.receipts.some((r) => r.revoked)
        notify(`【撤销签字迟到】${result.message}；${revoked ? '到达的借用人旧签为已撤销态，不计入有效签字' : ''}`, result.ok)
        return { ok: result.ok, message: result.message }
      }
      case 'gate-blocked': {
        const result = commit((state) => new CredentialExchange(state).issueNextShiftLoan({
          toolCode: T7_TOOL_CODE,
          borrower: T7_NEXT_SHIFT_BORROWER,
          keeper: T7_KEEPER,
          shift: '夜班',
          at: '2026-12-08T10:40:00+08:00',
        }))
        lastGate.value = result.gate ?? null
        notify(`【发放前核验】${result.message}`, !result.ok ? false : true)
        return { ok: result.ok, message: result.message }
      }
      case 'fresh-imported': {
        const result = commit((state) => importExchangeFile(state, files.freshBorrowerPack.content, {
          fileName: files.freshBorrowerPack.filename,
          at: '2026-12-08T10:43:00+08:00',
        }))
        const redeemed = result.redemptions[0]
        notify(
          redeemed
            ? `【补传新签并核销】${result.message}；核销回执 ${redeemed.redemptionId}，T7 库存 ${redeemed.stockBefore}→${redeemed.stockAfter}`
            : `【补传新签】${result.message}`,
          result.ok,
        )
        return { ok: result.ok, message: result.message }
      }
      case 'duplicate-keeper': {
        const before = ledger.value.inventory[T7_TOOL_CODE]?.stock ?? 0
        const result = commit((state) => importExchangeFile(state, files.keeperVoucher.content, {
          fileName: files.keeperVoucher.filename,
          at: '2026-12-08T10:46:00+08:00',
        }))
        const after = ledger.value.inventory[T7_TOOL_CODE]?.stock ?? 0
        const dup = result.receipts.some((r) => r.duplicate)
        notify(`【重复导入库管签字】${result.message}；重复回执=${dup}，T7 库存 ${before}→${after}（不得加两次）`, result.ok && after === before)
        return { ok: result.ok && after === before, message: result.message }
      }
      case 'next-issued': {
        const result = commit((state) => new CredentialExchange(state).issueNextShiftLoan({
          toolCode: T7_TOOL_CODE,
          borrower: T7_NEXT_SHIFT_BORROWER,
          keeper: T7_KEEPER,
          shift: '夜班',
          at: '2026-12-08T10:50:00+08:00',
          note: '演练：原次归还核清后发放下一班',
        }))
        lastGate.value = result.gate ?? null
        notify(`【发放下一班】${result.message}`, result.ok)
        return { ok: result.ok, message: result.message }
      }
      default:
        return { ok: false, message: '未知步骤' }
    }
  }

  return {
    ledger,
    notice,
    importProgress,
    lastGate,
    notify,
    reloadFromStorage,
    resetLedger,
    loadT7Scenario,
    createTicket,
    signAndExport,
    buildExport,
    revokeHalf,
    importText,
    importFiles,
    resumeLatestBatch,
    checkGate,
    issueNext,
    adjustStock,
    exportLedgerBackup,
    runDemoStep,
  }
}

export type CredentialLedgerComposable = ReturnType<typeof useCredentialLedger>
