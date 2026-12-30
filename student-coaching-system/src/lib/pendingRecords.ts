/**
 * Sunucuya yazılamamış (bağlantı koptu, oturum yok) kayıtların tarayıcıdaki bekleme listesi.
 *
 * Neden var: Eskiden sayfa her açıldığında o an yüklenen BÜTÜN liste sunucuya tek tek geri
 * yazılıyordu. Dakikalar süren bu yazma sırasında silinen ya da düzeltilen kayıtlar eski hâline dönüyordu
 * (30 Aralık 2026). Artık yalnız gerçekten gönderilememiş kayıtlar tutulur ve yalnız sunucuda
 * YOKSA eklenir; var olan bir satırın üzerine asla yazılmaz.
 */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

type PendingRecord = { id: string; studentId: string };

export interface FlushOptions<T> {
  canSend: (record: T) => boolean;
  /** Var olan satıra dokunmamalıdır. */
  insertIfMissing: (record: T) => Promise<void>;
  isStale?: () => boolean;
  storage?: StorageLike;
}

export function createPendingStore<T extends PendingRecord>(
  key: string,
  accepts: (record: T) => boolean = () => true
) {
  const read = (storage: StorageLike = localStorage): T[] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(key) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((r): r is T => Boolean(r && r.id && r.studentId && accepts(r)));
    } catch {
      return [];
    }
  };

  const write = (list: T[], storage: StorageLike): void => {
    try {
      if (list.length) storage.setItem(key, JSON.stringify(list));
      else storage.removeItem(key);
    } catch (e) {
      console.error(`[${key}] bekleme listesi yazılamadı:`, e);
    }
  };

  const add = (record: T, storage: StorageLike = localStorage): void => {
    if (!accepts(record)) return;
    write([...read(storage).filter((r) => r.id !== record.id), record], storage);
  };

  /** Kayıt bekleme listesindeyse günceller; değilse hiçbir şey yapmaz. */
  const patch = (id: string, changes: Partial<T>, storage: StorageLike = localStorage): void => {
    const list = read(storage);
    if (!list.some((r) => r.id === id)) return;
    write(
      list.map((r) => (r.id === id ? { ...r, ...changes, id: r.id, studentId: r.studentId } : r)),
      storage
    );
  };

  const remove = (id: string, storage: StorageLike = localStorage): void => {
    const list = read(storage);
    if (list.some((r) => r.id === id)) write(list.filter((r) => r.id !== id), storage);
  };

  /** Bekleyenleri gönderir; başarılı olan listeden düşer, olmayan sonraki açılışa kalır. */
  const flush = async (opts: FlushOptions<T>): Promise<T[]> => {
    const storage = opts.storage ?? localStorage;
    const sent: T[] = [];
    for (const queued of read(storage)) {
      if (opts.isStale?.()) break;
      // Döngü sürerken silinmiş ya da düzenlenmiş olabilir: güncel hâli okunur.
      const record = read(storage).find((r) => r.id === queued.id);
      if (!record || !opts.canSend(record)) continue;
      try {
        await opts.insertIfMissing(record);
        remove(record.id, storage);
        sent.push(record);
      } catch (e) {
        console.warn(`[${key}] gönderilemedi, sonraki açılışta denenecek:`, e);
      }
    }
    return sent;
  };

  return { read, add, patch, remove, flush };
}

/** Listede olmayan kayıtları ekler; var olanlara dokunmaz. */
export function appendMissing<T extends { id: string }>(list: T[], extra: T[]): T[] {
  const known = new Set(list.map((r) => r.id));
  const add = extra.filter((r) => !known.has(r.id));
  return add.length ? [...list, ...add] : list;
}
