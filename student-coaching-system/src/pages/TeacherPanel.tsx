import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { userRoleTags } from '../config/rolePermissions';
import { apiFetch } from '../lib/session';
import { ActionTile, HeroButton, PanelHero, StatTile } from '../components/ui/PanelKit';
import { Users, Radio, CheckCircle2, ListChecks, Presentation, FileText } from 'lucide-react';

type ScopeStudent = {
  id: string;
  name?: string;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

function studentDisplayName(s: ScopeStudent): string {
  const direct = String(s.name || '').trim();
  if (direct) return direct;
  return [s.first_name, s.last_name].filter(Boolean).join(' ').trim() || s.id;
}

export default function TeacherPanel() {
  const navigate = useNavigate();
  const { students: contextStudents } = useApp();
  const { user, isImpersonating, effectiveUser } = useAuth();
  const [scopedStudents, setScopedStudents] = useState<ScopeStudent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const realTags = userRoleTags(user);
        const realCanViewAs =
          realTags.includes('super_admin') || realTags.includes('admin');
        const qs =
          isImpersonating && realCanViewAs && effectiveUser?.id
            ? `?view_as_user_id=${encodeURIComponent(effectiveUser.id)}`
            : '';
        const res = await apiFetch(`/api/teacher-scope${qs}`);
        const j = (await res.json().catch(() => ({}))) as {
          data?: { students?: ScopeStudent[] };
          error?: string;
        };
        if (!res.ok) throw new Error(String(j.error || 'Öğretmen kapsamı alınamadı'));
        if (!cancelled) {
          setScopedStudents(Array.isArray(j.data?.students) ? j.data!.students! : []);
        }
      } catch (e) {
        console.error('[TeacherPanel] teacher-scope', e);
        if (!cancelled) {
          // API başarısızsa AppContext listesine düş (öğretmen için sunucu zaten filtreler)
          setScopedStudents(
            (contextStudents || []).map((s) => ({
              id: s.id,
              name: s.name,
              email: s.email
            }))
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [contextStudents, isImpersonating, effectiveUser?.id, user?.id]);

  const myStudents = useMemo(() => scopedStudents, [scopedStudents]);

  return (
    <div className="space-y-6">
      <PanelHero
        art="teacher"
        title="Öğretmen Paneli"
        subtitle="Grup sınıflarınızdaki ve özel ders öğrencilerinizi görün, canlı özel ders oluşturun, biten dersi tamamlandı olarak işaretleyin."
        actions={
          <HeroButton primary onClick={() => navigate('/live-lessons')}>
            <Radio className="h-4 w-4" />
            Canlı özel ders
          </HeroButton>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatTile
          icon={<Users className="h-5 w-5" />}
          label="Öğrencilerim"
          value={loading ? null : myStudents.length}
        />
        <ActionTile
          icon={<CheckCircle2 className="h-5 w-5" />}
          title="Bugünkü randevular"
          description="Soru çözümü randevularını görüntüleyin ve oturum başlatın"
          onClick={() => navigate('/teacher-solution-appointments')}
        />
        <ActionTile
          icon={<Radio className="h-5 w-5" />}
          title="Canlı özel ders"
          description="Ders oluşturma, haftalık plan, tekrar ve çakışma kontrolü"
          onClick={() => navigate('/live-lessons')}
        />
        <ActionTile
          icon={<ListChecks className="h-5 w-5" />}
          title="Ders tamamlandı"
          description="Biten canlı özel dersleri listeden tamamlandı olarak işaretleyin"
          onClick={() => navigate('/live-lessons')}
        />
        <ActionTile
          icon={<FileText className="h-5 w-5" />}
          title="Yazılıya hazırlık"
          description="1. ve 2. dönem yazılıları için 3 çalışma PDF’i yükleyin"
          onClick={() => navigate('/yazili-hazirlik')}
        />
        <ActionTile
          icon={<Presentation className="h-5 w-5" />}
          title="Ders içerik paneli"
          description="HTML animasyon, ödev ve sınıf ders satırları"
          onClick={() => navigate('/edu-panel')}
        />
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-panel sm:p-6">
        <h2 className="mb-3 text-lg font-semibold text-slate-900">Öğrencilerim</h2>
        {loading ? (
          <p className="text-sm text-slate-500">Yükleniyor…</p>
        ) : myStudents.length === 0 ? (
          <p className="text-sm text-slate-500">
            Henüz size atanmış öğrenci yok. Yöneticiniz sizi bir grup sınıfına öğretmen olarak ekleyebilir veya
            özel ders öğrencisi olarak atayabilir.
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {myStudents.map((s) => (
              <div key={s.id} className="flex items-center gap-3 rounded-xl border border-slate-200/80 px-3 py-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-bold text-brand-600">
                  {studentDisplayName(s).charAt(0)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-800">{studentDisplayName(s)}</span>
                  <span className="block truncate text-xs text-slate-500">{s.email || '-'}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
