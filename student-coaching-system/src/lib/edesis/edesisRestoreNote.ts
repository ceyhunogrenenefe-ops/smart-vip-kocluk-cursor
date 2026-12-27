/** Arşivden geri alınan öğrencinin Edesis sonucu (PATCH /api/students → data.edesis) */
export type EdesisRestoreResult = {
  ok?: boolean;
  skipped?: string;
  alreadyThere?: boolean;
  restored?: boolean;
  created?: boolean;
  edesisStudentId?: string;
  previousEdesisId?: string;
  classroom?: { name?: string };
  error?: string;
};

/** Kaydet sonrası gösterilen cümle; Edesis'le ilgisi yoksa boş */
export function edesisRestoreNote(edesis?: EdesisRestoreResult | null): string {
  if (!edesis || edesis.skipped) return '';
  if (edesis.ok === false) {
    const why =
      edesis.error === 'edesis_unreachable' ? 'Edesis’e ulaşılamadı' : edesis.error || 'bilinmeyen hata';
    return ` Öğrenci aktif edildi ama Edesis kaydı açılamadı: ${why}. Edesis > Senkron durumu ekranından yeniden deneyin.`;
  }
  if (edesis.alreadyThere) return ` Edesis kaydı duruyor (no ${edesis.edesisStudentId}); deneme atanabilir.`;
  if (edesis.restored) {
    const room = edesis.classroom?.name ? `, ${edesis.classroom.name}` : '';
    return edesis.created
      ? ` Edesis kaydı yeniden açıldı (no ${edesis.edesisStudentId}${room}).`
      : ` Edesis’teki kaydına bağlandı (no ${edesis.edesisStudentId}${room}).`;
  }
  return '';
}
