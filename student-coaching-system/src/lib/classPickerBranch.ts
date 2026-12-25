/** Sınıf üye seçicide şube kuralları — bağımlılıksız, `node --test` ile denenir. */

export const UNASSIGNED_BRANCH_LABEL = 'Şube atanmamış';

export function hasNoBranch(school: string | null | undefined): boolean {
  return !String(school ?? '').trim();
}

/**
 * Şube seçiliyken: o şubenin öğrencileri + henüz şubesi atanmamış öğrenciler.
 * Yeni kayıtta şube boş gelir; elenirse sınıfa atanacak yerde hiç görünmez.
 */
export function studentBranchAllowed(
  school: string | null | undefined,
  classBranch: string | null | undefined,
  normalize: (v: string) => string
): boolean {
  const br = String(classBranch ?? '').trim();
  if (!br || hasNoBranch(school)) return true;
  return normalize(String(school).trim()) === normalize(br);
}

/** Şubesi atanmamışlar listenin başında; kalan sıra korunur. */
export function unassignedBranchFirst<T extends { school?: string | null }>(students: T[]): T[] {
  return [
    ...students.filter((s) => hasNoBranch(s.school)),
    ...students.filter((s) => !hasNoBranch(s.school))
  ];
}

/**
 * Listelenen öğrenciler değişince seçimi günceller. Sınıfın kayıtlı üyesi yalnız listeye
 * YENİ girdiğinde geri işaretlenir; zaten listedeyken kaldırılan işaret korunur.
 */
export function reconcileMemberSelection(
  selected: string[],
  assigned: string[],
  allowed: Set<string>,
  previouslyAllowed: Set<string> | null
): string[] {
  const restored = assigned.filter((id) => allowed.has(id) && !previouslyAllowed?.has(id));
  return [...new Set([...restored, ...selected.filter((id) => allowed.has(id))])];
}
