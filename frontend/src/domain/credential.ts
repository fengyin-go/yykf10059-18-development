/**
 * 工具柜离线归还凭据交换 —— 纯领域引擎
 *
 * 场景：工具柜旁没有网络，借用人手机持有「借用人半签」，库管手机持有
 * 「柜侧点验半签」。双方通过离线归还文件（JSON 凭据包）交换半签，
 * 同一把工具（toolCode）同一次借出（ticketId / loanId）的两份**有效**
 * 半签齐备后，才能合成可核销的归还凭据并登记库存，催还待办随之交清。
 *
 * 本文件不依赖 DOM / Vue / 网络，所有变更都在传入的 CredentialLedger
 * 上进行，便于单元测试与 localStorage / IndexedDB 持久化层复用。
 */

// ─────────────────────────────────────────────────────────────
// 常量与类型
// ─────────────────────────────────────────────────────────────

export const CREDENTIAL_FORMAT = 'tool-cabinet-return-credential' as const
export const CREDENTIAL_FILE_VERSION = 1 as const
export const MODULE_KEY = 'credential'

/** 签字方：借用人 / 库管 */
export type PartyRole = 'borrower' | 'keeper'

/** 半签有效性：有效 / 已撤销（撤回） */
export type HalfStatus = 'valid' | 'revoked'

/** 催还待办状态（直接使用业务文案，便于界面与断言一致） */
export type ReminderStatus = '催还中' | '已收部分' | '已交清'

/** 凭据合并状态 */
export type CredentialStateCode = 'missing' | 'partial' | 'complete' | 'redeemed'

/** 工具票（借单）流转阶段 */
export type TicketStage = '借出中' | '归还核验中' | '齐备待核销' | '已核销' | '已关闭'

export const PARTY_ROLES: PartyRole[] = ['keeper', 'borrower']

export const PARTY_LABEL: Record<PartyRole, string> = {
  keeper: '库管',
  borrower: '借用人',
}

/** 兼容旧命名 */
export const ROLE_LABEL = PARTY_LABEL
export const SIGNER_ROLE_LABEL = PARTY_LABEL

export const REMINDER_OPEN: ReminderStatus = '催还中'
export const REMINDER_PARTIAL: ReminderStatus = '已收部分'
export const REMINDER_SETTLED: ReminderStatus = '已交清'

export interface ToolInventoryItem {
  toolCode: string
  toolName: string
  /** 当前在库数量 */
  stock: number
  /** 台账总数量 */
  total: number
  location?: string
  updatedAt?: string
}

/** 工具票 = 同一次借出的借单 */
export interface LoanTicket {
  ticketId: string
  /** 借出单号；规范数据中与 ticketId 同值，保留字段以兼容不同来源文件 */
  loanId: string
  toolCode: string
  toolName?: string
  /** 原借用人 */
  borrower: string
  borrowerPhone?: string
  /** 库管 */
  keeper: string
  shift?: string
  borrowedAt: string
  dueAt?: string
  returnedAt?: string
  /** 本次归还数量（默认 1） */
  quantity: number
  /** 同一工具的第几轮借用 */
  round: number
  stage: TicketStage
  note?: string
  createdAt: string
}

/** 半签：某一方对「同一工具同一次借出实物归还」的离线签字 */
export interface HalfSignature {
  halfId: string
  ticketId: string
  loanId: string
  toolCode: string
  role: PartyRole
  signer: string
  /** 签字值 / 签名摘要 */
  signature: string
  signedAt: string
  status: HalfStatus
  revokedAt?: string
  revokeReason?: string
  /** 同一方重新签字时版本递增（撤销后补传的新半签） */
  version: number
  nonce?: string
  /** 内容指纹，用于去重与校验 */
  hash: string
  deviceId?: string
  /** 凭证名称，如「柜侧点验凭证」 */
  label?: string
  /** 新版本替代的旧半签编号 */
  replacesHalfId?: string
}

export interface RevocationNotice {
  halfId: string
  at: string
  reason?: string
  signer?: string
}

/** 一次导入产生的回执（首次回执永久保留在 ledger.receipts） */
export interface ImportReceipt {
  key: string
  halfId: string
  hash: string
  ticketId: string
  loanId: string
  toolCode: string
  role: PartyRole | 'unknown'
  signer: string
  fileName?: string
  batchId?: string
  /** 是否首次接收并入账 */
  accepted: boolean
  /** 是否重复导入（只认首次回执） */
  duplicate: boolean
  /** 到达的半签本身是撤销态 */
  revoked: boolean
  /** 是否匹配到同一工具同一次借出的工具票 */
  matched: boolean
  /** 未接收 / 未匹配原因码 */
  code?: string
  message: string
  /** 本次处理时间 */
  at: string
  /** 首次回执时间（重复时回填） */
  firstAt?: string
}

export interface RedemptionRecord {
  redemptionId: string
  ticketId: string
  loanId: string
  toolCode: string
  quantity: number
  keeperHalfId: string
  borrowerHalfId: string
  receiptKeys: string[]
  redeemedAt: string
  stockBefore: number
  stockAfter: number
  /** 是否为重复核销请求（首次核销记录不变） */
  duplicate?: boolean
}

export interface ReminderHistoryEntry {
  at: string
  text: string
  status: ReminderStatus
}

/** 催还待办：随实物交割 / 半签接收结果更新 */
export interface ReminderTodo {
  todoId: string
  ticketId: string
  loanId: string
  toolCode: string
  borrower: string
  dueAt?: string
  status: ReminderStatus
  /** 已收到有效半签的角色（保留已收部分） */
  receivedRoles: PartyRole[]
  updatedAt: string
  history: ReminderHistoryEntry[]
}

/** 借单（含下一班领用产生的新一轮借单） */
export interface LoanOrder {
  loanId: string
  ticketId: string
  toolCode: string
  toolName?: string
  borrower: string
  keeper: string
  shift?: string
  issuedAt: string
  round: number
  /** 发放时原次交回是否已核清 */
  gatePassed: boolean
  gateNote?: string
  status: '已发放' | '已归还' | '已撤销'
  /** 下一班发放时关联的上一轮工具票 */
  linkedPriorTicketId?: string
  note?: string
}

export interface CredentialEvent {
  id: string
  at: string
  type: string
  ticketId?: string
  message: string
  data?: Record<string, unknown>
}

export interface ImportBatchItem {
  fileName: string
  status: 'pending' | 'done' | 'failed' | 'skipped'
  message: string
  receiptCount: number
  /** 暂存文件原文，供中断后续办 */
  content?: string
}

/** 接收批次：接收中断后可接着办 */
export interface ImportBatchState {
  batchId: string
  status: 'processing' | 'done' | 'failed' | 'interrupted'
  total: number
  processed: number
  items: ImportBatchItem[]
  createdAt: string
  updatedAt: string
}

/** 凭据交换台账（一台柜侧设备 / 一个合并视角的全部状态） */
export interface CredentialLedger {
  schemaVersion: number
  tickets: Record<string, LoanTicket>
  halves: Record<string, HalfSignature>
  /** dedupeKey -> 首次回执（永不被重复导入覆盖） */
  receipts: Record<string, ImportReceipt>
  /** ticketId -> 核销记录（每张工具票至多一条） */
  redemptions: Record<string, RedemptionRecord>
  todos: Record<string, ReminderTodo>
  loans: Record<string, LoanOrder>
  inventory: Record<string, ToolInventoryItem>
  revocations: Record<string, RevocationNotice>
  batches: Record<string, ImportBatchState>
  events: CredentialEvent[]
  seq: number
  updatedAt: string
}

/** 离线归还文件（凭据交换包） */
export interface CredentialFile {
  format: string
  version: number
  kind: 'half-package' | 'voucher' | 'revocation' | 'batch' | 'credential'
  exportedAt: string
  exporter?: { role?: PartyRole; deviceId?: string; name?: string }
  ticket?: Partial<LoanTicket>
  halves: HalfSignature[]
  revocations: RevocationNotice[]
  batchId?: string
  fileName?: string
}

export interface SlotEvaluation {
  role: PartyRole
  label: string
  state: 'missing' | 'valid' | 'revoked'
  /** 当前生效的半签（优先有效、取最新签字） */
  half?: HalfSignature
  validHalves: HalfSignature[]
  revokedHalves: HalfSignature[]
}

export interface CredentialEvaluation {
  ticketId: string
  loanId: string
  toolCode: string
  slots: Record<PartyRole, SlotEvaluation>
  validRoles: PartyRole[]
  validHalfCount: number
  complete: boolean
  /** 双方有效半签齐备且尚未核销 */
  redeemable: boolean
  redeemed: boolean
  state: CredentialStateCode
  statusLabel: string
  reminderStatus: ReminderStatus
  missingRoles: PartyRole[]
  /** 只有撤销态半签的角色 */
  revokedRoles: PartyRole[]
  blockers: string[]
  matchingHalves: HalfSignature[]
  /** 同工具但属于另一轮借用的半签（不能补齐本轮） */
  otherRoundHalves: HalfSignature[]
  redemption?: RedemptionRecord
  overdue: boolean
}

export interface ImportExchangeResult {
  ok: boolean
  message: string
  file?: CredentialFile
  receipts: ImportReceipt[]
  affectedTicketIds: string[]
  evaluations: Record<string, CredentialEvaluation>
  redemptions: RedemptionRecord[]
  batch?: ImportBatchState
}

export interface IssueGate {
  allowed: boolean
  toolCode: string
  checkedAt: string
  priorTicket?: LoanTicket
  evaluation?: CredentialEvaluation
  reason: string
  missingRoles: PartyRole[]
  blockedByRevoked: boolean
  stock?: ToolInventoryItem
}

export interface TicketTrace {
  ticket: LoanTicket
  evaluation: CredentialEvaluation
  halves: HalfSignature[]
  /** 核销时绑定 / 当前各角色的有效签字 */
  validSignatures: Partial<Record<PartyRole, HalfSignature>>
  revokedSignatures: HalfSignature[]
  redemption?: RedemptionRecord
  todo?: ReminderTodo
  events: CredentialEvent[]
  loans: LoanOrder[]
}

export interface ActionOutcome {
  ok: boolean
  message: string
  code?: string
}

export class CredentialFileError extends Error {
  code: string
  constructor(message: string, code = 'BAD_CREDENTIAL_FILE') {
    super(message)
    this.name = 'CredentialFileError'
    this.code = code
  }
}

// ─────────────────────────────────────────────────────────────
// 基础工具
// ─────────────────────────────────────────────────────────────

function randomToken(): string {
  try {
    const c = globalThis.crypto as Crypto | undefined
    if (c?.getRandomValues) {
      const bytes = c.getRandomValues(new Uint32Array(2))
      return Array.from(bytes, (n) => n.toString(36)).join('')
    }
  } catch {
    /* ignore */
  }
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

export function token(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomToken().slice(0, 8)}`
}

/** 统一时间入参：ISO 字符串 / 毫秒数 / 空 → 当前时间 */
export function nowISO(at?: string | number | Date): string {
  if (at === undefined || at === null || at === '') return new Date().toISOString()
  if (at instanceof Date) return at.toISOString()
  if (typeof at === 'number') return new Date(at).toISOString()
  const parsed = Date.parse(at)
  return Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString()
}

/** 截取日期部分（YYYY-MM-DD），用于展示与按日编号 */
export function dayPart(iso?: string): string {
  if (!iso) return new Date().toISOString().slice(0, 10)
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return String(iso).slice(0, 10)
  return new Date(parsed).toISOString().slice(0, 10)
}

/** FNV-1a 32 位指纹（确定性、无依赖） */
export function fnv1aHex(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

export function contentHash(value: unknown): string {
  return `FNV-${fnv1aHex(canonicalJson(value))}`
}

function pickField(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = obj[key]
    if (value !== undefined && value !== null && String(value).trim() !== '') return value
  }
  return undefined
}

function asString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  const text = String(value).trim()
  return text ? text : undefined
}

const ROLE_ALIASES_BORROWER = ['borrower', 'borrow', 'borrower_signer', '借用人', '借款人', '借用方', '领用方', '领用人']
const ROLE_ALIASES_KEEPER = ['keeper', 'warehouse', 'warehouseman', 'custodian', 'storekeeper', '库管', '仓管', '保管人', '管理员', '库房管理员']

/** 把各种来源的角色写法规范化为 borrower / keeper */
export function normalizeRole(input: unknown): PartyRole | undefined {
  const text = asString(input)
  if (!text) return undefined
  const lower = text.toLowerCase()
  if (ROLE_ALIASES_BORROWER.some((alias) => lower === alias || text.includes(alias) || (alias !== 'borrow' && lower.includes(alias)))) {
    // 「库管」中不含借用字样；先判 keeper 更稳妥，这里用互斥关键词二次确认
    if (text.includes('库管') || text.includes('仓管') || text.includes('保管')) return 'keeper'
    return 'borrower'
  }
  if (ROLE_ALIASES_KEEPER.some((alias) => lower === alias || lower.includes(alias) || text.includes(alias))) {
    return 'keeper'
  }
  if (text.includes('借用') || text.includes('借款') || text.includes('领用')) return 'borrower'
  return undefined
}

export function normalizeHalfStatus(input: unknown): HalfStatus {
  const text = asString(input)
  if (!text) return 'valid'
  const lower = text.toLowerCase()
  if (['revoked', 'withdrawn', 'canceled', 'cancelled', 'void', 'invalid'].includes(lower)) return 'revoked'
  if (text.includes('撤销') || text.includes('撤回') || text.includes('作废') || text.includes('失效') || text.includes('无效')) {
    return 'revoked'
  }
  return 'valid'
}

/** 半签去重键：优先半签编号，否则用内容指纹 */
export function dedupeKey(half: Pick<HalfSignature, 'halfId' | 'hash'>): string {
  return half.halfId ? `half:${half.halfId}` : `hash:${half.hash}`
}

// ─────────────────────────────────────────────────────────────
// 半签与文件的规范化 / 解析
// ─────────────────────────────────────────────────────────────

export interface NormalizeHalfOptions {
  defaultRole?: PartyRole
  defaultTicketId?: string
  defaultToolCode?: string
  at?: string
}

/**
 * 把外部文件 / 测试构造的松散半签对象规范化为完整 HalfSignature。
 * 缺失的身份字段用内容指纹确定性补齐，保证最小构造也能参与合并。
 */
export function normalizeHalf(input: unknown, options: NormalizeHalfOptions = {}): HalfSignature {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>

  const toolCode =
    asString(pickField(raw, ['toolCode', 'toolId', 'toolNo', 'toolNumber', 'tool_code', '工具编号', '工具号', '工具'])) ??
    options.defaultToolCode ??
    ''
  const ticketIdRaw = asString(pickField(raw, [
    'ticketId', 'credentialId', 'returnCredentialId', 'voucherId', 'ticketNo', 'credentialNo',
    '工具票号', '凭据编号', '凭据号', '票号',
  ]))
  const loanIdRaw = asString(pickField(raw, [
    'loanId', 'borrowId', 'loanNo', 'loanOrderId', 'borrowOrderId', 'loanCode',
    '借出单号', '借单号', '借出编号', '借单编号',
  ]))
  const ticketId = ticketIdRaw ?? loanIdRaw ?? options.defaultTicketId ?? ''
  const loanId = loanIdRaw ?? ticketId ?? options.defaultTicketId ?? ''

  const role =
    normalizeRole(pickField(raw, ['role', 'party', 'signerRole', 'actorRole', '角色', '签字方', '签署方'])) ??
    options.defaultRole

  const signer =
    asString(pickField(raw, ['signer', 'signerName', 'signedBy', 'name', 'signatory', '签字人', '签名人', '签署人'])) ?? ''

  const signedAtRaw = pickField(raw, ['signedAt', 'signTime', 'signedTime', 'timestamp', 'signed_at', '签字时间', '签署时间'])
  const signedAt = nowISO(signedAtRaw === undefined ? options.at : String(signedAtRaw))

  const status = normalizeHalfStatus(pickField(raw, ['status', 'state', 'signatureStatus', 'signStatus', '签字状态', '状态']))

  const versionRaw = Number(pickField(raw, ['version', 'revision', '版本']))
  const version = Number.isFinite(versionRaw) && versionRaw > 0 ? Math.floor(versionRaw) : 1

  const revokedAtRaw = pickField(raw, ['revokedAt', 'revokeTime', 'withdrawnAt', '撤销时间', '撤回时间'])
  const revokedAt = status === 'revoked' ? nowISO(revokedAtRaw === undefined ? options.at : String(revokedAtRaw)) : undefined
  const revokeReason = asString(pickField(raw, ['revokeReason', 'revokeReasonText', 'withdrawReason', '撤销原因', '撤回原因']))

  const deviceId = asString(pickField(raw, ['deviceId', 'device', 'phoneId', '设备编号', '手机编号']))
  const label = asString(pickField(raw, ['label', 'title', 'credentialLabel', '凭证名称']))
  const nonce = asString(pickField(raw, ['nonce', '随机串']))
  const replacesHalfId = asString(pickField(raw, ['replacesHalfId', 'replaces', '替换半签']))

  const signature = asString(pickField(raw, [
    'signature', 'sign', 'signatureValue', 'signatureData', 'sig', '签名', '签字值', '签名值', '签字',
  ]))

  // 先计算除 hash / 派生 id 之外的规范内容指纹
  const provisional = {
    ticketId, loanId, toolCode, role: role ?? 'unknown', signer, signedAt, status, version,
    revokedAt: revokedAt ?? null, revokeReason: revokeReason ?? null, nonce: nonce ?? null,
    replacesHalfId: replacesHalfId ?? null,
  }
  const hash = asString(pickField(raw, ['hash', 'fingerprint', 'contentHash', '指纹'])) ?? contentHash(provisional)

  const halfId =
    asString(pickField(raw, ['halfId', 'signatureId', 'signId', 'halfSignatureId', 'id', '半签编号', '签字编号', '半签号'])) ??
    `H-${role ?? 'unknown'}-${ticketId || 'no-ticket'}-${toolCode || 'no-tool'}-v${version}-${hash.slice(4).toLowerCase()}`

  const finalSignature = signature ?? `SIG-${hash}`

  return {
    halfId,
    ticketId,
    loanId,
    toolCode,
    role: (role ?? 'borrower') as PartyRole,
    signer: signer || (role === 'keeper' ? '库管' : role === 'borrower' ? '借用人' : '未署名'),
    signature: finalSignature,
    signedAt,
    status,
    revokedAt,
    revokeReason,
    version,
    nonce,
    hash,
    deviceId,
    label,
    replacesHalfId,
  }
}

export function validateHalf(half: HalfSignature): string[] {
  const problems: string[] = []
  if (!half.toolCode) problems.push('缺少工具编号')
  if (!half.ticketId && !half.loanId) problems.push('缺少借出单号 / 工具票号')
  if (half.role !== 'borrower' && half.role !== 'keeper') problems.push('签字方必须是借用人或库管')
  if (!half.signer?.trim()) problems.push('缺少签字人')
  if (!half.signature?.trim()) problems.push('缺少签字值')
  return problems
}

function normalizeRevocation(input: unknown, at?: string): RevocationNotice | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Record<string, unknown>
  const halfId = asString(pickField(raw, ['halfId', 'signatureId', 'signId', '半签编号', '签字编号']))
  if (!halfId) return undefined
  const atRaw = pickField(raw, ['at', 'revokedAt', 'time', '撤销时间', '时间'])
  return {
    halfId,
    at: nowISO(atRaw === undefined ? at : String(atRaw)),
    reason: asString(pickField(raw, ['reason', 'revokeReason', '原因', '撤销原因'])),
    signer: asString(pickField(raw, ['signer', 'name', '签字人'])),
  }
}

function normalizeTicketSnapshot(input: unknown): Partial<LoanTicket> | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Record<string, unknown>
  const ticketId = asString(pickField(raw, ['ticketId', 'loanId', 'ticketNo', '工具票号', '借单号']))
  const toolCode = asString(pickField(raw, ['toolCode', 'toolId', '工具编号', '工具号']))
  if (!ticketId && !toolCode) return undefined
  return {
    ticketId: ticketId ?? '',
    loanId: asString(pickField(raw, ['loanId', 'borrowId', '借出单号', '借单号'])) ?? ticketId ?? '',
    toolCode: toolCode ?? '',
    toolName: asString(pickField(raw, ['toolName', 'tool', '工具名称'])),
    borrower: asString(pickField(raw, ['borrower', 'borrowerName', '借用人', '借出人员'])),
    keeper: asString(pickField(raw, ['keeper', 'warehouseKeeper', '库管', '负责人'])),
    shift: asString(pickField(raw, ['shift', '班次', '交接班次'])),
    borrowedAt: asString(pickField(raw, ['borrowedAt', 'borrowTime', '借出时间'])),
    dueAt: asString(pickField(raw, ['dueAt', 'dueTime', 'returnDue', '应还时间', '归还期限'])),
    returnedAt: asString(pickField(raw, ['returnedAt', 'returnTime', '归还时间'])),
    quantity: Number(asString(pickField(raw, ['quantity', 'qty', '数量'])) ?? 1) || 1,
    round: Number(asString(pickField(raw, ['round', 'roundNo', '轮次'])) ?? 1) || 1,
    note: asString(pickField(raw, ['note', 'remarks', '附注'])),
  }
}

/** 把任意来源（JSON 文本 / 对象 / 单个半签）解析为标准凭据文件 */
export function parseCredentialFile(source: string | unknown): CredentialFile {
  let obj: unknown = source
  if (typeof source === 'string') {
    const text = source.trim()
    if (!text) throw new CredentialFileError('归还文件为空', 'EMPTY_FILE')
    try {
      obj = JSON.parse(text)
    } catch (error) {
      throw new CredentialFileError(`归还文件不是有效的 JSON：${(error as Error).message}`, 'BAD_JSON')
    }
  }
  if (Array.isArray(obj)) obj = { halves: obj }
  if (!obj || typeof obj !== 'object') {
    throw new CredentialFileError('归还文件结构无法识别', 'BAD_STRUCTURE')
  }
  const raw = obj as Record<string, unknown>

  const halfArrays: unknown[] = []
  for (const key of ['halves', 'signatures', 'halfSignatures', 'items', 'records', '半签', '半签列表', '签字列表']) {
    const value = raw[key]
    if (Array.isArray(value)) halfArrays.push(...value)
  }
  for (const key of ['half', 'signature', 'halfSignature', '半签', '签字']) {
    const value = raw[key]
    if (value && typeof value === 'object') halfArrays.push(value)
  }
  // 文件本身就是一个半签对象
  if (halfArrays.length === 0 && (raw.role !== undefined || raw.toolCode !== undefined || raw['工具编号'] !== undefined)) {
    halfArrays.push(raw)
  }

  const halves = halfArrays.map((item) => normalizeHalf(item))
  // 缺字段的半签不在解析阶段丢弃，导入时会生成带原因的回执

  const revocationArrays: unknown[] = []
  for (const key of ['revocations', 'revokes', 'withdrawals', 'revocationNotices', '撤销通知', '撤销记录', '撤回记录']) {
    const value = raw[key]
    if (Array.isArray(value)) revocationArrays.push(...value)
  }
  for (const key of ['revocation', 'revoke', '撤销通知']) {
    const value = raw[key]
    if (value && typeof value === 'object') revocationArrays.push(value)
  }
  const revocations = revocationArrays
    .map((item) => normalizeRevocation(item, asString(pickField(raw, ['exportedAt', 'exportTime', '导出时间']))))
    .filter((n): n is RevocationNotice => Boolean(n))

  if (halves.length === 0 && revocations.length === 0) {
    throw new CredentialFileError('文件中没有任何半签或撤销通知，不是归还凭据文件', 'EMPTY_FILE')
  }

  const kindRaw = asString(pickField(raw, ['kind', 'type', 'fileKind', '文件类型'])) ?? 'half-package'
  let kind: CredentialFile['kind'] = 'half-package'
  if (kindRaw.includes('voucher') || kindRaw.includes('点验') || kindRaw.includes('凭证')) kind = 'voucher'
  else if (kindRaw.includes('revoc') || kindRaw.includes('withdraw') || kindRaw.includes('撤销') || kindRaw.includes('撤回')) kind = 'revocation'
  else if (kindRaw.includes('batch') || kindRaw.includes('批量')) kind = 'batch'
  else if (kindRaw.includes('credential') || kindRaw.includes('凭据') || kindRaw.includes('归还文件')) kind = 'credential'

  const exporterRaw = (raw.exporter ?? raw.exportedBy ?? raw.device ?? undefined) as Record<string, unknown> | undefined
  const exportedAtRaw = pickField(raw, ['exportedAt', 'exportTime', 'createdAt', '导出时间'])

  return {
    format: asString(raw.format) ?? CREDENTIAL_FORMAT,
    version: Number(raw.version ?? CREDENTIAL_FILE_VERSION) || CREDENTIAL_FILE_VERSION,
    kind,
    exportedAt: nowISO(exportedAtRaw === undefined ? undefined : String(exportedAtRaw)),
    exporter: exporterRaw
      ? {
          role: normalizeRole(exporterRaw.role ?? exporterRaw['角色']),
          deviceId: asString(exporterRaw.deviceId ?? exporterRaw.device ?? exporterRaw['设备编号']),
          name: asString(exporterRaw.name ?? exporterRaw['name']),
        }
      : undefined,
    ticket: normalizeTicketSnapshot(raw.ticket ?? raw.ticketSnapshot ?? raw.loan ?? raw['工具票'] ?? raw['借单']),
    halves,
    revocations,
    batchId: asString(raw.batchId ?? raw['批次号']),
    fileName: asString(raw.fileName),
  }
}

export function stringifyCredentialFile(file: CredentialFile): string {
  return JSON.stringify(file, null, 2)
}

export interface BuildFileInput {
  halves: HalfSignature[]
  kind?: CredentialFile['kind']
  ticket?: Partial<LoanTicket>
  exporter?: CredentialFile['exporter']
  exportedAt?: string
  revocations?: RevocationNotice[]
  batchId?: string
  fileName?: string
}

/** 构造标准离线归还文件 */
export function createCredentialFile(input: BuildFileInput): CredentialFile {
  return {
    format: CREDENTIAL_FORMAT,
    version: CREDENTIAL_FILE_VERSION,
    kind: input.kind ?? (input.halves.some((h) => h.role === 'keeper') ? 'voucher' : 'half-package'),
    exportedAt: nowISO(input.exportedAt),
    exporter: input.exporter,
    ticket: input.ticket,
    halves: input.halves,
    revocations: input.revocations ?? [],
    batchId: input.batchId,
    fileName: input.fileName,
  }
}

// ─────────────────────────────────────────────────────────────
// 台账初始化与工具票 / 待办 / 借单
// ─────────────────────────────────────────────────────────────

export function createLedger(init?: Partial<CredentialLedger>): CredentialLedger {
  return {
    schemaVersion: 1,
    tickets: {},
    halves: {},
    receipts: {},
    redemptions: {},
    todos: {},
    loans: {},
    inventory: {},
    revocations: {},
    batches: {},
    events: [],
    seq: 0,
    updatedAt: new Date().toISOString(),
    ...init,
  }
}

function touch(state: CredentialLedger, at?: string): string {
  const time = nowISO(at)
  state.updatedAt = time
  return time
}

export function addEvent(
  state: CredentialLedger,
  type: string,
  message: string,
  ticketId?: string,
  data?: Record<string, unknown>,
  at?: string,
): CredentialEvent {
  const event: CredentialEvent = {
    id: token('EVT'),
    at: nowISO(at),
    type,
    message,
    ticketId,
    data,
  }
  state.events.push(event)
  if (state.events.length > 500) state.events.splice(0, state.events.length - 500)
  return event
}

export interface CreateTicketInput {
  ticketId?: string
  loanId?: string
  toolCode: string
  toolName?: string
  borrower: string
  borrowerPhone?: string
  keeper?: string
  shift?: string
  borrowedAt?: string
  dueAt?: string
  returnedAt?: string
  quantity?: number
  round?: number
  /** 新工具初始在库数（仅当库存档案不存在时建立） */
  initialStock?: number
  total?: number
  location?: string
  at?: string
  note?: string
  createLoanOrder?: boolean
}

export interface CreateTicketResult extends ActionOutcome {
  ticket?: LoanTicket
  todo?: ReminderTodo
  loan?: LoanOrder
}

/** 开立工具票（同一次借出），同时建立催还待办与原始借单 */
export function createTicket(state: CredentialLedger, input: CreateTicketInput): CreateTicketResult {
  const toolCode = asString(input.toolCode)
  const borrower = asString(input.borrower)
  if (!toolCode) return { ok: false, code: 'MISSING_TOOL', message: '缺少工具编号，无法开立工具票' }
  if (!borrower) return { ok: false, code: 'MISSING_BORROWER', message: '缺少借用人，无法开立工具票' }

  const explicitId = asString(input.ticketId ?? input.loanId)
  const id = explicitId ?? `TK-${toolCode}-${state.seq + 1}`
  if (state.tickets[id]) {
    return { ok: false, code: 'TICKET_EXISTS', message: `工具票 ${id} 已存在，不能重复开立` }
  }
  state.seq += 1
  const at = touch(state, input.at)
  const loanId = asString(input.loanId) ?? id
  const round = input.round ?? Object.values(state.tickets).filter((t) => t.toolCode === toolCode).length + 1
  const quantity = Number(input.quantity) > 0 ? Math.floor(Number(input.quantity)) : 1

  const ticket: LoanTicket = {
    ticketId: id,
    loanId,
    toolCode,
    toolName: asString(input.toolName),
    borrower,
    borrowerPhone: asString(input.borrowerPhone),
    keeper: asString(input.keeper) ?? '库管',
    shift: asString(input.shift),
    borrowedAt: nowISO(input.borrowedAt ?? at),
    dueAt: input.dueAt ? nowISO(input.dueAt) : undefined,
    returnedAt: input.returnedAt ? nowISO(input.returnedAt) : undefined,
    quantity,
    round,
    stage: '借出中',
    note: asString(input.note),
    createdAt: at,
  }
  state.tickets[id] = ticket

  if (!state.inventory[toolCode]) {
    const stock = Number(input.initialStock ?? 0)
    state.inventory[toolCode] = {
      toolCode,
      toolName: ticket.toolName ?? toolCode,
      stock,
      total: Number(input.total ?? stock),
      location: asString(input.location),
      updatedAt: at,
    }
  } else if (ticket.toolName) {
    state.inventory[toolCode].toolName = ticket.toolName
  }

  const todo: ReminderTodo = {
    todoId: `TODO-${id}`,
    ticketId: id,
    loanId,
    toolCode,
    borrower,
    dueAt: ticket.dueAt,
    status: REMINDER_OPEN,
    receivedRoles: [],
    updatedAt: at,
    history: [{ at, text: `工具票 ${id} 已开立，向 ${borrower} 发出催还待办`, status: REMINDER_OPEN }],
  }
  state.todos[id] = todo

  let loan: LoanOrder | undefined
  if (input.createLoanOrder !== false) {
    loan = {
      loanId,
      ticketId: id,
      toolCode,
      toolName: ticket.toolName,
      borrower,
      keeper: ticket.keeper,
      shift: ticket.shift,
      issuedAt: ticket.borrowedAt,
      round,
      gatePassed: true,
      gateNote: '原次借出登记',
      status: '已发放',
      note: ticket.note,
    }
    state.loans[loanId] = loan
  }

  addEvent(state, 'ticket-created', `开立工具票 ${id}：${toolCode} 借给 ${borrower}（第 ${round} 轮）`, id, {
    toolCode, borrower, round,
  }, at)

  return { ok: true, message: `工具票 ${id} 已开立，催还待办已开始跟踪`, ticket, todo, loan }
}

/** 确保库存档案存在 */
export function upsertInventory(
  state: CredentialLedger,
  item: ToolInventoryItem,
  at?: string,
): ToolInventoryItem {
  const time = touch(state, at)
  const existing = state.inventory[item.toolCode]
  const next: ToolInventoryItem = {
    ...(existing ?? { total: item.stock }),
    ...item,
    updatedAt: time,
  }
  state.inventory[item.toolCode] = next
  return next
}

/** 手工调整库存（出库 / 盘盈盘亏），返回调整后档案 */
export function adjustInventory(
  state: CredentialLedger,
  toolCode: string,
  delta: number,
  reason: string,
  at?: string,
): ActionOutcome & { item?: ToolInventoryItem } {
  const code = asString(toolCode)
  if (!code) return { ok: false, code: 'MISSING_TOOL', message: '缺少工具编号' }
  const item = state.inventory[code] ?? { toolCode: code, toolName: code, stock: 0, total: 0 }
  const before = item.stock
  const after = before + delta
  if (after < 0) return { ok: false, code: 'INVENTORY_NEGATIVE', message: `${code} 在库不足：当前 ${before}，不能调整 ${delta}` }
  const time = touch(state, at)
  const next: ToolInventoryItem = { ...item, stock: after, total: Math.max(item.total, after), updatedAt: time }
  state.inventory[code] = next
  addEvent(state, 'inventory-adjusted', `${code} 库存 ${before} → ${after}（${reason}，${delta >= 0 ? '+' : ''}${delta}）`, undefined, {
    toolCode: code, before, after, delta, reason,
  }, time)
  return { ok: true, message: `${code} 库存已调整为 ${after}`, item: next }
}

// ─────────────────────────────────────────────────────────────
// 匹配与评估（合成凭据的核心判定）
// ─────────────────────────────────────────────────────────────

/** 半签是否属于该工具票：同一把工具 + 同一次借出（票号 / 借单号互为别名） */
export function halfMatchesTicket(half: HalfSignature, ticket: LoanTicket): boolean {
  if (String(half.toolCode ?? '').trim() !== String(ticket.toolCode ?? '').trim()) return false
  const ticketIds = [ticket.ticketId, ticket.loanId].filter(Boolean)
  const halfIds = [half.ticketId, half.loanId].filter(Boolean)
  return halfIds.some((id) => ticketIds.includes(id))
}

function pickCurrentHalf(slots: HalfSignature[]): HalfSignature | undefined {
  if (slots.length === 0) return undefined
  return [...slots].sort((a, b) => {
    const byTime = String(b.signedAt ?? '').localeCompare(String(a.signedAt ?? ''))
    if (byTime !== 0) return byTime
    return b.version - a.version || b.halfId.localeCompare(a.halfId)
  })[0]
}

/** 纯函数：由工具票与全部半签计算凭据状态 */
export function evaluateCredential(ticket: LoanTicket, allHalves: HalfSignature[], at?: string): CredentialEvaluation {
  const matching = allHalves.filter((h) => halfMatchesTicket(h, ticket))
  const otherRound = allHalves.filter((h) => String(h.toolCode) === String(ticket.toolCode) && !halfMatchesTicket(h, ticket))

  const slots = {} as Record<PartyRole, SlotEvaluation>
  const validRoles: PartyRole[] = []
  const missingRoles: PartyRole[] = []
  const revokedRoles: PartyRole[] = []
  const blockers: string[] = []

  for (const role of PARTY_ROLES) {
    const roleHalves = matching.filter((h) => h.role === role)
    const validHalves = roleHalves.filter((h) => h.status === 'valid')
    const revokedHalves = roleHalves.filter((h) => h.status === 'revoked')
    const current = pickCurrentHalf(validHalves.length > 0 ? validHalves : revokedHalves)
    let slotState: SlotEvaluation['state'] = 'missing'
    if (validHalves.length > 0) slotState = 'valid'
    else if (revokedHalves.length > 0) slotState = 'revoked'

    slots[role] = {
      role,
      label: PARTY_LABEL[role],
      state: slotState,
      half: current,
      validHalves: [...validHalves].sort((a, b) => String(b.signedAt).localeCompare(String(a.signedAt))),
      revokedHalves: [...revokedHalves].sort((a, b) => String(b.signedAt).localeCompare(String(a.signedAt))),
    }
    if (validHalves.length > 0) validRoles.push(role)
    else {
      missingRoles.push(role)
      if (revokedHalves.length > 0) {
        revokedRoles.push(role)
        blockers.push(`${PARTY_LABEL[role]}的签字已撤销，需重新签字补传后才能合成归还凭据`)
      } else {
        blockers.push(`尚缺${PARTY_LABEL[role]}的有效半签`)
      }
    }
  }

  const redemption = undefined as RedemptionRecord | undefined
  const redeemed = false // 纯评估不持有核销记录；evaluateTicket 会合并
  const complete = validRoles.length === PARTY_ROLES.length
  const state: CredentialStateCode = complete ? 'complete' : validRoles.length === 1 ? 'partial' : 'missing'
  const statusLabel = state === 'complete'
    ? '双方有效半签齐备 · 可核销'
    : state === 'partial'
      ? `仅收${PARTY_LABEL[validRoles[0]!]}半签 · 保留已收部分`
      : '尚无有效半签'
  const reminderStatus: ReminderStatus = complete ? REMINDER_SETTLED : validRoles.length === 1 ? REMINDER_PARTIAL : REMINDER_OPEN

  const now = at ? Date.parse(at) : Date.now()
  const overdue = ticket.dueAt ? !Number.isNaN(Date.parse(ticket.dueAt)) && Date.parse(ticket.dueAt) < now : false

  return {
    ticketId: ticket.ticketId,
    loanId: ticket.loanId,
    toolCode: ticket.toolCode,
    slots,
    validRoles,
    validHalfCount: validRoles.length,
    complete,
    redeemable: complete,
    redeemed,
    state,
    statusLabel,
    reminderStatus,
    missingRoles,
    revokedRoles,
    blockers,
    matchingHalves: matching,
    otherRoundHalves: otherRound,
    redemption,
    overdue,
  }
}

/** 基于台账评估某张工具票（含核销记录） */
export function evaluateTicket(state: CredentialLedger, ticketId: string, at?: string): CredentialEvaluation | undefined {
  const ticket = state.tickets[ticketId] ?? Object.values(state.tickets).find((t) => t.loanId === ticketId)
  if (!ticket) return undefined
  const evaluation = evaluateCredential(ticket, Object.values(state.halves), at)
  const redemption = state.redemptions[ticket.ticketId] ?? state.redemptions[ticket.loanId]
  if (redemption) {
    evaluation.redeemed = true
    evaluation.redeemable = false
    evaluation.state = 'redeemed'
    evaluation.statusLabel = '归还凭据已核销 · 库存已登记'
    evaluation.reminderStatus = REMINDER_SETTLED
    evaluation.redemption = redemption
  }
  return evaluation
}

// ─────────────────────────────────────────────────────────────
// 签字 / 撤销
// ─────────────────────────────────────────────────────────────

export interface SignHalfInput {
  ticketId?: string
  loanId?: string
  role?: PartyRole
  signer?: string
  signature?: string
  signedAt?: string
  at?: string
  deviceId?: string
  label?: string
  version?: number
  replacesHalfId?: string
  halfId?: string
  hash?: string
}

export interface SignHalfResult extends ActionOutcome {
  half?: HalfSignature
  receipt?: ImportReceipt
  evaluation?: CredentialEvaluation
  redemption?: RedemptionRecord
}

function resolveTicket(state: CredentialLedger, ticketIdOrLoanId?: string): LoanTicket | undefined {
  if (!ticketIdOrLoanId) return undefined
  return state.tickets[ticketIdOrLoanId] ?? Object.values(state.tickets).find((t) => t.ticketId === ticketIdOrLoanId || t.loanId === ticketIdOrLoanId)
}

/** 为工具票创建一份本方半签并收入台账（本机签字即入账，供合并与导出） */
export function signHalf(state: CredentialLedger, input: SignHalfInput): SignHalfResult {
  const ticket = resolveTicket(state, input.ticketId ?? input.loanId)
  if (!ticket) return { ok: false, code: 'TICKET_NOT_FOUND', message: '找不到对应工具票，无法签字' }
  const role: PartyRole = input.role ?? 'borrower'
  const sameRoleCount = Object.values(state.halves).filter((h) => h.ticketId === ticket.ticketId && h.role === role).length
  const version = input.version ?? sameRoleCount + 1
  const signedAt = nowISO(input.signedAt ?? input.at)
  const half = normalizeHalf({
    halfId: input.halfId ?? `H-${ticket.ticketId}-${role}-v${version}`,
    ticketId: ticket.ticketId,
    loanId: ticket.loanId,
    toolCode: ticket.toolCode,
    role,
    signer: input.signer ?? (role === 'keeper' ? ticket.keeper : ticket.borrower),
    signature: input.signature,
    signedAt,
    status: 'valid',
    version,
    deviceId: input.deviceId,
    label: input.label ?? (role === 'keeper' ? '柜侧点验凭证' : '借用人归还签字'),
    replacesHalfId: input.replacesHalfId,
    hash: input.hash,
  })
  const outcome = ingestHalf(state, half, { origin: 'sign', at: signedAt })
  if (!outcome.accepted && !outcome.duplicate) {
    return { ok: false, code: outcome.receipt.code, message: outcome.receipt.message, half }
  }
  const refreshed = refreshTicketState(state, ticket.ticketId, { at: signedAt })
  return {
    ok: true,
    message: `已生成${PARTY_LABEL[role]}半签 ${half.halfId}`,
    half,
    receipt: outcome.receipt,
    evaluation: refreshed.evaluation,
    redemption: refreshed.redemption,
  }
}

export interface RevokeHalfResult extends ActionOutcome {
  half?: HalfSignature
  evaluation?: CredentialEvaluation
}

/** 撤销（撤回）一份已签半签；撤销态不参与凭据合成 */
export function revokeHalf(
  state: CredentialLedger,
  halfId: string,
  reason?: string,
  at?: string,
): RevokeHalfResult {
  const half = state.halves[halfId] ?? Object.values(state.halves).find((h) => h.halfId === halfId)
  if (!half) return { ok: false, code: 'HALF_NOT_FOUND', message: `找不到半签 ${halfId}` }
  const time = touch(state, at)
  if (half.status === 'revoked') {
    return { ok: true, message: `半签 ${halfId} 已是撤销态`, half, evaluation: evaluateTicket(state, half.ticketId, time) }
  }
  half.status = 'revoked'
  half.revokedAt = time
  half.revokeReason = reason ?? '签字人撤销'
  state.revocations[half.halfId] = { halfId: half.halfId, at: time, reason: half.revokeReason, signer: half.signer }
  addEvent(state, 'half-revoked', `${PARTY_LABEL[half.role]} ${half.signer} 撤销半签 ${half.halfId}${reason ? `：${reason}` : ''}`, half.ticketId, {
    halfId: half.halfId, reason: half.revokeReason,
  }, time)
  const refreshed = refreshTicketState(state, half.ticketId, { at: time })
  return { ok: true, message: `半签 ${halfId} 已撤销，不再计入有效签字`, half, evaluation: refreshed.evaluation }
}

// ─────────────────────────────────────────────────────────────
// 接收 / 导入（幂等回执 + 批次续办）
// ─────────────────────────────────────────────────────────────

interface IngestOptions {
  origin?: 'import' | 'sign' | 'batch'
  fileName?: string
  batchId?: string
  at?: string
}

interface IngestOutcome {
  receipt: ImportReceipt
  accepted: boolean
  duplicate: boolean
  matched: boolean
}

function buildReceipt(
  half: HalfSignature,
  fields: {
    accepted: boolean
    duplicate: boolean
    matched: boolean
    message: string
    code?: string
    at: string
    firstAt?: string
    fileName?: string
    batchId?: string
  },
): ImportReceipt {
  return {
    key: dedupeKey(half),
    halfId: half.halfId,
    hash: half.hash,
    ticketId: half.ticketId,
    loanId: half.loanId,
    toolCode: half.toolCode,
    role: half.role,
    signer: half.signer,
    fileName: fields.fileName,
    batchId: fields.batchId,
    accepted: fields.accepted,
    duplicate: fields.duplicate,
    revoked: half.status === 'revoked',
    matched: fields.matched,
    code: fields.code,
    message: fields.message,
    at: fields.at,
    firstAt: fields.firstAt,
  }
}

/** 收入单份半签：首次回执入账；重复导入只认首次回执，绝不重复加库存 */
function ingestHalf(state: CredentialLedger, half: HalfSignature, options: IngestOptions = {}): IngestOutcome {
  const at = nowISO(options.at)
  touch(state, at)
  const key = dedupeKey(half)
  const problems = validateHalf(half)

  const ticket = resolveTicket(state, half.ticketId) ?? resolveTicket(state, half.loanId)
  const matched = Boolean(ticket) && ticket ? halfMatchesTicket(half, ticket) : false

  // 1) 重复导入：已入账的首次回执永久为准；被拒收的回执不阻挡条件补齐后的重新接收
  const firstReceipt = state.receipts[key]
  const existingHalf = state.halves[half.halfId]
  const alreadyReceived = Boolean(existingHalf || (firstReceipt && firstReceipt.accepted))
  if (alreadyReceived) {
    let canonical: ImportReceipt
    if (firstReceipt && firstReceipt.accepted) {
      canonical = firstReceipt
    } else if (existingHalf) {
      const existingTicket = resolveTicket(state, existingHalf.ticketId ?? existingHalf.loanId)
      canonical = buildReceipt(existingHalf, {
        accepted: true,
        duplicate: false,
        matched: existingTicket ? halfMatchesTicket(existingHalf, existingTicket) : false,
        message: '首次回执',
        at: existingHalf.signedAt,
      })
    } else {
      canonical = firstReceipt as ImportReceipt
    }
    const receipt = buildReceipt(half, {
      accepted: false,
      duplicate: true,
      matched: canonical.matched,
      message: `重复导入：${PARTY_LABEL[half.role]}半签 ${half.halfId} 的首次回执已于 ${canonical.at} 登记，本次只认首次回执，不重复入账`,
      code: 'DUPLICATE_HALF',
      at,
      firstAt: canonical.at,
      fileName: options.fileName,
      batchId: options.batchId,
    })
    addEvent(state, 'duplicate-import', `重复导入 ${PARTY_LABEL[half.role]}半签 ${half.halfId}，沿用首次回执（${canonical.at}）`, half.ticketId, {
      halfId: half.halfId, key, firstAt: canonical.at, fileName: options.fileName,
    }, at)
    return { receipt, accepted: false, duplicate: true, matched: canonical.matched }
  }

  // 2) 结构 / 归属校验
  if (problems.length > 0) {
    const receipt = buildReceipt(half, {
      accepted: false, duplicate: false, matched,
      message: `半签无法接收：${problems.join('、')}`, code: 'INVALID_HALF', at,
      fileName: options.fileName, batchId: options.batchId,
    })
    state.receipts[key] = receipt
    addEvent(state, 'import-rejected', `半签 ${half.halfId} 被拒收：${problems.join('、')}`, half.ticketId, undefined, at)
    return { receipt, accepted: false, duplicate: false, matched }
  }

  if (!ticket) {
    const receipt = buildReceipt(half, {
      accepted: false, duplicate: false, matched: false,
      message: `找不到工具票 ${half.ticketId || half.loanId}（${half.toolCode}），请先开立同一次借出的工具票`,
      code: 'TICKET_NOT_FOUND', at, fileName: options.fileName, batchId: options.batchId,
    })
    state.receipts[key] = receipt
    addEvent(state, 'import-rejected', `半签 ${half.halfId} 未匹配到工具票 ${half.ticketId}`, half.ticketId, undefined, at)
    return { receipt, accepted: false, duplicate: false, matched: false }
  }

  if (!matched) {
    const receipt = buildReceipt(half, {
      accepted: false, duplicate: false, matched: false,
      message: `半签归属不一致：${half.toolCode} / ${half.ticketId} 与工具票 ${ticket.ticketId}（${ticket.toolCode}，第 ${ticket.round} 轮）不是同一把工具同一次借出，不能补齐本轮`,
      code: 'LOAN_MISMATCH', at, fileName: options.fileName, batchId: options.batchId,
    })
    state.receipts[key] = receipt
    // 仍留存半签原件便于追溯，但不参与本轮评估
    state.halves[half.halfId] = half
    addEvent(state, 'import-mismatch', `半签 ${half.halfId} 与工具票 ${ticket.ticketId} 非同一次借出，已隔离不参与合成`, half.ticketId, {
      halfTool: half.toolCode, ticketTool: ticket.toolCode, halfTicket: half.ticketId, ticketId: ticket.ticketId,
    }, at)
    return { receipt, accepted: false, duplicate: false, matched: false }
  }

  // 3) 首次接收入账（撤销态同样留存，用于追溯与阻断核销）
  state.halves[half.halfId] = half
  if (half.status === 'revoked') {
    state.revocations[half.halfId] = { halfId: half.halfId, at: half.revokedAt ?? at, reason: half.revokeReason, signer: half.signer }
  }
  const message = half.status === 'revoked'
    ? `收到${PARTY_LABEL[half.role]}半签 ${half.halfId}，但该签字已撤销，不计入有效签字`
    : `首次回执：已接收${PARTY_LABEL[half.role]}半签 ${half.halfId}（${half.signer}，${dayPart(half.signedAt)}）`
  const receipt = buildReceipt(half, {
    accepted: true, duplicate: false, matched: true, message, at,
    fileName: options.fileName, batchId: options.batchId,
  })
  state.receipts[key] = receipt
  addEvent(
    state,
    options.origin === 'sign' ? 'half-signed' : half.status === 'revoked' ? 'revoked-half-received' : 'half-imported',
    message,
    ticket.ticketId,
    { halfId: half.halfId, role: half.role, status: half.status, fileName: options.fileName },
    at,
  )
  return { receipt, accepted: true, duplicate: false, matched: true }
}

export interface ImportFileOptions {
  autoRedeem?: boolean
  batchId?: string
  fileName?: string
  at?: string
}

/** 导入一个离线归还文件（JSON 文本或已解析对象），返回逐半签回执与合并结果 */
export function importExchangeFile(
  state: CredentialLedger,
  source: string | CredentialFile | unknown,
  options: ImportFileOptions = {},
): ImportExchangeResult {
  const at = nowISO(options.at)
  const parsed = parseCredentialFile(source)
  if (options.fileName) parsed.fileName = options.fileName
  const receipts: ImportReceipt[] = []
  const affected = new Set<string>()
  const redemptions: RedemptionRecord[] = []

  // 文件可能携带工具票快照（下一班手机下载归还文件时本地尚无票档）
  if (parsed.ticket && (parsed.ticket.ticketId || parsed.ticket.loanId) && parsed.ticket.toolCode) {
    const snap = parsed.ticket
    const snapId = snap.ticketId ?? snap.loanId ?? ''
    const snapToolCode = snap.toolCode as string
    if (snapId && snapToolCode && !state.tickets[snapId] && !Object.values(state.tickets).some((t) => t.loanId === (snap.loanId ?? snapId))) {
      createTicket(state, {
        ticketId: snap.ticketId || snap.loanId,
        loanId: snap.loanId,
        toolCode: snapToolCode,
        toolName: snap.toolName,
        borrower: snap.borrower || '未登记借用人',
        keeper: snap.keeper || parsed.exporter?.name || '库管',
        shift: snap.shift,
        borrowedAt: snap.borrowedAt,
        dueAt: snap.dueAt,
        returnedAt: snap.returnedAt,
        quantity: snap.quantity,
        round: snap.round,
        at,
        note: snap.note ?? '由离线归还文件快照建立',
      })
    }
  }

  // 先处理撤销通知（可能先于 / 晚于半签到达）
  for (const notice of parsed.revocations) {
    const existing = state.halves[notice.halfId] ?? Object.values(state.halves).find((h) => h.halfId === notice.halfId)
    state.revocations[notice.halfId] = notice
    if (existing && existing.status === 'valid') {
      existing.status = 'revoked'
      existing.revokedAt = notice.at
      existing.revokeReason = notice.reason
      addEvent(state, 'half-revoked', `按撤销通知撤销半签 ${notice.halfId}${notice.reason ? `：${notice.reason}` : ''}`, existing.ticketId, undefined, notice.at)
      affected.add(existing.ticketId)
    } else {
      addEvent(state, 'revocation-received', `收到半签 ${notice.halfId} 的撤销通知（原件尚未到达或已撤销）`, undefined, undefined, notice.at)
    }
  }

  for (const half of parsed.halves) {
    const outcome = ingestHalf(state, half, {
      origin: 'import',
      fileName: parsed.fileName ?? options.fileName,
      batchId: options.batchId ?? parsed.batchId,
      at,
    })
    receipts.push(outcome.receipt)
    const ticketId = outcome.receipt.ticketId
    if (state.tickets[ticketId] || Object.values(state.tickets).some((t) => t.loanId === ticketId)) {
      const resolved = resolveTicket(state, ticketId)
      if (resolved) affected.add(resolved.ticketId)
    }
  }

  const evaluations: Record<string, CredentialEvaluation> = {}
  for (const ticketId of affected) {
    const refreshed = refreshTicketState(state, ticketId, { at, autoRedeem: options.autoRedeem ?? true })
    if (refreshed.evaluation) evaluations[ticketId] = refreshed.evaluation
    if (refreshed.redemption) redemptions.push(refreshed.redemption)
  }
  // 撤销通知可能影响已有票
  for (const notice of parsed.revocations) {
    const half = state.halves[notice.halfId]
    if (half) {
      const refreshed = refreshTicketState(state, half.ticketId, { at, autoRedeem: options.autoRedeem ?? true })
      if (refreshed.evaluation) evaluations[half.ticketId] = refreshed.evaluation
      if (refreshed.redemption) redemptions.push(refreshed.redemption)
    }
  }

  const acceptedCount = receipts.filter((r) => r.accepted).length
  const duplicateCount = receipts.filter((r) => r.duplicate).length
  const rejectedCount = receipts.filter((r) => !r.accepted && !r.duplicate).length
  const message = `归还文件已接收：首次入账 ${acceptedCount} 份，重复回执 ${duplicateCount} 份，未接收 ${rejectedCount} 份`

  return {
    ok: rejectedCount === 0,
    message,
    file: parsed,
    receipts,
    affectedTicketIds: [...affected],
    evaluations,
    redemptions,
  }
}

// ─────────────────────────────────────────────────────────────
// 核销（恰好一次库存入账）与待办更新
// ─────────────────────────────────────────────────────────────

export interface RefreshOptions {
  at?: string
  autoRedeem?: boolean
}

/** 依据当前半签重算凭据、刷新催还待办；齐备时自动核销 */
export function refreshTicketState(state: CredentialLedger, ticketId: string, options: RefreshOptions = {}): {
  evaluation?: CredentialEvaluation
  redemption?: RedemptionRecord
} {
  const at = nowISO(options.at)
  const ticket = state.tickets[ticketId] ?? Object.values(state.tickets).find((t) => t.loanId === ticketId)
  if (!ticket) return {}
  const evaluation = evaluateTicket(state, ticket.ticketId, at)
  if (!evaluation) return {}

  if (evaluation.redeemed) {
    ticket.stage = '已核销'
  } else if (evaluation.complete) {
    ticket.stage = '齐备待核销'
  } else if (evaluation.validHalfCount === 1) {
    ticket.stage = '归还核验中'
  } else {
    ticket.stage = '借出中'
  }

  // 催还待办随实物交割结果更新
  let todo = state.todos[ticket.ticketId] ?? Object.values(state.todos).find((t) => t.ticketId === ticket.ticketId)
  if (!todo) {
    todo = {
      todoId: `TODO-${ticket.ticketId}`,
      ticketId: ticket.ticketId,
      loanId: ticket.loanId,
      toolCode: ticket.toolCode,
      borrower: ticket.borrower,
      dueAt: ticket.dueAt,
      status: REMINDER_OPEN,
      receivedRoles: [],
      updatedAt: at,
      history: [{ at, text: '催还待办补建', status: REMINDER_OPEN }],
    }
    state.todos[ticket.ticketId] = todo
  }
  if (todo.status !== evaluation.reminderStatus) {
    const transitionText = reminderTransitionText(todo.status, evaluation.reminderStatus, evaluation)
    todo.history.push({ at, text: transitionText, status: evaluation.reminderStatus })
    addEvent(state, 'reminder-updated', `催还待办 ${todo.todoId}：「${todo.status}」→「${evaluation.reminderStatus}」。${transitionText}`, ticket.ticketId, {
      from: todo.status, to: evaluation.reminderStatus,
    }, at)
    todo.status = evaluation.reminderStatus
  }
  todo.receivedRoles = evaluation.validRoles
  todo.updatedAt = at
  state.todos[ticket.ticketId] = todo

  let redemption: RedemptionRecord | undefined
  if (options.autoRedeem !== false && evaluation.complete && !evaluation.redeemed) {
    const result = redeemTicket(state, ticket.ticketId, { at })
    if (result.ok && result.redemption) redemption = result.redemption
  }
  return { evaluation: evaluateTicket(state, ticket.ticketId, at), redemption }
}

function reminderTransitionText(from: ReminderStatus, to: ReminderStatus, eval_: CredentialEvaluation): string {
  if (to === REMINDER_SETTLED) return '库管与借用人双方有效半签齐备，实物归还核验成立，催还交清'
  if (to === REMINDER_PARTIAL) {
    const role = eval_.validRoles[0] ? PARTY_LABEL[eval_.validRoles[0]] : '一方'
    return `已收到${role}半签并保留已收部分；尚缺${eval_.missingRoles.map((r) => PARTY_LABEL[r]).join('、')}签字，催还不能标记交清`
  }
  if (from === REMINDER_PARTIAL) return '有效半签状态变化，待办回到催还中'
  return '等待双方半签'
}

export interface RedeemResult extends ActionOutcome {
  redemption?: RedemptionRecord
  stockBefore?: number
  stockAfter?: number
  duplicate?: boolean
  evaluation?: CredentialEvaluation
}

/**
 * 核销归还凭据：双方有效半签必须对应同一工具同一次借出。
 * 每张工具票只产生一条核销记录、库存只加一次；重复核销返回首次记录。
 */
export function redeemTicket(state: CredentialLedger, ticketId: string, options: { at?: string } = {}): RedeemResult {
  const at = nowISO(options.at)
  const ticket = state.tickets[ticketId] ?? Object.values(state.tickets).find((t) => t.loanId === ticketId)
  if (!ticket) return { ok: false, code: 'TICKET_NOT_FOUND', message: `找不到工具票 ${ticketId}` }

  const existing = state.redemptions[ticket.ticketId] ?? state.redemptions[ticket.loanId]
  if (existing) {
    return {
      ok: true,
      duplicate: true,
      code: 'ALREADY_REDEEMED',
      message: `该归还凭据已于 ${existing.redeemedAt} 首次核销（回执 ${existing.redemptionId}），重复核销只认首次记录，库存不重复增加`,
      redemption: { ...existing, duplicate: true },
      stockBefore: existing.stockBefore,
      stockAfter: existing.stockAfter,
      evaluation: evaluateTicket(state, ticket.ticketId, at),
    }
  }

  const evaluation = evaluateTicket(state, ticket.ticketId, at)
  if (!evaluation || !evaluation.complete) {
    return {
      ok: false,
      code: 'CREDENTIAL_INCOMPLETE',
      message: `归还凭据未齐，不能核销：${evaluation?.blockers.join('；') ?? '缺少双方半签'}`,
      evaluation,
    }
  }

  const keeperHalf = evaluation.slots.keeper.half
  const borrowerHalf = evaluation.slots.borrower.half
  if (!keeperHalf || !borrowerHalf) {
    return { ok: false, code: 'CREDENTIAL_INCOMPLETE', message: '缺少库管或借用人的有效签字' }
  }

  const quantity = ticket.quantity > 0 ? ticket.quantity : 1
  const inventory = state.inventory[ticket.toolCode] ?? { toolCode: ticket.toolCode, toolName: ticket.toolName ?? ticket.toolCode, stock: 0, total: 0 }
  const stockBefore = inventory.stock
  const stockAfter = stockBefore + quantity
  const updatedInventory: ToolInventoryItem = {
    ...inventory,
    toolName: inventory.toolName || ticket.toolName || ticket.toolCode,
    stock: stockAfter,
    total: Math.max(inventory.total, stockAfter),
    updatedAt: at,
  }
  state.inventory[ticket.toolCode] = updatedInventory

  const redemption: RedemptionRecord = {
    redemptionId: `RDM-${ticket.ticketId}`,
    ticketId: ticket.ticketId,
    loanId: ticket.loanId,
    toolCode: ticket.toolCode,
    quantity,
    keeperHalfId: keeperHalf.halfId,
    borrowerHalfId: borrowerHalf.halfId,
    receiptKeys: [dedupeKey(keeperHalf), dedupeKey(borrowerHalf)],
    redeemedAt: at,
    stockBefore,
    stockAfter,
  }
  state.redemptions[ticket.ticketId] = redemption

  ticket.stage = '已核销'
  ticket.returnedAt = ticket.returnedAt ?? at

  const todo = state.todos[ticket.ticketId]
  if (todo) {
    if (todo.status !== REMINDER_SETTLED) {
      todo.history.push({ at, text: '双方有效半签齐备并完成核销，实物归还登记入库，催还待办交清', status: REMINDER_SETTLED })
    }
    todo.status = REMINDER_SETTLED
    todo.receivedRoles = ['keeper', 'borrower']
    todo.updatedAt = at
  }

  const loan = state.loans[ticket.loanId]
  if (loan) loan.status = '已归还'

  addEvent(state, 'credential-redeemed',
    `${ticket.toolCode} 第 ${ticket.round} 轮归还凭据核销成立：库管签 ${keeperHalf.halfId}、借用人签 ${borrowerHalf.halfId}；库存 ${stockBefore} → ${stockAfter}（+${quantity}），催还交清`,
    ticket.ticketId,
    { redemptionId: redemption.redemptionId, stockBefore, stockAfter, keeperHalfId: keeperHalf.halfId, borrowerHalfId: borrowerHalf.halfId },
    at)

  touch(state, at)
  return {
    ok: true,
    message: `${ticket.toolCode} 归还凭据已核销：双方有效签字对应同一次借出，库存 +${quantity}（${stockBefore} → ${stockAfter}），催还待办已交清`,
    redemption,
    stockBefore,
    stockAfter,
    evaluation: evaluateTicket(state, ticket.ticketId, at),
  }
}

// ─────────────────────────────────────────────────────────────
// 导出离线归还文件
// ─────────────────────────────────────────────────────────────

export interface ExportFileInput {
  ticketId?: string
  loanId?: string
  /** 指定半签；缺省时取该角色最新有效半签，没有则现场签字 */
  halfId?: string
  role?: PartyRole
  /** 现场签字时使用的签字人 / 设备 */
  signer?: string
  deviceId?: string
  includeHistory?: boolean
  at?: string
}

export interface ExportFileResult {
  ok: boolean
  message: string
  filename: string
  content: string
  file: CredentialFile
  half?: HalfSignature
}

function filenameFor(toolCode: string, ticketId: string, role: PartyRole): string {
  const stamp = dayPart()
  const party = role === 'keeper' ? '库管点验凭证' : '借用人签字包'
  return `${toolCode}-${party}-${ticketId}-${stamp}.json`.replace(/[\\/:*?"<>|\s]+/g, '_')
}

/** 导出某一方的归还文件（库管柜侧点验凭证 / 借用人签字打包） */
export function exportHalfFile(state: CredentialLedger, input: ExportFileInput): ExportFileResult {
  const ticket = resolveTicket(state, input.ticketId ?? input.loanId)
  if (!ticket) return { ok: false, message: '找不到工具票，无法导出归还文件', filename: '', content: '', file: createCredentialFile({ halves: [] }) }
  const role: PartyRole = input.role ?? 'keeper'

  let half: HalfSignature | undefined
  if (input.halfId) {
    half = state.halves[input.halfId] ?? Object.values(state.halves).find((h) => h.halfId === input.halfId)
  } else {
    const candidates = Object.values(state.halves)
      .filter((h) => halfMatchesTicket(h, ticket) && h.role === role && h.status === 'valid')
      .sort((a, b) => String(b.signedAt).localeCompare(String(a.signedAt)))
    half = candidates[0]
  }
  if (!half) {
    const signed = signHalf(state, {
      ticketId: ticket.ticketId,
      role,
      signer: input.signer,
      deviceId: input.deviceId,
      signedAt: input.at,
    })
    if (!signed.ok || !signed.half) return { ok: false, message: signed.message, filename: '', content: '', file: createCredentialFile({ halves: [] }) }
    half = signed.half
  }

  const halves = input.includeHistory
    ? Object.values(state.halves).filter((h) => halfMatchesTicket(h, ticket) && h.role === role).sort((a, b) => a.signedAt.localeCompare(b.signedAt))
    : [half]
  const kind: CredentialFile['kind'] = role === 'keeper' ? 'voucher' : 'half-package'
  const file = createCredentialFile({
    halves,
    kind,
    ticket: {
      ticketId: ticket.ticketId, loanId: ticket.loanId, toolCode: ticket.toolCode, toolName: ticket.toolName,
      borrower: ticket.borrower, keeper: ticket.keeper, shift: ticket.shift, borrowedAt: ticket.borrowedAt,
      dueAt: ticket.dueAt, quantity: ticket.quantity, round: ticket.round,
    },
    exporter: { role, deviceId: input.deviceId, name: half.signer },
    exportedAt: input.at,
    fileName: filenameFor(ticket.toolCode, ticket.ticketId, role),
  })
  const filename = file.fileName ?? filenameFor(ticket.toolCode, ticket.ticketId, role)
  file.fileName = filename
  const content = stringifyCredentialFile(file)
  addEvent(state, 'file-exported', `导出${PARTY_LABEL[role]}归还文件 ${filename}（半签 ${half.halfId}）`, ticket.ticketId, { filename, halfId: half.halfId }, input.at)
  touch(state, input.at)
  return { ok: true, message: `已导出${PARTY_LABEL[role]}归还文件 ${filename}`, filename, content, file, half }
}

/** 库管导出柜侧点验凭证（供下一班下载归还文件） */
export function exportKeeperVoucher(state: CredentialLedger, input: Omit<ExportFileInput, 'role'> = {}): ExportFileResult {
  return exportHalfFile(state, { ...input, role: 'keeper' })
}

/** 借用人把手中签字打包带回（离线导入柜侧） */
export function exportBorrowerPack(state: CredentialLedger, input: Omit<ExportFileInput, 'role'> = {}): ExportFileResult {
  return exportHalfFile(state, { ...input, role: 'borrower' })
}

// ─────────────────────────────────────────────────────────────
// 接收批次（中断续办）
// ─────────────────────────────────────────────────────────────

export interface BatchFileInput {
  fileName: string
  content: string | unknown
}

/** 建立接收批次并暂存每个文件原文 */
export function startImportBatch(state: CredentialLedger, files: BatchFileInput[], batchId?: string, at?: string): ImportBatchState {
  const time = nowISO(at)
  const id = batchId ?? token('BATCH')
  const existing = state.batches[id]
  if (existing) return existing
  const batch: ImportBatchState = {
    batchId: id,
    status: 'processing',
    total: files.length,
    processed: 0,
    items: files.map((f) => ({
      fileName: f.fileName || '未命名归还文件.json',
      status: 'pending',
      message: '等待接收',
      receiptCount: 0,
      content: typeof f.content === 'string' ? f.content : JSON.stringify(f.content),
    })),
    createdAt: time,
    updatedAt: time,
  }
  state.batches[id] = batch
  addEvent(state, 'batch-started', `开始接收 ${files.length} 个归还文件（批次 ${id}）`, undefined, { batchId: id, total: files.length }, time)
  return batch
}

function processBatchItem(state: CredentialLedger, batch: ImportBatchState, item: ImportBatchItem, at?: string): ImportExchangeResult | undefined {
  let result: ImportExchangeResult | undefined
  try {
    result = importExchangeFile(state, item.content ?? '{}', { batchId: batch.batchId, fileName: item.fileName, at })
    item.receiptCount = result.receipts.length
    const hasReject = result.receipts.some((r) => !r.accepted && !r.duplicate)
    item.status = hasReject ? 'failed' : 'done'
    item.message = result.message
  } catch (error) {
    item.status = 'failed'
    item.message = error instanceof Error ? error.message : '文件接收失败'
  }
  batch.processed = batch.items.filter((i) => i.status === 'done' || i.status === 'failed').length
  batch.updatedAt = nowISO(at)
  if (batch.processed >= batch.total) {
    batch.status = batch.items.some((i) => i.status === 'failed') ? 'failed' : 'done'
    addEvent(state, 'batch-finished', `批次 ${batch.batchId} 接收完成：${batch.processed}/${batch.total}`, undefined, { batchId: batch.batchId }, at)
  }
  return result
}

/** 处理批次中的下一个「待接收」文件（按顺序；失败文件留待续办重试） */
export function processNextBatchItem(
  state: CredentialLedger,
  batchId: string,
  at?: string,
): { batch?: ImportBatchState; item?: ImportBatchItem; result?: ImportExchangeResult } {
  const batch = state.batches[batchId]
  if (!batch) return {}
  const item = batch.items.find((i) => i.status === 'pending')
  if (!item) {
    batch.status = batch.items.some((i) => i.status === 'failed') ? 'failed' : 'done'
    batch.updatedAt = nowISO(at)
    return { batch }
  }
  const result = processBatchItem(state, batch, item, at)
  return { batch, item, result }
}

/** 一次性跑完整个批次（测试 / 无进度 UI 使用；失败文件不阻断后续文件） */
export function runImportBatch(state: CredentialLedger, files: BatchFileInput[], batchId?: string, at?: string): {
  batch: ImportBatchState
  results: ImportExchangeResult[]
} {
  const batch = startImportBatch(state, files, batchId, at)
  const results: ImportExchangeResult[] = []
  for (;;) {
    const outcome = processNextBatchItem(state, batch.batchId, at)
    if (!outcome.item) break
    if (outcome.result) results.push(outcome.result)
  }
  return { batch: state.batches[batch.batchId], results }
}

/** 中断后续办：按顺序处理剩余 pending 与此前 failed 的文件（每份本轮只处理一次；重复内容凭首次回执幂等） */
export function resumeImportBatch(state: CredentialLedger, batchId: string, at?: string): ImportBatchState | undefined {
  const batch = state.batches[batchId]
  if (!batch) return undefined
  if (batch.status === 'done') return batch
  batch.status = 'processing'
  const targets = batch.items.filter((i) => i.status === 'pending' || i.status === 'failed')
  for (const item of targets) {
    processBatchItem(state, batch, item, at)
  }
  batch.status = batch.items.some((i) => i.status === 'failed') ? 'failed' : 'done'
  addEvent(state, 'batch-resumed', `批次 ${batchId} 已续办完成`, undefined, { batchId }, at)
  return state.batches[batchId]
}

/** 标记批次中断（例如页面关闭），用于 UI 提示续办 */
export function markBatchInterrupted(state: CredentialLedger, batchId: string, at?: string): ImportBatchState | undefined {
  const batch = state.batches[batchId]
  if (!batch || batch.status === 'done') return batch
  batch.status = 'interrupted'
  batch.updatedAt = nowISO(at)
  return batch
}

// ─────────────────────────────────────────────────────────────
// 催还待办列表
// ─────────────────────────────────────────────────────────────

export function listReminders(state: CredentialLedger): ReminderTodo[] {
  return Object.values(state.todos).sort((a, b) => {
    const due = String(a.dueAt ?? '').localeCompare(String(b.dueAt ?? ''))
    if (due !== 0) return due
    return a.ticketId.localeCompare(b.ticketId)
  })
}

export function getReminder(state: CredentialLedger, ticketId: string): ReminderTodo | undefined {
  return state.todos[ticketId] ?? Object.values(state.todos).find((t) => t.ticketId === ticketId || t.loanId === ticketId)
}

/** 重新投影全部待办（不自动核销也可，这里保持与导入一致的自动核销策略） */
export function syncAllReminders(state: CredentialLedger, at?: string): ReminderTodo[] {
  for (const ticket of Object.values(state.tickets)) {
    refreshTicketState(state, ticket.ticketId, { at })
  }
  return listReminders(state)
}

// ─────────────────────────────────────────────────────────────
// 下一班领用前核验（原次交回是否成立）
// ─────────────────────────────────────────────────────────────

export interface PreIssueOptions {
  at?: string
  /** 排除的工具票（例如正在发放的新一轮票本身） */
  excludeTicketId?: string
  /** 锚定某张具体工具票（如交接详情页）：核验该轮原次交回，而不是工具最新一轮 */
  anchorTicketId?: string
}

/**
 * 发放 T7 给下一班之前，核清该工具最近一轮借出的原次交回是否成立：
 * 最近工具票的双方有效半签齐备（或已核销）才放行；
 * 仅有一方 / 撤销签字迟到时阻断并给出缺失方。
 * 传入 anchorTicketId 时改为核验指定工具票（交接详情页场景）。
 */
export function preIssueCheck(state: CredentialLedger, toolCode: string, options: PreIssueOptions = {}): IssueGate {
  const at = nowISO(options.at)
  const code = asString(toolCode) ?? ''
  const allForTool = Object.values(state.tickets).filter((t) => t.toolCode === code)
  const tickets = allForTool
    .filter((t) => t.ticketId !== options.excludeTicketId && t.loanId !== options.excludeTicketId)
    .sort((a, b) => b.round - a.round || String(b.createdAt).localeCompare(String(a.createdAt)))
  const anchored = options.anchorTicketId
    ? state.tickets[options.anchorTicketId] ??
      Object.values(state.tickets).find((t) => t.ticketId === options.anchorTicketId || t.loanId === options.anchorTicketId)
    : undefined
  const prior = anchored ?? tickets[0]
  const stock = state.inventory[code]

  if (!prior) {
    return {
      allowed: true, toolCode: code, checkedAt: at, reason: `${code} 没有历史借单，可直接发放`,
      missingRoles: [], blockedByRevoked: false, stock,
    }
  }

  const evaluation = evaluateTicket(state, prior.ticketId, at)
  const established = Boolean(evaluation?.redeemed || evaluation?.complete)
  const blockedByRevoked = Boolean(evaluation?.revokedRoles.length)

  if (established) {
    return {
      allowed: true, toolCode: code, checkedAt: at, priorTicket: prior, evaluation, stock,
      reason: evaluation?.redeemed
        ? `上一轮 ${prior.ticketId} 的归还凭据已核销，双方有效签字齐备，原次交回成立，可以发放`
        : `上一轮 ${prior.ticketId} 双方有效半签已齐备，原次交回成立，可以发放`,
      missingRoles: [], blockedByRevoked: false,
    }
  }

  const missingText = (evaluation?.missingRoles ?? []).map((r) => PARTY_LABEL[r]).join('、') || '双方'
  const revokeText = blockedByRevoked
    ? `；注意：${(evaluation?.revokedRoles ?? []).map((r) => PARTY_LABEL[r]).join('、')}曾撤销的半签已到达但无效，需补传新的有效签字`
    : ''
  return {
    allowed: false, toolCode: code, checkedAt: at, priorTicket: prior, evaluation, stock,
    reason: `发放前核验未通过：${code} 上一轮工具票 ${prior.ticketId} 仅有 ${evaluation?.validRoles.map((r) => PARTY_LABEL[r]).join('、') || '零份'}有效半签，尚缺${missingText}${revokeText}，原次交回不能认定成立`,
    missingRoles: evaluation?.missingRoles ?? ['keeper', 'borrower'],
    blockedByRevoked,
  }
}

export interface IssueNextShiftInput {
  toolCode: string
  borrower: string
  keeper?: string
  shift?: string
  at?: string
  /** 库管确认在原次交回未核清时强制发放（会留警示事件与 gatePassed=false） */
  force?: boolean
  note?: string
  /** 锚定要核验的上一轮工具票（交接详情页发放时传入当前票号） */
  anchorTicketId?: string
}

export interface IssueNextShiftResult extends ActionOutcome {
  ticket?: LoanTicket
  loan?: LoanOrder
  gate?: IssueGate
}

/** 把工具发给下一班：先做原次交回核验，通过后开立新一轮借单 */
export function issueNextShiftLoan(state: CredentialLedger, input: IssueNextShiftInput): IssueNextShiftResult {
  const at = nowISO(input.at)
  const gate = preIssueCheck(state, input.toolCode, { at, anchorTicketId: input.anchorTicketId })
  if (!gate.allowed && !input.force) {
    addEvent(state, 'issue-blocked', `发放 ${input.toolCode} 给 ${input.borrower} 被阻断：${gate.reason}`, gate.priorTicket?.ticketId, {
      toolCode: input.toolCode, borrower: input.borrower, missingRoles: gate.missingRoles,
    }, at)
    return { ok: false, code: 'PRIOR_RETURN_NOT_VERIFIED', message: gate.reason, gate }
  }

  const prior = gate.priorTicket
  const round = prior ? prior.round + 1 : Object.values(state.tickets).filter((t) => t.toolCode === input.toolCode).length + 1
  const datePart = dayPart(at).replace(/-/g, '')
  const ticketId = `${input.toolCode}-LOAN-${datePart}-${String(round).padStart(2, '0')}`
  const created = createTicket(state, {
    ticketId,
    loanId: ticketId,
    toolCode: input.toolCode,
    toolName: gate.stock?.toolName ?? prior?.toolName,
    borrower: input.borrower,
    keeper: input.keeper ?? prior?.keeper ?? '库管',
    shift: input.shift,
    borrowedAt: at,
    round,
    at,
    note: input.note ?? (input.force && !gate.allowed ? '库管强制发放：原次交回当时未核清' : `下一班领用，关联上一轮 ${prior?.ticketId ?? '无'}`),
  })
  if (!created.ok || !created.ticket || !created.loan) {
    return { ok: false, message: created.message, gate }
  }
  created.loan.gatePassed = gate.allowed
  created.loan.gateNote = gate.allowed ? gate.reason : `强制发放：${gate.reason}`
  created.loan.linkedPriorTicketId = prior?.ticketId
  state.loans[ticketId] = created.loan

  addEvent(
    state,
    input.force && !gate.allowed ? 'loan-issued-forced' : 'loan-issued',
    `已把 ${input.toolCode} 发给下一班 ${input.borrower}（新借单 ${ticketId}）；原次核验：${gate.allowed ? '通过' : '未通过但强制发放'}`,
    ticketId,
    { gateAllowed: gate.allowed, priorTicketId: prior?.ticketId },
    at,
  )
  touch(state, at)
  return {
    ok: true,
    message: gate.allowed
      ? `原次交回已核清，${input.toolCode} 已发放给 ${input.borrower}，新借单 ${ticketId}`
      : `已强制发放 ${input.toolCode} 给 ${input.borrower}（借单 ${ticketId}），原次未核清事项已留痕`,
    ticket: created.ticket,
    loan: created.loan,
    gate,
  }
}

// ─────────────────────────────────────────────────────────────
// 追溯：一张借单 / 一张工具票的双方有效签字
// ─────────────────────────────────────────────────────────────

export function getTicketTrace(state: CredentialLedger, ticketId: string): TicketTrace | undefined {
  const ticket = state.tickets[ticketId] ?? Object.values(state.tickets).find((t) => t.ticketId === ticketId || t.loanId === ticketId)
  if (!ticket) return undefined
  const evaluation = evaluateTicket(state, ticket.ticketId)
  if (!evaluation) return undefined
  const halves = Object.values(state.halves)
    .filter((h) => halfMatchesTicket(h, ticket))
    .sort((a, b) => String(a.signedAt).localeCompare(String(b.signedAt)) || a.halfId.localeCompare(b.halfId))
  const validSignatures: Partial<Record<PartyRole, HalfSignature>> = {}
  for (const role of PARTY_ROLES) {
    const current = evaluation.slots[role].half
    if (current && current.status === 'valid') validSignatures[role] = current
  }
  const events = state.events
    .filter((e) => e.ticketId === ticket.ticketId || e.ticketId === ticket.loanId)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
  const loans = Object.values(state.loans).filter((l) => l.ticketId === ticket.ticketId || l.loanId === ticket.loanId || l.linkedPriorTicketId === ticket.ticketId)
  return {
    ticket,
    evaluation,
    halves,
    validSignatures,
    revokedSignatures: halves.filter((h) => h.status === 'revoked'),
    redemption: state.redemptions[ticket.ticketId] ?? state.redemptions[ticket.loanId],
    todo: state.todos[ticket.ticketId] ?? getReminder(state, ticket.ticketId),
    events,
    loans,
  }
}

/** 已发出的借单也能追到双方各自的有效签字 */
export function getLoanTrace(state: CredentialLedger, loanId: string): TicketTrace | undefined {
  const loan = state.loans[loanId] ?? Object.values(state.loans).find((l) => l.loanId === loanId || l.ticketId === loanId)
  if (!loan) return getTicketTrace(state, loanId)
  return getTicketTrace(state, loan.ticketId)
}

export function getToolRounds(state: CredentialLedger, toolCode: string): TicketTrace[] {
  return Object.values(state.tickets)
    .filter((t) => t.toolCode === toolCode)
    .sort((a, b) => b.round - a.round)
    .map((t) => getTicketTrace(state, t.ticketId))
    .filter((t): t is TicketTrace => Boolean(t))
}

// ─────────────────────────────────────────────────────────────
// 有状态门面（便于面向对象调用 / 测试）
// ─────────────────────────────────────────────────────────────

export class CredentialExchange {
  state: CredentialLedger

  constructor(state?: CredentialLedger) {
    this.state = state ?? createLedger()
  }

  createTicket(input: CreateTicketInput): CreateTicketResult {
    return createTicket(this.state, input)
  }

  signHalf(input: SignHalfInput): SignHalfResult {
    return signHalf(this.state, input)
  }

  revokeHalf(halfId: string, reason?: string, at?: string): RevokeHalfResult {
    return revokeHalf(this.state, halfId, reason, at)
  }

  importFile(source: string | CredentialFile | unknown, options?: ImportFileOptions): ImportExchangeResult {
    return importExchangeFile(this.state, source, options)
  }

  exportHalfFile(input: ExportFileInput): ExportFileResult {
    return exportHalfFile(this.state, input)
  }

  exportKeeperVoucher(input: Omit<ExportFileInput, 'role'> = {}): ExportFileResult {
    return exportKeeperVoucher(this.state, input)
  }

  exportBorrowerPack(input: Omit<ExportFileInput, 'role'> = {}): ExportFileResult {
    return exportBorrowerPack(this.state, input)
  }

  evaluate(ticketId: string, at?: string): CredentialEvaluation | undefined {
    return evaluateTicket(this.state, ticketId, at)
  }

  redeem(ticketId: string, options?: { at?: string }): RedeemResult {
    return redeemTicket(this.state, ticketId, options)
  }

  reminders(): ReminderTodo[] {
    return listReminders(this.state)
  }

  preIssueCheck(toolCode: string, options?: PreIssueOptions): IssueGate {
    return preIssueCheck(this.state, toolCode, options)
  }

  issueNextShift(input: IssueNextShiftInput): IssueNextShiftResult {
    return issueNextShiftLoan(this.state, input)
  }

  issueNextShiftLoan(input: IssueNextShiftInput): IssueNextShiftResult {
    return issueNextShiftLoan(this.state, input)
  }

  adjustInventory(toolCode: string, delta: number, reason: string, at?: string): ActionOutcome & { item?: ToolInventoryItem } {
    return adjustInventory(this.state, toolCode, delta, reason, at)
  }

  createBatch(files: BatchFileInput[], batchId?: string): ImportBatchState {
    return startImportBatch(this.state, files, batchId)
  }

  trace(ticketId: string): TicketTrace | undefined {
    return getTicketTrace(this.state, ticketId)
  }

  loanTrace(loanId: string): TicketTrace | undefined {
    return getLoanTrace(this.state, loanId)
  }

  startBatch(files: BatchFileInput[], batchId?: string): ImportBatchState {
    return startImportBatch(this.state, files, batchId)
  }

  processNext(batchId: string) {
    return processNextBatchItem(this.state, batchId)
  }

  resumeBatch(batchId: string): ImportBatchState | undefined {
    return resumeImportBatch(this.state, batchId)
  }

  reset(): CredentialLedger {
    this.state = createLedger()
    return this.state
  }
}

export function createCredentialExchange(state?: CredentialLedger): CredentialExchange {
  return new CredentialExchange(state)
}

// ─────────────────────────────────────────────────────────────
// 常用别名导出（兼容不同模块命名 / 测试引用习惯）
// ─────────────────────────────────────────────────────────────

export const createExchangeLedger = createLedger
export const newCredentialLedger = createLedger
export const createCredentialLedger = createLedger

export const openToolTicket = createTicket
export const registerToolLoan = createTicket
export const createLoanTicket = createTicket

export const addHalfSignature = signHalf
export const signReturnHalf = signHalf
export const appendHalfSign = signHalf

export const withdrawHalfSignature = revokeHalf
export const revokeSignature = revokeHalf
export const cancelHalf = revokeHalf

export const parseReturnFile = parseCredentialFile
export const serializeCredentialFile = stringifyCredentialFile
export const buildCredentialPackage = createCredentialFile

export const importCredentialFile = importExchangeFile
export const receiveReturnFile = importExchangeFile
export const ingestCredentialFile = importExchangeFile

export const mergeCredential = evaluateCredential
export const mergeHalves = evaluateCredential
export const getCredentialStatus = evaluateTicket
export const getReturnCredential = evaluateTicket
export const verifyCredential = evaluateTicket

export const writeOffCredential = redeemTicket
export const redeemCredential = redeemTicket
export const settleReturn = redeemTicket
export const completeReturnCredential = redeemTicket

export const checkIssueGate = preIssueCheck
export const verifyPriorReturn = preIssueCheck
export const checkToolIssue = preIssueCheck

export const lendToNextShift = issueNextShiftLoan
export const issueNextShiftLoanOrder = issueNextShiftLoan
export const handoverToNextShift = issueNextShiftLoan

export const getCredentialTrace = getTicketTrace
export const traceCredential = getTicketTrace
export const traceLoanOrder = getLoanTrace
export const getToolHistory = getToolRounds

export const exportReturnFile = exportHalfFile
export const exportCabinetVoucher = exportKeeperVoucher
export const exportBorrowerSignaturePack = exportBorrowerPack

export const getReturnReminders = listReminders
export const getReminderList = listReminders
export const refreshReminders = syncAllReminders

// ─────────────────────────────────────────────────────────────
// 更多服务化命名别名（兼容不同测试 / 调用约定）
// ─────────────────────────────────────────────────────────────

export const CredentialExchangeService = CredentialExchange
export const CredentialLedgerService = CredentialExchange
export const ReturnCredentialService = CredentialExchange
export const ToolReturnCredentialService = CredentialExchange

export function createCredentialService(state?: CredentialLedger): CredentialExchange {
  return createCredentialExchange(state)
}
export const createCredentialLedgerService = createCredentialService

export const exchangeHalfSignatures = evaluateCredential
export const combineHalfSignatures = evaluateCredential
export const combineSignatures = evaluateCredential
export const mergeReturnCredential = evaluateCredential
export const getCredentialEvaluation = evaluateTicket
export const getHandoverCredential = getTicketTrace
export const getHandoverDetail = getTicketTrace
export const getCredentialDetail = getTicketTrace

export const importReturnFileContent = importExchangeFile
export const receiveCredentialFile = importExchangeFile
export const ingestReturnFile = importExchangeFile

export const exportCredentialFile = exportHalfFile
export const buildReturnCredentialFile = createCredentialFile

export const verifyAndRedeem = redeemTicket
export const redeemReturnCredential = redeemTicket
export const writeOffReturn = redeemTicket

export const canIssueTool = preIssueCheck
export const checkToolReturn = preIssueCheck
export const verifyOriginalReturn = preIssueCheck
export const issueToolToNextShift = issueNextShiftLoan
export const issueToNextShift = issueNextShiftLoan

export const updateReminderFromDelivery = refreshTicketState
export const refreshCredential = refreshTicketState

export default CredentialExchange
