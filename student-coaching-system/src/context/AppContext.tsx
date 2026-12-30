// Türkçe: Uygulama genel durum yönetimi - Supabase Gerçek Veritabanı ile
import React, { createContext, useContext, useState, useEffect, useCallback, useLayoutEffect, ReactNode } from 'react';
import { isUuid } from '../utils/uuid';
import {
  Student,
  Coach,
  WeeklyEntry,
  User,
  UserRole,
  TopicPool,
  TopicProgress,
  Institution,
  OrganizationPlan,
  ExamResult,
  AICoachSuggestion,
  Book,
  ReadingLog,
  ReadingStats,
  WrittenExamScore,
  WrittenExamStats,
  WrittenExamComment,
  inferProgramName
} from '../types';
import { db } from '../lib/database';
import { getAuthToken } from '../lib/session';
import type { EdesisRestoreResult } from '../lib/edesis/edesisRestoreNote';
import { bookRowPatchFromBook, bookStatusFromRow, mergeBookStatusPatch } from '../lib/bookReadingStatus';
import { resolveCoachRecordId, resolveStudentRecordId } from '../lib/coachResolve';
import { isSupabaseReady, supabase, supabaseBaseUrl, verifySupabaseReachable } from '../lib/supabase';
import { studentRowToStudent, coachRowToCoach, type ApiStudentRow } from '../lib/mapStudentRow';
import {
  encodeTopicProgressNotes,
  isTopicMarkedCompleted,
  normalizeTopicLabel,
  stableTopicProgressTopicId,
  topicLabelsEqual,
  topicProgressDedupeKey,
  topicProgressRowToApp,
  type TopicProgressDbRow
} from '../lib/topicProgressSync';
import {
  addPendingExam,
  flushPendingExams,
  patchPendingExam,
  readPendingExams,
  removePendingExam
} from '../lib/pendingExamResults';
import { appendMissing, createPendingStore } from '../lib/pendingRecords';
import { aiSuggestionFromRow, examResultFromRow, readingLogFromRow, type ExamResultRow } from '../lib/appSyncMappers';
import {
  pickInstitutionForActor,
  readActiveInstitutionIdForRole,
  resolveSuperAdminDefaultInstitutionId,
  resolveTenantScopeInstitutionId,
  userMaySwitchInstitution,
  writeActiveInstitutionIdForRole,
  ACTIVE_INSTITUTION_STORAGE_KEY,
  SUPER_ADMIN_ACTIVE_INSTITUTION_STORAGE_KEY
} from '../lib/activeInstitutionScope';
import { useAuth } from './AuthContext';
import { useOrganization } from './OrganizationContext';
import { userRoleTags } from '../config/rolePermissions';
import { sortByFirstName } from '../lib/personNameSort';
import { topicPool as defaultTopicPool } from '../data/mockData';
import { mergeTopicPools } from '../lib/mergeTopicPools';
import { stripRetiredGrade11Topics } from '../data/grade11Maarif2026TopicPool';
import { stripRetiredGrade7Topics } from '../data/grade7Maarif2026TopicPool';
import { mergeStudyTracksIntoSubjects, studyTracksForClassLevel } from '../lib/studyTrackSubjects';
import {
  clearStudentCoachQuestionStatsCache,
  currentWeekRangeYmd,
  getCachedStudentCoachQuestionStats,
  loadCoachQuestionStatsBatch,
} from '../lib/studentCoachQuestionStats';

/**
 * coachId / school: `undefined` = dokunma, `null` = boşalt (koçtan / şubeden çıkar).
 */
export type StudentProfileUpdate = Omit<Partial<Student>, 'coachId' | 'school'> & {
  coachId?: string | null;
  school?: string | null;
  package?: 'trial' | 'starter' | 'professional' | 'enterprise';
  startDate?: string;
  endDate?: string;
  isActive?: boolean;
};

/** Kabuk bootstrap (kurum/öğrenci/koç) skor paketini bekletmez */
export const APP_SHELL_FAST_MARKER = 'app-shell-fast-2026-08-28';

// LocalStorage anahtarları
/** Sunucuya yazılamamış okuma kayıtları / AI önerileri (bkz. lib/pendingRecords). */
const pendingReadingLogs = createPendingStore<ReadingLog>('coaching_reading_logs_pending');
const pendingAiSuggestions = createPendingStore<AICoachSuggestion>('coaching_ai_suggestions_pending');

const STORAGE_KEYS = {
  students: 'coaching_students',
  coaches: 'coaching_coaches',
  weeklyEntries: 'coaching_weekly_entries',
  institutions: 'coaching_institutions',
  activeInstitutionId: 'coaching_active_institution',
  customTopics: 'coaching_custom_topics',
  topicProgress: 'coaching_topic_progress',
  examResults: 'coaching_exam_results',
  aiSuggestions: 'coaching_ai_suggestions',
  books: 'coaching_books',
  readingLogs: 'coaching_reading_logs',
  writtenExamScores: 'coaching_written_exam_scores',
  writtenExamSubjects: 'coaching_written_exam_subjects',
  writtenExamSubjectsByStudent: 'coaching_written_exam_subjects_by_student'
};

const DEFAULT_WRITTEN_EXAM_SUBJECTS = [
  'Türkçe',
  'Matematik',
  'Fen Bilimleri',
  'Sosyal Bilgiler',
  'İngilizce',
  'Din Kültürü'
];

/** DB listesi ile localStorage birleştir — aynı e-posta için DB öncelikli */
const mergeStudentsByEmail = (fromDb: Student[], fromLocal: Student[]): Student[] => {
  const emails = new Set(fromDb.map(s => s.email.toLowerCase()));
  const out = [...fromDb];
  for (const s of fromLocal) {
    if (!emails.has(s.email.toLowerCase())) {
      out.push(s);
      emails.add(s.email.toLowerCase());
    }
  }
  return out;
};

const mergeCoachesByEmail = (fromDb: Coach[], fromLocal: Coach[]): Coach[] => {
  const emails = new Set(fromDb.map(c => c.email.toLowerCase()));
  const out = [...fromDb];
  for (const c of fromLocal) {
    if (!emails.has(c.email.toLowerCase())) {
      out.push(c);
      emails.add(c.email.toLowerCase());
    }
  }
  return out;
};

// LocalStorage'dan veri yükle
const loadFromStorage = <T,>(key: string, defaultValue: T): T => {
  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch (error) {
    console.error(`${key} yüklenirken hata:`, error);
  }
  return defaultValue;
};

// LocalStorage'a veri kaydet
const saveToStorage = <T,>(key: string, value: T): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error(`${key} kaydedilirken hata:`, error);
  }
};

// Varsayılan kurum (yerel boş liste veya yedek)
const createDefaultInstitution = (): Institution => ({
  id: '',
  name: 'Kurum',
  phone: '',
  address: '',
  email: '',
  website: '',
  logo: '',
  isActive: true,
  createdAt: new Date().toISOString()
});

interface AppState {
  // Kullanıcı
  currentUser: User | null;
  setCurrentUser: (user: User | null) => void;
  userRole: UserRole;
  setUserRole: (role: UserRole) => void;

  /** Shell (kurum/öğrenci/koç) yüklendi; skor paketini bekletmez */
  appDataLoading: boolean;
  /** Deneme + yazılı + haftalık paket yüklendi */
  scoresDataReady: boolean;

  // Öğrenciler
  students: Student[];
  /** Öğretmen kapsamı (grup/özel ders); koç paneli istatistiklerinde kullanılmaz */
  teacherScopeStudents: Student[];
  /** Kurum kapsamındaki tüm öğrenciler (sınıf atama, kullanıcı yönetimi ile uyumlu) */
  institutionStudents: Student[];
  addStudent: (student: Student) => Promise<{ student: Student; persisted: boolean }>;
  /** `edesis` yalnız öğrenci arşivden geri alındığında dolu gelir */
  updateStudent: (id: string, student: StudentProfileUpdate) => Promise<{ edesis?: EdesisRestoreResult }>;
  deleteStudent: (id: string) => void;
  /** Sunucuda zaten arşivlenen/silinen öğrenciyi yalnızca ekrandaki listeden çıkarır (API çağırmaz). */
  forgetStudentLocally: (id: string) => void;

  // Eğitim Koçları
  coaches: Coach[];
  addCoach: (coach: Coach) => void;
  updateCoach: (id: string, coach: Partial<Coach>) => void;
  deleteCoach: (id: string) => void;

  // Haftalık Kayıtlar
  weeklyEntries: WeeklyEntry[];
  addWeeklyEntry: (entry: WeeklyEntry) => void;
  mergeWeeklyEntries: (entries: WeeklyEntry[]) => void;
  updateWeeklyEntry: (id: string, entry: Partial<WeeklyEntry>) => void;
  deleteWeeklyEntry: (id: string) => void;
  getStudentEntries: (studentId: string) => WeeklyEntry[];

  // Kurum Bilgileri (Çoklu Kurum Desteği)
  institutions: Institution[];
  addInstitution: (
    institution: Institution,
    opts?: { plan?: 'starter' | 'professional' | 'enterprise' }
  ) => Promise<Institution | null>;
  updateInstitution: (id: string, info: Partial<Institution>) => void;
  deleteInstitution: (id: string) => Promise<void>;
  setActiveInstitution: (id: string) => void;
  institution: Institution;
  activeInstitutionId: string | null;

  // Konu Havuzu
  getTopics: (subject: string, classLevel: number | string | undefined | null) => string[];
  addTopic: (subject: string, classLevel: number | string | undefined | null, topic: string) => void;
  getTopicsByClass: (classLevel: number | string | undefined | null) => {
    regular: Record<string, string[]>;
    tytSubjects: Record<string, string[]>;
    aytSubjects: Record<string, string[]>;
    isYKS: boolean;
  };

  // Konu Takibi
  topicProgress: TopicProgress[];
  markTopicCompleted: (studentId: string, subject: string, topic: string, entryId?: string) => Promise<void>;
  unmarkTopicCompleted: (studentId: string, subject: string, topic: string) => Promise<void>;
  getStudentTopicProgress: (studentId: string) => TopicProgress[];
  getCompletedTopicsBySubject: (studentId: string, subject: string) => TopicProgress[];
  resetTopicProgress: (studentId: string) => Promise<void>;
  refreshTopicProgress: () => Promise<void>;
  refreshBooks: () => Promise<void>;

  // İstatistikler
  getStudentStats: (studentId: string) => {
    totalTarget: number;
    totalSolved: number;
    totalCorrect: number;
    /** Koç hedefi varken sayıların ait olduğu tarih aralığı */
    rangeFrom?: string;
    rangeTo?: string;
    totalWrong: number;
    totalBlank: number;
    realizationRate: number;
    successRate: number;
    totalReadingMinutes: number;
  };
  /** Koç kotası / çözülen önbelleğini yeniler (tüm öğrenciler veya verilen liste) */
  refreshCoachQuestionStats: (studentIds?: string[]) => Promise<void>;
  coachQuestionStatsTick: number;

  // Deneme Sınavları
  examResults: ExamResult[];
  addExamResult: (exam: ExamResult) => Promise<void>;
  updateExamResult: (id: string, exam: Partial<ExamResult>) => Promise<void>;
  deleteExamResult: (id: string) => Promise<void>;
  getStudentExamResults: (studentId: string) => ExamResult[];
  getLatestExamResult: (studentId: string) => ExamResult | null;

  // AI Koç Önerileri
  aiSuggestions: AICoachSuggestion[];
  addAISuggestion: (suggestion: AICoachSuggestion) => Promise<void>;
  updateAISuggestion: (id: string, updates: Partial<AICoachSuggestion>) => Promise<void>;
  markSuggestionRead: (id: string) => Promise<void>;
  deleteAISuggestion: (id: string) => Promise<void>;
  getStudentAISuggestions: (studentId: string) => AICoachSuggestion[];
  generateAISuggestions: (studentId: string) => Promise<void>;

  // Seçili öğrenci
  selectedStudentId: string | null;
  setSelectedStudentId: (id: string | null) => void;

  // ============ KİTAP OKUMA TAKİBİ ============
  books: Book[];
  addBook: (book: Book) => void;
  updateBook: (id: string, book: Partial<Book>) => void;
  deleteBook: (id: string) => void;
  getStudentBooks: (studentId: string) => Book[];

  readingLogs: ReadingLog[];
  addReadingLog: (log: ReadingLog) => Promise<void>;
  updateReadingLog: (id: string, log: Partial<ReadingLog>) => Promise<void>;
  deleteReadingLog: (id: string) => Promise<void>;
  getStudentReadingLogs: (studentId: string) => ReadingLog[];
  getReadingStats: (studentId: string) => ReadingStats;
  getBookReadingTime: (bookId: string) => number;
  getReadingHeatmap: (studentId: string, year: number, month: number) => Record<string, number>;
  getCurrentStreak: (studentId: string) => number;
  getLongestStreak: (studentId: string) => number;
  getReadingComments: (studentId: string) => { type: string; title: string; description: string }[];
  getReadingBadges: (studentId: string) => { id: string; name: string; icon: string; description: string; earned: boolean }[];

  // ============ YAZILI TAKİBİ ============
  writtenExamScores: WrittenExamScore[];
  addWrittenExamScore: (score: WrittenExamScore) => void;
  updateWrittenExamScore: (id: string, score: Partial<WrittenExamScore>) => void;
  deleteWrittenExamScore: (id: string) => void;
  getStudentWrittenExamScores: (studentId: string) => WrittenExamScore[];
  /** Varsayılan yazılı ders şablonu (yeni öğrenci listesi) */
  writtenExamSubjects: string[];
  addWrittenExamSubject: (subject: string) => void;
  removeWrittenExamSubject: (subject: string) => void;
  getWrittenExamSubjectsForStudent: (studentId: string) => string[];
  addWrittenExamSubjectForStudent: (studentId: string, subject: string) => void;
  removeWrittenExamSubjectForStudent: (studentId: string, subject: string) => Promise<void>;
  writtenExamSubjectsByStudent: Record<string, string[]>;
  getSubjectScores: (studentId: string, subject: string) => WrittenExamScore[];
  calculateSemesterAverage: (studentId: string, subject: string, semester: 1 | 2) => number;
  calculateYearlyAverage: (studentId: string, subject: string) => number;
  calculateOverallAverage: (studentId: string) => number;
  getWrittenExamStats: (studentId: string) => WrittenExamStats;
  getWrittenExamComments: (studentId: string) => WrittenExamComment[];
}

const AppContext = createContext<AppState | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  const { user, effectiveUser, linkedStudent, isImpersonating } = useAuth();
  const { syncOrganizationsFromInstitutions } = useOrganization();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('admin');
  const [appDataLoading, setAppDataLoading] = useState(true);
  const [scoresDataReady, setScoresDataReady] = useState(false);

  // Öğrenci/koç listesi: tarayıcılar arası tutarlılık için ilk boyutta localStorage kullanma —
  // eski `coaching_students` önbelleği yanlış sınıf / hayalet kayıt gösterebiliyordu; kaynak Supabase.
  const [students, setStudents] = useState<Student[]>(() => []);
  const [coaches, setCoaches] = useState<Coach[]>(() => []);
  const studentsRef = React.useRef<Student[]>([]);
  studentsRef.current = students;
  const [weeklyEntries, setWeeklyEntries] = useState<WeeklyEntry[]>([]);

  // Kurumlar — oturumlar arası önbellekten okuma yok (yanlış kurum flaşı); kaynak Supabase.
  const [institutions, setInstitutions] = useState<Institution[]>(() =>
    loadFromStorage<Institution[]>(STORAGE_KEYS.institutions, [])
  );

  const [activeInstitutionId, setActiveInstitutionId] = useState<string | null>(() => null);

  const tenantScopeInstitutionId = React.useMemo(
    () =>
      resolveTenantScopeInstitutionId({
        role: effectiveUser?.role,
        userInstitutionId: effectiveUser?.institutionId,
        selectedInstitutionId: activeInstitutionId,
        fallbackInstitutionId: userMaySwitchInstitution(effectiveUser?.role)
          ? resolveSuperAdminDefaultInstitutionId(institutions)
          : institutions[0]?.id ?? null
      }),
    [effectiveUser?.role, effectiveUser?.institutionId, activeInstitutionId, institutions]
  );

  const institution = React.useMemo(
    () =>
      pickInstitutionForActor(institutions, {
        role: effectiveUser?.role,
        userInstitutionId: effectiveUser?.institutionId,
        activeInstitutionId: tenantScopeInstitutionId
      }) || createDefaultInstitution(),
    [institutions, effectiveUser?.role, effectiveUser?.institutionId, tenantScopeInstitutionId]
  );

  const clearTenantData = useCallback(() => {
    setStudents([]);
    setCoaches([]);
    setWeeklyEntries([]);
    setBooks([]);
    setReadingLogs([]);
    setWrittenExamScores([]);
    setExamResults([]);
    setAISuggestions([]);
    setTopicProgress([]);
  }, []);

  /** Kullanıcı değişince eski kiracı verisini ve kurum seçimini anında sıfırla. */
  useLayoutEffect(() => {
    clearTenantData();
    if (!effectiveUser) {
      setActiveInstitutionId(null);
      return;
    }
    if (!userMaySwitchInstitution(effectiveUser.role)) {
      const own = String(effectiveUser.institutionId || '').trim();
      if (own) {
        setActiveInstitutionId(own);
        writeActiveInstitutionIdForRole(own, effectiveUser.role);
      } else {
        setActiveInstitutionId(null);
      }
      return;
    }
    try {
      localStorage.removeItem(ACTIVE_INSTITUTION_STORAGE_KEY);
    } catch {
      /* noop */
    }
    const stored = readActiveInstitutionIdForRole(effectiveUser.role);
    setActiveInstitutionId(stored);
  }, [effectiveUser?.id, effectiveUser?.role, effectiveUser?.institutionId, clearTenantData]);

  // Topic pool - varsayılan mockData + kullanıcı ekleri (localStorage)
  const [customTopics, setCustomTopics] = useState<TopicPool>(() => {
    const stored = loadFromStorage<TopicPool>(STORAGE_KEYS.customTopics, {});
    // Eylül 2026: kaldırılan eski 7. ve 11. sınıf konuları tarayıcı hafızasından da temizlenir
    return mergeTopicPools(defaultTopicPool, stripRetiredGrade7Topics(stripRetiredGrade11Topics(stored)));
  });
  /** getTopics/getTopicsByClass: customTopics bazen kısmi kalabiliyor; her zaman varsayılan havuzla birleştir */
  const effectiveTopicPool = React.useMemo(
    () => mergeTopicPools(defaultTopicPool, customTopics),
    [customTopics]
  );
  const [topicProgress, setTopicProgress] = useState<TopicProgress[]>(() =>
    loadFromStorage<TopicProgress[]>(STORAGE_KEYS.topicProgress, [])
  );

  // Deneme sınavları — kaynak Supabase `exam_results.app_payload` (tarayıcılar arası)
  const [examResults, setExamResults] = useState<ExamResult[]>(() => []);

  // AI Koç Önerileri — `ai_coach_suggestions`
  const [aiSuggestions, setAISuggestions] = useState<AICoachSuggestion[]>(() => []);

  // ============ KİTAP OKUMA TAKİBİ - Gerçek database ============
  const [books, setBooks] = useState<Book[]>([]);
  const [readingLogs, setReadingLogs] = useState<ReadingLog[]>([]);

  const ensureSupabaseReady = async (): Promise<void> => {
    if (!isSupabaseReady) {
      throw new Error(
        'Supabase yapılandırması eksik/geçersiz. Vercel’de VITE_SUPABASE_* veya SUPABASE_URL + SUPABASE_ANON_KEY (anon) tanımlı mı, Production + Redeploy yapıldı mı kontrol edin.'
      );
    }
    if (effectiveUser?.id || getAuthToken()) {
      return;
    }
    const reachable = await verifySupabaseReachable();
    if (!reachable) {
      throw new Error(
        `Supabase erişilemedi (${supabaseBaseUrl}). URL, anon key, RLS policy ve tablo kurulumunu kontrol edin.`
      );
    }
  };

  // Supabase'den veri yükle — kabuk (kurum/öğrenci/koç) önce; skor paketi arka planda
  useEffect(() => {
    if (!isSupabaseReady) {
      console.error(
        '[AppContext] Supabase yapılandırması eksik/geçersiz. Fallback kapalı olduğu için uygulama DB olmadan çalışmaz.'
      );
      setStudents([]);
      setCoaches([]);
      setWeeklyEntries([]);
      setBooks([]);
      setReadingLogs([]);
      setWrittenExamScores([]);
      setExamResults([]);
      setAISuggestions([]);
      setAppDataLoading(false);
      setScoresDataReady(false);
      return;
    }

    if (!isSupabaseReady || !effectiveUser) {
      return;
    }

    /** Veli: personel/öğrenci verisi yüklenmez; veli paneli kendi API'sinden (/api/parent-portal) okur. */
    if (effectiveUser.role === 'parent') {
      setStudents([]);
      setCoaches([]);
      setWeeklyEntries([]);
      setBooks([]);
      setReadingLogs([]);
      setWrittenExamScores([]);
      setExamResults([]);
      setAISuggestions([]);
      setAppDataLoading(false);
      setScoresDataReady(true);
      return;
    }

    const loadForUserId = effectiveUser.id;
    let cancelled = false;
    const stale = () => cancelled || effectiveUser?.id !== loadForUserId;

    const loadDataFromDatabase = async () => {
      setAppDataLoading(true);
      setScoresDataReady(false);
      try {
        await ensureSupabaseReady();
        if (stale()) return;

        const isStudentRole = effectiveUser?.role === 'student';
        const useTenantInstitutionFilter =
          effectiveUser?.role === 'admin' || effectiveUser?.role === 'super_admin';
        const userInstId =
          effectiveUser?.institutionId && isUuid(effectiveUser.institutionId)
            ? effectiveUser.institutionId
            : null;
        const earlyScope = isStudentRole
          ? undefined
          : useTenantInstitutionFilter
            ? activeInstitutionId || userInstId || undefined
            : undefined;

        const viewAsRoleTags = userRoleTags(effectiveUser);
        const realRoleTags = userRoleTags(user);
        const realCanViewAs =
          realRoleTags.includes('super_admin') || realRoleTags.includes('admin');
        const viewAsUserId =
          isImpersonating &&
          realCanViewAs &&
          effectiveUser?.id &&
          (viewAsRoleTags.includes('coach') ||
            viewAsRoleTags.includes('teacher') ||
            viewAsRoleTags.includes('student') ||
            viewAsRoleTags.includes('admin'))
            ? effectiveUser.id
            : undefined;
        const studentsOpts = viewAsUserId ? { viewAsUserId } : undefined;

        if (import.meta.env.DEV) {
          void db.initializeDatabase().catch(() => undefined);
        }

        const [instOutcome, studentsOutcome, coachesOutcome] = await Promise.allSettled([
          db.getInstitutions(),
          db.getStudents(earlyScope, studentsOpts),
          isStudentRole ? Promise.resolve([]) : db.getCoaches(earlyScope)
        ]);
        if (stale()) return;

        let dbInstitutions: Awaited<ReturnType<typeof db.getInstitutions>> = [];
        if (instOutcome.status === 'fulfilled') {
          dbInstitutions = instOutcome.value;
        } else {
          console.warn('[AppContext] Kurumlar yüklenemedi, önbellek kullanılıyor:', instOutcome.reason);
          const cached = loadFromStorage<Institution[]>(STORAGE_KEYS.institutions, []);
          dbInstitutions = cached.map((i) => ({
            id: i.id,
            name: i.name,
            email: i.email,
            phone: i.phone || null,
            address: i.address || null,
            website: i.website || null,
            logo: i.logo || null,
            plan: i.plan,
            is_active: i.isActive,
            whatsapp_automation_enabled: i.whatsappAutomationEnabled !== false,
            created_at: i.createdAt,
            updated_at: i.createdAt
          }));
        }

        let loadedInstitutions: Institution[] = [];
        if (dbInstitutions.length > 0) {
          loadedInstitutions = dbInstitutions.map((i) => {
            const plan: OrganizationPlan =
              i.plan === 'starter' || i.plan === 'professional' || i.plan === 'enterprise'
                ? i.plan
                : 'professional';
            return {
              id: i.id,
              name: i.name,
              email: i.email,
              phone: i.phone || undefined,
              address: i.address || undefined,
              website: i.website || undefined,
              logo: i.logo || undefined,
              isActive: i.is_active,
              whatsappAutomationEnabled:
                (i as { whatsapp_automation_enabled?: boolean | null }).whatsapp_automation_enabled !==
                false,
              createdAt: i.created_at,
              plan
            };
          });
        } else {
          const cached = loadFromStorage<Institution[]>(STORAGE_KEYS.institutions, []);
          if (cached.length > 0) loadedInstitutions = cached;
        }
        setInstitutions(loadedInstitutions);
        saveToStorage(STORAGE_KEYS.institutions, loadedInstitutions);
        if (getAuthToken() && effectiveUser?.role === 'super_admin') {
          syncOrganizationsFromInstitutions(loadedInstitutions);
        }

        if (loadedInstitutions.length === 0) {
          setActiveInstitutionId(null);
          saveToStorage(STORAGE_KEYS.activeInstitutionId, null);
        }

        const knownIds = new Set(loadedInstitutions.map((i) => i.id));
        const canSwitchTenant = userMaySwitchInstitution(effectiveUser?.role);
        const defaultInstitutionId = canSwitchTenant
          ? resolveSuperAdminDefaultInstitutionId(loadedInstitutions)
          : loadedInstitutions[0]?.id;
        const scopeInstitutionId = resolveTenantScopeInstitutionId({
          role: effectiveUser?.role,
          userInstitutionId: userInstId,
          selectedInstitutionId: activeInstitutionId,
          fallbackInstitutionId: defaultInstitutionId ?? null
        });
        const resolvedActiveId =
          scopeInstitutionId && knownIds.has(scopeInstitutionId)
            ? scopeInstitutionId
            : !canSwitchTenant && userInstId && knownIds.has(userInstId)
              ? userInstId
              : defaultInstitutionId;
        if (loadedInstitutions.length > 0) {
          if (!canSwitchTenant && userInstId && knownIds.has(userInstId)) {
            if (activeInstitutionId !== userInstId) setActiveInstitutionId(userInstId);
          } else if (canSwitchTenant) {
            const next = resolvedActiveId || defaultInstitutionId || null;
            if (next && activeInstitutionId !== next) {
              setActiveInstitutionId(next);
              writeActiveInstitutionIdForRole(next, effectiveUser?.role);
            } else if (!readActiveInstitutionIdForRole(effectiveUser?.role) && next) {
              writeActiveInstitutionIdForRole(next, effectiveUser?.role);
            }
          } else if (userInstId) {
            if (activeInstitutionId !== userInstId) setActiveInstitutionId(userInstId);
          } else {
            if (activeInstitutionId) setActiveInstitutionId(null);
          }
        }

        const institutionScope = isStudentRole
          ? undefined
          : useTenantInstitutionFilter
            ? resolvedActiveId || defaultInstitutionId || undefined
            : undefined;

        let dbStudents =
          studentsOutcome.status === 'fulfilled' ? studentsOutcome.value : [];
        if (studentsOutcome.status === 'rejected') {
          console.warn('[AppContext] getStudents (boş devam):', studentsOutcome.reason);
        }
        const scopeMismatch =
          Boolean(institutionScope) &&
          String(earlyScope || '') !== String(institutionScope || '');
        if (scopeMismatch) {
          try {
            dbStudents = await db.getStudents(institutionScope, studentsOpts);
          } catch (e) {
            console.warn('[AppContext] getStudents yeniden deneme:', e);
          }
        }

        let loadedStudents: Student[] = dbStudents.map(studentRowToStudent);
        setStudents(loadedStudents);

        let coachesRows =
          coachesOutcome.status === 'fulfilled' ? coachesOutcome.value : [];
        if (coachesOutcome.status === 'rejected') {
          console.warn('[AppContext] getCoaches (boş devam):', coachesOutcome.reason);
        }
        if (scopeMismatch && !isStudentRole) {
          try {
            coachesRows = await db.getCoaches(institutionScope);
          } catch (e) {
            console.warn('[AppContext] getCoaches yeniden deneme:', e);
          }
        }
        const loadedCoaches: Coach[] = (coachesRows || []).map((c) => coachRowToCoach(c));
        const localCoaches = loadFromStorage<Coach[]>(STORAGE_KEYS.coaches, []).map((c) => ({
          ...c,
          subjects: Array.isArray(c.subjects) ? c.subjects : [],
          studentIds: Array.isArray(c.studentIds) ? c.studentIds : [],
          institutionId: c.institutionId || institutionScope || loadedInstitutions[0]?.id
        }));
        setCoaches(mergeCoachesByEmail(loadedCoaches, localCoaches));

        if (stale()) return;
        setAppDataLoading(false);
        void APP_SHELL_FAST_MARKER;

        try {
        const studentIdScope = new Set(loadedStudents.map((s) => s.id));
        const restrictRelatedDataByStudents = !isStudentRole && Boolean(institutionScope);
        const sidList = loadedStudents.map((s) => s.id);
        const hasAuth = Boolean(getAuthToken());
        const hasStudents = sidList.length > 0;
        const prefsInstId = resolvedActiveId || defaultInstitutionId || null;

        const [
          entriesResult,
          booksResult,
          writtenResult,
          examResult,
          logsResult,
          sugResult,
          topicResult,
          prefsResult
        ] = await Promise.allSettled([
          db.getWeeklyEntries(undefined, institutionScope),
          db.getBookReadings(),
          db.getWrittenExams(),
          hasAuth && hasStudents ? db.getExamResultsForStudents(sidList) : Promise.resolve([]),
          hasAuth && hasStudents ? db.getReadingLogsForStudents(sidList) : Promise.resolve([]),
          hasAuth && hasStudents ? db.getAiCoachSuggestionsForStudents(sidList) : Promise.resolve([]),
          hasAuth && hasStudents ? db.getTopicProgressForStudents(sidList) : Promise.resolve([]),
          prefsInstId && hasAuth
            ? db.getInstitutionWrittenExamPrefs(prefsInstId)
            : Promise.resolve(null)
        ]);
        if (stale()) return;

        if (entriesResult.status === 'fulfilled') {
          const loadedEntries: WeeklyEntry[] = entriesResult.value.map((e) => ({
            id: e.id,
            studentId: e.student_id,
            date: e.date,
            subject: e.subject,
            topic: e.topic,
            targetQuestions: e.target_questions,
            solvedQuestions: e.solved_questions,
            correctAnswers: e.correct,
            wrongAnswers: e.wrong,
            blankAnswers: e.blank,
            coachComment: e.notes || undefined,
            readingMinutes: e.reading_minutes || undefined,
            pagesRead: (e as { pages_read?: number }).pages_read ?? undefined,
            screenTimeMinutes: (e as { screen_time_minutes?: number }).screen_time_minutes ?? undefined,
            studyMinutes: (e as { study_minutes?: number }).study_minutes ?? undefined,
            bookId: e.book_id || undefined,
            bookTitle: e.book_title || undefined,
            createdAt: e.created_at
          }));
          setWeeklyEntries(loadedEntries);
        } else {
          console.warn('[AppContext] getWeeklyEntries:', entriesResult.reason);
        }

        if (booksResult.status === 'fulfilled') {
          const mappedBooks: Book[] = booksResult.value.map((b) => ({
            id: b.id,
            studentId: b.student_id,
            title: b.book_title,
            author: b.author || undefined,
            pagesRead: b.pages_read,
            startDate: b.start_date || '',
            endDate: b.end_date || undefined,
            status: bookStatusFromRow(b),
            notes: b.notes || undefined,
            institutionId: b.institution_id || undefined,
            createdAt: b.created_at
          }));
          setBooks(
            restrictRelatedDataByStudents
              ? mappedBooks.filter((b) => studentIdScope.has(b.studentId))
              : mappedBooks
          );
        } else {
          console.warn('[AppContext] getBookReadings:', booksResult.reason);
        }

        if (writtenResult.status === 'fulfilled') {
          const mappedWritten: WrittenExamScore[] = writtenResult.value.map((w) => ({
            id: w.id,
            studentId: w.student_id,
            subject: w.subject,
            semester: w.semester,
            examType: w.exam_type,
            score: w.score,
            date: w.date || new Date().toISOString().split('T')[0],
            notes: w.notes || undefined,
            createdAt: w.created_at
          }));
          setWrittenExamScores(
            restrictRelatedDataByStudents
              ? mappedWritten.filter((w) => studentIdScope.has(w.studentId))
              : mappedWritten
          );
        } else {
          console.warn('[AppContext] getWrittenExams:', writtenResult.reason);
          setWrittenExamScores([]);
        }

        if (examResult.status === 'fulfilled') {
          let exams = examResult.value
            .map((r) => examResultFromRow(r as ExamResultRow))
            .filter((e): e is ExamResult => Boolean(e));
          if (restrictRelatedDataByStudents) {
            exams = exams.filter((e) => studentIdScope.has(e.studentId));
          }
          setExamResults(
            exams.sort((a, b) => new Date(b.examDate).getTime() - new Date(a.examDate).getTime())
          );
        } else {
          console.warn('[AppContext] exam_results yükleme:', examResult.reason);
          setExamResults([]);
        }

        setScoresDataReady(true);

        if (logsResult.status === 'fulfilled') {
          let logs = logsResult.value.map((r) => readingLogFromRow(r));
          if (restrictRelatedDataByStudents) {
            logs = logs.filter((l) => studentIdScope.has(l.studentId));
          }
          setReadingLogs(
            logs.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
          );
        } else {
          console.warn('[AppContext] reading_logs yükleme:', logsResult.reason);
          setReadingLogs([]);
        }

        if (sugResult.status === 'fulfilled') {
          let sugs = sugResult.value
            .map((r) => aiSuggestionFromRow(r))
            .filter((s): s is AICoachSuggestion => Boolean(s));
          if (restrictRelatedDataByStudents) {
            sugs = sugs.filter((s) => studentIdScope.has(s.studentId));
          }
          setAISuggestions(
            sugs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          );
        } else {
          console.warn('[AppContext] ai_coach_suggestions yükleme:', sugResult.reason);
          setAISuggestions([]);
        }

        if (topicResult.status === 'fulfilled') {
          const map = new Map<string, TopicProgress>();
          for (const row of topicResult.value) {
            const app = topicProgressRowToApp(row as unknown as TopicProgressDbRow);
            if (app) map.set(topicProgressDedupeKey(app.studentId, app.subject, app.topic), app);
          }
          setTopicProgress([...map.values()]);
        } else if (hasAuth) {
          console.warn('[AppContext] topic_progress sunucu yüklemesi:', topicResult.reason);
          setTopicProgress(loadFromStorage<TopicProgress[]>(STORAGE_KEYS.topicProgress, []));
        } else {
          setTopicProgress([]);
        }

        if (prefsResult.status === 'fulfilled' && prefsInstId && hasAuth) {
          const prefs = prefsResult.value;
          if (prefs) {
            setWrittenExamSubjects(
              prefs.global_subjects.length > 0 ? prefs.global_subjects : [...DEFAULT_WRITTEN_EXAM_SUBJECTS]
            );
            setWrittenExamSubjectsByStudent(prefs.per_student_subjects || {});
          } else {
            const locS = loadFromStorage<string[]>(STORAGE_KEYS.writtenExamSubjects, DEFAULT_WRITTEN_EXAM_SUBJECTS);
            const locM = loadFromStorage<Record<string, string[]>>(STORAGE_KEYS.writtenExamSubjectsByStudent, {});
            const seedGlobal = Array.from(new Set([...DEFAULT_WRITTEN_EXAM_SUBJECTS, ...locS]));
            setWrittenExamSubjects(seedGlobal);
            setWrittenExamSubjectsByStudent(locM);
            void db
              .upsertInstitutionWrittenExamPrefs(prefsInstId, {
                global_subjects: seedGlobal,
                per_student_subjects: locM
              })
              .catch((prefErr) => console.warn('[AppContext] institution_written_exam_prefs seed:', prefErr));
          }
        } else if (prefsResult.status === 'rejected' && prefsInstId && hasAuth) {
          console.warn('[AppContext] institution_written_exam_prefs:', prefsResult.reason);
        }

        if (hasAuth && hasStudents) {
          void (async () => {
            const fromLocal = loadFromStorage<TopicProgress[]>(STORAGE_KEYS.topicProgress, []);
            const localScoped = fromLocal.filter((p) => sidList.includes(p.studentId));

            // Yalnız gönderilememiş kayıtlar; bütün liste geri yazılırsa silinen/düzeltilenler geri gelir.
            const inScope = (r: { studentId: string }) => studentIdScope.has(r.studentId);
            const instOf = (r: { studentId: string }) =>
              loadedStudents.find((s) => s.id === r.studentId)?.institutionId ?? null;

            const sentExams = await flushPendingExams({
              canSend: inScope,
              isStale: stale,
              insertIfMissing: (e) => db.insertExamResultIfMissing(e, instOf(e))
            });
            if (stale()) return;
            setExamResults((prev) =>
              appendMissing(prev, [...sentExams, ...readPendingExams().filter(inScope)])
            );

            const sentLogs = await pendingReadingLogs.flush({
              canSend: inScope,
              isStale: stale,
              insertIfMissing: (l) => db.insertReadingLogIfMissing(l, instOf(l))
            });
            if (stale()) return;
            setReadingLogs((prev) =>
              appendMissing(prev, [...sentLogs, ...pendingReadingLogs.read().filter(inScope)])
            );

            const sentSuggestions = await pendingAiSuggestions.flush({
              canSend: inScope,
              isStale: stale,
              insertIfMissing: (s) => db.insertAiCoachSuggestionIfMissing(s, instOf(s))
            });
            if (stale()) return;
            setAISuggestions((prev) =>
              appendMissing(prev, [...sentSuggestions, ...pendingAiSuggestions.read().filter(inScope)])
            );

            for (const p of localScoped) {
              try {
                const topic_id = await stableTopicProgressTopicId(p.studentId, p.subject, p.topic);
                const inst = loadedStudents.find((s) => s.id === p.studentId)?.institutionId ?? null;
                await db.upsertTopicProgress({
                  student_id: p.studentId,
                  topic_id,
                  status: 'completed',
                  completion_date: p.completedAt,
                  notes: encodeTopicProgressNotes({
                    subject: p.subject,
                    topic: p.topic,
                    entryId: p.entryId
                  }),
                  institution_id: inst
                });
              } catch (migErr) {
                console.warn('[AppContext] topic_progress yerel satır migrate edilemedi:', migErr);
              }
            }

          })();
        }

        if (import.meta.env.DEV) {
          console.debug('[AppContext] Veritabanından veriler yüklendi', APP_SHELL_FAST_MARKER);
        }
        } catch (heavyErr) {
          if (stale()) return;
          console.warn('[AppContext] ağır paket:', heavyErr);
          setScoresDataReady(true);
        }
      } catch (error) {
        if (stale()) return;
        console.error('Veritabanı yükleme hatası:', error);
        setStudents([]);
        setCoaches([]);
        setWeeklyEntries([]);
        setBooks([]);
        setReadingLogs([]);
        setWrittenExamScores([]);
        setExamResults([]);
        setAISuggestions([]);
        setScoresDataReady(false);
        setAppDataLoading(false);
      }
    };

    loadDataFromDatabase();
    return () => {
      cancelled = true;
    };
  }, [
    tenantScopeInstitutionId,
    effectiveUser?.role,
    effectiveUser?.id,
    user?.id,
    user?.role,
    isImpersonating,
    syncOrganizationsFromInstitutions
  ]);

  useEffect(() => {
    if (!linkedStudent?.id) return;
    setStudents((prev) => {
      const ix = prev.findIndex((s) => s.id === linkedStudent.id);
      if (ix === -1) return [...prev, linkedStudent];
      const cur = prev[ix];
      if (
        cur.name === linkedStudent.name &&
        cur.email === linkedStudent.email &&
        cur.coachId === linkedStudent.coachId &&
        cur.classLevel === linkedStudent.classLevel
      ) {
        return prev;
      }
      const copy = [...prev];
      copy[ix] = { ...cur, ...linkedStudent };
      return copy;
    });
  }, [linkedStudent]);

  // Veriler değiştiğinde localStorage'a kaydet
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.students, students);
  }, [students]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.coaches, coaches);
  }, [coaches]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.weeklyEntries, weeklyEntries);
  }, [weeklyEntries]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.institutions, institutions);
  }, [institutions]);

  useEffect(() => {
    if (!effectiveUser) return;
    const key = userMaySwitchInstitution(effectiveUser.role)
      ? SUPER_ADMIN_ACTIVE_INSTITUTION_STORAGE_KEY
      : STORAGE_KEYS.activeInstitutionId;
    saveToStorage(key, activeInstitutionId);
    if (userMaySwitchInstitution(effectiveUser.role)) {
      try {
        localStorage.removeItem(STORAGE_KEYS.activeInstitutionId);
      } catch {
        /* noop */
      }
    }
  }, [activeInstitutionId, effectiveUser?.role]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.customTopics, customTopics);
  }, [customTopics]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.topicProgress, topicProgress);
  }, [topicProgress]);

  useEffect(() => {
    // Eski sürümün tuttuğu tam kopyalar artık kullanılmıyor (bkz. lib/pendingRecords).
    try {
      localStorage.removeItem(STORAGE_KEYS.examResults);
      localStorage.removeItem(STORAGE_KEYS.aiSuggestions);
      localStorage.removeItem(STORAGE_KEYS.readingLogs);
    } catch {
      /* depolama kapalı */
    }
  }, []);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.books, books);
  }, [books]);

  // Öğrenci işlemleri - Supabase database
  const addStudent = async (student: Student) => {
    if (student.classLevel === undefined || student.classLevel === null) {
      throw new Error('Öğrenci eklemek için sınıf seviyesi seçilmelidir.');
    }
    const resolvedInstitutionId =
      student.institutionId ||
      activeInstitutionId ||
      institution?.id ||
      loadFromStorage<string | null>(
        userMaySwitchInstitution(effectiveUser?.role)
          ? SUPER_ADMIN_ACTIVE_INSTITUTION_STORAGE_KEY
          : STORAGE_KEYS.activeInstitutionId,
        null
      ) ||
      (userMaySwitchInstitution(effectiveUser?.role)
        ? resolveSuperAdminDefaultInstitutionId(institutions)
        : institutions[0]?.id) ||
      null;
    const preferredRowId = student.id?.trim() ? student.id.trim() : undefined;
    /** Öğrenci yazımı /api/students ile gider; tarayıcıda VITE_SUPABASE_* olmasını zorunlu kılma */
    try {
      const created = await db.createStudent(
        {
          name: student.name,
          email: student.email,
          phone: student.phone,
          birth_date: student.birthDate ?? null,
          class_level: String(student.classLevel),
          school: student.school ?? null,
          tc_identity_no: student.tcIdentityNo ?? null,
          address: student.address ?? null,
          enrolled_program: student.enrolledProgram ?? null,
          parent_name: student.parentName ?? null,
          parent_phone: student.parentPhone ?? null,
          coach_id: student.coachId || null,
          institution_id: resolvedInstitutionId,
          program_id: student.programId || inferProgramName(student.classLevel),
          whatsapp_automation_enabled: student.whatsappAutomationEnabled !== false,
          enrollment_status: student.enrollmentStatus || 'confirmed',
          deleted_at: student.deletedAt ?? null
        },
        preferredRowId,
        {
          sync_supabase_auth: true,
          auth_password: student.password?.trim() || ''
        }
      );
      // Convert to Student type and add to state
      const newStudent: Student = {
        ...studentRowToStudent(created),
        password: student.password
      };
      setStudents(prev => [...prev, newStudent]);

      return { student: newStudent, persisted: true };
    } catch (error) {
      console.error('Öğrenci ekleme hatası:', error);
      throw error;
    }
  };

  const updateStudent = async (id: string, updatedStudent: StudentProfileUpdate) => {
    const prevRow = students.find(s => s.id === id);
    const lookupEmail = (prevRow?.email || '').toLowerCase().trim();

    const patch: Record<string, unknown> = {};
    if (updatedStudent.name !== undefined) patch.name = updatedStudent.name;
    if (updatedStudent.email !== undefined) patch.email = updatedStudent.email;
    if (updatedStudent.phone !== undefined) patch.phone = updatedStudent.phone;
    if (updatedStudent.birthDate !== undefined) patch.birth_date = updatedStudent.birthDate;
    if (updatedStudent.classLevel !== undefined)
      patch.class_level = String(updatedStudent.classLevel);
    if (updatedStudent.school !== undefined) patch.school = updatedStudent.school || null;
    if (updatedStudent.tcIdentityNo !== undefined) patch.tc_identity_no = updatedStudent.tcIdentityNo || null;
    if (updatedStudent.address !== undefined) patch.address = updatedStudent.address || null;
    if (updatedStudent.enrolledProgram !== undefined)
      patch.enrolled_program = updatedStudent.enrolledProgram || null;
    if (updatedStudent.parentName !== undefined) patch.parent_name = updatedStudent.parentName;
    if (updatedStudent.parentPhone !== undefined) patch.parent_phone = updatedStudent.parentPhone;
    /** `coachId: undefined` ile çağrıda `'coachId' in obj` true olurdu → coach_id null yazılıyordu */
    if (updatedStudent.coachId !== undefined) patch.coach_id = updatedStudent.coachId || null;
    if (updatedStudent.institutionId !== undefined)
      patch.institution_id = updatedStudent.institutionId ?? null;
    if (updatedStudent.whatsappAutomationEnabled !== undefined)
      patch.whatsapp_automation_enabled = Boolean(updatedStudent.whatsappAutomationEnabled);
    if (updatedStudent.programId !== undefined) patch.program_id = updatedStudent.programId;
    if (updatedStudent.enrollmentStatus !== undefined)
      patch.enrollment_status = updatedStudent.enrollmentStatus;
    if (updatedStudent.deletedAt !== undefined) patch.deleted_at = updatedStudent.deletedAt;

    let saved: ApiStudentRow;
    try {
      saved = await db.updateStudent(id, patch as Parameters<(typeof db)['updateStudent']>[1]);
    } catch (error) {
      console.error('Öğrenci güncelleme hatası:', error);
      throw error;
    }

    const normalized = studentRowToStudent(saved);
    setStudents(prev =>
      prev.map(s => {
        if (s.id !== id) return s;
        return {
          ...normalized,
          groupName: s.groupName,
          password: updatedStudent.password !== undefined ? updatedStudent.password : s.password
        };
      })
    );

    // Öğrenci kullanıcı hesabını da güncelle
    try {
      const pw =
        typeof updatedStudent.password === 'string' &&
        updatedStudent.password.length >= 6
          ? updatedStudent.password
          : undefined;
      const existingUser =
        lookupEmail ? await db.getUserByEmail(lookupEmail) : null;
      const nextMail =
        (updatedStudent.email !== undefined ? updatedStudent.email : prevRow?.email) ||
        '';

      if (existingUser || (nextMail && pw)) {
        const u = existingUser || (await db.getUserByEmail(nextMail.toLowerCase().trim()));
        if (u) {
          const userPatch: Record<string, unknown> = {
            name: updatedStudent.name ?? u.name,
            phone:
              updatedStudent.phone !== undefined
                ? updatedStudent.phone || null
                : u.phone ?? null,
            institution_id:
              updatedStudent.institutionId !== undefined
                ? updatedStudent.institutionId ?? null
                : u.institution_id
          };
          if (pw) userPatch.password_hash = pw;
          if (
            typeof updatedStudent.email === 'string' &&
            updatedStudent.email.trim().toLowerCase() !== u.email.trim().toLowerCase()
          ) {
            userPatch.email = updatedStudent.email.trim().toLowerCase();
          }
          if (updatedStudent.package !== undefined) userPatch.package = updatedStudent.package;
          if (updatedStudent.startDate !== undefined) {
            userPatch.start_date = new Date(updatedStudent.startDate).toISOString();
          }
          if (updatedStudent.endDate !== undefined) {
            userPatch.end_date = updatedStudent.endDate
              ? new Date(updatedStudent.endDate).toISOString()
              : null;
          }
          if (updatedStudent.isActive !== undefined) {
            userPatch.is_active = Boolean(updatedStudent.isActive);
          }
          await db.updateUser(u.id, userPatch as Parameters<(typeof db)['updateUser']>[1]);
        }
      }
    } catch (userSyncError) {
      console.error('Öğrenci kullanıcı güncelleme senkronizasyon hatası:', userSyncError);
    }
    return { edesis: (saved as { edesis?: EdesisRestoreResult }).edesis };
  };

  const deleteStudent = async (id: string) => {
    try {
      await db.deleteStudent(id);
    } catch (error) {
      console.error('Öğrenci silme hatası:', error);
    }
    // Update local state
    setStudents(prev => prev.filter(s => s.id !== id));
    setWeeklyEntries(prev => prev.filter(e => e.studentId !== id));
  };

  const forgetStudentLocally = (id: string) => {
    setStudents(prev => prev.filter(s => s.id !== id));
    setWeeklyEntries(prev => prev.filter(e => e.studentId !== id));
  };

  // Eğitim Koçu işlemleri - Supabase database
  const addCoach = async (coach: Coach) => {
    const resolvedInstitutionId =
      coach.institutionId ||
      activeInstitutionId ||
      institution?.id ||
      loadFromStorage<string | null>(
        userMaySwitchInstitution(effectiveUser?.role)
          ? SUPER_ADMIN_ACTIVE_INSTITUTION_STORAGE_KEY
          : STORAGE_KEYS.activeInstitutionId,
        null
      ) ||
      (userMaySwitchInstitution(effectiveUser?.role)
        ? resolveSuperAdminDefaultInstitutionId(institutions)
        : institutions[0]?.id) ||
      null;
    const preferredRowId = coach.id?.trim() ? coach.id.trim() : undefined;
    try {
      const created = await db.createCoach(
        {
          name: coach.name,
          email: coach.email,
          phone: coach.phone,
          specialties: coach.subjects || [],
          student_ids: coach.studentIds || [],
          institution_id: resolvedInstitutionId
        },
        preferredRowId
      );
      // Convert to Coach type and add to state
      const newCoach: Coach = {
        id: created.id,
        name: created.name,
        email: created.email,
        phone: created.phone || undefined,
        subjects: created.specialties || [],
        institutionId: created.institution_id || undefined,
        studentIds: created.student_ids || [],
        createdAt: created.created_at
      };
      setCoaches((prev) => {
        const byId = prev.findIndex((c) => c.id === newCoach.id);
        if (byId !== -1) {
          const next = [...prev];
          next[byId] = newCoach;
          return next;
        }
        const byEmail = prev.findIndex(
          (c) => c.email.toLowerCase().trim() === newCoach.email.toLowerCase().trim()
        );
        if (byEmail !== -1) {
          const next = [...prev];
          next[byEmail] = newCoach;
          return next;
        }
        return [...prev, newCoach];
      });

      // Koç giriş yapabilsin diye users tablosunda da karşılığı olmalı
      try {
        const existingUser = await db.getUserByEmail(coach.email);
        const explicitPassword =
          typeof coach.password === 'string' && coach.password.trim().length >= 6
            ? coach.password.trim()
            : null;

        if (existingUser) {
          const userPatch: Record<string, unknown> = {
            name: coach.name,
            phone: coach.phone || null,
            role: 'coach',
            institution_id: resolvedInstitutionId,
            is_active: true
          };
          if (explicitPassword) {
            userPatch.password_hash = explicitPassword;
          }
          await db.updateUser(existingUser.id, userPatch);
        } else {
          const passwordToSave = explicitPassword || '123456';
          await db.createUser({
            email: coach.email.toLowerCase().trim(),
            name: coach.name,
            phone: coach.phone || null,
            role: 'coach',
            password_hash: passwordToSave,
            institution_id: resolvedInstitutionId,
            is_active: true,
            package: 'starter',
            start_date: new Date().toISOString(),
            end_date: new Date(Date.now() + 365 * 86400000).toISOString()
          });
        }

        const coachIdForQuota = preferredRowId || created.id;
        const maxStudents =
          typeof coach.maxStudents === 'number' && coach.maxStudents >= 0
            ? Math.floor(coach.maxStudents)
            : 5;
        try {
          await db.patchCoachStudentQuota(coachIdForQuota, maxStudents);
        } catch (quotaErr) {
          console.warn('Koç öğrenci kotası ayarlanamadı:', quotaErr);
        }
      } catch (userSyncError) {
        console.error('Koç kullanıcı hesabı senkronizasyon hatası:', userSyncError);
      }
    } catch (error) {
      console.error('Koç ekleme hatası:', error);
      throw error;
    }
  };

  const updateCoach = async (id: string, updatedCoach: Partial<Coach>) => {
    try {
      await db.updateCoach(id, {
        name: updatedCoach.name,
        email: updatedCoach.email,
        phone: updatedCoach.phone,
        specialties: updatedCoach.subjects,
        student_ids: updatedCoach.studentIds,
        ...(updatedCoach.lessonsMeetingsLocked !== undefined
          ? { lessons_meetings_locked: updatedCoach.lessonsMeetingsLocked }
          : {})
      });
    } catch (error) {
      console.error('Koç güncelleme hatası:', error);
    }
    // Update local state
    setCoaches(prev => prev.map(c => c.id === id ? { ...c, ...updatedCoach } : c));

    // Koç kullanıcı hesabını da güncelle
    try {
      const existingCoach = coaches.find(c => c.id === id);
      const targetEmail = updatedCoach.email || existingCoach?.email;

      if (targetEmail) {
        let existingUser = await db.getUserByEmail(targetEmail);
        if (!existingUser && existingCoach?.email && existingCoach.email !== targetEmail) {
          existingUser = await db.getUserByEmail(existingCoach.email);
        }

        if (existingUser) {
          await db.updateUser(existingUser.id, {
            email: targetEmail.toLowerCase().trim(),
            name: updatedCoach.name || existingUser.name,
            phone: updatedCoach.phone || existingUser.phone,
            role: 'coach',
            ...(updatedCoach.password ? { password_hash: updatedCoach.password } : {}),
            institution_id: updatedCoach.institutionId || existingUser.institution_id
          });
        }
      }
    } catch (userSyncError) {
      console.error('Koç kullanıcı güncelleme senkronizasyon hatası:', userSyncError);
    }
  };

  const deleteCoach = async (id: string) => {
    const coachToDelete = coaches.find(c => c.id === id);
    try {
      await db.deleteCoach(id);
    } catch (error) {
      console.error('Koç silme hatası:', error);
    }

    // Koç kullanıcı hesabını da temizle
    try {
      if (coachToDelete?.email) {
        const existingUser = await db.getUserByEmail(coachToDelete.email);
        if (existingUser?.role === 'coach') {
          await db.deleteUser(existingUser.id);
        }
      }
    } catch (userSyncError) {
      console.error('Koç kullanıcı silme senkronizasyon hatası:', userSyncError);
    }

    // Update local state
    setCoaches(prev => prev.filter(c => c.id !== id));
    setStudents(prev => prev.map(s => s.coachId === id ? { ...s, coachId: undefined } : s));
  };

  // Haftalık kayıt işlemleri - Supabase database
  const addWeeklyEntry = async (entry: WeeklyEntry) => {
    const studentInstitutionId = students.find(s => s.id === entry.studentId)?.institutionId || null;
    const resolvedInstitutionId = activeInstitutionId || studentInstitutionId || institution?.id || null;
    try {
      const created = await db.createWeeklyEntry({
        student_id: entry.studentId,
        date: entry.date,
        subject: entry.subject,
        topic: entry.topic,
        target_questions: entry.targetQuestions,
        solved_questions: entry.solvedQuestions,
        correct: entry.correctAnswers,
        wrong: entry.wrongAnswers,
        blank: entry.blankAnswers,
        notes: entry.coachComment || null,
        reading_minutes: entry.readingMinutes || null,
        pages_read: entry.pagesRead ?? null,
        screen_time_minutes: entry.screenTimeMinutes ?? null,
        study_minutes: entry.studyMinutes ?? null,
        book_id: entry.bookId || null,
        book_title: entry.bookTitle || null,
        institution_id: resolvedInstitutionId
      });
      // Convert and add to state
      const newEntry: WeeklyEntry = {
        id: created.id,
        studentId: created.student_id,
        date: created.date,
        subject: created.subject,
        topic: created.topic,
        targetQuestions: created.target_questions,
        solvedQuestions: created.solved_questions,
        correctAnswers: created.correct,
        wrongAnswers: created.wrong,
        blankAnswers: created.blank,
        coachComment: created.notes || undefined,
        readingMinutes: created.reading_minutes || undefined,
        pagesRead: (created as { pages_read?: number }).pages_read ?? entry.pagesRead,
        screenTimeMinutes: (created as { screen_time_minutes?: number }).screen_time_minutes ?? entry.screenTimeMinutes,
        studyMinutes: (created as { study_minutes?: number }).study_minutes ?? entry.studyMinutes,
        bookId: created.book_id || undefined,
        bookTitle: created.book_title || undefined,
        createdAt: created.created_at
      };
      setWeeklyEntries(prev => [...prev, newEntry]);
    } catch (error) {
      console.error('Haftalık kayıt ekleme hatası:', error);
      // Fallback
      const newEntry: WeeklyEntry = {
        ...entry,
        id: entry.id || `entry-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        createdAt: new Date().toISOString()
      };
      setWeeklyEntries(prev => [...prev, newEntry]);
    }
  };

  const mergeWeeklyEntries = useCallback((incoming: WeeklyEntry[]) => {
    if (!incoming.length) return;
    setWeeklyEntries((prev) => {
      const byId = new Map(prev.map((e) => [e.id, e]));
      for (const e of incoming) byId.set(e.id, e);
      return Array.from(byId.values());
    });
  }, []);

  const updateWeeklyEntry = async (id: string, updatedEntry: Partial<WeeklyEntry>) => {
    try {
      await db.updateWeeklyEntry(id, {
        subject: updatedEntry.subject,
        topic: updatedEntry.topic,
        target_questions: updatedEntry.targetQuestions,
        solved_questions: updatedEntry.solvedQuestions,
        correct: updatedEntry.correctAnswers,
        wrong: updatedEntry.wrongAnswers,
        blank: updatedEntry.blankAnswers,
        notes: updatedEntry.coachComment,
        reading_minutes: updatedEntry.readingMinutes,
        pages_read: updatedEntry.pagesRead,
        screen_time_minutes: updatedEntry.screenTimeMinutes,
        study_minutes: updatedEntry.studyMinutes,
        book_id: updatedEntry.bookId,
        book_title: updatedEntry.bookTitle
      });
    } catch (error) {
      console.error('Haftalık kayıt güncelleme hatası:', error);
    }
    setWeeklyEntries(prev => prev.map(e => e.id === id ? { ...e, ...updatedEntry } : e));
  };

  const deleteWeeklyEntry = async (id: string) => {
    try {
      await db.deleteWeeklyEntry(id);
    } catch (error) {
      console.error('Haftalık kayıt silme hatası:', error);
    }
    setWeeklyEntries(prev => prev.filter(e => e.id !== id));
  };

  const getStudentEntries = (studentId: string) => {
    return weeklyEntries.filter(e => e.studentId === studentId);
  };

  // Kurum işlemleri - Supabase database
  const addInstitution = async (
    newInstitution: Institution,
    opts?: { plan?: 'starter' | 'professional' | 'enterprise' }
  ): Promise<Institution | null> => {
    try {
      const created = await db.createInstitution({
        name: newInstitution.name,
        email: newInstitution.email,
        phone: newInstitution.phone,
        address: newInstitution.address,
        website: newInstitution.website,
        logo: newInstitution.logo,
        plan: opts?.plan ?? 'professional',
        is_active: newInstitution.isActive
      });
      const plan: OrganizationPlan =
        created.plan === 'starter' || created.plan === 'professional' || created.plan === 'enterprise'
          ? created.plan
          : opts?.plan ?? 'professional';
      const newInst: Institution = {
        id: created.id,
        name: created.name,
        email: created.email,
        phone: created.phone || undefined,
        address: created.address || undefined,
        website: created.website || undefined,
        logo: created.logo || undefined,
        isActive: created.is_active,
        createdAt: created.created_at,
        plan
      };
      setInstitutions((prev) => {
        const next = prev.some((i) => i.id === newInst.id)
          ? prev.map((i) => (i.id === newInst.id ? newInst : i))
          : [...prev, newInst];
        if (getAuthToken() && effectiveUser?.role === 'super_admin') {
          queueMicrotask(() => syncOrganizationsFromInstitutions(next));
        }
        return next;
      });
      return newInst;
    } catch (error) {
      console.error('Kurum ekleme hatası:', error);
      return null;
    }
  };

  const updateInstitution = async (id: string, info: Partial<Institution>) => {
    try {
      await db.updateInstitution(id, {
        name: info.name,
        email: info.email,
        phone: info.phone,
        address: info.address,
        website: info.website,
        logo: info.logo,
        is_active: info.isActive,
        whatsapp_automation_enabled:
          info.whatsappAutomationEnabled === undefined
            ? undefined
            : Boolean(info.whatsappAutomationEnabled)
      });
    } catch (error) {
      console.error('Kurum güncelleme hatası:', error);
    }
    setInstitutions(prev => prev.map(inst =>
      inst.id === id ? { ...inst, ...info } : inst
    ));
  };

  const deleteInstitution = async (id: string) => {
    if (institutions.length <= 1) {
      alert('En az bir kurum olmalıdır!');
      return;
    }
    try {
      await db.deleteInstitution(id);
      let nextInstitutions: Institution[] = [];
      setInstitutions((prev) => {
        nextInstitutions = prev.filter((inst) => inst.id !== id);
        return nextInstitutions;
      });
      if (activeInstitutionId === id) {
        const nextDefault =
          effectiveUser?.role === 'super_admin'
            ? resolveSuperAdminDefaultInstitutionId(nextInstitutions)
            : nextInstitutions[0]?.id ?? null;
        setActiveInstitutionId(nextDefault);
        writeActiveInstitutionIdForRole(nextDefault, effectiveUser?.role);
      }
      if (getAuthToken() && effectiveUser?.role === 'super_admin') {
        queueMicrotask(() => syncOrganizationsFromInstitutions(nextInstitutions));
      }
    } catch (error) {
      console.error('Kurum silme hatası:', error);
      alert(error instanceof Error ? error.message : 'Kurum silinemedi');
    }
  };

  const setActiveInstitution = (id: string) => {
    const v = String(id || '').trim();
    if (!isUuid(v)) return;
    if (effectiveUser && !userMaySwitchInstitution(effectiveUser.role)) {
      const own = String(effectiveUser.institutionId || '').trim();
      if (own && v !== own) return;
    }
    setActiveInstitutionId(v);
    writeActiveInstitutionIdForRole(v, effectiveUser?.role);
  };

  // Konu havuzu işlemleri
  const getTopics = (subject: string, classLevel: number | string | undefined | null): string[] => {
    if (classLevel === undefined || classLevel === null) return [];
    if (typeof classLevel === 'string' && !classLevel.trim()) return [];
    // YKS sınıfları için özel işlem
    if (typeof classLevel === 'string' && classLevel.startsWith('YKS-')) {
      // TYT konuları için (TYT TÜRKÇE, TYT MATEMATİK vb.)
      if (subject.startsWith('TYT ')) {
        return (
          effectiveTopicPool[subject]?.[classLevel] ||
          effectiveTopicPool[subject]?.['YKS-Sayısal'] ||
          []
        );
      }
      // AYT konuları için
      return effectiveTopicPool[subject]?.[classLevel] || [];
    }

    if (effectiveTopicPool[subject] && effectiveTopicPool[subject][classLevel]) {
      return effectiveTopicPool[subject][classLevel];
    }
    const tracks = studyTracksForClassLevel(classLevel);
    if (tracks[subject]) return tracks[subject];
    return [];
  };

  // Belirli bir sınıfa ait tüm konuları getir
  // YKS öğrencileri için TYT ve AYT olarak ayrı organize eder
  const getTopicsByClass = (classLevel: number | string | undefined | null): {
    regular: Record<string, string[]>;
    tytSubjects: Record<string, string[]>;
    aytSubjects: Record<string, string[]>;
    isYKS: boolean;
  } => {
    if (classLevel === undefined || classLevel === null || classLevel === '') {
      return { regular: {}, tytSubjects: {}, aytSubjects: {}, isYKS: false };
    }
    if (typeof classLevel === 'string' && !classLevel.trim()) {
      return { regular: {}, tytSubjects: {}, aytSubjects: {}, isYKS: false };
    }
    const result: Record<string, string[]> = {};
    const tytSubjects: Record<string, string[]> = {};
    const aytSubjects: Record<string, string[]> = {};
    let isYKS = false;

    if (classLevel === 'TYT-Maarif') {
      Object.keys(effectiveTopicPool).forEach(subject => {
        if (subject.startsWith('TYT MAARİF ') && effectiveTopicPool[subject]?.['TYT-Maarif']) {
          result[subject] = effectiveTopicPool[subject]['TYT-Maarif'];
        }
      });
      return {
        regular: mergeStudyTracksIntoSubjects(classLevel, result),
        tytSubjects: {},
        aytSubjects: {},
        isYKS: false
      };
    }

    // YKS sınıfları için özel işlem
    if (typeof classLevel === 'string' && classLevel.startsWith('YKS-')) {
      isYKS = true;

      // TYT konularını al (her ders ayrı bir key'de - TYT TÜRKÇE, TYT MATEMATİK, vb.)
      Object.keys(effectiveTopicPool).forEach(subject => {
        if (subject.startsWith('TYT ') && effectiveTopicPool[subject]?.[classLevel]) {
          const subjectName = subject; // 'TYT TÜRKÇE', 'TYT MATEMATİK' vb.
          tytSubjects[subjectName] = effectiveTopicPool[subject][classLevel];
        }
      });

      // AYT konularını al (her ders ayrı bir key'de)
      Object.keys(effectiveTopicPool).forEach(subject => {
        if (subject.startsWith('AYT ') && effectiveTopicPool[subject]?.[classLevel]) {
          const subjectName = subject; // 'AYT MATEMATİK', 'AYT FİZİK' vb.
          aytSubjects[subjectName] = effectiveTopicPool[subject][classLevel];
        }
      });

      return {
        regular: mergeStudyTracksIntoSubjects(classLevel, result),
        tytSubjects,
        aytSubjects,
        isYKS
      };
    }

    // Normal sınıflar (9, 10, 11, 12)
    Object.keys(effectiveTopicPool).forEach(subject => {
      // YKS konularını atlama
      if (subject.startsWith('TYT ') || subject.startsWith('AYT ')) {
        return;
      }
      if (effectiveTopicPool[subject] && effectiveTopicPool[subject][classLevel]) {
        result[subject] = effectiveTopicPool[subject][classLevel];
      }
    });

    return {
      regular: mergeStudyTracksIntoSubjects(classLevel, result),
      tytSubjects: {},
      aytSubjects: {},
      isYKS
    };
  };

  const mergeTopicProgressRows = (
    rows: Awaited<ReturnType<typeof db.getTopicProgressForStudents>>,
    mergeWithExisting = true
  ) => {
    setTopicProgress((prev) => {
      const map = new Map<string, TopicProgress>();
      if (mergeWithExisting) {
        for (const p of prev) {
          map.set(topicProgressDedupeKey(p.studentId, p.subject, p.topic), p);
        }
      }
      for (const row of rows) {
        const app = topicProgressRowToApp(row as unknown as TopicProgressDbRow);
        if (app) map.set(topicProgressDedupeKey(app.studentId, app.subject, app.topic), app);
      }
      return [...map.values()];
    });
  };

  const refreshTopicProgress = useCallback(async (): Promise<void> => {
    if (!getAuthToken()) return;
    const ids = studentsRef.current.map((s) => s.id);
    if (!ids.length) {
      setTopicProgress([]);
      return;
    }
    try {
      const rows = await db.getTopicProgressForStudents(ids);
      mergeTopicProgressRows(rows, true);
    } catch (e) {
      console.warn('[AppContext] refreshTopicProgress:', e);
    }
  }, []);

  const mapBookRows = (dbBooks: Awaited<ReturnType<typeof db.getBookReadings>>): Book[] =>
    dbBooks.map((b) => ({
      id: b.id,
      studentId: b.student_id,
      title: b.book_title,
      author: b.author || undefined,
      pagesRead: b.pages_read,
      startDate: b.start_date || '',
      endDate: b.end_date || undefined,
      status: bookStatusFromRow(b),
      notes: b.notes || undefined,
      institutionId: b.institution_id || undefined,
      createdAt: b.created_at
    }));

  const refreshBooks = useCallback(async (): Promise<void> => {
    if (!getAuthToken()) return;
    try {
      const dbBooks = await db.getBookReadings();
      const studentIdScope = new Set(studentsRef.current.map((s) => s.id));
      const mapped = mapBookRows(dbBooks);
      const scoped =
        studentIdScope.size > 0
          ? mapped.filter((b) => studentIdScope.has(b.studentId))
          : mapped;
      setBooks((prev) => {
        const map = new Map<string, Book>();
        for (const b of prev) map.set(b.id, b);
        for (const b of scoped) map.set(b.id, b);
        return [...map.values()];
      });
    } catch (e) {
      console.warn('[AppContext] refreshBooks:', e);
    }
  }, []);

  // Konu takibi işlemleri (API topic_progress ile senkron)
  const markTopicCompleted = async (
    studentId: string,
    subject: string,
    topic: string,
    entryId?: string
  ): Promise<void> => {
    const sub = normalizeTopicLabel(subject);
    const top = normalizeTopicLabel(topic);
    const completedAt = new Date().toISOString();
    const next: TopicProgress = { studentId, subject: sub, topic: top, completedAt, entryId };
    setTopicProgress((prev) => {
      if (isTopicMarkedCompleted(prev, studentId, sub, top)) return prev;
      return [...prev, next];
    });
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      const topic_id = await stableTopicProgressTopicId(studentId, sub, top);
      await db.upsertTopicProgress({
        student_id: studentId,
        topic_id,
        status: 'completed',
        completion_date: completedAt,
        notes: encodeTopicProgressNotes({ subject: sub, topic: top, entryId }),
        subject: sub,
        topic: top
      } as never);
    } catch (e) {
      console.warn('[AppContext] markTopicCompleted sunucu kaydı başarısız:', e);
      setTopicProgress((prev) =>
        prev.filter((p) => !(p.studentId === studentId && topicLabelsEqual(p.subject, sub) && topicLabelsEqual(p.topic, top)))
      );
      throw e instanceof Error ? e : new Error('Konu kaydı sunucuya yazılamadı');
    }
  };

  const unmarkTopicCompleted = async (
    studentId: string,
    subject: string,
    topic: string
  ): Promise<void> => {
    const sub = normalizeTopicLabel(subject);
    const top = normalizeTopicLabel(topic);
    if (getAuthToken() && isSupabaseReady) {
      try {
        const topic_id = await stableTopicProgressTopicId(studentId, sub, top);
        await db.deleteTopicProgress(studentId, topic_id);
      } catch (e) {
        console.warn('[AppContext] unmarkTopicCompleted sunucu silme başarısız:', e);
        return;
      }
    }
    setTopicProgress((prev) =>
      prev.filter((p) => !(p.studentId === studentId && topicLabelsEqual(p.subject, sub) && topicLabelsEqual(p.topic, top)))
    );
  };

  const getStudentTopicProgress = (studentId: string): TopicProgress[] => {
    return topicProgress.filter(p => p.studentId === studentId);
  };

  const getCompletedTopicsBySubject = (studentId: string, subject: string): TopicProgress[] => {
    return topicProgress.filter(
      (p) => p.studentId === studentId && topicLabelsEqual(p.subject, subject)
    );
  };

  const resetTopicProgress = async (studentId: string): Promise<void> => {
    if (getAuthToken() && isSupabaseReady) {
      try {
        await db.deleteTopicProgressForStudent(studentId);
      } catch (e) {
        console.warn('[AppContext] resetTopicProgress sunucu silme başarısız:', e);
        return;
      }
    }
    setTopicProgress((prev) => prev.filter((p) => p.studentId !== studentId));
  };

  const addTopic = (subject: string, classLevel: number | string | undefined | null, topic: string) => {
    if (classLevel === undefined || classLevel === null || classLevel === '') return;
    if (typeof classLevel === 'string' && !classLevel.trim()) return;
    setCustomTopics(prev => {
      const updated = { ...prev };
      if (!updated[subject]) {
        updated[subject] = { [classLevel]: [] };
      } else if (!updated[subject][classLevel]) {
        updated[subject] = { ...updated[subject], [classLevel]: [] };
      }
      if (!updated[subject][classLevel].includes(topic)) {
        updated[subject][classLevel] = [...updated[subject][classLevel], topic];
      }
      return updated;
    });
  };

  const [coachQuestionStatsTick, setCoachQuestionStatsTick] = useState(0);

  const refreshCoachQuestionStats = useCallback(
    async (studentIds?: string[]) => {
      if (!getAuthToken()) return;
      const ids =
        studentIds?.length && studentIds.length > 0
          ? studentIds
          : studentsRef.current.map((s) => s.id);
      if (!ids.length) return;
      const { from, to } = currentWeekRangeYmd();
      clearStudentCoachQuestionStatsCache();
      await loadCoachQuestionStatsBatch(ids, from, to);
      setCoachQuestionStatsTick((t) => t + 1);
    },
    []
  );

  // İstatistik hesaplama — koç kotası (target_quantity) / çözülen; planlanan sayılmaz
  const getStudentStats = (studentId: string) => {
    const entries = getStudentEntries(studentId);
    const { from, to } = currentWeekRangeYmd();
    const coachCached = getCachedStudentCoachQuestionStats(studentId, from, to);

    if (entries.length === 0 && !coachCached?.hasCoachGoals) {
      return {
        totalTarget: 0,
        totalSolved: 0,
        totalCorrect: 0,
        totalWrong: 0,
        totalBlank: 0,
        realizationRate: 0,
        successRate: 0,
        totalReadingMinutes: 0,
      };
    }

    const totalCorrect = entries.reduce((sum, e) => sum + e.correctAnswers, 0);
    const totalWrong = entries.reduce((sum, e) => sum + e.wrongAnswers, 0);
    const totalBlank = entries.reduce((sum, e) => sum + e.blankAnswers, 0);
    const totalReadingMinutes = entries.reduce((sum, e) => sum + (e.readingMinutes || 0), 0);

    if (coachCached?.hasCoachGoals && coachCached.coachTarget > 0) {
      /**
       * Koç hedefi varken "çözülen" yalnız hedefin dönemine (bu hafta) aittir.
       * Doğru/yanlış/boş sayıları ise tüm zamanlardan toplanıyordu; aynı satırda
       * farklı dönemler yan yana gelince doğru sayısı çözülenden büyük
       * çıkabiliyordu (örn. 10 çözülen, 32 doğru, %320 başarı).
       * Bu yüzden hepsi hedefle AYNI tarih aralığından sayılır.
       */
      const inRange = entries.filter((e) => {
        const d = String(e.date || '').slice(0, 10);
        return d >= coachCached.rangeFrom && d <= coachCached.rangeTo;
      });
      const rangeCorrect = inRange.reduce((sum, e) => sum + e.correctAnswers, 0);
      const rangeWrong = inRange.reduce((sum, e) => sum + e.wrongAnswers, 0);
      const rangeBlank = inRange.reduce((sum, e) => sum + e.blankAnswers, 0);
      const rangeReading = inRange.reduce((sum, e) => sum + (e.readingMinutes || 0), 0);
      const totalSolved = coachCached.solved;
      const successRate =
        totalSolved > 0 ? Math.min(100, Math.round((rangeCorrect / totalSolved) * 100)) : 0;
      return {
        totalTarget: coachCached.coachTarget,
        totalSolved,
        totalCorrect: rangeCorrect,
        totalWrong: rangeWrong,
        totalBlank: rangeBlank,
        realizationRate: coachCached.realizationPct,
        successRate,
        totalReadingMinutes: rangeReading,
        rangeFrom: coachCached.rangeFrom,
        rangeTo: coachCached.rangeTo,
      };
    }

    const totalTarget = entries.reduce((sum, e) => sum + e.targetQuestions, 0);
    const totalSolved = entries.reduce((sum, e) => sum + e.solvedQuestions, 0);
    const realizationRate = totalTarget > 0 ? Math.round((totalSolved / totalTarget) * 100) : 0;
    const successRate = totalSolved > 0 ? Math.round((totalCorrect / totalSolved) * 100) : 0;

    return {
      totalTarget,
      totalSolved,
      totalCorrect,
      totalWrong,
      totalBlank,
      realizationRate,
      successRate,
      totalReadingMinutes,
    };
  };

  // Deneme Sınavı işlemleri — Supabase `exam_results` + `app_payload`
  const addExamResult = async (exam: ExamResult) => {
    if (!getAuthToken() || !isSupabaseReady) {
      addPendingExam(exam);
      setExamResults((prev) => [...prev, exam]);
      return;
    }
    const inst =
      studentsRef.current.find((s) => s.id === exam.studentId)?.institutionId ?? activeInstitutionId ?? null;
    try {
      const row = await db.upsertExamResultFromApp(exam, inst);
      const next = examResultFromRow(row);
      if (next) {
        setExamResults((prev) => {
          const ix = prev.findIndex((e) => e.id === next.id);
          if (ix === -1) return [...prev, next];
          const c = [...prev];
          c[ix] = next;
          return c;
        });
      } else {
        setExamResults((prev) => [...prev, exam]);
      }
    } catch (e) {
      console.error('[AppContext] addExamResult DB:', e);
      addPendingExam(exam);
      setExamResults((prev) => [...prev, exam]);
    }
  };

  const updateExamResult = async (id: string, updatedExam: Partial<ExamResult>) => {
    setExamResults((prev) => prev.map((e) => (e.id === id ? { ...e, ...updatedExam } : e)));
    patchPendingExam(id, updatedExam);
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      await db.updateExamResultFromApp(id, updatedExam);
    } catch (e) {
      console.warn('[AppContext] updateExamResult DB:', e);
    }
  };

  const deleteExamResult = async (id: string) => {
    setExamResults((prev) => prev.filter((e) => e.id !== id));
    removePendingExam(id);
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      await db.deleteExamResultById(id);
    } catch (e) {
      console.warn('[AppContext] deleteExamResult DB:', e);
    }
  };

  const getStudentExamResults = (studentId: string) => {
    return examResults
      .filter(e => e.studentId === studentId)
      .sort((a, b) => new Date(b.examDate).getTime() - new Date(a.examDate).getTime());
  };

  const getLatestExamResult = (studentId: string) => {
    const results = getStudentExamResults(studentId);
    return results.length > 0 ? results[0] : null;
  };

  // AI Koç Öneri işlemleri — `ai_coach_suggestions`
  const addAISuggestion = async (suggestion: AICoachSuggestion) => {
    let skip = false;
    setAISuggestions((prev) => {
      const exists = prev.some(
        (existing) =>
          existing.studentId === suggestion.studentId &&
          existing.title === suggestion.title &&
          !existing.isRead
      );
      if (exists) {
        skip = true;
        return prev;
      }
      return [...prev, suggestion];
    });
    if (skip) return;
    if (!getAuthToken() || !isSupabaseReady) {
      pendingAiSuggestions.add(suggestion);
      return;
    }
    const inst =
      studentsRef.current.find((s) => s.id === suggestion.studentId)?.institutionId ?? activeInstitutionId ?? null;
    try {
      await db.upsertAiCoachSuggestion(suggestion, inst);
    } catch (e) {
      console.warn('[AppContext] addAISuggestion DB:', e);
      pendingAiSuggestions.add(suggestion);
    }
  };

  const markSuggestionRead = async (id: string) => {
    const cur = aiSuggestions.find((s) => s.id === id);
    if (!cur) return;
    const merged: AICoachSuggestion = { ...cur, isRead: true };
    setAISuggestions((prev) => prev.map((s) => (s.id === id ? merged : s)));
    pendingAiSuggestions.patch(id, merged);
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      await db.updateAiCoachSuggestionPayload(id, merged);
    } catch (e) {
      console.warn('[AppContext] markSuggestionRead DB:', e);
    }
  };

  const updateAISuggestion = async (id: string, updates: Partial<AICoachSuggestion>) => {
    const cur = aiSuggestions.find((s) => s.id === id);
    if (!cur) return;
    const nextBody =
      updates.analysisMarkdown ??
      (updates.description !== undefined ? updates.description : undefined);
    const merged: AICoachSuggestion = {
      ...cur,
      ...updates,
      id,
      ...(nextBody !== undefined
        ? {
            analysisMarkdown: nextBody,
            description: nextBody.length > 480 ? `${nextBody.slice(0, 477)}…` : nextBody
          }
        : {})
    };
    setAISuggestions((prev) => prev.map((s) => (s.id === id ? merged : s)));
    pendingAiSuggestions.patch(id, merged);
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      await db.updateAiCoachSuggestionPayload(id, merged);
    } catch (e) {
      console.warn('[AppContext] updateAISuggestion DB:', e);
      throw e;
    }
  };

  const deleteAISuggestion = async (id: string) => {
    setAISuggestions((prev) => prev.filter((s) => s.id !== id));
    pendingAiSuggestions.remove(id);
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      await db.deleteAiCoachSuggestion(id);
    } catch (e) {
      console.warn('[AppContext] deleteAISuggestion DB:', e);
    }
  };

  const getStudentAISuggestions = (studentId: string) => {
    return aiSuggestions
      .filter(s => s.studentId === studentId)
      .sort((a, b) => {
        // Önce okunmamışları göster
        if (a.isRead !== b.isRead) return a.isRead ? 1 : -1;
        // Sonra önceliğe göre
        const priorityOrder = { high: 0, medium: 1, low: 2 };
        return priorityOrder[a.priority] - priorityOrder[b.priority];
      });
  };

  // AI Öneri oluşturma (otomatik analiz)
  const generateAISuggestions = async (studentId: string) => {
    const suggestions: AICoachSuggestion[] = [];

    // Haftalık verilerden analiz
    const entries = getStudentEntries(studentId);
    if (entries.length > 0) {
      const stats = getStudentStats(studentId);

      // Başarı oranı düşükse
      if (stats.successRate < 60) {
        suggestions.push({
          id: `weekly-${studentId}-${Date.now()}`,
          studentId,
          type: 'warning',
          priority: 'high',
          title: 'Düşük Başarı Oranı',
          description: `${stats.successRate}% başarı oranı ile hedeflediğiniz seviyeye ulaşmak için daha fazla çalışmanız gerekiyor. Zayıf konulara odaklanın.`,
          source: 'weekly',
          createdAt: new Date().toISOString(),
          isRead: false
        });
      }

      // Gerçekleşme oranı düşükse
      if (stats.realizationRate < 80) {
        suggestions.push({
          id: `weekly-real-${studentId}-${Date.now()}`,
          studentId,
          type: 'improvement',
          priority: 'medium',
          title: 'Hedef Gerçekleştirme',
          description: `${stats.totalTarget - stats.totalSolved} adet soru hedefinizi tamamlamadınız. Düzenli çalışma ile hedeflerinize ulaşabilirsiniz.`,
          source: 'weekly',
          createdAt: new Date().toISOString(),
          isRead: false
        });
      }
    }

    // Deneme sınavlarından analiz
    const examResult = getLatestExamResult(studentId);
    if (examResult) {
      // En düşük ders kontrolü
      const worstSubject = examResult.subjects.reduce((worst, current) =>
        current.net < worst.net ? current : worst
      , examResult.subjects[0]);

      if (worstSubject && worstSubject.net < 3) {
        suggestions.push({
          id: `exam-${studentId}-${Date.now()}`,
          studentId,
          type: 'warning',
          priority: 'high',
          title: `${worstSubject.name} Konusunda Dikkat`,
          description: `${examResult.examType} sınavında ${worstSubject.name} dersinde sadece ${worstSubject.net} net yaptınız. Bu konuda ek çalışma yapmanız önerilir.`,
          source: 'exam',
          createdAt: new Date().toISOString(),
          isRead: false
        });
      }

      // İyileşme varsa
      const previousResults = getStudentExamResults(studentId);
      if (previousResults.length > 1) {
        const previous = previousResults[1];
        if (examResult.totalNet > previous.totalNet) {
          suggestions.push({
            id: `exam-success-${studentId}-${Date.now()}`,
            studentId,
            type: 'success',
            priority: 'low',
            title: 'İyileşme Var!',
            description: `${examResult.examType} sınavında ${previous.totalNet} netten ${examResult.totalNet} nete yükseldiniz. Devam edin!`,
            source: 'exam',
            createdAt: new Date().toISOString(),
            isRead: false
          });
        }
      }
    }

    // Konu takibinden analiz
    const completedTopics = getStudentTopicProgress(studentId);
    if (completedTopics.length >= 5) {
      suggestions.push({
        id: `topic-${studentId}-${Date.now()}`,
        studentId,
        type: 'tip',
        priority: 'low',
        title: 'Konu Takibi İyi',
        description: `${completedTopics.length} konuyu tamamladınız. Tüm konuları bitirdiğinizden emin olun ve bol tekrar yapın.`,
        source: 'topic',
        createdAt: new Date().toISOString(),
        isRead: false
      });
    }

    for (const s of suggestions) {
      await addAISuggestion(s);
    }
  };

  // ============ KİTAP OKUMA TAKİBİ FONKSİYONLARI ============

  // Kitap işlemleri - Supabase database
  const addBook = async (book: Book) => {
    const merged = mergeBookStatusPatch(book, book);
    const status = merged.status || book.status || 'reading';
    const endDate = merged.endDate ?? book.endDate;
    const bookInst =
      book.institutionId ??
      studentsRef.current.find((s) => s.id === book.studentId)?.institutionId ??
      activeInstitutionId ??
      null;
    try {
      const created = await db.createBookReading({
        student_id: book.studentId,
        book_title: book.title,
        author: book.author || null,
        pages_read: book.pagesRead ?? 0,
        start_date: book.startDate || null,
        end_date: endDate || null,
        status,
        notes: book.notes || null,
        institution_id: bookInst
      } as never);
      const newBook: Book = {
        id: created.id,
        studentId: created.student_id,
        title: created.book_title,
        author: created.author || undefined,
        pagesRead: created.pages_read,
        startDate: created.start_date || '',
        endDate: created.end_date || undefined,
        status: bookStatusFromRow(created),
        notes: created.notes || undefined,
        institutionId: created.institution_id || undefined,
        createdAt: created.created_at
      };
      setBooks((prev) => [...prev, newBook]);
    } catch (error) {
      console.error('Kitap ekleme hatası:', error);
      if (status === 'completed') {
        throw error instanceof Error ? error : new Error('Kitap kaydı oluşturulamadı');
      }
      const newBook: Book = {
        ...mergeBookStatusPatch(book, book),
        id: book.id || `book-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        createdAt: new Date().toISOString()
      };
      setBooks((prev) => [...prev, newBook]);
    }
  };

  const updateBook = async (id: string, updatedBook: Partial<Book>) => {
    const current = books.find((b) => b.id === id);
    const merged = mergeBookStatusPatch(updatedBook, current);
    const next: Partial<Book> = { ...updatedBook, ...merged };
    try {
      const apiPatch = bookRowPatchFromBook(next);
      if (Object.keys(apiPatch).length > 0) {
        await db.updateBookReading(id, apiPatch as never);
      }
    } catch (error) {
      console.error('Kitap güncelleme hatası:', error);
      if (next.status === 'completed') {
        throw error instanceof Error ? error : new Error('Kitap güncellenemedi');
      }
    }
    setBooks((prev) => prev.map((b) => (b.id === id ? { ...b, ...next } : b)));
  };

  const deleteBook = async (id: string) => {
    try {
      await db.deleteBookReading(id);
    } catch (error) {
      console.error('Kitap silme hatası:', error);
    }
    setBooks(prev => prev.filter(b => b.id !== id));
  };

  const getStudentBooks = (studentId: string) => {
    return books
      .filter(b => b.studentId === studentId && b.status !== 'kaynak')
      .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
  };

  // Okuma kaydı işlemleri — `reading_logs`
  const addReadingLog = async (log: ReadingLog) => {
    if (!getAuthToken() || !isSupabaseReady) {
      pendingReadingLogs.add(log);
      setReadingLogs((prev) => [...prev, log]);
      return;
    }
    const inst =
      studentsRef.current.find((s) => s.id === log.studentId)?.institutionId ?? activeInstitutionId ?? null;
    try {
      const row = await db.upsertReadingLogFromApp(log, inst);
      const next = readingLogFromRow(row);
      setReadingLogs((prev) => {
        const ix = prev.findIndex((l) => l.id === next.id);
        if (ix === -1) return [...prev, next];
        const c = [...prev];
        c[ix] = next;
        return c;
      });
    } catch (e) {
      console.warn('[AppContext] addReadingLog DB:', e);
      pendingReadingLogs.add(log);
      setReadingLogs((prev) => [...prev, log]);
    }
  };

  const updateReadingLog = async (id: string, updatedLog: Partial<ReadingLog>) => {
    const cur = readingLogs.find((l) => l.id === id);
    if (!cur) return;
    const merged: ReadingLog = { ...cur, ...updatedLog };
    setReadingLogs((prev) => prev.map((l) => (l.id === id ? merged : l)));
    pendingReadingLogs.patch(id, merged);
    if (!getAuthToken() || !isSupabaseReady) return;
    const inst =
      studentsRef.current.find((s) => s.id === merged.studentId)?.institutionId ?? activeInstitutionId ?? null;
    try {
      await db.upsertReadingLogFromApp(merged, inst);
      pendingReadingLogs.remove(id);
    } catch (e) {
      console.warn('[AppContext] updateReadingLog DB:', e);
    }
  };

  const deleteReadingLog = async (id: string) => {
    setReadingLogs((prev) => prev.filter((l) => l.id !== id));
    pendingReadingLogs.remove(id);
    if (!getAuthToken() || !isSupabaseReady) return;
    try {
      await db.deleteReadingLogById(id);
    } catch (e) {
      console.warn('[AppContext] deleteReadingLog DB:', e);
    }
  };

  const getStudentReadingLogs = (studentId: string) => {
    return readingLogs
      .filter(l => l.studentId === studentId)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  };

  /** Bir okuma kaydındaki sayfa miktarı (legacy: `minutesRead` / DB `reading_minutes` artık sayfa olarak kullanılıyor). */
  const readingPagesFromLog = (l: ReadingLog): number => {
    const n = l.pagesRead ?? l.minutesRead ?? 0;
    return typeof n === 'number' && !Number.isNaN(n) ? Math.max(0, n) : 0;
  };

  // Haftalık takip + manuel log birleşik okuma verisi
  const getUnifiedReadingLogs = (studentId: string) => {
    const directLogs = getStudentReadingLogs(studentId);
    const weeklyReadingLogs: ReadingLog[] = weeklyEntries
      .filter(e => e.studentId === studentId && (e.readingMinutes || 0) > 0)
      .map(e => ({
        id: `weekly-${e.id}`,
        studentId,
        bookId: e.bookId,
        date: e.date,
        minutesRead: e.readingMinutes || 0,
        // Haftalık Takip'te bu alan artık "okunan sayfa" olarak kullanılıyor.
        pagesRead: e.readingMinutes || 0,
        notes: e.bookTitle ? `Haftalik Kayit: ${e.bookTitle}` : 'Haftalik Kayit',
        createdAt: e.createdAt
      }));

    return [...directLogs, ...weeklyReadingLogs].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  };

  // Kitaba ait toplam okunan sayfa (legacy alan adları)
  const getBookReadingTime = (bookId: string) => {
    const fromLogs = readingLogs
      .filter(l => l.bookId === bookId)
      .reduce((sum, l) => sum + readingPagesFromLog(l), 0);
    const fromWeekly = weeklyEntries
      .filter(e => e.bookId === bookId && (e.readingMinutes || 0) > 0)
      .reduce((sum, e) => sum + (e.readingMinutes || 0), 0);
    return fromLogs + fromWeekly;
  };

  // Okuma istatistikleri
  const getReadingStats = (studentId: string): ReadingStats => {
    const studentLogs = getUnifiedReadingLogs(studentId);
    const studentBooks = getStudentBooks(studentId);
    const completedBooks = studentBooks.filter(b => b.status === 'completed');

    const totalMinutes = studentLogs.reduce((sum, l) => sum + readingPagesFromLog(l), 0);

    // Ortalama günlük sayfa (son 30 güne yayılır; aktif gün sayısı değil, sabit 30)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentLogs = studentLogs.filter(l => new Date(l.date) >= thirtyDaysAgo);
    const averageDailyMinutes = recentLogs.length > 0
      ? Math.round(recentLogs.reduce((sum, l) => sum + readingPagesFromLog(l), 0) / 30)
      : 0;

    // En çok okunan kitap
    const bookMinutes: Record<string, number> = {};
    studentLogs.forEach(log => {
      if (log.bookId) {
        bookMinutes[log.bookId] = (bookMinutes[log.bookId] || 0) + readingPagesFromLog(log);
      }
    });
    let mostReadBook: string | undefined;
    let maxMinutes = 0;
    Object.entries(bookMinutes).forEach(([bookId, minutes]) => {
      if (minutes > maxMinutes) {
        maxMinutes = minutes;
        mostReadBook = bookId;
      }
    });
    const mostReadBookTitle = mostReadBook
      ? studentBooks.find(b => b.id === mostReadBook)?.title
      : undefined;

    return {
      totalMinutes,
      totalBooks: studentBooks.length,
      completedBooks: completedBooks.length,
      averageDailyMinutes,
      readingStreak: getCurrentStreak(studentId),
      mostReadBook: mostReadBookTitle,
      longestStreak: getLongestStreak(studentId)
    };
  };

  // Mevcut okuma serisi (ardışık gün sayısı)
  const getCurrentStreak = (studentId: string) => {
    const studentLogs = getUnifiedReadingLogs(studentId);
    if (studentLogs.length === 0) return 0;

    // Benzersiz tarihleri al
    const uniqueDates = [...new Set(studentLogs.map(l => l.date))].sort().reverse();
    if (uniqueDates.length === 0) return 0;

    // Bugün veya dün okuma yapılmış mı kontrol et
    const today = new Date().toISOString().split('T')[0];
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0];

    if (uniqueDates[0] !== today && uniqueDates[0] !== yesterdayStr) {
      return 0; // Seri kırıldı
    }

    let streak = 1;
    for (let i = 1; i < uniqueDates.length; i++) {
      const current = new Date(uniqueDates[i - 1]);
      const prev = new Date(uniqueDates[i]);
      const diffDays = Math.round((current.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));

      if (diffDays === 1) {
        streak++;
      } else {
        break;
      }
    }

    return streak;
  };

  // En uzun okuma serisi
  const getLongestStreak = (studentId: string) => {
    const studentLogs = getUnifiedReadingLogs(studentId);
    if (studentLogs.length === 0) return 0;

    const uniqueDates = [...new Set(studentLogs.map(l => l.date))].sort();
    if (uniqueDates.length === 0) return 0;

    let maxStreak = 1;
    let currentStreak = 1;

    for (let i = 1; i < uniqueDates.length; i++) {
      const current = new Date(uniqueDates[i]);
      const prev = new Date(uniqueDates[i - 1]);
      const diffDays = Math.round((current.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));

      if (diffDays === 1) {
        currentStreak++;
        maxStreak = Math.max(maxStreak, currentStreak);
      } else {
        currentStreak = 1;
      }
    }

    return maxStreak;
  };

  // Isı haritası verisi (belirli ay için)
  const getReadingHeatmap = (studentId: string, year: number, month: number) => {
    const studentLogs = getUnifiedReadingLogs(studentId);
    const heatmap: Record<string, number> = {};

    studentLogs
      .filter(l => {
        const date = new Date(l.date);
        return date.getFullYear() === year && date.getMonth() === month;
      })
      .forEach(l => {
        const day = l.date.split('-')[2];
        heatmap[day] = (heatmap[day] || 0) + readingPagesFromLog(l);
      });

    return heatmap;
  };

  // AI okuma yorumları
  const getReadingComments = (studentId: string) => {
    const comments: { type: string; title: string; description: string }[] = [];
    const stats = getReadingStats(studentId);

    // Seri kırıldı uyarısı
    if (stats.readingStreak === 0) {
      const logs = getStudentReadingLogs(studentId);
      const unifiedLogs = getUnifiedReadingLogs(studentId);
      if (unifiedLogs.length > 0) {
        const lastReadDate = new Date(unifiedLogs[0].date);
        const today = new Date();
        const daysSince = Math.floor((today.getTime() - lastReadDate.getTime()) / (1000 * 60 * 60 * 24));
        if (daysSince > 1) {
          comments.push({
            type: 'warning',
            title: 'Okuma Serisi Kırıldı',
            description: `${daysSince} gündür okuma yapılmadı. Bugün okumaya başlayarak seriyi yeniden başlatabilirsin!`
          });
        }
      }
    } else if (stats.readingStreak >= 7) {
      comments.push({
        type: 'success',
        title: 'Harika Seri!',
        description: `${stats.readingStreak} gündür üst üste okuma yapıyorsun! Bu harika bir alışkanlık.`
      });
    }

    // Düşük okuma uyarısı (ortalama günlük sayfa, son 30 gün)
    if (stats.averageDailyMinutes < 15 && stats.totalMinutes > 0) {
      comments.push({
        type: 'improvement',
        title: 'Okuma Miktarı Arttırılabilir',
        description: `Günlük ortalama ${stats.averageDailyMinutes} sayfa okuyorsun. Hedefin günde en az 20 sayfa olabilir.`
      });
    }

    // Yüksek performans
    if (stats.averageDailyMinutes >= 35) {
      comments.push({
        type: 'success',
        title: 'Mükemmel Okuma Alışkanlığı!',
        description: `Günde ortalama ${stats.averageDailyMinutes} sayfa okuyorsun. Bu harika bir performans!`
      });
    }

    // Kitap tamamlama
    if (stats.completedBooks >= 1 && stats.completedBooks < 3) {
      comments.push({
        type: 'tip',
        title: 'İlk Kitap Tamamlandı!',
        description: `${stats.completedBooks} kitap bitirdin! Seri kitaplar okuyarak okuma alışkanlığını güçlendirebilirsin.`
      });
    }

    return comments;
  };

  // Rozet durumu - Okuma rozetleri (static data)
  const READING_BADGES = [
    { id: 'first-book', name: 'İlk Adım', icon: '📖', description: 'İlk kitabını bitir', requirement: { type: 'books' as const, value: 1 } },
    { id: 'five-books', name: 'Kitap Kurdu', icon: '📚', description: '5 kitap bitir', requirement: { type: 'books' as const, value: 5 } },
    { id: 'ten-books', name: 'Süper Okuyucu', icon: '🏆', description: '10 kitap bitir', requirement: { type: 'books' as const, value: 10 } },
    { id: 'streak-7', name: 'Haftalık Seri', icon: '🔥', description: '7 gün üst üste oku', requirement: { type: 'streak' as const, value: 7 } },
    { id: 'streak-30', name: 'Aylık Seri', icon: '⭐', description: '30 gün üst üste oku', requirement: { type: 'streak' as const, value: 30 } },
    { id: 'minutes-100', name: '100 Sayfa', icon: '⏱️', description: '100 sayfa oku', requirement: { type: 'minutes' as const, value: 100 } },
    { id: 'minutes-500', name: '500 Sayfa', icon: '⏰', description: '500 sayfa oku', requirement: { type: 'minutes' as const, value: 500 } },
    { id: 'minutes-1000', name: '1000 Sayfa', icon: '🎯', description: '1000 sayfa oku', requirement: { type: 'minutes' as const, value: 1000 } },
  ];

  const getReadingBadges = (studentId: string) => {
    const stats = getReadingStats(studentId);
    const completedBooks = getStudentBooks(studentId).filter(b => b.status === 'completed');

    return READING_BADGES.map(badge => {
      let earned = false;

      switch (badge.requirement.type) {
        case 'books':
          earned = completedBooks.length >= badge.requirement.value;
          break;
        case 'streak':
          earned = stats.longestStreak >= badge.requirement.value;
          break;
        case 'minutes':
          earned = stats.totalMinutes >= badge.requirement.value;
          break;
        case 'days': {
          const uniqueDays = new Set(readingLogs.filter(l => l.studentId === studentId).map(l => l.date)).size;
          earned = uniqueDays >= badge.requirement.value;
          break;
        }
      }

      return {
        id: badge.id,
        name: badge.name,
        icon: badge.icon,
        description: badge.description,
        earned
      };
    });
  };

  // ============ YAZILI TAKİBİ FONKSİYONLARI ============

  // Seçili öğrenci state
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  /** Öğrenci rolü (veya taklit): tek kart — API linkedStudent veya effectiveUser.studentId */
  useEffect(() => {
    if (effectiveUser?.role !== 'student') return;
    const sid = linkedStudent?.id ?? effectiveUser?.studentId ?? null;
    setSelectedStudentId(sid);
  }, [effectiveUser?.role, effectiveUser?.studentId, linkedStudent?.id]);

  // Yazılı sınav notları state - Gerçek database'den yüklenecek
  const [writtenExamScores, setWrittenExamScores] = useState<WrittenExamScore[]>([]);

  // Yazılı sınav dersleri — kurum bazlı DB (`institution_written_exam_prefs`); ilk yüklemede doldurulur
  const [writtenExamSubjects, setWrittenExamSubjects] = useState<string[]>(() => [...DEFAULT_WRITTEN_EXAM_SUBJECTS]);

  const [writtenExamSubjectsByStudent, setWrittenExamSubjectsByStudent] = useState<Record<string, string[]>>(() => ({}));

  // Yazılı sınav verisini localStorage'a kaydet
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.writtenExamScores, writtenExamScores);
  }, [writtenExamScores]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.writtenExamSubjects, writtenExamSubjects);
  }, [writtenExamSubjects]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.writtenExamSubjectsByStudent, writtenExamSubjectsByStudent);
  }, [writtenExamSubjectsByStudent]);

  /** Yazılı ders şablonları — kurum bazlı Supabase (debounce) */
  useEffect(() => {
    if (!getAuthToken() || !isSupabaseReady || !activeInstitutionId) return;
    const t = window.setTimeout(() => {
      db
        .upsertInstitutionWrittenExamPrefs(activeInstitutionId, {
          global_subjects: writtenExamSubjects,
          per_student_subjects: writtenExamSubjectsByStudent
        })
        .catch((e) => console.warn('[AppContext] institution_written_exam_prefs kayıt:', e));
    }, 900);
    return () => window.clearTimeout(t);
  }, [writtenExamSubjects, writtenExamSubjectsByStudent, activeInstitutionId]);

  const ensureWrittenExamSubjectForStudent = (studentId: string, subject: string) => {
    const t = subject.trim();
    if (!t) return;
    setWrittenExamSubjectsByStudent((prev) => {
      const hasKey = Object.prototype.hasOwnProperty.call(prev, studentId);
      const cur = hasKey
        ? (Array.isArray(prev[studentId]) ? prev[studentId] : [])
        : [...writtenExamSubjects];
      if (cur.includes(t)) return prev;
      return { ...prev, [studentId]: [...cur, t] };
    });
  };

  const rowToWrittenExamScore = (w: {
    id: string;
    student_id: string;
    subject: string;
    semester: number;
    exam_type: string;
    score: number;
    date: string | null;
    notes: string | null;
    created_at: string;
  }): WrittenExamScore => ({
    id: w.id,
    studentId: w.student_id,
    subject: w.subject,
    semester: (w.semester === 1 || w.semester === 2 ? w.semester : 1) as 1 | 2,
    examType: w.exam_type as WrittenExamScore['examType'],
    examNumber:
      w.exam_type === 'Final' ? 3 : w.exam_type === '1. Yazılı' ? 1 : 2,
    score: w.score,
    date: w.date || new Date().toISOString().split('T')[0],
    notes: w.notes || undefined,
    createdAt: w.created_at
  });

  // Yazılı not ekle - Supabase database
  const addWrittenExamScore = async (score: WrittenExamScore) => {
    const subjectTrim = score.subject.trim();
    if (subjectTrim) ensureWrittenExamSubjectForStudent(score.studentId, subjectTrim);

    const matchKey = (s: WrittenExamScore) =>
      s.studentId === score.studentId &&
      s.subject === score.subject &&
      s.semester === score.semester &&
      s.examType === score.examType;

    const existing = writtenExamScores.find(matchKey);
    const localOnlyId =
      !existing?.id ||
      existing.id.startsWith('we-student-') ||
      existing.id.startsWith('we-');

    const persistCreate = async () => {
      const created = await db.createWrittenExam({
        student_id: score.studentId,
        subject: subjectTrim || score.subject,
        semester: score.semester,
        exam_type: score.examType,
        score: score.score,
        date: score.date || null,
        notes: score.notes || null,
        institution_id: activeInstitutionId || null
      });
      const newScore = rowToWrittenExamScore(created);
      setWrittenExamScores((prev) => [...prev.filter((s) => !matchKey(s)), newScore]);
    };

    try {
      if (existing && !localOnlyId) {
        const updated = await db.updateWrittenExam(existing.id, {
          score: score.score,
          date: score.date,
          notes: score.notes
        });
        const merged = rowToWrittenExamScore(updated);
        setWrittenExamScores((prev) =>
          prev.map((s) => (s.id === existing.id ? merged : s))
        );
      } else {
        await persistCreate();
      }
    } catch (error) {
      console.error('Yazılı not ekleme hatası:', error);
      if (existing && localOnlyId) {
        try {
          await persistCreate();
          return;
        } catch (retryErr) {
          console.error('Yazılı not yeniden kayıt hatası:', retryErr);
        }
      }
      const existingIndex = writtenExamScores.findIndex(matchKey);
      if (existingIndex >= 0) {
        setWrittenExamScores((prev) =>
          prev.map((s, i) =>
            i === existingIndex ? { ...s, ...score, id: s.id } : s
          )
        );
      } else {
        const newScore: WrittenExamScore = {
          ...score,
          subject: subjectTrim || score.subject,
          id: score.id || `exam-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          createdAt: score.createdAt || new Date().toISOString()
        };
        setWrittenExamScores((prev) => [...prev, newScore]);
      }
    }
  };

  // Yazılı not güncelle
  const updateWrittenExamScore = async (id: string, score: Partial<WrittenExamScore>) => {
    try {
      await db.updateWrittenExam(id, {
        score: score.score,
        date: score.date,
        notes: score.notes
      });
    } catch (error) {
      console.error('Yazılı not güncelleme hatası:', error);
    }
    setWrittenExamScores(prev => prev.map(s => s.id === id ? { ...s, ...score } : s));
  };

  // Yazılı not sil
  const deleteWrittenExamScore = async (id: string) => {
    try {
      await db.deleteWrittenExam(id);
    } catch (error) {
      console.error('Yazılı not silme hatası:', error);
    }
    setWrittenExamScores(prev => prev.filter(s => s.id !== id));
  };

  // Öğrencinin yazılı notlarını getir
  const getStudentWrittenExamScores = (studentId: string) => {
    return writtenExamScores.filter(s => s.studentId === studentId);
  };

  // Belirli bir öğrenci ve ders için notları getir
  const getSubjectScores = (studentId: string, subject: string) => {
    return writtenExamScores.filter(s => s.studentId === studentId && s.subject === subject);
  };

  // Dönem ortalamasını hesapla
  const calculateSemesterAverage = (studentId: string, subject: string, semester: 1 | 2): number => {
    const scores = getSubjectScores(studentId, subject);
    // semester alanını kullanarak filtrele
    const semesterScores = scores.filter(s => s.semester === semester);

    if (semesterScores.length === 0) return 0;
    return Math.round(semesterScores.reduce((sum, s) => sum + s.score, 0) / semesterScores.length);
  };

  // Yıl sonu ortalamasını hesapla
  const calculateYearlyAverage = (studentId: string, subject: string): number => {
    const sem1 = calculateSemesterAverage(studentId, subject, 1);
    const sem2 = calculateSemesterAverage(studentId, subject, 2);

    if (sem1 === 0 && sem2 === 0) return 0;
    if (sem1 === 0) return sem2;
    if (sem2 === 0) return sem1;

    return Math.round((sem1 + sem2) / 2);
  };

  // Genel ortalama (tüm dersler)
  const calculateOverallAverage = (studentId: string): number => {
    const studentScores = getStudentWrittenExamScores(studentId);
    if (studentScores.length === 0) return 0;

    // Her ders için sadece en son notları al (dönem ortalamaları)
    const subjects = [...new Set(studentScores.map(s => s.subject))];
    const averages = subjects.map(subject => {
      return calculateYearlyAverage(studentId, subject);
    }).filter(avg => avg > 0);

    if (averages.length === 0) return 0;
    return Math.round(averages.reduce((sum, avg) => sum + avg, 0) / averages.length);
  };

  // Yazılı istatistiklerini getir
  const getWrittenExamStats = (studentId: string): WrittenExamStats => {
    const scores = getStudentWrittenExamScores(studentId);

    if (scores.length === 0) {
      return {
        totalExams: 0,
        averageScore: 0,
        semester1Average: 0,
        semester2Average: 0,
        yearlyAverage: 0,
        bestSubject: '-',
        worstSubject: '-',
        subjectsAbove85: [],
        subjectsBelow70: [],
        improvement: 0,
        totalImprovement: 0
      };
    }

    const subjects = [...new Set(scores.map(s => s.subject))];

    // Her ders için dönem ortalamaları
    const subjectAverages = subjects.map(subject => ({
      subject,
      sem1: calculateSemesterAverage(studentId, subject, 1),
      sem2: calculateSemesterAverage(studentId, subject, 2),
      yearly: calculateYearlyAverage(studentId, subject)
    }));

    // En iyi ve en kötü ders
    const sortedByYearly = [...subjectAverages].filter(s => s.yearly > 0).sort((a, b) => b.yearly - a.yearly);
    const bestSubject = sortedByYearly[0]?.subject || '-';
    const worstSubject = sortedByYearly[sortedByYearly.length - 1]?.subject || '-';

    // 85 üzeri ve 70 altı dersler
    const subjectsAbove85 = subjectAverages.filter(s => s.yearly >= 85).map(s => s.subject);
    const subjectsBelow70 = subjectAverages.filter(s => s.yearly > 0 && s.yearly < 70).map(s => s.subject);

    // Ortalamalar
    const averageScore = Math.round(scores.reduce((sum, s) => sum + s.score, 0) / scores.length);
    const semester1Average = Math.round(subjectAverages.reduce((sum, s) => sum + s.sem1, 0) / subjectAverages.filter(s => s.sem1 > 0).length || 0);
    const semester2Average = Math.round(subjectAverages.reduce((sum, s) => sum + s.sem2, 0) / subjectAverages.filter(s => s.sem2 > 0).length || 0);
    const yearlyAverage = Math.round(subjectAverages.reduce((sum, s) => sum + s.yearly, 0) / subjectAverages.filter(s => s.yearly > 0).length || 0);

    // Dönem iyileşmesi
    const improvement = semester1Average > 0 && semester2Average > 0
      ? Math.round(((semester2Average - semester1Average) / semester1Average) * 100)
      : 0;

    // İlk girişten şimdiye toplam iyileşme
    const firstScores = scores.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const totalImprovement = firstScores.length > 1
      ? Math.round(((scores[scores.length - 1].score - firstScores[0].score) / firstScores[0].score) * 100)
      : 0;

    return {
      totalExams: scores.length,
      averageScore,
      semester1Average,
      semester2Average,
      yearlyAverage,
      bestSubject,
      worstSubject,
      subjectsAbove85,
      subjectsBelow70,
      improvement,
      totalImprovement
    };
  };

  // Varsayılan şablon dersleri (genel liste)
  const addWrittenExamSubject = (subject: string) => {
    const t = subject.trim();
    if (!t || writtenExamSubjects.includes(t)) return;
    setWrittenExamSubjects(prev => [...prev, t]);
  };

  const removeWrittenExamSubject = (subject: string) => {
    setWrittenExamSubjects(prev => prev.filter(s => s !== subject));
  };

  const getWrittenExamSubjectsForStudent = (studentId: string): string[] => {
    /** Anahtar yoksa genel şablon; `[]` ise bilinçli boş liste (varsayılanlara düşme). */
    let base: string[];
    if (!Object.prototype.hasOwnProperty.call(writtenExamSubjectsByStudent, studentId)) {
      base = [...writtenExamSubjects];
    } else {
      const custom = writtenExamSubjectsByStudent[studentId];
      const arr = Array.isArray(custom) ? custom : [];
      base = [...new Set(arr.map((s) => String(s).trim()).filter(Boolean))];
    }
    /** Öğrenci/koç girişi: kayıtlı notların dersleri tabloda mutlaka görünsün */
    const fromScores = writtenExamScores
      .filter((s) => s.studentId === studentId)
      .map((s) => String(s.subject).trim())
      .filter(Boolean);
    return [...new Set([...base, ...fromScores])].sort((a, b) => a.localeCompare(b, 'tr'));
  };

  const addWrittenExamSubjectForStudent = (studentId: string, subject: string) => {
    const t = subject.trim();
    if (!t) return;
    const cur = getWrittenExamSubjectsForStudent(studentId);
    if (cur.includes(t)) return;
    setWrittenExamSubjectsByStudent(prev => ({
      ...prev,
      [studentId]: [...cur, t]
    }));
  };

  const removeWrittenExamSubjectForStudent = async (studentId: string, subject: string) => {
    const trimmed = subject.trim();
    if (!trimmed) return;
    const cur = getWrittenExamSubjectsForStudent(studentId);
    setWrittenExamSubjectsByStudent(prev => ({
      ...prev,
      [studentId]: cur.filter(s => s !== trimmed)
    }));
    const ids = writtenExamScores
      .filter(s => s.studentId === studentId && String(s.subject).trim() === trimmed)
      .map(s => s.id);
    for (const id of ids) {
      await deleteWrittenExamScore(id);
    }
  };

  // AI yazılı yorumları
  const getWrittenExamComments = (studentId: string): WrittenExamComment[] => {
    const comments: WrittenExamComment[] = [];
    const stats = getWrittenExamStats(studentId);

    if (stats.totalExams === 0) return comments;

    // En iyi ders
    if (stats.bestSubject !== '-') {
      comments.push({
        id: `written-best-${studentId}`,
        studentId,
        type: 'success',
        priority: 'low',
        title: `${stats.bestSubject} Dersinde Başarılı`,
        description: `${stats.bestSubject} dersinde yıl sonu ortalamanız ${stats.yearlyAverage > 0 ? stats.yearlyAverage : 'yüksek'}. Bu performansınızı koruyun!`,
        subject: stats.bestSubject,
        createdAt: new Date().toISOString()
      });
    }

    // Geliştirilmesi gereken dersler
    stats.subjectsBelow70.forEach(subject => {
      comments.push({
        id: `written-low-${studentId}-${subject}`,
        studentId,
        type: 'warning',
        priority: 'high',
        title: `${subject} Dersinde Çalışma Gerekli`,
        description: `${subject} dersinde ortalamanız 70'in altında. Bu derste daha fazla soru çözmeniz önerilir.`,
        subject,
        createdAt: new Date().toISOString()
      });
    });

    // Dönem iyileşmesi
    if (stats.improvement > 0) {
      comments.push({
        id: `written-improvement-${studentId}`,
        studentId,
        type: 'improvement',
        priority: 'medium',
        title: 'Dönem İçinde İyileşme Var',
        description: `2. dönemde 1. döneme göre %${stats.improvement} oranında iyileşme gösterdiniz. Bu güzel bir gelişim!`,
        createdAt: new Date().toISOString()
      });
    } else if (stats.improvement < -5) {
      comments.push({
        id: `written-decline-${studentId}`,
        studentId,
        type: 'warning',
        priority: 'medium',
        title: 'Dönem İçinde Düşüş Var',
        description: `2. dönemde 1. döneme göre %${Math.abs(stats.improvement)} oranında düşüş var. Bu derslerde daha fazla çalışmanız önerilir.`,
        createdAt: new Date().toISOString()
      });
    }

    return comments;
  };

  const scopedStudents = React.useMemo(() => {
    if (!effectiveUser) return [];
    const tags = userRoleTags(effectiveUser);
    let list: Student[] = [];
    if (tags.includes('super_admin')) {
      const iid = tenantScopeInstitutionId;
      list = !iid ? students : students.filter((s) => s.institutionId === iid);
    } else if (tags.includes('student')) {
      const sid = resolveStudentRecordId(
        effectiveUser.role,
        effectiveUser.studentId,
        effectiveUser.email,
        students
      );
      if (!sid) list = [];
      else {
        const matched = students.filter((s) => s.id === sid);
        list = matched.length > 0 ? matched : [];
      }
    } else if (
      tags.includes('coach') &&
      effectiveUser.coachId &&
      !tags.includes('super_admin') &&
      !tags.includes('teacher') &&
      !tags.includes('admin')
    ) {
      // Salt koç paneli (haftalık plan vb.): kendi koç öğrencileri.
      // Not: canlı özel ders listesi teacherScopeStudents / teacher-scope API kullanır;
      // /api/students zaten kota+atama birleşimini döner — burada yalnızca koç paneli daraltılır.
      list = students.filter((s) => String(s.coachId || '') === String(effectiveUser.coachId));
    } else if (tags.includes('admin')) {
      list = students.filter((s) => s.institutionId === effectiveUser.institutionId);
    } else if (tags.includes('coach') || tags.includes('teacher')) {
      // /api/students zaten koç ∪ sınıf/kota/özel ders atamasını döner.
      list = students;
    } else {
      list = students;
    }
    return sortByFirstName(list, (s) => s.name);
  }, [students, effectiveUser, tenantScopeInstitutionId]);

  /**
   * Canlı ders / öğretmen paneli: API'den gelen tam kapsam (grup + kota + özel ders).
   * teacher veya coach — canlı özel ders teacher_id users.id ile bağlanır.
   */
  const teacherScopeStudents = React.useMemo(() => {
    if (!effectiveUser) return [];
    const tags = userRoleTags(effectiveUser);
    if (!tags.includes('teacher') && !tags.includes('coach')) return [];
    return sortByFirstName(students, (s) => s.name);
  }, [students, effectiveUser]);

  const institutionStudents = React.useMemo(() => {
    if (!effectiveUser) return [];
    const tags = userRoleTags(effectiveUser);
    if (tags.includes('super_admin')) {
      const iid = tenantScopeInstitutionId;
      if (!iid) return students;
      return students.filter((s) => s.institutionId === iid);
    }
    const iid = effectiveUser.institutionId;
    if (iid) return students.filter((s) => s.institutionId === iid);
    return students;
  }, [students, effectiveUser, tenantScopeInstitutionId]);

  const scopedCoaches = React.useMemo(() => {
    if (!effectiveUser) return [];
    const tags = userRoleTags(effectiveUser);
    if (tags.includes('super_admin')) {
      const iid = tenantScopeInstitutionId;
      if (!iid) return coaches;
      return coaches.filter((c) => !c.institutionId || c.institutionId === iid);
    }
    if (tags.includes('admin')) {
      const iid = effectiveUser.institutionId;
      if (!iid) return coaches;
      // Eski içe aktarımlar: institution_id boş koçlar kurum filtresinde kaybolmasın
      return coaches.filter((c) => !c.institutionId || c.institutionId === iid);
    }
    if (tags.includes('coach')) {
      const cid = resolveCoachRecordId(
        effectiveUser.role,
        effectiveUser.coachId,
        effectiveUser.email,
        coaches,
        { roles: tags, platformUserId: effectiveUser.id }
      );
      if (!cid) return [];
      return coaches.filter((c) => c.id === cid);
    }
    if (tags.includes('teacher')) {
      const coachIds = new Set(scopedStudents.map((s) => s.coachId).filter(Boolean));
      if (!coachIds.size) return [];
      return coaches.filter((c) => coachIds.has(c.id));
    }
    return [];
  }, [coaches, effectiveUser, scopedStudents, tenantScopeInstitutionId]);

  const scopedWeeklyEntries = React.useMemo(() => {
    if (!effectiveUser) return [];
    const tags = userRoleTags(effectiveUser);
    if (tags.includes('super_admin')) {
      const allowed = new Set(students.map((s) => s.id));
      return weeklyEntries.filter((e) => allowed.has(e.studentId));
    }
    if (tags.includes('admin') || tags.includes('teacher')) {
      const allowedStudentIds = new Set(scopedStudents.map((s) => s.id));
      return weeklyEntries.filter((e) => allowedStudentIds.has(e.studentId));
    }
    if (tags.includes('coach')) {
      const allowedStudentIds = new Set(scopedStudents.map((s) => s.id));
      return weeklyEntries.filter((e) => allowedStudentIds.has(e.studentId));
    }
    if (tags.includes('student')) {
      const sid = resolveStudentRecordId(
        effectiveUser.role,
        effectiveUser.studentId,
        effectiveUser.email,
        students
      );
      if (!sid) return [];
      return weeklyEntries.filter((e) => e.studentId === sid);
    }
    return [];
  }, [weeklyEntries, effectiveUser, scopedStudents, students]);

  /** Süper admin: yerel state (konu/deneme/AI/okuma) Supabase ile senkron olmasa bile seçili kurum öğrencileriyle sınırla */
  const superAdminStudentIdSet = React.useMemo(() => {
    if (!effectiveUser || !userRoleTags(effectiveUser).includes('super_admin')) return null;
    return new Set(students.map((s) => s.id));
  }, [effectiveUser, students]);

  const scopedTopicProgress = React.useMemo(() => {
    const ids = superAdminStudentIdSet;
    if (!ids) return topicProgress;
    return topicProgress.filter((p) => ids.has(p.studentId));
  }, [topicProgress, superAdminStudentIdSet]);

  const scopedExamResults = React.useMemo(() => {
    const ids = superAdminStudentIdSet;
    if (!ids) return examResults;
    return examResults.filter((r) => ids.has(r.studentId));
  }, [examResults, superAdminStudentIdSet]);

  const scopedAiSuggestions = React.useMemo(() => {
    const ids = superAdminStudentIdSet;
    if (!ids) return aiSuggestions;
    return aiSuggestions.filter((a) => ids.has(a.studentId));
  }, [aiSuggestions, superAdminStudentIdSet]);

  const scopedReadingLogs = React.useMemo(() => {
    const ids = superAdminStudentIdSet;
    if (!ids) return readingLogs;
    return readingLogs.filter((l) => ids.has(l.studentId));
  }, [readingLogs, superAdminStudentIdSet]);

  const scopedInstitutions = React.useMemo(() => {
    if (!effectiveUser) return [];
    if (effectiveUser.role === 'super_admin') return institutions;
    return institutions.filter(i => i.id === effectiveUser.institutionId);
  }, [institutions, effectiveUser]);

  /** Koç kotası / çözülen: tüm öğrenciler (veya öğrenci kendi) için haftalık önbellek */
  useEffect(() => {
    if (!getAuthToken() || !effectiveUser) return;
    const role = effectiveUser.role;
    if (role === 'coach' || role === 'admin' || role === 'super_admin') {
      const ids = scopedStudents.map((s) => s.id);
      if (ids.length) void refreshCoachQuestionStats(ids);
      return;
    }
    if (role === 'student') {
      const sid = linkedStudent?.id ?? effectiveUser.studentId ?? null;
      if (sid) void refreshCoachQuestionStats([sid]);
    }
  }, [
    effectiveUser?.role,
    effectiveUser?.studentId,
    linkedStudent?.id,
    scopedStudents.map((s) => s.id).join(','),
    refreshCoachQuestionStats,
  ]);

  useEffect(() => {
    if (!getAuthToken() || !effectiveUser) return;
    const role = effectiveUser.role;
    const t = window.setTimeout(() => {
      if (role === 'coach' || role === 'admin' || role === 'super_admin') {
        const ids = scopedStudents.map((s) => s.id);
        if (ids.length) void refreshCoachQuestionStats(ids);
      } else if (role === 'student') {
        const sid = linkedStudent?.id ?? effectiveUser.studentId ?? null;
        if (sid) void refreshCoachQuestionStats([sid]);
      }
    }, 2500);
    return () => window.clearTimeout(t);
  }, [weeklyEntries.length, refreshCoachQuestionStats, effectiveUser?.role, scopedStudents.length]);

  useEffect(() => {
    const onEtutSaved = (ev: Event) => {
      const detail = (ev as CustomEvent<{ entries?: WeeklyEntry[] }>).detail;
      if (detail?.entries?.length) mergeWeeklyEntries(detail.entries);
    };
    const onStudySaved = (ev: Event) => {
      const detail = (ev as CustomEvent<{ entries?: WeeklyEntry[] }>).detail;
      if (detail?.entries?.length) mergeWeeklyEntries(detail.entries);
    };
    window.addEventListener('coaching:etut-report-saved', onEtutSaved);
    window.addEventListener('coaching:planner-study-saved', onStudySaved);
    return () => {
      window.removeEventListener('coaching:etut-report-saved', onEtutSaved);
      window.removeEventListener('coaching:planner-study-saved', onStudySaved);
    };
  }, [mergeWeeklyEntries]);

  return (
    <AppContext.Provider value={{
      currentUser,
      setCurrentUser,
      userRole,
      setUserRole,
      appDataLoading,
      scoresDataReady,
      students: scopedStudents,
      teacherScopeStudents,
      institutionStudents,
      addStudent,
      updateStudent,
      deleteStudent,
      forgetStudentLocally,
      coaches: scopedCoaches,
      addCoach,
      updateCoach,
      deleteCoach,
      weeklyEntries: scopedWeeklyEntries,
      addWeeklyEntry,
      mergeWeeklyEntries,
      updateWeeklyEntry,
      deleteWeeklyEntry,
      getStudentEntries,
      institutions: scopedInstitutions,
      addInstitution,
      updateInstitution,
      deleteInstitution,
      setActiveInstitution,
      institution,
      activeInstitutionId,
      getTopics,
      addTopic,
      getTopicsByClass,
      topicProgress: scopedTopicProgress,
      markTopicCompleted,
      unmarkTopicCompleted,
      getStudentTopicProgress,
      getCompletedTopicsBySubject,
      resetTopicProgress,
      refreshTopicProgress,
      refreshBooks,
      getStudentStats,
      refreshCoachQuestionStats,
      coachQuestionStatsTick,
      selectedStudentId,
      setSelectedStudentId,
      examResults: scopedExamResults,
      addExamResult,
      updateExamResult,
      deleteExamResult,
      getStudentExamResults,
      getLatestExamResult,
      aiSuggestions: scopedAiSuggestions,
      addAISuggestion,
      updateAISuggestion,
      markSuggestionRead,
      deleteAISuggestion,
      getStudentAISuggestions,
      generateAISuggestions,
      // Kitap Okuma
      books,
      addBook,
      updateBook,
      deleteBook,
      getStudentBooks,
      readingLogs: scopedReadingLogs,
      addReadingLog,
      updateReadingLog,
      deleteReadingLog,
      getStudentReadingLogs,
      getReadingStats,
      getBookReadingTime,
      getReadingHeatmap,
      getCurrentStreak,
      getLongestStreak,
      getReadingComments,
      getReadingBadges,
      // Yazılı Takip
      writtenExamScores,
      addWrittenExamScore,
      updateWrittenExamScore,
      deleteWrittenExamScore,
      getStudentWrittenExamScores,
      writtenExamSubjects,
      addWrittenExamSubject,
      removeWrittenExamSubject,
      getWrittenExamSubjectsForStudent,
      addWrittenExamSubjectForStudent,
      removeWrittenExamSubjectForStudent,
      writtenExamSubjectsByStudent,
      getSubjectScores,
      calculateSemesterAverage,
      calculateYearlyAverage,
      calculateOverallAverage,
      getWrittenExamStats,
      getWrittenExamComments
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
