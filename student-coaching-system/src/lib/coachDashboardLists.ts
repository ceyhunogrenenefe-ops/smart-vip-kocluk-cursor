/** Koç panelindeki «Dikkat gerekli» ve «En başarılı» listelerinin sıralama kuralı. */

export type RankStats = { totalTarget: number; totalSolved: number; successRate: number };

type Named = { id: string; name: string };
export type Ranked<T> = { student: T; stats: RankStats; noWork: boolean };

function withStats<T extends Named>(
  students: T[],
  getStats: (id: string) => RankStats | undefined | null
): Ranked<T>[] {
  const out: Ranked<T>[] = [];
  for (const student of students) {
    const stats = getStats(student.id);
    if (stats) out.push({ student, stats, noWork: !(stats.totalSolved > 0) });
  }
  return out;
}

const byName = <T extends Named>(a: Ranked<T>, b: Ranked<T>) =>
  a.student.name.localeCompare(b.student.name, 'tr');

/**
 * Doğruluğu %70'in altında olanlar en düşükten başlar; hiç çözümü olmayanlar
 * ölçülmüş bir oranları olmadığı için arkadan, hedefi büyük olan önce gelir.
 */
export function rankAtRisk<T extends Named>(
  students: T[],
  getStats: (id: string) => RankStats | undefined | null
): Ranked<T>[] {
  return withStats(students, getStats)
    .filter((r) => r.noWork || r.stats.successRate < 70)
    .sort((a, b) => {
      if (a.noWork !== b.noWork) return a.noWork ? 1 : -1;
      const diff = a.noWork
        ? b.stats.totalTarget - a.stats.totalTarget
        : a.stats.successRate - b.stats.successRate;
      return diff || byName(a, b);
    });
}

/** Doğruluğu %90 ve üzeri olanlar; eşitlikte daha çok soru çözen önce. */
export function rankTopPerformers<T extends Named>(
  students: T[],
  getStats: (id: string) => RankStats | undefined | null
): Ranked<T>[] {
  return withStats(students, getStats)
    .filter((r) => !r.noWork && r.stats.successRate >= 90)
    .sort(
      (a, b) =>
        b.stats.successRate - a.stats.successRate ||
        b.stats.totalSolved - a.stats.totalSolved ||
        byName(a, b)
    );
}
