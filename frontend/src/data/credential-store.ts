/**
 * 凭据交换台账的本机持久化（localStorage）。
 * 纯领域逻辑在 @/domain/credential.ts；这里只负责加载 / 落盘 / 跨标签页通知。
 */
import { createLedger, type CredentialLedger } from '@/domain/credential'

const LEDGER_KEY = 'patrol-notes:credential-ledger:v1'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function credentialStorageKey(): string {
  return LEDGER_KEY
}

/** 从 localStorage 读取台账；缺失或损坏时返回空台账（不自动播种示例） */
export function loadCredentialLedger(): CredentialLedger {
  if (typeof window === 'undefined' || !window.localStorage) return createLedger()
  try {
    const raw = window.localStorage.getItem(LEDGER_KEY)
    if (!raw) return createLedger()
    const parsed = JSON.parse(raw) as CredentialLedger
    if (!parsed || typeof parsed !== 'object' || !parsed.tickets || !parsed.halves) {
      return createLedger()
    }
    return { ...createLedger(), ...parsed }
  } catch {
    return createLedger()
  }
}

export function saveCredentialLedger(state: CredentialLedger): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(LEDGER_KEY, JSON.stringify(state))
  } catch (error) {
    // 配额 / 隐私模式下降级为仅内存，界面仍可完成当次交换
    console.warn('凭据台账写入失败，仅保留在当前页面内存中', error)
  }
}

export function clearCredentialLedger(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(LEDGER_KEY)
  }
}

/** 导出整份台账为 JSON 文本（柜侧备份 / 跨设备交接） */
export function exportLedgerJson(state: CredentialLedger): string {
  return JSON.stringify(clone(state), null, 2)
}

type LedgerListener = (state: CredentialLedger) => void
const listeners = new Set<LedgerListener>()

export function subscribeCredentialLedger(listener: LedgerListener): () => void {
  listeners.add(listener)
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorageEvent)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorageEvent)
    }
  }
}

function onStorageEvent(event: StorageEvent): void {
  if (event.key !== LEDGER_KEY) return
  const next = loadCredentialLedger()
  listeners.forEach((listener) => listener(next))
}

export function emitCredentialLedgerChange(state: CredentialLedger): void {
  listeners.forEach((listener) => listener(state))
}
