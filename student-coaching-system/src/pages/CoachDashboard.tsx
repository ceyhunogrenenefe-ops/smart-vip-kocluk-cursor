// Türkçe: Eğitim Koçu Dashboard Sayfası - Sadece atanan öğrencileri gösterir
import React, { useMemo, useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { userRoleTags } from '../config/rolePermissions';
import { formatClassLevelLabel, type Student } from '../types';
import { resolveCoachRecordId } from '../lib/coachResolve';
import { db } from '../lib/database';
import { getAuthToken } from '../lib/session';
import {
  fetchStudentActivity,
  type DisplayActivityStatus,
  type StudentActivityPeriod,
  type StudentActivitySummary
} from '../lib/studentActivityApi';
import { StudentActivityBadge } from '../components/students/StudentActivityBadge';
import { StudentActivityStatusModal } from '../components/students/StudentActivityStatusModal';
import {
  Users,
  TrendingUp,
  Target,
  Award,
  CheckCircle,
  BarChart3,
  AlertTriangle,
  UserCheck,
  BookMarked,
  FileText,
  UserPlus,
  BookOpen,
  ChevronDown,
  MessageCircle
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line
} from 'recharts';
import { DailyReportTrackingPanel } from '../components/dashboard/DailyReportTrackingPanel';
import { HeroButton, PanelHero, StatTile } from '../components/ui/PanelKit';
import { ScoresLoadingPlaceholder } from '../components/ui/ScoresLoadingPlaceholder';
import { rankAtRisk, rankTopPerformers, type Ranked } from '../lib/coachDashboardLists';

export default function CoachDashboard() {
  const navigate = useNavigate();
  const { user, effectiveUser } = useAuth();
  const [licenseWarning, setLicenseWarning] = useState<string | null>(null);
  const [quotaFull, setQuotaFull] = useState(false);
  const {
    students,
    weeklyEntries,
    getStudentStats,
    coaches,
    getReadingStats,
    writtenExamScores,
    getWrittenExamStats,
    coachQuestionStatsTick,
    scoresDataReady,
    appDataLoading,
  } = useApp();

  const coachTags = useMemo(() => userRoleTags(effectiveUser), [effectiveUser]);
  const isCoachUser = coachTags.includes('coach');

  // Koç paneli genel görünüm: API birleşimi (koç + ders öğrencileri) korunur
  const myStudents = students;

  /** Günlük rapor takibi: yalnızca coach_id ile koçluk yapılan öğrenciler */
  const myCoachRecordId = useMemo(
    () =>
      resolveCoachRecordId(
        effectiveUser?.role,
        effectiveUser?.coachId,
        effectiveUser?.email,
        coaches,
        { roles: coachTags, platformUserId: effectiveUser?.id }
      ) ||
      effectiveUser?.coachId ||
      '',
    [effectiveUser?.role, effectiveUser?.coachId, effectiveUser?.email, effectiveUser?.id, coaches, coachTags]
  );

  /** Koç olarak atandığınız öğrenciler (coach_id) — aktif/pasif yönetimi */
  const assignedStudents = useMemo(() => {
    if (!myCoachRecordId) return [];
    return myStudents.filter((s) => String(s.coachId || '') === String(myCoachRecordId));
  }, [myStudents, myCoachRecordId]);

  const reportStudents = assignedStudents;

  /** Kayıtlar gelmeden «0» ya da «Doldurmadı» göstermemek için; öğrenci yoksa beklenmez. */
  const entriesReady = scoresDataReady || (!appDataLoading && students.length === 0);
  const statsReady = entriesReady && (coachQuestionStatsTick > 0 || assignedStudents.length === 0);
  const [rosterOpen, setRosterOpen] = useState(false);

  const [activityByStudent, setActivityByStudent] = useState<Record<string, StudentActivitySummary>>({});
  const [periodsByStudent, setPeriodsByStudent] = useState<Record<string, StudentActivityPeriod[]>>({});
  const [rosterTab, setRosterTab] = useState<'active' | 'passive' | 'all'>('active');
  const [statusModal, setStatusModal] = useState<{
    studentId: string;
    studentName: string;
    status: 'active' | 'passive';
  } | null>(null);

  const loadActivity = useCallback(async () => {
    if (!myCoachRecordId || !getAuthToken()) return;
    try {
      const r = await fetchStudentActivity({ coachId: myCoachRecordId });
      const map: Record<string, StudentActivitySummary> = {};
      for (const row of r.students || []) map[row.student_id] = row;
      // Atanan her öğrenci için kayıt yoksa varsayılan aktif göster
      for (const s of assignedStudents) {
        if (!map[s.id]) {
          map[s.id] = {
            student_id: s.id,
            display_status: 'active',
            display_label: 'Aktif',
            active_on_today: true,
            periods: []
          };
        }
      }
      setActivityByStudent(map);
      setPeriodsByStudent(r.periods_by_student || {});
    } catch {
      /* migration yoksa sessiz — varsayılan aktif */
    }
  }, [myCoachRecordId, assignedStudents]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  const rosterStudents = useMemo(() => {
    if (rosterTab === 'all') return assignedStudents;
    return assignedStudents.filter((s) => {
      const st = (activityByStudent[s.id]?.display_status || 'active') as DisplayActivityStatus;
      if (rosterTab === 'active') return st === 'active' || st === 'scheduled';
      return st === 'passive';
    });
  }, [assignedStudents, rosterTab, activityByStudent]);

  /**
   * Kitap okuma ve yazılı karşılaştırmaları yalnız koçun KENDİ öğrencileri
   * üzerinden yapılır. `myStudents` canlı ders öğrencilerini de içeriyor;
   * onlarla kıyaslamak koçun kendi tablosunu yanlış gösteriyordu.
   */
  const myStudentIds = useMemo(() => assignedStudents.map((s) => s.id), [assignedStudents]);

  // Koçun öğrencilerinin kayıtları
  const myEntries = useMemo(() => {
    return weeklyEntries.filter(e => myStudentIds.includes(e.studentId));
  }, [weeklyEntries, myStudentIds]);

  // Toplam okuma istatistikleri (öğrencilerin tamamı)
  const totalReadingMinutes = useMemo(() => {
    return myEntries.reduce((sum, e) => sum + (e.readingMinutes || 0), 0);
  }, [myEntries]);

  // Okuma yapan öğrenciler
  const studentsWithReading = useMemo(() => {
    return assignedStudents.filter((student) => {
      const studentEntries = myEntries.filter(
        (e) => e.studentId === student.id && e.readingMinutes && e.readingMinutes > 0
      );
      return studentEntries.length > 0;
    });
  }, [assignedStudents, myEntries]);

  // En çok okuyan öğrenciler
  const topReaders = useMemo(() => {
    return assignedStudents
      .map((student) => {
        const studentReading = myEntries.filter(e => e.studentId === student.id && e.readingMinutes && e.readingMinutes > 0);
        const totalMinutes = studentReading.reduce((sum, e) => sum + (e.readingMinutes || 0), 0);
        return { ...student, totalReadingMinutes: totalMinutes };
      })
      .filter(s => s.totalReadingMinutes > 0)
      .sort((a, b) => b.totalReadingMinutes - a.totalReadingMinutes)
      .slice(0, 5);
  }, [assignedStudents, myEntries]);

  // Yazılı takip istatistikleri
  const writtenExamStats = useMemo(() => {
    const stats = assignedStudents.map((student) => {
      const studentScores = writtenExamScores.filter((s) => s.studentId === student.id);
      const studentStats = getWrittenExamStats(student.id);
      return {
        ...student,
        totalExams: studentScores.length,
        yearlyAverage: studentStats.yearlyAverage,
        semester1Average: studentStats.semester1Average,
        semester2Average: studentStats.semester2Average,
        subjectsAbove85: studentStats.subjectsAbove85,
        subjectsBelow70: studentStats.subjectsBelow70
      };
    });
    return stats.filter(s => s.totalExams > 0);
  }, [assignedStudents, writtenExamScores, getWrittenExamStats]);

  // Yazılı başarı sıralaması
  const topWrittenPerformers = useMemo(() => {
    return writtenExamStats
      .filter(s => s.yearlyAverage > 0)
      .sort((a, b) => b.yearlyAverage - a.yearlyAverage)
      .slice(0, 5);
  }, [writtenExamStats]);

  // Genel istatistikler — öğrenci başına koç kotası / çözülen toplamı
  const generalStats = useMemo(() => {
    let totalTarget = 0;
    let totalSolved = 0;
    let totalCorrect = 0;
    let totalWrong = 0;
    let totalBlank = 0;
    for (const student of assignedStudents) {
      const st = getStudentStats(student.id);
      totalTarget += st.totalTarget;
      totalSolved += st.totalSolved;
      totalCorrect += st.totalCorrect;
      totalWrong += st.totalWrong;
      totalBlank += st.totalBlank;
    }
    const successRate = totalSolved > 0 ? Math.round((totalCorrect / totalSolved) * 100) : 0;
    const realizationRate = totalTarget > 0 ? Math.round((totalSolved / totalTarget) * 100) : 0;

    return { totalTarget, totalSolved, totalCorrect, totalWrong, totalBlank, successRate, realizationRate };
  }, [assignedStudents, getStudentStats, coachQuestionStatsTick]);

  // Ders bazlı başarı
  const subjectStats = useMemo(() => {
    const stats: { [key: string]: { correct: number; solved: number } } = {};
    myEntries.forEach(entry => {
      if (!stats[entry.subject]) {
        stats[entry.subject] = { correct: 0, solved: 0 };
      }
      stats[entry.subject].correct += entry.correctAnswers;
      stats[entry.subject].solved += entry.solvedQuestions;
    });

    return Object.entries(stats).map(([subject, data]) => ({
      subject,
      başarı: data.solved > 0 ? Math.round((data.correct / data.solved) * 100) : 0
    }));
  }, [myEntries]);

  // Son 7 günlük trend
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - i));
    return date.toISOString().split('T')[0];
  });

  const dailyTrend = last7Days.map(date => {
    const dayEntries = myEntries.filter(e => e.date === date);
    return {
      tarih: new Date(date).toLocaleDateString('tr-TR', { weekday: 'short' }),
      başarı: dayEntries.reduce((sum, e) => sum + e.solvedQuestions, 0) > 0
        ? Math.round(
            (dayEntries.reduce((sum, e) => sum + e.correctAnswers, 0) /
              dayEntries.reduce((sum, e) => sum + e.solvedQuestions, 0)) * 100
          )
        : 0
    };
  });

  // Başarı rengi
  const getSuccessColor = (rate: number) => {
    if (rate >= 90) return 'text-green-600 bg-green-50';
    if (rate >= 70) return 'text-yellow-600 bg-yellow-50';
    return 'text-red-600 bg-red-50';
  };

  /**
   * Tablodaki sayıların ait olduğu tarih aralığı.
   *
   * Hedef koç kotasından geldiği için sayılar tüm zamanları değil, kotanın
   * dönemini kapsıyor. Bunu yazmadan tablo yanıltıcı oluyordu.
   */
  const hedefAraligi = useMemo(() => {
    for (const student of assignedStudents) {
      const st = getStudentStats(student.id);
      if (st?.rangeFrom && st?.rangeTo) {
        const g = (d: string) => {
          const [y, m, gun] = d.split('-');
          return `${gun}.${m}.${y}`;
        };
        return `${g(st.rangeFrom)} – ${g(st.rangeTo)}`;
      }
    }
    return null;
  }, [assignedStudents, getStudentStats, coachQuestionStatsTick]);

  // Doğruluğu düşük / yüksek öğrenciler — sıralama kuralı coachDashboardLists içinde
  const atRiskStudents = useMemo(
    () => rankAtRisk(assignedStudents, getStudentStats),
    [assignedStudents, getStudentStats]
  );
  const topPerformers = useMemo(
    () => rankTopPerformers(assignedStudents, getStudentStats),
    [assignedStudents, getStudentStats]
  );

  useEffect(() => {
    if (!isCoachUser || !getAuthToken()) return;
    let cancelled = false;
    void (async () => {
      try {
        const snap = await db.getQuotaSnapshot(effectiveUser.institutionId);
        const coach = snap.coach;
        if (cancelled || !coach) return;
        if (coach.license_expired) {
          setLicenseWarning('Lisans süreniz sona ermiştir. Yeni öğrenci ekleyemezsiniz.');
        } else if (
          coach.max_students != null &&
          coach.assigned_students >= coach.max_students
        ) {
          setQuotaFull(true);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isCoachUser, effectiveUser?.institutionId]);

  if (!user) return null;

  return (
    <div className="space-y-6">
      {licenseWarning ? (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{licenseWarning}</p>
            <p className="mt-1 text-xs text-rose-800">
              Mevcut öğrencilerinizi yönetmeye devam edebilirsiniz. Yenileme için kurum yöneticinize başvurun.
            </p>
          </div>
        </div>
      ) : quotaFull ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="font-semibold">Kullanabileceğiniz öğrenci hakkınız dolmuştur.</p>
        </div>
      ) : null}
      {/* Karşılama */}
      <PanelHero
        art="coach"
        initial={user.name.charAt(0)}
        title={`Merhaba, ${user.name}`}
        subtitle={
          appDataLoading
            ? 'Öğrencileriniz yükleniyor…'
            : `${assignedStudents.length} koçluk öğrenciniz var · canlı derslerle birlikte ${myStudents.length}`
        }
        actions={
          <>
            <HeroButton primary onClick={() => navigate('/students?add=1')}>
              <UserPlus className="h-4 w-4" />
              Öğrenci ekle
            </HeroButton>
            <HeroButton onClick={() => navigate('/coach-whatsapp-settings')}>
              <MessageCircle className="h-4 w-4" />
              WhatsApp
            </HeroButton>
            <HeroButton onClick={() => navigate('/coach-kilavuz')}>
              <BookOpen className="h-4 w-4" />
              Kılavuz
            </HeroButton>
          </>
        }
      />

      <DailyReportTrackingPanel
        students={reportStudents}
        weeklyEntries={weeklyEntries}
        title="Günlük rapor takibi"
        subtitle="Koçluk yaptığınız öğrencilerin seçili günde rapor doldurup doldurmadığını görün."
        periodsByStudent={periodsByStudent}
        coachId={myCoachRecordId || undefined}
        loading={!entriesReady}
        initialRowLimit={8}
      />

      {/* Özet sayılar */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile
          icon={<Target className="h-5 w-5" />}
          label="Koç hedefi"
          value={statsReady ? generalStats.totalTarget.toLocaleString('tr-TR') : null}
          note="soru, öğrencilerinizin toplamı"
        />
        <StatTile
          icon={<BarChart3 className="h-5 w-5" />}
          label="Çözülen"
          value={statsReady ? generalStats.totalSolved.toLocaleString('tr-TR') : null}
          note={`Hedefin %${generalStats.realizationRate} kadarı`}
        />
        <StatTile
          icon={<CheckCircle className="h-5 w-5" />}
          label="Doğruluk"
          value={statsReady ? `%${generalStats.successRate}` : null}
          note={`${generalStats.totalCorrect.toLocaleString('tr-TR')} doğru · ${generalStats.totalWrong.toLocaleString('tr-TR')} yanlış · ${generalStats.totalBlank.toLocaleString('tr-TR')} boş`}
        />
      </div>

      {/* Dikkat gerekli ve başarılı öğrenciler */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RankedStudentsCard
          icon={<AlertTriangle className="h-5 w-5 text-red-500" />}
          title="Dikkat gerekli"
          hint="Doğruluğu %70'in altında olanlar, en düşükten başlar"
          rows={atRiskStudents}
          loading={!statsReady}
          badgeClass={getSuccessColor}
          empty={
            <>
              <UserCheck className="mx-auto mb-2 h-10 w-10 text-green-400" />
              Tüm öğrencileriniz iyi durumda!
            </>
          }
        />
        <RankedStudentsCard
          icon={<Award className="h-5 w-5 text-green-600" />}
          title="En başarılı öğrenciler"
          hint="Doğruluğu %90 ve üzeri olanlar, en yüksekten başlar"
          rows={topPerformers}
          loading={!statsReady}
          badgeClass={getSuccessColor}
          empty={
            <>
              <TrendingUp className="mx-auto mb-2 h-10 w-10 text-gray-300" />
              Henüz başarılı öğrenci bulunamadı.
            </>
          }
        />
      </div>

      {/* Kitap okuma ve yazılılar */}
      {!scoresDataReady ? (
        entriesReady ? null : <ScoresLoadingPlaceholder message="Okuma ve yazılı bilgileri yükleniyor…" compact />
      ) : totalReadingMinutes > 0 || writtenExamStats.length > 0 ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {totalReadingMinutes > 0 ? (
            <LeaderboardCard
              icon={<BookMarked className="h-5 w-5 text-indigo-600" />}
              title="Kitap okuma"
              figures={[
                ['Toplam', `${totalReadingMinutes.toLocaleString('tr-TR')} sayfa`],
                ['Okuyan öğrenci', `${studentsWithReading.length} / ${assignedStudents.length}`],
                [
                  'Öğrenci başına',
                  `${assignedStudents.length ? Math.round(totalReadingMinutes / assignedStudents.length) : 0} sayfa`
                ]
              ]}
              listTitle="En çok okuyanlar"
              rows={topReaders.map((s) => ({ id: s.id, name: s.name, value: `${s.totalReadingMinutes} sayfa` }))}
            />
          ) : null}
          {writtenExamStats.length > 0 ? (
            <LeaderboardCard
              icon={<FileText className="h-5 w-5 text-indigo-600" />}
              title="Yazılı sınavlar"
              figures={[
                ['Yazılı giren', `${writtenExamStats.length} / ${assignedStudents.length}`],
                [
                  'Ortalama',
                  String(
                    Math.round(
                      writtenExamStats.reduce((sum, s) => sum + s.yearlyAverage, 0) / writtenExamStats.length
                    ) || '-'
                  )
                ],
                ['85 ve üzeri', String(writtenExamStats.filter((s) => s.yearlyAverage >= 85).length)],
                [
                  '70 altı',
                  String(writtenExamStats.filter((s) => s.yearlyAverage > 0 && s.yearlyAverage < 70).length)
                ]
              ]}
              listTitle="En yüksek ortalamalar"
              rows={topWrittenPerformers.map((s) => ({ id: s.id, name: s.name, value: String(s.yearlyAverage) }))}
            />
          ) : null}
        </div>
      ) : null}

      {/* Grafikler */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Ders Bazlı Başarı */}
        <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Derslere göre doğruluk</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={subjectStats}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="subject" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="başarı" fill="#003399" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Haftalık Trend */}
        <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Son 7 günün doğruluğu</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="tarih" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} domain={[0, 100]} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="başarı"
                  stroke="#10B981"
                  strokeWidth={2}
                  dot={{ fill: '#10B981' }}
                  name="Başarı %"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Öğrenci Listesi */}
      <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
        <button
          type="button"
          onClick={() => setRosterOpen((v) => !v)}
          aria-expanded={rosterOpen}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <span>
            <span className="flex items-center gap-2 text-lg font-semibold text-slate-800">
              <Users className="h-5 w-5 text-indigo-600" />
              Öğrenci listem ({assignedStudents.length})
            </span>
            <span className="mt-0.5 block text-xs text-slate-500">
              Öğrenciyi aktif ya da pasif yapmak ve sayılarını görmek için açın. Canlı ders öğrencileri bu listede
              yer almaz.
            </span>
          </span>
          <ChevronDown
            className={`h-5 w-5 shrink-0 text-slate-500 transition-transform ${rosterOpen ? 'rotate-180' : ''}`}
          />
        </button>
        {rosterOpen ? (
        <>
        <div className="mb-4 mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {hedefAraligi ? (
              <p className="mt-1 inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                Hedef, çözülen ve doğru sayıları {hedefAraligi} aralığına aittir
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['active', 'Aktif Öğrenciler'],
                ['passive', 'Pasif Öğrenciler'],
                ['all', 'Tüm Öğrenciler']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRosterTab(key)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  rosterTab === key
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Öğrenci</th>
                <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Aktiflik</th>
                <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Sınıf</th>
                <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Koç hedefi</th>
                <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Çözülen</th>
                <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Doğru</th>
                <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Doğruluk</th>
                <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">İşlem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rosterStudents.map((student) => {
                const stats = getStudentStats(student.id);
                const act = activityByStudent[student.id];
                const displayStatus = (act?.display_status || 'active') as DisplayActivityStatus;
                const currentActivity: 'active' | 'passive' =
                  displayStatus === 'passive' ? 'passive' : 'active';
                const toggleTo = currentActivity === 'passive' ? 'active' : 'passive';
                return (
                  <tr key={student.id} className="hover:bg-gray-50">
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-indigo-100 rounded-full flex items-center justify-center text-indigo-700 font-bold text-sm">
                          {student.name.charAt(0)}
                        </div>
                        <span className="text-sm font-medium text-gray-800">{student.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      <StudentActivityBadge
                        status={displayStatus}
                        label={act?.display_label}
                        starts={act?.scheduled_start}
                      />
                    </td>
                    <td className="px-4 py-2 text-sm text-gray-600">{formatClassLevelLabel(student.classLevel)}</td>
                    <td className="px-4 py-2 text-sm text-center text-gray-600">{stats?.totalTarget || 0}</td>
                    <td className="px-4 py-2 text-sm text-center text-gray-600">{stats?.totalSolved || 0}</td>
                    <td className="px-4 py-2 text-sm text-center text-green-600 font-medium">{stats?.totalCorrect || 0}</td>
                    <td className="px-4 py-2 text-center">
                      <span className={`px-2 py-1 rounded-lg text-xs font-medium ${getSuccessColor(stats?.successRate || 0)}`}>
                        %{stats?.successRate || 0}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setStatusModal({
                            studentId: student.id,
                            studentName: student.name,
                            status: currentActivity
                          })
                        }
                        className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {toggleTo === 'active' ? 'Aktif yap' : 'Pasif yap'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!rosterStudents.length ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500">
                    Bu sekmede öğrenci yok.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        </>
        ) : null}
      </div>

      {statusModal ? (
        <StudentActivityStatusModal
          studentId={statusModal.studentId}
          studentName={statusModal.studentName}
          coachId={myCoachRecordId || undefined}
          initialStatus={statusModal.status}
          onClose={() => setStatusModal(null)}
          onSaved={() => void loadActivity()}
        />
      ) : null}
    </div>
  );
}

function RankedStudentsCard({
  icon,
  title,
  hint,
  rows,
  loading,
  badgeClass,
  empty
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  rows: Ranked<Student>[];
  loading: boolean;
  badgeClass: (rate: number) => string;
  empty: React.ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? rows : rows.slice(0, 5);
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-panel sm:p-6">
      <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-800">
        {icon}
        {title}
      </h3>
      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
      {loading ? (
        <div className="mt-4 animate-pulse space-y-3" aria-busy="true">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-9 rounded-lg bg-slate-100" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-500">{empty}</div>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-gray-100">
            {visible.map(({ student, stats, noWork }) => (
              <li key={student.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-800">{student.name}</p>
                  <p className="text-xs text-slate-500">{formatClassLevelLabel(student.classLevel)}</p>
                </div>
                <span
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    noWork ? 'bg-slate-100 text-slate-600' : badgeClass(stats.successRate)
                  }`}
                >
                  {noWork ? 'Çözüm yok' : `%${stats.successRate}`}
                </span>
              </li>
            ))}
          </ul>
          {rows.length > 5 ? (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="mt-2 text-sm font-semibold text-indigo-600 hover:text-indigo-800"
            >
              {showAll ? 'Daha az göster' : `Tümünü gör (${rows.length})`}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function LeaderboardCard({
  icon,
  title,
  figures,
  listTitle,
  rows
}: {
  icon: React.ReactNode;
  title: string;
  figures: [string, string][];
  listTitle: string;
  rows: { id: string; name: string; value: string }[];
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-panel sm:p-6">
      <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-800">
        {icon}
        {title}
      </h3>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="text-lg font-bold text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 ? (
        <>
          <p className="mt-4 text-xs font-semibold text-slate-500">{listTitle}</p>
          <ol className="mt-1 divide-y divide-gray-100">
            {rows.map((row, idx) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate text-slate-800">
                  <span className="mr-2 inline-block w-4 text-slate-400">{idx + 1}</span>
                  {row.name}
                </span>
                <span className="shrink-0 font-semibold text-slate-700">{row.value}</span>
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}
