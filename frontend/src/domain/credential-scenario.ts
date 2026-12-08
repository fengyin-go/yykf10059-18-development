/**
 * T7 工具柜演练场景 —— 把题述业务剧本固化为可重复执行的离线交换步骤。
 *
 * 时间线（与需求逐条对应）：
 *  1. T7（扭矩扳手）同一把工具的同一次借出 L1 已发给原借用人周建国；
 *  2. 实物归还入柜，库管王秀兰先完成柜侧点验并签 keeper 半签、导出凭证；
 *  3. 借用人此前撤销过的 borrower 半签（v1，已撤销）在下一班领用时迟到；
 *  4. 库管准备把 T7 发给下一班李苗苗，发放前核验发现原次交回不成立；
 *  5. 原借用人补传重新签署的 borrower 半签（v2，有效）→ 双方齐备 → 核销、
 *     T7 库存恰好 +1、催还待办「已交清」；
 *  6. 重复导入库管签字只认首次回执，库存不会加两次；
 *  7. 核验通过后发放下一班新借单 L2；L1 借单仍可追溯双方有效签字。
 */

import {
  createCredentialFile,
  createLedger,
  createTicket,
  stringifyCredentialFile,
  type CredentialLedger,
  type CredentialFile,
  type HalfSignature,
} from './credential'

export const T7_TOOL_CODE = 'T7'
export const T7_TOOL_NAME = '扭矩扳手（1/2″）'
export const T7_TICKET_ID = 'T7-LOAN-20261208-01'
export const T7_BORROWER = '周建国'
export const T7_KEEPER = '王秀兰'
export const T7_NEXT_SHIFT_BORROWER = '李苗苗'
export const T7_SCENARIO_AT = '2026-12-08T10:30:00+08:00'

export const T7_KEEPER_HALF_ID = `H-${T7_TICKET_ID}-keeper-v1`
export const T7_BORROWER_OLD_HALF_ID = `H-${T7_TICKET_ID}-borrower-v1-revoked`
export const T7_BORROWER_NEW_HALF_ID = `H-${T7_TICKET_ID}-borrower-v2`
export const T7_NEXT_TICKET_ID = 'T7-LOAN-20261208-02'

const KEEPER_SIGNED_AT = '2026-12-08T10:05:00+08:00'
const BORROWER_OLD_SIGNED_AT = '2026-12-08T09:40:00+08:00'
const BORROWER_REVOKED_AT = '2026-12-08T09:55:00+08:00'
const BORROWER_NEW_SIGNED_AT = '2026-12-08T10:42:00+08:00'

function ticketSnapshot() {
  return {
    ticketId: T7_TICKET_ID,
    loanId: T7_TICKET_ID,
    toolCode: T7_TOOL_CODE,
    toolName: T7_TOOL_NAME,
    borrower: T7_BORROWER,
    keeper: T7_KEEPER,
    shift: '白班',
    borrowedAt: '2026-12-06T09:12:00+08:00',
    dueAt: '2026-12-08T18:00:00+08:00',
    quantity: 1,
    round: 1,
  }
}

/** 库管柜侧点验半签（首次、有效） */
export function t7KeeperHalf(): HalfSignature {
  return {
    halfId: T7_KEEPER_HALF_ID,
    ticketId: T7_TICKET_ID,
    loanId: T7_TICKET_ID,
    toolCode: T7_TOOL_CODE,
    role: 'keeper',
    signer: T7_KEEPER,
    signature: 'SIG-KEEPER-T7-20261208-1005',
    signedAt: KEEPER_SIGNED_AT,
    status: 'valid',
    version: 1,
    hash: 'FNV-T7KEEPER01',
    deviceId: 'KEEPER-PHONE-01',
    label: '柜侧点验凭证（T7 入柜点验合格）',
  }
}

/** 借用人此前签字、随后撤销的旧半签（迟到的那份） */
export function t7RevokedBorrowerHalf(): HalfSignature {
  return {
    halfId: T7_BORROWER_OLD_HALF_ID,
    ticketId: T7_TICKET_ID,
    loanId: T7_TICKET_ID,
    toolCode: T7_TOOL_CODE,
    role: 'borrower',
    signer: T7_BORROWER,
    signature: 'SIG-BORROWER-T7-0940-OLD',
    signedAt: BORROWER_OLD_SIGNED_AT,
    status: 'revoked',
    revokedAt: BORROWER_REVOKED_AT,
    revokeReason: '借用人发现签字信息有误，主动撤销原签字',
    version: 1,
    hash: 'FNV-T7BORROWEROLD',
    deviceId: 'BORROWER-PHONE-01',
    label: '借用人归还签字包（已撤销旧签）',
  }
}

/** 借用人补传的新有效半签（重新签字） */
export function t7FreshBorrowerHalf(): HalfSignature {
  return {
    halfId: T7_BORROWER_NEW_HALF_ID,
    ticketId: T7_TICKET_ID,
    loanId: T7_TICKET_ID,
    toolCode: T7_TOOL_CODE,
    role: 'borrower',
    signer: T7_BORROWER,
    signature: 'SIG-BORROWER-T7-1042-NEW',
    signedAt: BORROWER_NEW_SIGNED_AT,
    status: 'valid',
    version: 2,
    replacesHalfId: T7_BORROWER_OLD_HALF_ID,
    hash: 'FNV-T7BORROWERNEW',
    deviceId: 'BORROWER-PHONE-01',
    label: '借用人归还签字包（补传有效新签）',
  }
}

export interface T7ScenarioFiles {
  /** 步骤 2：库管导出的柜侧点验凭证（下一班可下载的归还文件） */
  keeperVoucher: { filename: string; content: string; file: CredentialFile }
  /** 步骤 3：迟到的、已撤销的借用人旧签字包 */
  revokedBorrowerPack: { filename: string; content: string; file: CredentialFile }
  /** 步骤 5：借用人补传的有效新签字包 */
  freshBorrowerPack: { filename: string; content: string; file: CredentialFile }
  /** 另一轮借用的半签（跨轮防串用测试 / 演示） */
  nextRoundBorrowerPack: { filename: string; content: string; file: CredentialFile }
}

function pack(half: HalfSignature, kind: CredentialFile['kind'], filename: string, exportedAt: string): { filename: string; content: string; file: CredentialFile } {
  const file = createCredentialFile({
    halves: [half],
    kind,
    ticket: ticketSnapshot(),
    exporter: { role: half.role, deviceId: half.deviceId, name: half.signer },
    exportedAt,
    fileName: filename,
  })
  return { filename, content: stringifyCredentialFile(file), file }
}

/** 生成剧本涉及的全部离线文件（字符串内容可直接走文件导入 / 粘贴导入） */
export function buildT7ScenarioFiles(): T7ScenarioFiles {
  const keeperVoucher = pack(
    t7KeeperHalf(),
    'voucher',
    `T7-库管点验凭证-${T7_TICKET_ID}.json`,
    KEEPER_SIGNED_AT,
  )
  const revokedBorrowerPack = pack(
    t7RevokedBorrowerHalf(),
    'half-package',
    `T7-借用人签字包-已撤销-${T7_TICKET_ID}.json`,
    BORROWER_REVOKED_AT,
  )
  const freshBorrowerPack = pack(
    t7FreshBorrowerHalf(),
    'half-package',
    `T7-借用人签字包-补传-${T7_TICKET_ID}.json`,
    BORROWER_NEW_SIGNED_AT,
  )

  // 另一轮（L2 下一班领用）的借用人半签：工具同为 T7，但票号不同
  const nextRoundHalf: HalfSignature = {
    halfId: `H-${T7_NEXT_TICKET_ID}-borrower-v1`,
    ticketId: T7_NEXT_TICKET_ID,
    loanId: T7_NEXT_TICKET_ID,
    toolCode: T7_TOOL_CODE,
    role: 'borrower',
    signer: T7_NEXT_SHIFT_BORROWER,
    signature: 'SIG-BORROWER-T7-L2',
    signedAt: '2026-12-08T11:05:00+08:00',
    status: 'valid',
    version: 1,
    hash: 'FNV-T7L2BORROWER',
    deviceId: 'NEXT-SHIFT-PHONE-01',
    label: '下一班新一轮借用签字',
  }
  const nextRoundBorrowerPack = pack(
    nextRoundHalf,
    'half-package',
    `T7-另一轮借用签字-${T7_NEXT_TICKET_ID}.json`,
    '2026-12-08T11:05:00+08:00',
  )

  return { keeperVoucher, revokedBorrowerPack, freshBorrowerPack, nextRoundBorrowerPack }
}

/**
 * 建立带示例库存与 T7 在借票的空场景台账（尚未导入任何半签）。
 * 另补几把工具，让库存面板与工作台更真实。
 */
export function createT7SeedLedger(at: string = T7_SCENARIO_AT): CredentialLedger {
  const state = createLedger()
  const inventorySeed = [
    { toolCode: 'T1', toolName: '活动扳手 8″', stock: 4, total: 5, location: 'A-01' },
    { toolCode: 'T2', toolName: '十字螺丝刀', stock: 6, total: 6, location: 'A-02' },
    { toolCode: 'T3', toolName: '一字螺丝刀', stock: 5, total: 6, location: 'A-03' },
    { toolCode: 'T4', toolName: '尖嘴钳', stock: 3, total: 4, location: 'A-04' },
    { toolCode: 'T5', toolName: '万用表', stock: 2, total: 2, location: 'B-01' },
    { toolCode: 'T6', toolName: '手电钻', stock: 1, total: 2, location: 'B-02' },
    { toolCode: T7_TOOL_CODE, toolName: T7_TOOL_NAME, stock: 0, total: 1, location: 'A-07' },
    { toolCode: 'T8', toolName: '钢卷尺 5m', stock: 4, total: 4, location: 'A-08' },
  ]
  for (const item of inventorySeed) {
    state.inventory[item.toolCode] = { ...item, updatedAt: at }
  }

  createTicket(state, {
    ticketId: T7_TICKET_ID,
    loanId: T7_TICKET_ID,
    toolCode: T7_TOOL_CODE,
    toolName: T7_TOOL_NAME,
    borrower: T7_BORROWER,
    keeper: T7_KEEPER,
    shift: '白班',
    borrowedAt: '2026-12-06T09:12:00+08:00',
    dueAt: '2026-12-08T18:00:00+08:00',
    quantity: 1,
    round: 1,
    initialStock: 0,
    total: 1,
    location: 'A-07',
    at,
    note: 'T7 柜侧离线归还凭据交换演练主票',
  })
  return state
}

export type T7DemoStep =
  | 'seed'
  | 'keeper-imported'
  | 'revoked-arrived'
  | 'gate-blocked'
  | 'fresh-imported'
  | 'duplicate-keeper'
  | 'next-issued'

export const T7_DEMO_STEPS: Array<{ key: T7DemoStep; title: string; detail: string; testid: string }> = [
  { key: 'seed', title: '载入 T7 场景', detail: '建立 T7 同一次借出工具票与催还待办，T7 在库 0 件', testid: 'demo-seed' },
  { key: 'keeper-imported', title: '库管先导入柜侧点验凭证', detail: '库管半签首次回执入账，凭据 1/2，催还显示「已收部分」，库存不变', testid: 'demo-keeper-import' },
  { key: 'revoked-arrived', title: '迟到的已撤销借用人半签', detail: '借用人此前撤销的 v1 签字到达，判定无效，不能补齐本轮', testid: 'demo-revoked-arrival' },
  { key: 'gate-blocked', title: '发放前核验（应阻断）', detail: '库管准备把 T7 发给下一班李苗苗，核验发现原次交回不成立', testid: 'demo-gate-block' },
  { key: 'fresh-imported', title: '补传有效新半签并核销', detail: '借用人 v2 新签字导入，双方齐备 → 自动核销，T7 库存 +1，催还「已交清」', testid: 'demo-fresh-import' },
  { key: 'duplicate-keeper', title: '重复导入库管签字', detail: '再次导入库管凭证，只认首次回执，库存仍为 1，不加第二次', testid: 'demo-duplicate-keeper' },
  { key: 'next-issued', title: '核验通过并发放下一班', detail: '开立 T7 第 2 轮借单给李苗苗；L1 仍可追溯双方有效签字', testid: 'demo-next-issue' },
]
