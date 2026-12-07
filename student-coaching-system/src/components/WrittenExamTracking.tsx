// Türkçe: Yazılı Takip Modülü - Tablo Görünümü
import React, { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ScoresLoadingPlaceholder } from '../components/ui/ScoresLoadingPlaceholder';
import { useApp } from '../context/AppContext';
import { formatClassLevelLabel } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  FileText,
  Plus,
  X,
  Check,
  Trash2,
  Edit2,
  Save,
  BookOpen,
  Edit3
} from 'lucide-react';

// Sınav tipi seçenekleri
const EXAM_OPTIONS = [
  { semester: 1 as const, examType: '1. Yazılı' as const, label: '1.Dönem 1.Yazılı' },
  { semester: 1 as const, examType: '2. Yazılı' as const, label: '1.Dönem 2.Yazılı' },
  { semester: 2 as const, examType: '1. Yazılı' as const, label: '2.Dönem 1.Yazılı' },
  { semester: 2 as const, examType: '2. Yazılı' as const, label: '2.Dönem 2.Yazılı' },
];

// Başarı rengi
const getScoreColor = (score: number | null): string => {
  if (score === null) return 'text-gray-400 bg-gray-50';
  if (score >= 90) return 'text-green-600 bg-green-50';
  if (score >= 70) return 'text-yellow-600 bg-yellow-50';
  return 'text-red-600 bg-red-50';
};

// Ortalama rengi
const getAverageColor = (avg: number | null): string => {
  if (avg === null) return 'text-gray-500';
  if (avg >= 85) return 'text-green-600';
  if (avg >= 70) return 'text-yellow-600';
  return 'text-red-600';
};

export default function WrittenExamTracking() {
  const { user } = useAuth();
  const {
    students,
    writtenExamScores,
    writtenExamSubjects,
    getWrittenExamSubjectsForStudent,
    addWrittenExamSubjectForStudent,
    removeWrittenExamSubjectForStudent,
    writtenExamSubjectsByStudent,
    addWrittenExamScore,
    updateWrittenExamScore,
    deleteWrittenExamScore,
    getWrittenExamStats,
    scoresDataReady
  } = useApp();

  // State
  const [searchParams] = useSearchParams();
  // Yazılı Sonuç Raporu'ndan öğrenci adına tıklanınca: /written-exam?student=<id>
  const [selectedStudentId, setSelectedStudentId] = useState<string>(() => searchParams.get('student') || '');
  useEffect(() => {
    const sid = searchParams.get('student');
    if (sid) setSelectedStudentId(sid);
  }, [searchParams]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingScore, setEditingScore] = useState<{ id: string; subject: string; semester: number; examType: string } | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ subject: string; semester: number; examType: string } | null>(null);

  // Form state
  const [newScore, setNewScore] = useState({
    subject: '',
    semester: 1 as 1 | 2,
    examType: '1. Yazılı' as '1. Yazılı' | '2. Yazılı',
    score: '',
    date: new Date().toISOString().split('T')[0],
    notes: ''
  });

  // Kullanıcı rolüne göre öğrenci seçenekleri
  const availableStudents = useMemo(() => {
    if (user?.role === 'super_admin' || user?.role === 'admin' || user?.role === 'coach') {
      return students;
    } else if (user?.role === 'student' && user.studentId) {
      return students.filter(s => s.id === user.studentId);
    }
    return students;
  }, [user, students]);

  // Tüm öğrenciler tablosu (öğrenci seçilmeden)
  const [overviewSearch, setOverviewSearch] = useState('');
  const [overviewClass, setOverviewClass] = useState('all');
  const [overviewBranch, setOverviewBranch] = useState('all');
  const [overviewFill, setOverviewFill] = useState<'all' | 'filled' | 'empty'>('all');
  const activeStudents = useMemo(
    () => availableStudents.filter((s) => !s.deletedAt && s.enrollmentStatus !== 'withdrawn'),
    [availableStudents]
  );
  const overviewClassOptions = useMemo(() => {
    const set = new Set(activeStudents.map((s) => String(s.classLevel ?? '').trim()).filter(Boolean));
    return [...set].sort((a, b) => {
      const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
      if (na && nb) return Number(a) - Number(b);
      if (na !== nb) return na ? -1 : 1;
      return a.localeCompare(b, 'tr');
    });
  }, [activeStudents]);
  // Şube seçenekleri: seçili sınıfa göre daralır
  const overviewBranchOptions = useMemo(() => {
    const set = new Set(
      activeStudents
        .filter((s) => overviewClass === 'all' || String(s.classLevel ?? '').trim() === overviewClass)
        .map((s) => String(s.school || '').trim().toLocaleUpperCase('tr-TR'))
        .filter(Boolean)
    );
    return [...set].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [activeStudents, overviewClass]);
  const overviewRows = useMemo(() => {
    const byStudent = new Map<string, Record<string, number[]>>();
    for (const w of writtenExamScores) {
      const v = Number(w.score);
      if (!Number.isFinite(v)) continue;
      const subj = String(w.subject || '').trim();
      const m = byStudent.get(w.studentId) || {};
      (m[subj] ||= []).push(v);
      byStudent.set(w.studentId, m);
    }
    const q = overviewSearch.trim().toLocaleLowerCase('tr-TR');
    return activeStudents
      .map((st) => {
        const m = byStudent.get(st.id) || {};
        const subjects = Object.entries(m)
          .map(([subject, vs]) => ({ subject, value: vs.reduce((a, b) => a + b, 0) / vs.length }))
          .sort((a, b) => a.value - b.value);
        const count = Object.values(m).reduce((a, vs) => a + vs.length, 0);
        const avg = subjects.length ? subjects.reduce((a, x) => a + x.value, 0) / subjects.length : null;
        const branch = String(st.school || '').trim().toLocaleUpperCase('tr-TR');
        return {
          id: st.id,
          name: st.name,
          classLevel: String(st.classLevel ?? '').trim(),
          branch,
          classText: [formatClassLevelLabel(st.classLevel), branch].filter(Boolean).join(' / '),
          count,
          avg,
          subjects
        };
      })
      .filter((r) => {
        if (overviewClass !== 'all' && r.classLevel !== overviewClass) return false;
        if (overviewBranch === 'none' && r.branch) return false;
        if (overviewBranch !== 'all' && overviewBranch !== 'none' && r.branch !== overviewBranch) return false;
        if (overviewFill === 'filled' && !r.count) return false;
        if (overviewFill === 'empty' && r.count) return false;
        if (q && !String(r.name || '').toLocaleLowerCase('tr-TR').includes(q)) return false;
        return true;
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr'));
  }, [activeStudents, writtenExamScores, overviewSearch, overviewClass, overviewBranch, overviewFill]);

  // Seçili öğrenci
  const selectedStudent = students.find(s => s.id === selectedStudentId);

  const subjectsForStudent = useMemo(
    () => (selectedStudentId ? getWrittenExamSubjectsForStudent(selectedStudentId) : []),
    [selectedStudentId, getWrittenExamSubjectsForStudent, writtenExamSubjects, writtenExamSubjectsByStudent]
  );

  const [newSubjectName, setNewSubjectName] = useState('');

  // Öğrencinin sınav notları
  const studentScores = selectedStudentId ? writtenExamScores.filter(s => s.studentId === selectedStudentId) : [];

  // Derslere göre gruplandırılmış notlar - Tablo için
  const subjectScores = useMemo(() => {
    const subjects = selectedStudentId ? subjectsForStudent : [];
    const data: Record<string, {
      s1e1: { score: number | null; id?: string; date?: string };
      s1e2: { score: number | null; id?: string; date?: string };
      s2e1: { score: number | null; id?: string; date?: string };
      s2e2: { score: number | null; id?: string; date?: string };
    }> = {};

    subjects.forEach(subject => {
      const subjectData = studentScores.filter(s => s.subject === subject);

      const s1e1 = subjectData.find(s => s.semester === 1 && s.examType === '1. Yazılı');
      const s1e2 = subjectData.find(s => s.semester === 1 && s.examType === '2. Yazılı');
      const s2e1 = subjectData.find(s => s.semester === 2 && s.examType === '1. Yazılı');
      const s2e2 = subjectData.find(s => s.semester === 2 && s.examType === '2. Yazılı');

      data[subject] = {
        s1e1: s1e1 ? { score: s1e1.score, id: s1e1.id, date: s1e1.date } : { score: null },
        s1e2: s1e2 ? { score: s2e2 ? s1e2.score : (s1e2 as any).score, id: s1e2?.id, date: (s1e2 as any)?.date } : { score: null },
        s2e1: s2e1 ? { score: s2e1.score, id: s2e1.id, date: s2e1.date } : { score: null },
        s2e2: s2e2 ? { score: s2e2.score, id: s2e2.id, date: s2e2.date } : { score: null },
      };
    });

    // Düzeltme: s1e2 ve s2e2'yi doğru ata
    subjects.forEach(subject => {
      const subjectData = studentScores.filter(s => s.subject === subject);
      const s1e2Find = subjectData.find(s => s.semester === 1 && s.examType === '2. Yazılı');
      const s2e2Find = subjectData.find(s => s.semester === 2 && s.examType === '2. Yazılı');

      if (data[subject]) {
        data[subject].s1e2 = s1e2Find ? { score: s1e2Find.score, id: s1e2Find.id, date: s1e2Find.date } : { score: null };
        data[subject].s2e2 = s2e2Find ? { score: s2e2Find.score, id: s2e2Find.id, date: s2e2Find.date } : { score: null };
      }
    });

    return data;
  }, [studentScores, subjectsForStudent, selectedStudentId]);

  // Ortalama hesapla
  const calculateSemesterAvg = (s1: number | null, s2: number | null): number | null => {
    if (s1 === null && s2 === null) return null;
    const scores = [s1, s2].filter(s => s !== null) as number[];
    if (scores.length === 0) return null;
    return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  };

  const calculateYearlyAvg = (s1avg: number | null, s2avg: number | null): number | null => {
    if (s1avg === null && s2avg === null) return null;
    const avgs = [s1avg, s2avg].filter(a => a !== null) as number[];
    if (avgs.length === 0) return null;
    return Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length);
  };

  // İstatistikler
  const stats = selectedStudentId ? getWrittenExamStats(selectedStudentId) : null;

  // Yeni not ekle veya güncelle
  const handleSaveScore = () => {
    if (!selectedStudentId || !newScore.subject || !newScore.score) return;

    const scoreNum = parseInt(newScore.score);
    if (scoreNum < 0 || scoreNum > 100) {
      alert('Not 0-100 arasında olmalıdır');
      return;
    }

    if (editingScore?.id) {
      // Güncelle
      updateWrittenExamScore(editingScore.id, {
        subject: newScore.subject,
        semester: newScore.semester,
        examType: newScore.examType,
        score: scoreNum,
        date: newScore.date,
        notes: newScore.notes || undefined
      });
    } else {
      // Yeni ekle
      addWrittenExamScore({
        id: `we-${Date.now()}`,
        studentId: selectedStudentId,
        subject: newScore.subject,
        semester: newScore.semester,
        examType: newScore.examType,
        examNumber: newScore.examType === '1. Yazılı' ? 1 : 2,
        score: scoreNum,
        date: newScore.date,
        notes: newScore.notes || undefined,
        createdAt: new Date().toISOString()
      });
    }

    setNewScore({
      subject: '',
      semester: 1,
      examType: '1. Yazılı',
      score: '',
      date: new Date().toISOString().split('T')[0],
      notes: ''
    });
    setEditingScore(null);
    setShowAddModal(false);
    setSelectedCell(null);
  };

  // Notu düzenle
  const handleEditScore = (cell: { subject: string; semester: number; examType: string }) => {
    const data = subjectScores[cell.subject];
    if (!data) return;

    let existingScore = null;
    let scoreId: string | undefined;
    let existingDate = new Date().toISOString().split('T')[0];

    if (cell.semester === 1 && cell.examType === '1. Yazılı') {
      existingScore = data.s1e1.score;
      scoreId = data.s1e1.id;
      existingDate = data.s1e1.date || existingDate;
    } else if (cell.semester === 1 && cell.examType === '2. Yazılı') {
      existingScore = data.s1e2.score;
      scoreId = data.s1e2.id;
      existingDate = data.s1e2.date || existingDate;
    } else if (cell.semester === 2 && cell.examType === '1. Yazılı') {
      existingScore = data.s2e1.score;
      scoreId = data.s2e1.id;
      existingDate = data.s2e1.date || existingDate;
    } else if (cell.semester === 2 && cell.examType === '2. Yazılı') {
      existingScore = data.s2e2.score;
      scoreId = data.s2e2.id;
      existingDate = data.s2e2.date || existingDate;
    }

    setNewScore({
      subject: cell.subject,
      semester: cell.semester as 1 | 2,
      examType: cell.examType as '1. Yazılı' | '2. Yazılı',
      score: existingScore !== null ? existingScore.toString() : '',
      date: existingDate,
      notes: ''
    });
    setEditingScore(scoreId ? { id: scoreId, subject: cell.subject, semester: cell.semester, examType: cell.examType } : null);
    setSelectedCell(cell);
    setShowAddModal(true);
  };

  // Notu sil
  const handleDeleteScore = (id: string) => {
    if (confirm('Bu notu silmek istediğinize emin misiniz?')) {
      deleteWrittenExamScore(id);
    }
  };

  if (!scoresDataReady) {
    return (
      <div className="space-y-6">
        <div className="bg-gradient-to-r from-purple-600 to-indigo-600 rounded-2xl p-6 text-white">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 bg-white/20 rounded-xl flex items-center justify-center">
              <FileText className="w-8 h-8" />
            </div>
            <div>
              <h2 className="text-2xl font-bold">Yazılı Takip</h2>
              <p className="text-purple-100">
                {user?.role === 'student' ? 'Kendi sınav notlarınızı takip edin' : 'Öğrenci yazılı sınav notlarını takip edin'}
              </p>
            </div>
          </div>
        </div>
        <ScoresLoadingPlaceholder message="Yazılı notları yükleniyor…" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-r from-purple-600 to-indigo-600 rounded-2xl p-6 text-white">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 bg-white/20 rounded-xl flex items-center justify-center">
            <FileText className="w-8 h-8" />
          </div>
          <div>
            <h2 className="text-2xl font-bold">Yazılı Takip</h2>
            <p className="text-purple-100">
              {user?.role === 'student' ? 'Kendi sınav notlarınızı takip edin' : 'Öğrenci yazılı sınav notlarını takip edin'}
            </p>
          </div>
        </div>
      </div>

      {/* Öğrenci Seçimi */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
        <div className="flex items-center gap-4">
          <BookOpen className="w-5 h-5 text-slate-600" />
          <h3 className="text-lg font-semibold text-slate-800">
            {user?.role === 'student' ? 'Öğrenci Bilgileri' : 'Öğrenci Seçimi'}
          </h3>
          <select
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="flex-1 px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
          >
            <option value="">{user?.role === 'student' ? 'Öğrenci seçin...' : 'Tüm öğrenciler (liste)'}</option>
            {availableStudents.map(student => (
              <option key={student.id} value={student.id}>
                {student.name} — {formatClassLevelLabel(student.classLevel)}
                {student.school ? ` / ${String(student.school).trim().toLocaleUpperCase('tr-TR')}` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Öğrenciye özel yazılı ders listesi */}
      {selectedStudentId && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h3 className="text-lg font-semibold text-slate-800 mb-2 flex items-center gap-2">
            <Edit3 className="w-5 h-5 text-purple-600" />
            Yazılı ders listesi (bu öğrenci)
          </h3>
          <p className="text-sm text-gray-500 mb-4">
            Her öğrencinin tabloda göreceği dersler farklı olabilir. Ders ekleyin veya kaldırın; koç ve öğrenci bu listeyi
            buradan düzenleyebilir.
          </p>
          <div className="flex flex-wrap gap-2 mb-4">
            {subjectsForStudent.map(subj => (
              <span
                key={subj}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-purple-50 text-purple-900 text-sm border border-purple-100"
              >
                {subj}
                <button
                  type="button"
                  onClick={() => {
                    if (confirm(`"${subj}" dersini listeden kaldırmak istiyor musunuz? Bu derse ait yazılı notları da silinecek.`)) {
                      void removeWrittenExamSubjectForStudent(selectedStudentId, subj);
                    }
                  }}
                  className="p-0.5 rounded hover:bg-purple-200 text-purple-700"
                  aria-label="Kaldır"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
            {subjectsForStudent.length === 0 && (
              <span className="text-sm text-gray-400">Henüz ders yok — aşağıdan ekleyin.</span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newSubjectName}
              onChange={e => setNewSubjectName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (newSubjectName.trim()) {
                    addWrittenExamSubjectForStudent(selectedStudentId, newSubjectName);
                    setNewSubjectName('');
                  }
                }
              }}
              placeholder="Örn: Beden Eğitimi"
              className="flex-1 px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <button
              type="button"
              onClick={() => {
                if (newSubjectName.trim()) {
                  addWrittenExamSubjectForStudent(selectedStudentId, newSubjectName);
                  setNewSubjectName('');
                }
              }}
              className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 text-sm font-medium"
            >
              Ders ekle
            </button>
          </div>
        </div>
      )}

      {selectedStudentId && stats && (
        <>
          {/* Genel İstatistikler */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 text-center">
              <p className="text-3xl font-bold text-slate-800">{stats.totalExams}</p>
              <p className="text-sm text-gray-500">Toplam Sınav</p>
            </div>
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 text-center">
              <p className={`text-3xl font-bold ${getAverageColor(stats.yearlyAverage)}`}>
                {stats.yearlyAverage || '-'}
              </p>
              <p className="text-sm text-gray-500">Yıl Sonu ort.</p>
            </div>
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 text-center">
              <p className={`text-3xl font-bold ${getAverageColor(stats.semester1Average)}`}>
                {stats.semester1Average || '-'}
              </p>
              <p className="text-sm text-gray-500">1. Dönem ort.</p>
            </div>
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 text-center">
              <p className={`text-3xl font-bold ${getAverageColor(stats.semester2Average)}`}>
                {stats.semester2Average || '-'}
              </p>
              <p className="text-sm text-gray-500">2. Dönem ort.</p>
            </div>
          </div>

          {/* Tablo Görünümü */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="p-4 border-b border-gray-100 bg-slate-50 flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Ders Bazlı Notlar</h3>
              <button
                onClick={() => {
                  setNewScore({
                    subject: subjectsForStudent[0] || '',
                    semester: 1,
                    examType: '1. Yazılı',
                    score: '',
                    date: new Date().toISOString().split('T')[0],
                    notes: ''
                  });
                  setEditingScore(null);
                  setSelectedCell(null);
                  setShowAddModal(true);
                }}
                className="px-4 py-2 bg-purple-500 text-white rounded-lg hover:bg-purple-600 transition-colors flex items-center gap-2 text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                Yeni Not Ekle
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px]">
                <thead>
                  <tr className="border-b-2 border-gray-200 bg-gradient-to-r from-slate-50 to-gray-50">
                    <th className="text-left py-4 px-4 text-sm font-bold text-slate-700 sticky left-0 bg-gradient-to-r from-slate-50 to-gray-50 z-10">
                      Ders Adı
                    </th>
                    <th className="text-center py-3 px-3 text-xs font-semibold text-purple-600 bg-purple-50 border-l border-purple-100" colSpan={2}>
                      1. Dönem
                    </th>
                    <th className="text-center py-3 px-3 text-sm font-semibold text-slate-600 bg-gray-100">
                      1.Dönem ort.
                    </th>
                    <th className="text-center py-3 px-3 text-xs font-semibold text-green-600 bg-green-50 border-l border-green-100" colSpan={2}>
                      2. Dönem
                    </th>
                    <th className="text-center py-3 px-3 text-sm font-semibold text-slate-600 bg-gray-100">
                      2.Dönem ort.
                    </th>
                    <th className="text-center py-3 px-4 text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-purple-600">
                      Yıl Sonu ort.
                    </th>
                  </tr>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <th className="py-3 px-4 text-left text-xs font-medium text-gray-500 sticky left-0 bg-gray-50 z-10"></th>
                    <th className="py-3 px-3 text-center text-xs font-medium text-gray-600">1.Yazılı</th>
                    <th className="py-3 px-3 text-center text-xs font-medium text-gray-600">2.Yazılı</th>
                    <th className="py-3 px-3 text-center text-xs font-medium text-gray-600"></th>
                    <th className="py-3 px-3 text-center text-xs font-medium text-gray-600">1.Yazılı</th>
                    <th className="py-3 px-3 text-center text-xs font-medium text-gray-600">2.Yazılı</th>
                    <th className="py-3 px-3 text-center text-xs font-medium text-gray-600"></th>
                    <th className="py-3 px-4 text-center text-xs font-medium text-gray-600"></th>
                  </tr>
                </thead>
                <tbody>
                  {subjectsForStudent.map((subject) => {
                    const data = subjectScores[subject] || {
                      s1e1: { score: null },
                      s1e2: { score: null },
                      s2e1: { score: null },
                      s2e2: { score: null }
                    };

                    const s1e1Score = data.s1e1.score;
                    const s1e2Score = data.s1e2.score;
                    const s2e1Score = data.s2e1.score;
                    const s2e2Score = data.s2e2.score;

                    const s1Avg = calculateSemesterAvg(s1e1Score, s1e2Score);
                    const s2Avg = calculateSemesterAvg(s2e1Score, s2e2Score);
                    const yearlyAvg = calculateYearlyAvg(s1Avg, s2Avg);

                    return (
                      <tr key={subject} className="border-b border-gray-100 hover:bg-purple-50/30 transition-colors">
                        <td className="py-4 px-4 text-sm font-semibold text-slate-800 sticky left-0 bg-white z-10">
                          {subject}
                        </td>
                        {/* 1.Dönem 1.Yazılı */}
                        <td className="py-3 px-3 text-center">
                          <button
                            onClick={() => handleEditScore({ subject, semester: 1, examType: '1. Yazılı' })}
                            className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg font-bold text-sm transition-all hover:scale-105 ${getScoreColor(s1e1Score)}`}
                          >
                            {s1e1Score !== null ? s1e1Score : (
                              <span className="text-gray-400 font-normal">-</span>
                            )}
                          </button>
                        </td>
                        {/* 1.Dönem 2.Yazılı */}
                        <td className="py-3 px-3 text-center">
                          <button
                            onClick={() => handleEditScore({ subject, semester: 1, examType: '2. Yazılı' })}
                            className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg font-bold text-sm transition-all hover:scale-105 ${getScoreColor(s1e2Score)}`}
                          >
                            {s1e2Score !== null ? s1e2Score : (
                              <span className="text-gray-400 font-normal">-</span>
                            )}
                          </button>
                        </td>
                        {/* 1.Dönem Ortalama */}
                        <td className="py-3 px-3 text-center bg-gray-50/50">
                          <span className={`inline-block px-3 py-2 rounded-lg font-bold text-sm ${getAverageColor(s1Avg)}`}>
                            {s1Avg !== null ? s1Avg : '-'}
                          </span>
                        </td>
                        {/* 2.Dönem 1.Yazılı */}
                        <td className="py-3 px-3 text-center">
                          <button
                            onClick={() => handleEditScore({ subject, semester: 2, examType: '1. Yazılı' })}
                            className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg font-bold text-sm transition-all hover:scale-105 ${getScoreColor(s2e1Score)}`}
                          >
                            {s2e1Score !== null ? s2e1Score : (
                              <span className="text-gray-400 font-normal">-</span>
                            )}
                          </button>
                        </td>
                        {/* 2.Dönem 2.Yazılı */}
                        <td className="py-3 px-3 text-center">
                          <button
                            onClick={() => handleEditScore({ subject, semester: 2, examType: '2. Yazılı' })}
                            className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg font-bold text-sm transition-all hover:scale-105 ${getScoreColor(s2e2Score)}`}
                          >
                            {s2e2Score !== null ? s2e2Score : (
                              <span className="text-gray-400 font-normal">-</span>
                            )}
                          </button>
                        </td>
                        {/* 2.Dönem Ortalama */}
                        <td className="py-3 px-3 text-center bg-gray-50/50">
                          <span className={`inline-block px-3 py-2 rounded-lg font-bold text-sm ${getAverageColor(s2Avg)}`}
                          >
                            {s2Avg !== null ? s2Avg : '-'}
                          </span>
                        </td>
                        {/* Yıl Sonu Ortalama */}
                        <td className="py-3 px-4 text-center">
                          <span className={`inline-block px-4 py-2 rounded-lg font-bold text-sm bg-gradient-to-r from-indigo-100 to-purple-100 ${getAverageColor(yearlyAvg)}`}
                          >
                            {yearlyAvg !== null ? yearlyAvg : '-'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {subjectsForStudent.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-gray-500">
                        Henüz ders eklenmemiş. Yeni not ekleyerek ders ekleyebilirsiniz.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Tablo Açıklaması */}
            <div className="p-4 border-t border-gray-100 bg-slate-50">
              <p className="text-xs text-gray-500">
                * Notları düzenlemek için ilgili hücreye tıklayın. Ortalamalar otomatik hesaplanır.
              </p>
            </div>
          </div>
        </>
      )}

      {/* Tüm öğrenciler — yönetici / koç: öğrenci seçilmeden herkesin yazılı durumu */}
      {!selectedStudentId && user?.role !== 'student' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100">
          <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 p-4">
            <h3 className="mr-auto text-lg font-semibold text-slate-800">
              Tüm öğrenciler <span className="text-sm font-normal text-gray-500">({overviewRows.length})</span>
            </h3>
            <input
              value={overviewSearch}
              onChange={(e) => setOverviewSearch(e.target.value)}
              placeholder="Öğrenci ara…"
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm"
            />
            <select
              value={overviewClass}
              onChange={(e) => {
                setOverviewClass(e.target.value);
                setOverviewBranch('all');
              }}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm"
            >
              <option value="all">Tüm sınıflar</option>
              {overviewClassOptions.map((c) => (
                <option key={c} value={c}>{formatClassLevelLabel(c)}</option>
              ))}
            </select>
            <select
              value={overviewBranch}
              onChange={(e) => setOverviewBranch(e.target.value)}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm"
              aria-label="Şube"
            >
              <option value="all">Tüm şubeler</option>
              {overviewBranchOptions.map((b) => (
                <option key={b} value={b}>{b} şubesi</option>
              ))}
              <option value="none">Şubesiz</option>
            </select>
            <select
              value={overviewFill}
              onChange={(e) => setOverviewFill(e.target.value as 'all' | 'filled' | 'empty')}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm"
            >
              <option value="all">Herkes</option>
              <option value="filled">Not girenler</option>
              <option value="empty">Not girmeyenler</option>
            </select>
          </div>
          <div className="max-h-[70vh] overflow-auto">
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-4 py-2">Öğrenci</th>
                  <th className="px-4 py-2">Sınıf / şube</th>
                  <th className="px-4 py-2 text-right">Not</th>
                  <th className="px-4 py-2 text-right">Ortalama</th>
                  <th className="px-4 py-2">Dersler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {overviewRows.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedStudentId(r.id)}
                    className="cursor-pointer hover:bg-purple-50/60"
                  >
                    <td className="px-4 py-2 font-medium text-slate-800">{r.name}</td>
                    <td className="px-4 py-2 text-gray-600">{r.classText}</td>
                    <td className="px-4 py-2 text-right text-gray-600">{r.count || '—'}</td>
                    <td className={`px-4 py-2 text-right font-semibold ${getAverageColor(r.avg)}`}>
                      {r.avg == null ? '—' : r.avg.toFixed(1)}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap gap-1">
                        {r.subjects.slice(0, 6).map((x) => (
                          <span key={x.subject} className={`rounded px-1.5 py-0.5 text-xs ${getScoreColor(x.value)}`}>
                            {x.subject} {x.value.toFixed(0)}
                          </span>
                        ))}
                        {r.subjects.length > 6 ? (
                          <span className="text-xs text-gray-400">+{r.subjects.length - 6}</span>
                        ) : null}
                        {!r.subjects.length ? <span className="text-xs text-gray-400">Not girilmemiş</span> : null}
                      </div>
                    </td>
                  </tr>
                ))}
                {!overviewRows.length ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-gray-500">Bu filtrede öğrenci yok.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Empty State */}
      {!selectedStudentId && user?.role === 'student' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-12 text-center">
          <FileText className="w-16 h-16 text-gray-300 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-slate-800 mb-2">
            {user?.role === 'student' ? 'Yazılı Notlarınız' : 'Öğrenci Seçin'}
          </h3>
          <p className="text-gray-500">
            {user?.role === 'student'
              ? 'Henüz yazılı sınav notu eklenmemiş.'
              : 'Yazılı sınav notlarını görüntülemek için yukarıdan bir öğrenci seçin.'}
          </p>
        </div>
      )}

      {/* Add/Edit Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[200] p-4">
          <div className="bg-white rounded-2xl w-full max-w-md">
            <div className="flex items-center justify-between p-6 border-b border-gray-100">
              <h3 className="text-xl font-bold text-slate-800">
                {editingScore ? 'Notu Düzenle' : 'Yeni Yazılı Notu Ekle'}
              </h3>
              <button
                onClick={() => {
                  setShowAddModal(false);
                  setEditingScore(null);
                  setSelectedCell(null);
                }}
                className="icon-tap-btn hover:bg-gray-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {/* Ders Seçimi */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Ders *</label>
                <select
                  value={newScore.subject}
                  onChange={(e) => setNewScore({ ...newScore, subject: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                >
                  <option value="">Ders Seçin</option>
                  {subjectsForStudent.map(subj => (
                    <option key={subj} value={subj}>{subj}</option>
                  ))}
                </select>
              </div>

              {/* Sınav Seçimi */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Dönem *</label>
                  <select
                    value={newScore.semester}
                    onChange={(e) => setNewScore({ ...newScore, semester: parseInt(e.target.value) as 1 | 2 })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                  >
                    <option value={1}>1. Dönem</option>
                    <option value={2}>2. Dönem</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Yazılı *</label>
                  <select
                    value={newScore.examType}
                    onChange={(e) => setNewScore({ ...newScore, examType: e.target.value as '1. Yazılı' | '2. Yazılı' })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                  >
                    <option value="1. Yazılı">1. Yazılı</option>
                    <option value="2. Yazılı">2. Yazılı</option>
                  </select>
                </div>
              </div>

              {/* Not */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Not * (0-100)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={newScore.score}
                  onChange={(e) => setNewScore({ ...newScore, score: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                  placeholder="0-100"
                />
              </div>

              {/* Tarih */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tarih</label>
                <input
                  type="date"
                  value={newScore.date}
                  onChange={(e) => setNewScore({ ...newScore, date: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              {/* Notlar */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Notlar (İsteğe bağlı)</label>
                <textarea
                  value={newScore.notes}
                  onChange={(e) => setNewScore({ ...newScore, notes: e.target.value })}
                  rows={2}
                  className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                  placeholder="Örn: Sorular zorlayıcıydı"
                />
              </div>
            </div>

            <div className="flex justify-between p-6 border-t border-gray-100">
              <div>
                {editingScore && (
                  <button
                    onClick={() => {
                      if (editingScore.id) {
                        handleDeleteScore(editingScore.id);
                        setShowAddModal(false);
                        setEditingScore(null);
                        setSelectedCell(null);
                      }
                    }}
                    className="px-4 py-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors flex items-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" />
                    Sil
                  </button>
                )}
              </div>
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingScore(null);
                    setSelectedCell(null);
                  }}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                >
                  İptal
                </button>
                <button
                  onClick={handleSaveScore}
                  disabled={!newScore.subject || !newScore.score}
                  className="px-4 py-2 bg-purple-500 text-white rounded-lg hover:bg-purple-600 transition-colors flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Save className="w-4 h-4" />
                  {editingScore ? 'Kaydet' : 'Ekle'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
