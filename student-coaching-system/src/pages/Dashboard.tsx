// Türkçe: Ana Panel (Dashboard) Sayfası
import React, { useMemo, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { DashboardStatsSkeleton } from '../components/ui/ScoresLoadingPlaceholder';
import {
  GraduationCap,
  Users,
  Target,
  Award,
  Calendar,
  BookOpen,
  BarChart3,
  MessageCircle
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line, PieChart, Pie, Cell } from 'recharts';
import { ActionTile, HeroButton, PanelHero, StatTile } from '../components/ui/PanelKit';
import { CLASS_LEVELS, formatClassLevelLabel } from '../types';
import { DailyReportTrackingPanel } from '../components/dashboard/DailyReportTrackingPanel';
import { fetchStudentActivity, type StudentActivityPeriod } from '../lib/studentActivityApi';
import { getAuthToken } from '../lib/session';

export default function Dashboard() {
  const { students, coaches, weeklyEntries, getStudentStats, institution, appDataLoading } = useApp();
  const navigate = useNavigate();
  const [periodsByStudent, setPeriodsByStudent] = useState<Record<string, StudentActivityPeriod[]>>({});

  useEffect(() => {
    if (!getAuthToken() || !students.length) return;
    void fetchStudentActivity({})
      .then((r) => setPeriodsByStudent(r.periods_by_student || {}))
      .catch(() => setPeriodsByStudent({}));
  }, [students.length]);

  const weeklyStats = useMemo(
    () =>
      weeklyEntries.reduce(
        (acc, entry) => ({
          totalTarget: acc.totalTarget + entry.targetQuestions,
          totalSolved: acc.totalSolved + entry.solvedQuestions,
          totalCorrect: acc.totalCorrect + entry.correctAnswers,
          totalWrong: acc.totalWrong + entry.wrongAnswers,
          totalBlank: acc.totalBlank + entry.blankAnswers
        }),
        { totalTarget: 0, totalSolved: 0, totalCorrect: 0, totalWrong: 0, totalBlank: 0 }
      ),
    [weeklyEntries]
  );

  const realizationRate =
    weeklyStats.totalTarget > 0 ? Math.round((weeklyStats.totalSolved / weeklyStats.totalTarget) * 100) : 0;
  const successRate =
    weeklyStats.totalSolved > 0 ? Math.round((weeklyStats.totalCorrect / weeklyStats.totalSolved) * 100) : 0;

  const subjectChartData = useMemo(() => {
    const subjectStats = weeklyEntries.reduce(
      (acc, entry) => {
        if (!acc[entry.subject]) {
          acc[entry.subject] = { correct: 0, solved: 0 };
        }
        acc[entry.subject].correct += entry.correctAnswers;
        acc[entry.subject].solved += entry.solvedQuestions;
        return acc;
      },
      {} as { [key: string]: { correct: number; solved: number } }
    );
    return Object.entries(subjectStats).map(([subject, stats]) => ({
      name: subject,
      başarı: stats.solved > 0 ? Math.round((stats.correct / stats.solved) * 100) : 0,
      çözülen: stats.solved
    }));
  }, [weeklyEntries]);

  const dailyPerformance = useMemo(() => {
    const last7Days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - i));
      return date.toISOString().split('T')[0];
    });
    return last7Days.map((date) => {
      const dayEntries = weeklyEntries.filter((e) => e.date === date);
      return {
        tarih: new Date(date).toLocaleDateString('tr-TR', { weekday: 'short', day: 'numeric' }),
        doğru: dayEntries.reduce((sum, e) => sum + e.correctAnswers, 0),
        yanlış: dayEntries.reduce((sum, e) => sum + e.wrongAnswers, 0)
      };
    });
  }, [weeklyEntries]);

  const pieData = useMemo(
    () => [
      { name: 'Doğru', value: weeklyStats.totalCorrect, color: '#10B981' },
      { name: 'Yanlış', value: weeklyStats.totalWrong, color: '#EF4444' },
      { name: 'Boş', value: weeklyStats.totalBlank, color: '#6B7280' }
    ],
    [weeklyStats]
  );

  const topStudents = useMemo(
    () =>
      students
        .map((student) => ({
          ...student,
          stats: getStudentStats(student.id)
        }))
        .filter((s) => s.stats.totalSolved > 0)
        .sort((a, b) => b.stats.successRate - a.stats.successRate)
        .slice(0, 5),
    [students, getStudentStats]
  );

  const classDistribution = useMemo(
    () =>
      CLASS_LEVELS.map(({ value, label }) => ({
        sınıf: label,
        öğrenci: students.filter((s) => s.classLevel === value).length
      })),
    [students]
  );

  const totalStats = useMemo(
    () => ({
      students: students.length,
      coaches: coaches.length,
      entries: weeklyEntries.length
    }),
    [students.length, coaches.length, weeklyEntries.length]
  );

  return (
    <div className="space-y-6">
      {/* Karşılama */}
      <PanelHero
        art="admin"
        title="Hoş geldiniz"
        subtitle={
          <>
            {institution.name} · Öğrenci koçluk ve takip sistemi
            <span className="block">
              {new Date().toLocaleDateString('tr-TR', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric'
              })}
            </span>
          </>
        }
        actions={
          <>
            <HeroButton primary onClick={() => navigate('/reports')}>
              <BarChart3 className="h-4 w-4" />
              Rapor oluştur
            </HeroButton>
            <HeroButton onClick={() => navigate('/weekly-planner')}>
              <Calendar className="h-4 w-4" />
              Haftalık plan
            </HeroButton>
          </>
        }
      />

      {/* Özet sayılar */}
      {appDataLoading ? (
        <DashboardStatsSkeleton />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            icon={<GraduationCap className="h-5 w-5" />}
            label="Toplam öğrenci"
            value={totalStats.students}
            onClick={() => navigate('/students')}
          />
          <StatTile
            icon={<Users className="h-5 w-5" />}
            label="Toplam koç"
            value={totalStats.coaches}
            onClick={() => navigate('/coaches')}
          />
          <StatTile
            icon={<Target className="h-5 w-5" />}
            label="Hedefe ulaşma"
            value={`%${realizationRate}`}
            note={`${weeklyStats.totalSolved.toLocaleString('tr-TR')} çözülen / ${weeklyStats.totalTarget.toLocaleString('tr-TR')} hedef`}
          />
          <StatTile
            icon={<Award className="h-5 w-5" />}
            label="Doğruluk"
            value={`%${successRate}`}
            note={`${weeklyStats.totalCorrect.toLocaleString('tr-TR')} doğru · ${weeklyStats.totalWrong.toLocaleString('tr-TR')} yanlış · ${weeklyStats.totalBlank.toLocaleString('tr-TR')} boş`}
          />
        </div>
      )}

      <DailyReportTrackingPanel
        students={students}
        weeklyEntries={weeklyEntries}
        title="Günlük rapor takibi"
        subtitle={`${institution?.name || 'Kurum'} öğrencilerinin günlük rapor durumu.`}
        periodsByStudent={periodsByStudent}
        showActivityScopeFilter
      />

      {/* Grafikler */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Ders Bazlı Başarı */}
        <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Ders Bazlı Başarı (%)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={subjectChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip
                  contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                />
                <Bar dataKey="başarı" fill="#003399" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Günlük Performans */}
        <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Günlük Performans</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailyPerformance}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="tarih" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip
                  contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                />
                <Line type="monotone" dataKey="doğru" stroke="#10B981" strokeWidth={2} dot={{ fill: '#10B981' }} />
                <Line type="monotone" dataKey="yanlış" stroke="#EF4444" strokeWidth={2} dot={{ fill: '#EF4444' }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center justify-center gap-6 mt-4">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-green-500"></div>
              <span className="text-sm text-gray-600">Doğru</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-red-500"></div>
              <span className="text-sm text-gray-600">Yanlış</span>
            </div>
          </div>
        </div>

        {/* Doğru/Yanlış Dağılımı */}
        <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Doğru/Yanlış/Boş Dağılımı</h3>
          <div className="h-64 flex items-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={100}
                  paddingAngle={2}
                  dataKey="value"
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                >
                  {pieData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center justify-center gap-4 mt-2">
            {pieData.map((item, index) => (
              <div key={index} className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }}></div>
                <span className="text-sm text-gray-600">{item.name}: {item.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Sınıf Bazlı Dağılım */}
        <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Sınıf Bazlı Öğrenci Dağılımı</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={classDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="sınıf" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip
                  contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                />
                <Bar dataKey="öğrenci" fill="#4F78D3" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* En Başarılı Öğrenciler */}
      <div className="bg-white rounded-2xl shadow-panel border border-slate-200/80 p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-800">En Başarılı Öğrenciler</h3>
          <button
            onClick={() => navigate('/students')}
            className="text-sm text-blue-600 hover:text-blue-700 font-medium"
          >
            Tümünü Görüntüle →
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          {topStudents.map((student, index) => (
            <div
              key={student.id}
              className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 cursor-pointer transition-colors hover:border-brand-300"
              onClick={() => navigate(`/students/${student.id}`)}
            >
              <div className="flex items-center gap-3 mb-3">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center text-white font-bold ${
                  index === 0 ? 'bg-vipred-600' : 'bg-brand-600'
                }`}>
                  {index + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-slate-800 truncate">{student.name}</p>
                  <p className="text-xs text-gray-500">{formatClassLevelLabel(student.classLevel)}</p>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-slate-800">%{student.stats.successRate}</span>
                <span className="text-xs text-gray-500">
                  {student.stats.totalSolved}/{student.stats.totalTarget} soru
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Hızlı işlemler */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <ActionTile
          icon={<GraduationCap className="h-5 w-5" />}
          title="Öğrenci ekle"
          onClick={() => navigate('/students')}
        />
        <ActionTile
          icon={<Users className="h-5 w-5" />}
          title="Öğretmen ekle"
          onClick={() => navigate('/coaches')}
        />
        <ActionTile
          icon={<BookOpen className="h-5 w-5" />}
          title="Haftalık plan"
          onClick={() => navigate('/weekly-planner')}
        />
        <ActionTile
          icon={<MessageCircle className="h-5 w-5" />}
          title="WhatsApp"
          onClick={() => navigate('/whatsapp')}
        />
      </div>
    </div>
  );
}
