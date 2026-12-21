import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { userRoleTags } from '../../config/rolePermissions';
import { effectiveProductScope, type ProductScope } from '../../config/productScope';
import { crmModuleAlwaysOn, getCrmModule } from './crmModule';

/**
 * Açık kurum "Sadece CRM" paketinde mi?
 * Menü, mobil sekmeler ve sayfa koruması aynı kaynağı kullanır.
 * Son bilinen değer tarayıcıda saklanır; sayfa açılışında beklemeden uygulanır, arkada tazelenir.
 * Okunamazsa tam sistem sayılır (mevcut kurumlar hiçbir koşulda kısıtlanmaz).
 */
const STORAGE_PREFIX = 'crm_only:';
const CHANGED_EVENT = 'crm-only-changed';
const memory = new Map<string, boolean>();
const inflight = new Map<string, Promise<boolean>>();

function readStored(id: string): boolean {
  if (memory.has(id)) return memory.get(id) === true;
  try {
    return localStorage.getItem(STORAGE_PREFIX + id) === '1';
  } catch {
    return false;
  }
}

function store(id: string, value: boolean) {
  memory.set(id, value);
  try {
    if (value) localStorage.setItem(STORAGE_PREFIX + id, '1');
    else localStorage.removeItem(STORAGE_PREFIX + id);
  } catch {
    /* ignore */
  }
}

/** Süper admin paketi değiştirince bütün açık ekranlar hemen güncellensin. */
export function publishCrmOnly(institutionId: string, value: boolean) {
  const id = String(institutionId || '').trim();
  if (!id) return;
  store(id, value);
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { id, value } }));
}

function fetchCrmOnly(id: string): Promise<boolean> {
  let p = inflight.get(id);
  if (!p) {
    p = getCrmModule(id)
      .then((s) => s.crm_only === true)
      .catch(() => readStored(id))
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return p;
}

export function useProductScope(): ProductScope {
  const { effectiveUser } = useAuth();
  const { institution } = useApp();
  const tags = userRoleTags(effectiveUser);
  const isSuperAdmin = tags.includes('super_admin');
  const id = String(institution?.id || effectiveUser?.institutionId || '').trim();
  const skip = !effectiveUser || isSuperAdmin || !id || crmModuleAlwaysOn(id);

  const [crmOnly, setCrmOnly] = useState<boolean>(() => (skip ? false : readStored(id)));

  useEffect(() => {
    if (skip) {
      setCrmOnly(false);
      return;
    }
    let alive = true;
    setCrmOnly(readStored(id));
    void fetchCrmOnly(id).then((v) => {
      if (!alive) return;
      store(id, v);
      setCrmOnly(v);
    });
    const onChange = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; value: boolean }>).detail;
      if (d?.id === id) setCrmOnly(d.value);
    };
    window.addEventListener(CHANGED_EVENT, onChange);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED_EVENT, onChange);
    };
  }, [id, skip]);

  return effectiveProductScope(skip ? false : crmOnly, tags);
}
