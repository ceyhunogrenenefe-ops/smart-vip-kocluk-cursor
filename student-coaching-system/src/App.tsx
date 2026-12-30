// Türkçe: Ana Uygulama Dosyası - SaaS Çoklu Kiracı Desteği ile
import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import NotificationAuthBridge from './components/notifications/NotificationAuthBridge';
import { OrganizationProvider } from './context/OrganizationContext';
import Layout from './components/layout/Layout';
import GirisPencereleri from './components/karsilama/GirisPencereleri';
import ProtectedRoute from './components/auth/ProtectedRoute';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Dashboard from './pages/Dashboard';
import Students from './pages/Students';
import Teachers from './pages/Teachers';
import Coaches from './pages/Coaches';
import Tracking from './pages/Tracking';
import Topics from './pages/Topics';
import TopicTracking from './pages/TopicTracking';
import ExamTracking from './pages/ExamTracking';
import EdesisPage from './pages/EdesisPage';
import EdesisExamAnalysisPage from './pages/EdesisExamAnalysisPage';
import StudentEdesisReportsPage from './pages/StudentEdesisReportsPage';
import PDFImport from './pages/PDFImport';
import Analytics from './pages/Analytics';
import AICoach from './pages/AICoach';
import WhatsApp from './pages/WhatsApp';
import Webhooks from './pages/Webhooks';
import Settings from './pages/Settings';
import StudentDashboard from './pages/StudentDashboard';
import StudentReports from './pages/StudentReports';
import CoachDashboard from './pages/CoachDashboard';
import CoachGuidePage from './pages/CoachGuidePage';
import CoachReports from './pages/CoachReports';
import ParentSatisfactionPage from './pages/ParentSatisfactionPage';
import WhatsAppTemplatesPage from './pages/WhatsAppTemplatesPage';
import TeacherDeclarationsPage from './pages/TeacherDeclarationsPage';
import TeacherDeclarationFormPage from './pages/TeacherDeclarationFormPage';
import AdVideosPage from './pages/AdVideosPage';
import TrendRadarPage from './pages/TrendRadarPage';
import AdminPanel from './pages/AdminPanel';
import BookTracking from './pages/BookTracking';
import WrittenExamTracking from './components/WrittenExamTracking';
import Marketing from './pages/Marketing';
import Landing from './pages/Landing';
import { isNativeApp } from './lib/nativeApp';
import UserManagement from './pages/UserManagement';
import PrivateLessonAssignments from './pages/PrivateLessonAssignments';
import Subscription from './pages/Subscription';
import SystemManagement from './pages/SystemManagement';
import SupabaseConfigBanner from './components/SupabaseConfigBanner';
import ReportsV2 from './pages/ReportsV2';
import CoachWhatsAppSettings from './pages/CoachWhatsAppSettings';
import MessageTemplates from './pages/MessageTemplates';
import Meetings from './pages/Meetings';
import LiveLessons from './pages/LiveLessons';
import ClassLiveLessons from './pages/ClassLiveLessons';
import PrivateLiveLayout from './pages/privateLive/PrivateLiveLayout';
import PrivateLiveDashboardPage from './pages/privateLive/PrivateLiveDashboardPage';
import PrivateLiveLessonsPage from './pages/privateLive/PrivateLiveLessonsPage';
import PrivateLiveCalendarPage from './pages/privateLive/PrivateLiveCalendarPage';
import PrivateLiveStudentsPage from './pages/privateLive/PrivateLiveStudentsPage';
import PrivateLivePackagesPage from './pages/privateLive/PrivateLivePackagesPage';
import PrivateLivePaymentsPage from './pages/privateLive/PrivateLivePaymentsPage';
import PrivateLiveHistoryPage from './pages/privateLive/PrivateLiveHistoryPage';
import PrivateLiveReportsPage from './pages/privateLive/PrivateLiveReportsPage';
import SchedulePlannerPage from './pages/SchedulePlannerPage';
import AttendanceReportPage from './pages/AttendanceReportPage';
import ClassLessonTopicProgressPage from './pages/ClassLessonTopicProgressPage';
import CoachStatsPage from './pages/CoachStatsPage';
import BbbPortalJoinPage from './pages/BbbPortalJoinPage';
import BbbGuestJoinPage from './pages/BbbGuestJoinPage';
import TeacherPanel from './pages/TeacherPanel';
import YaziliHazirlikPage from './pages/YaziliHazirlikPage';
import VideoSolutionCenterPage from './pages/videoSolution/VideoSolutionCenterPage';
import VideoSolutionPublicHome from './pages/videoSolution/public/VideoSolutionPublicHome';
import VideoSolutionSetPage from './pages/videoSolution/public/VideoSolutionSetPage';
import VideoSolutionQuestionPage from './pages/videoSolution/public/VideoSolutionQuestionPage';
import { isVideoSolutionHost } from './lib/videoSolutionPublicApi';
import YaziliHazirlikTakipPage from './pages/yaziliHazirlik/YaziliHazirlikTakipPage';
import YaziliSonucRaporuPage from './pages/yaziliSonuc/YaziliSonucRaporuPage';
import YaziliProgramPage from './pages/yaziliProgram/YaziliProgramPage';
import TeacherSolutionAppointmentsPage from './pages/TeacherSolutionAppointmentsPage';
import WeeklyPlannerPage from './pages/WeeklyPlannerPage';
import MyProfilePage from './pages/MyProfilePage';
import MobileLessonsHubPage from './pages/MobileLessonsHubPage';
import MobileAcademicHubPage from './pages/MobileAcademicHubPage';
import MobileAdminHubPage from './pages/MobileAdminHubPage';
import AcademicCenter from './pages/AcademicCenter';
import ExamCalendarPage from './pages/ExamCalendarPage';
import EdesisHataKarnesiPage from './pages/EdesisHataKarnesiPage';
import AcademicCenterBbbJoinPage from './pages/AcademicCenterBbbJoinPage';
import ParentSignFlowPage from './pages/ParentSignFlowPage';
import TahsilatMuhasebePage from './pages/TahsilatMuhasebePage';
import VeliImzaPage from './pages/VeliImzaPage';
import PublicTeacherReviewPage from './pages/PublicTeacherReviewPage';
import VeliKayitLegalDocPage from './pages/VeliKayitLegalDocPage';
import PlayStoreLegalPage from './pages/PlayStoreLegalPage';
import AccountDeletionPage from './pages/AccountDeletionPage';
import VerifyDocumentPage from './pages/VerifyDocumentPage';
import StudentSoruSorPage from './pages/questionHelp/StudentSoruSorPage';
import StudentHelpPage from './pages/StudentHelpPage';
import TeacherSoruHavuzuPage from './pages/questionHelp/TeacherSoruHavuzuPage';
import SoruDeposuPage from './pages/soruDeposu/SoruDeposuPage';
import CoachSoruAnalitikPage from './pages/questionHelp/CoachSoruAnalitikPage';
import NotificationsPage from './pages/NotificationsPage';
import EventsPage from './pages/EventsPage';
import MeetingTrackerPage from './pages/MeetingTrackerPage';
import CrmLayout from './pages/crm/CrmLayout';
import ScrollToTopOnNavigate from './components/routing/ScrollToTopOnNavigate';
import CrmEventFormsPage from './pages/crm/CrmEventFormsPage';
import CrmWebsiteOrdersPage from './pages/crm/CrmWebsiteOrdersPage';
import EventFormPublicPage from './pages/eventForm/EventFormPublicPage';
import EventSurveyPublicPage from './pages/eventForm/EventSurveyPublicPage';
import DenemeKarnePublicPage from './pages/DenemeKarnePublicPage';
import HomeworkSharePage from './pages/HomeworkSharePage';
import CrmInboxPage from './pages/crm/CrmInboxPage';
import CrmAgentsPage from './pages/crm/CrmAgentsPage';
import CrmCommentsPage from './pages/crm/CrmCommentsPage';
import CrmWidgetsPage from './pages/crm/CrmWidgetsPage';
import CrmHome from './pages/crm/CrmHome';
import CrmOpsDashboardPage from './pages/crm/CrmOpsDashboardPage';
import CrmTodayPage from './pages/crm/CrmTodayPage';
import CrmTasksPage from './pages/crm/CrmTasksPage';
import CrmBulkMessagePage from './pages/crm/CrmBulkMessagePage';
import CrmLoginPage from './pages/crm/CrmLoginPage';
import CrmDailyReportPage from './pages/crm/CrmDailyReportPage';
import OzelDersTalepleriPage from './pages/OzelDersTalepleriPage';
import TeacherVitrineProfilePage from './pages/TeacherVitrineProfilePage';
import TeacherAvailabilityPage from './pages/TeacherAvailabilityPage';
import TeacherProfileApprovalsPage from './pages/TeacherProfileApprovalsPage';
import KitapciPortalPage from './pages/KitapciPortalPage';
import KitapPazaryeriPage from './pages/commerce/KitapPazaryeriPage';
import VendorPanelPage from './pages/commerce/VendorPanelPage';
import KitapMagazasiPage from './pages/commerce/KitapMagazasiPage';
import ParentPanelPage from './pages/parent/ParentPanelPage';
import ParentAccountsPage from './pages/parent/ParentAccountsPage';
import ParentRequestsAdminPage from './pages/parent/ParentRequestsAdminPage';
import KitapDetayPage from './pages/commerce/KitapDetayPage';
import KitapPublicSharePage from './pages/commerce/KitapPublicSharePage';
import SepetPage from './pages/commerce/SepetPage';
import KitapOdemePage from './pages/commerce/KitapOdemePage';
import GarantiOdemePage, { GarantiOdemeSonucPage } from './pages/GarantiOdemePage';
import TeacherEduPanelPage from './pages/eduPanel/TeacherEduPanelPage';
import StudentEduPanelPage from './pages/eduPanel/StudentEduPanelPage';
import AdminAgentsPage from './pages/aiAgents/AdminAgentsPage';
import StudentAgentListPage from './pages/aiAgents/StudentAgentListPage';
import StudentAgentChatPage from './pages/aiAgents/StudentAgentChatPage';
import MyExamsPage from './pages/aiAgents/student/MyExamsPage';
import TakeExamPage from './pages/aiAgents/student/TakeExamPage';
import ExamResultPage from './pages/aiAgents/student/ExamResultPage';
import GuestStudentsPage from './pages/GuestStudentsPage';
import { rolesForProtectedRoute, userRoleTags } from './config/rolePermissions';
import { Toaster } from 'sonner';

// Yönlendirme bileşeni
function HomeRedirect() {
  const { effectiveUser } = useAuth();

  /**
   * Oturumsuz ziyaretçi: web'de ana sayfa (kurum, kademeler, paketler) açılır,
   * girişe oradaki "Giriş Yap" ile geçilir.
   *
   * Mobil uygulamada tanıtım sayfası gösterilmez: kullanıcı uygulamayı zaten
   * girmek için açıyor, araya sayfa koymak gereksiz adım olur. Bu yüzden
   * Capacitor kabuğunda eski davranış korunur.
   */
  if (!effectiveUser) {
    if (isVideoSolutionHost()) return <Navigate to="/c" replace />;
    return isNativeApp() ? <Navigate to="/login" replace /> : <Landing />;
  }
  const tags = userRoleTags(effectiveUser);

  /** Veli → veli paneli */
  if (effectiveUser.role === 'parent' || tags.includes('parent')) return <Navigate to="/veli-paneli" replace />;

  /** Yalnız CRM temsilcisi → izole inbox */
  if (
    tags.includes('crm_agent') &&
    !tags.some((t) => ['super_admin', 'admin', 'coach', 'teacher', 'student', 'vendor_admin'].includes(t))
  ) {
    return <Navigate to="/crm/inbox" replace />;
  }

  /** Ana rolü koç olan (ek admin / temsilci yetkisi olsa da) hesabın açılış sayfası koç paneli kalır */
  if (effectiveUser.role === 'coach') return <Navigate to="/coach-dashboard" replace />;

  if (tags.includes('super_admin') || tags.includes('admin')) {
    return <Navigate to="/dashboard" replace />;
  }
  /** Yalnız öğretmen (koç değil) → klasik ana panel */
  if (tags.includes('teacher') && !tags.includes('coach')) {
    return <Navigate to="/dashboard" replace />;
  }
  /** Koç (aynı anda öğretmen olsa da) varsayılan giriş: koç paneli */
  if (tags.includes('coach')) return <Navigate to="/coach-dashboard" replace />;
  if (tags.includes('student')) return <Navigate to="/weekly-planner" replace />;
  if (tags.includes('vendor_admin')) return <Navigate to="/vendor-panel" replace />;
  if (tags.includes('crm_agent')) return <Navigate to="/crm/inbox" replace />;

  return <Navigate to="/login" replace />;
}

function App() {
  return (
    <>
    <SupabaseConfigBanner />
    <AuthProvider>
      <NotificationAuthBridge>
      <OrganizationProvider>
        <AppProvider>
          <Router>
            <ScrollToTopOnNavigate />
            <Routes>
              {/* Public Pages */}
              <Route path="/marketing" element={<Marketing />} />
              <Route path="/hakkimizda" element={<Marketing />} />
              <Route path="/fiyat" element={<Marketing />} />
              <Route path="/gizlilik" element={<PlayStoreLegalPage />} />
              <Route path="/kullanim-kosullari" element={<PlayStoreLegalPage />} />
              <Route path="/hesap-silme" element={<AccountDeletionPage />} />

              {/* Auth Sayfaları */}
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              {/* Ödev paylaşım bağlantısı — oturum gerektirmez, kişisel veri içermez */}
              <Route path="/odev/:token" element={<HomeworkSharePage />} />
              <Route path="/d/:code" element={<BbbGuestJoinPage />} />
              <Route path="/misafir-katil/:slug" element={<BbbGuestJoinPage />} />
              <Route path="/misafir-katil" element={<BbbGuestJoinPage />} />

              {/* Video çözüm — oturum yok; cozum.onlinevipdershane.com */}
              <Route path="/c" element={<VideoSolutionPublicHome />} />
              <Route path="/c/:slug" element={<VideoSolutionSetPage />} />
              <Route path="/c/:slug/s/:questionNumber" element={<VideoSolutionQuestionPage />} />

              {/* Etkinlik kayıt formu — oturum yok */}
              <Route path="/f/:slug" element={<EventFormPublicPage />} />
              <Route path="/anket/:token" element={<EventSurveyPublicPage />} />
              <Route path="/karne/:token" element={<DenemeKarnePublicPage />} />

            {/* Ana sayfa yönlendirmesi */}
            <Route path="/" element={<HomeRedirect />} />

            {/* Admin Rotaları - Super Admin ve Admin */}
            <Route path="/dashboard" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/dashboard')}>
                <Layout>
                  <Dashboard />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/students" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/students')}>
                <Layout>
                  <Students />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/teachers" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/teachers')}>
                <Layout>
                  <Teachers />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/coaches" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/coaches')}>
                <Layout>
                  <Coaches />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/topics" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/topics')}>
                <Layout>
                  <Topics />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/topic-tracking" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/topic-tracking')}>
                <Layout>
                  <TopicTracking />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/exam-tracking" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/exam-tracking')}>
                <Layout>
                  <ExamTracking />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/edesis" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/edesis')}>
                <Layout>
                  <EdesisPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/edesis-analiz" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/edesis-analiz')}>
                <Layout>
                  <EdesisExamAnalysisPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/student-edesis" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/student-edesis')}>
                <Layout>
                  <StudentEdesisReportsPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/book-tracking" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/book-tracking')}>
                <Layout>
                  <BookTracking />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/written-exam" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/written-exam')}>
                <Layout>
                  <WrittenExamTracking />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/pdf-import" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/pdf-import')}>
                <Layout>
                  <PDFImport />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/analytics" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/analytics')}>
                <Layout>
                  <Analytics />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/ai-coach" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ai-coach')}>
                <Layout>
                  <AICoach />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/reports" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/reports')}>
                <Layout>
                  <ReportsV2 />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/whatsapp" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/whatsapp')}>
                <Layout>
                  <WhatsApp />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/webhooks" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/webhooks')}>
                <Layout>
                  <Webhooks />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/settings" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/settings')}>
                <Layout>
                  <Settings />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Takip Sayfası - Super Admin, Admin ve Koç için */}
            <Route path="/tracking" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/tracking')}>
                <Layout>
                  <Tracking />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/weekly-planner" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/weekly-planner')}>
                <Layout>
                  <WeeklyPlannerPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/academic-center/bbb-join" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/academic-center/bbb-join')}>
                <AcademicCenterBbbJoinPage />
              </ProtectedRoute>
            } />

            <Route path="/hata-karnesi" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/hata-karnesi')}>
                <Layout>
                  <EdesisHataKarnesiPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/deneme-takvimi" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/deneme-takvimi')}>
                <Layout>
                  <ExamCalendarPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/academic-center" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/academic-center')}>
                <Layout>
                  <AcademicCenter />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/my-profile" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/my-profile')}>
                <Layout>
                  <MyProfilePage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/mobile/dersler" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/mobile/dersler')}>
                <Layout>
                  <MobileLessonsHubPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/mobile/akademik" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/mobile/akademik')}>
                <Layout>
                  <MobileAcademicHubPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/mobile/yonetim" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/mobile/yonetim')}>
                <Layout>
                  <MobileAdminHubPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Super Admin Paneli */}
            <Route path="/super-admin" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/super-admin')}>
                <Layout>
                  <AdminPanel />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Kullanıcı Yönetimi */}
            <Route path="/user-management" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/user-management')}>
                <Layout>
                  <UserManagement />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/private-lesson-assignments" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/private-lesson-assignments')}>
                <Layout>
                  <PrivateLessonAssignments />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/notifications" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/notifications')}>
                <Layout>
                  <NotificationsPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/events" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/events')}>
                <Layout>
                  <EventsPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/toplanti-takip" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/toplanti-takip')}>
                <Layout>
                  <MeetingTrackerPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/crm/giris" element={<CrmLoginPage />} />
            <Route
              path="/crm"
              element={
                <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm')}>
                  <CrmLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<CrmHome />} />
              <Route path="bugun" element={<CrmTodayPage />} />
              <Route path="dashboard" element={<CrmOpsDashboardPage />} />
              <Route path="gorevler" element={<CrmTasksPage />} />
              <Route path="toplu-mesaj" element={<CrmBulkMessagePage />} />
              <Route path="gunluk-rapor" element={<CrmDailyReportPage />} />
              <Route path="inbox" element={<CrmInboxPage />} />
              <Route
                path="etkinlik-formlari"
                element={
                  <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm/etkinlik-formlari')}>
                    <CrmEventFormsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="web-siparisler"
                element={
                  <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm/web-siparisler')}>
                    <CrmWebsiteOrdersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="yorumlar"
                element={
                  <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm/yorumlar')}>
                    <CrmCommentsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="widgetler"
                element={
                  <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm/widgetler')}>
                    <CrmWidgetsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="agents"
                element={
                  <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm/agents')}>
                    <CrmAgentsPage />
                  </ProtectedRoute>
                }
              />
            </Route>
            <Route path="/kayit-takibi" element={<Navigate to="/crm" replace />} />
            <Route path="/super-admin/meetings/registration-tracking" element={<Navigate to="/crm" replace />} />

            <Route path="/toplantilarim" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/toplantilarim')}>
                <Layout>
                  <MeetingTrackerPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/kitap-siparisleri" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/kitap-siparisleri')}>
                <Navigate to="/kitap-pazaryeri#kurum-siparis" replace />
              </ProtectedRoute>
            } />

            <Route path="/ozel-ders-talepleri" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ozel-ders-talepleri')}>
                <Layout>
                  <OzelDersTalepleriPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/ogretmen-profil-onaylari" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ogretmen-profil-onaylari')}>
                <Layout>
                  <TeacherProfileApprovalsPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/profilimi-duzenle" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/profilimi-duzenle')}>
                <Layout>
                  <TeacherVitrineProfilePage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/musaitlik-takvimim" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/musaitlik-takvimim')}>
                <Layout>
                  <TeacherAvailabilityPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Abonelik/Ödeme Sayfası */}
            <Route path="/subscription" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/subscription')}>
                <Layout>
                  <Subscription />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/system-management" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/system-management')}>
                <Layout>
                  <SystemManagement />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/message-templates" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/message-templates')}>
                <Layout>
                  <MessageTemplates />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Öğrenci Dashboard — deneme / yazılı / kitap sekmeleri */}
            <Route path="/student-dashboard/gunluk" element={<Navigate to="/student-dashboard/denemeler" replace />} />
            <Route path="/student-dashboard/:tabKey" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/student-dashboard')}>
                <Layout>
                  <StudentDashboard />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/student-dashboard" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/student-dashboard')}>
                <Navigate to="/student-dashboard/denemeler" replace />
              </ProtectedRoute>
            } />

            {/* Öğrenci Raporları - Sadece Öğrenciler için */}
            <Route path="/student-reports" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/student-reports')}>
                <Layout>
                  <StudentReports />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/student-analytics" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/student-analytics')}>
                <Layout>
                  <Analytics />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Koç Dashboard - Sadece Koçlar için */}
            <Route path="/coach-dashboard" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/coach-dashboard')}>
                <Layout>
                  <CoachDashboard />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/coach-kilavuz" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/coach-kilavuz')}>
                <Layout>
                  <CoachGuidePage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Öğretmen aylık çalışma beyanları */}
            <Route path="/ogretmen-beyanlari" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ogretmen-beyanlari')}>
                <Layout>
                  <TeacherDeclarationsPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Reklam Videoları — görev, çekim/teslim takibi, kurgu incelemesi */}
            <Route path="/reklam-videolari" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/reklam-videolari')}>
                <Layout>
                  <AdVideosPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Trend Radar — hesap havuzu ve resmi metrik. Şema yokken sayı uydurmaz. */}
            <Route path="/trend-radar" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/trend-radar')}>
                <Layout>
                  <TrendRadarPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* WhatsApp / Meta şablon yöneticisi */}
            <Route path="/crm/sablonlar" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/crm/sablonlar')}>
                <Layout>
                  <WhatsAppTemplatesPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Veli Memnuniyet ve Takip */}
            <Route path="/veli-memnuniyet" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/veli-memnuniyet')}>
                <Layout>
                  <ParentSatisfactionPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Koç Deneme Raporları - Sadece Koçlar için */}
            <Route path="/coach-reports" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/coach-reports')}>
                <Layout>
                  <CoachReports />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/coach-whatsapp-settings" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/coach-whatsapp-settings')}>
                <Layout>
                  <CoachWhatsAppSettings />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/meetings" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/meetings')}>
                <Layout>
                  <Meetings />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/live-lessons" element={<Navigate to="/canli-ozel-ders/takvim" replace />} />

            <Route path="/canli-ozel-ders" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/canli-ozel-ders')}>
                <Layout>
                  <PrivateLiveLayout />
                </Layout>
              </ProtectedRoute>
            }>
              <Route index element={<PrivateLiveDashboardPage />} />
              <Route path="derslerim" element={
                <ProtectedRoute allowedRoles={rolesForProtectedRoute('/canli-ozel-ders/derslerim')}>
                  <PrivateLiveLessonsPage />
                </ProtectedRoute>
              } />
              <Route path="takvim" element={<PrivateLiveCalendarPage />} />
              <Route path="ogrenciler" element={
                <ProtectedRoute allowedRoles={rolesForProtectedRoute('/canli-ozel-ders/ogrenciler')}>
                  <PrivateLiveStudentsPage />
                </ProtectedRoute>
              } />
              <Route path="paketler" element={
                <ProtectedRoute allowedRoles={rolesForProtectedRoute('/canli-ozel-ders/paketler')}>
                  <PrivateLivePackagesPage />
                </ProtectedRoute>
              } />
              <Route path="odemeler" element={
                <ProtectedRoute allowedRoles={rolesForProtectedRoute('/canli-ozel-ders/odemeler')}>
                  <PrivateLivePaymentsPage />
                </ProtectedRoute>
              } />
              <Route path="gecmis" element={<PrivateLiveHistoryPage />} />
              <Route path="raporlar" element={
                <ProtectedRoute allowedRoles={rolesForProtectedRoute('/canli-ozel-ders/raporlar')}>
                  <PrivateLiveReportsPage />
                </ProtectedRoute>
              } />
            </Route>

            <Route path="/yazili-sonuc-raporu" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/yazili-sonuc-raporu')}>
                <Layout>
                  <YaziliSonucRaporuPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/yazili-hazirlik-takip" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/yazili-hazirlik-takip')}>
                <Layout>
                  <YaziliHazirlikTakipPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/yazili-hazirlik" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/yazili-hazirlik')}>
                <Layout>
                  <YaziliHazirlikPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/video-cozum-merkezi" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/video-cozum-merkezi')}>
                <Layout>
                  <VideoSolutionCenterPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/teacher-panel" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/teacher-panel')}>
                <Layout>
                  <TeacherPanel />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/teacher-solution-appointments" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/teacher-solution-appointments')}>
                <Layout>
                  <TeacherSolutionAppointmentsPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/class-live-lessons" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/class-live-lessons')}>
                <Layout>
                  <ClassLiveLessons />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/schedule-planner" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/schedule-planner')}>
                <Layout>
                  <SchedulePlannerPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/ders-saatleri-yeni-donem/yazili-hazirlik" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ders-saatleri-yeni-donem/yazili-hazirlik')}>
                <Layout>
                  <YaziliProgramPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/ders-saatleri-yeni-donem" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ders-saatleri-yeni-donem')}>
                <Layout>
                  <SchedulePlannerPage mode="new-term" />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/attendance-report" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/attendance-report')}>
                <Layout>
                  <AttendanceReportPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/class-lesson-topic-progress" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/class-lesson-topic-progress')}>
                <Layout>
                  <ClassLessonTopicProgressPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/coach-stats" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/coach-stats')}>
                <Layout>
                  <CoachStatsPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/katil/grup/:sessionId" element={
              <ProtectedRoute allowedRoles={['super_admin', 'admin', 'teacher', 'coach', 'student']}>
                <BbbPortalJoinPage kind="class" />
              </ProtectedRoute>
            } />

            <Route path="/katil/ozel/:lessonId" element={
              <ProtectedRoute allowedRoles={['super_admin', 'admin', 'teacher', 'coach', 'student']}>
                <BbbPortalJoinPage kind="private" />
              </ProtectedRoute>
            } />

            <Route path="/class-schedule" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/class-schedule')}>
                <Layout>
                  <ClassLiveLessons />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/student-meetings" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/student-meetings')}>
                <Layout>
                  <Meetings />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/kitapci/:token" element={<KitapciPortalPage />} />
            <Route path="/kitap/paket/:slug" element={<KitapPublicSharePage mode="package" />} />
            <Route path="/kitap/urun/:slug" element={<KitapPublicSharePage mode="book" />} />
            <Route path="/odeme/sonuc" element={<GarantiOdemeSonucPage />} />
            <Route path="/odeme/:token" element={<GarantiOdemePage />} />
            <Route path="/review/public" element={<PublicTeacherReviewPage />} />
            {/* Öğretmen formu: oturum istemez, bağlantıdaki anahtarla açılır */}
            <Route path="/ogretmen-calisma" element={<TeacherDeclarationFormPage />} />
            <Route path="/veli-imza/:token" element={<VeliImzaPage />} />
            <Route path="/sign-contract/:token" element={<VeliImzaPage />} />
            <Route path="/veli-kayit-metin/:slug" element={<VeliKayitLegalDocPage />} />
            <Route path="/verify-document" element={<VerifyDocumentPage />} />

            <Route path="/veli-onay" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/veli-onay')}>
                <Layout>
                  <ParentSignFlowPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/tahsilat-muhasebe" element={<Navigate to="/muhasebe?tab=tahsilat" replace />} />

            <Route path="/muhasebe" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/muhasebe')}>
                <Layout>
                  <TahsilatMuhasebePage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/misafir-ogrenciler" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/misafir-ogrenciler')}>
                <Layout>
                  <GuestStudentsPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/soru-sor" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/soru-sor')}>
                <Layout>
                  <StudentSoruSorPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/yardim" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/yardim')}>
                <Layout>
                  <StudentHelpPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/soru-deposu" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/soru-deposu')}>
                <Layout>
                  <SoruDeposuPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/soru-havuzu" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/soru-havuzu')}>
                <Layout>
                  <TeacherSoruHavuzuPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/soru-analitik" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/soru-analitik')}>
                <Layout>
                  <CoachSoruAnalitikPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/edu-panel" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/edu-panel')}>
                <Layout>
                  <TeacherEduPanelPage />
                </Layout>
              </ProtectedRoute>
            } />

            <Route path="/edu-derslerim" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/edu-derslerim')}>
                <Layout>
                  <StudentEduPanelPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* AI Ders Ajanları */}
            <Route path="/ai-agents-admin" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ai-agents-admin')}>
                <Layout>
                  <AdminAgentsPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/ai-agents" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ai-agents')}>
                <Layout>
                  <StudentAgentListPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/ai-agents/:id" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/ai-agents/:id')}>
                <Layout>
                  <StudentAgentChatPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* AI Denemeler — öğrenci */}
            <Route path="/exams" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/exams')}>
                <Layout>
                  <MyExamsPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/exams/take/:id" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/exams/take/:id')}>
                <Layout>
                  <TakeExamPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/exams/result/:id" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/exams/result/:id')}>
                <Layout>
                  <ExamResultPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Veli paneli + yönetim */}
            <Route path="/veli-paneli" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/veli-paneli')}>
                <Layout>
                  <ParentPanelPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/veli-hesaplari" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/veli-hesaplari')}>
                <Layout>
                  <ParentAccountsPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/veli-talepleri" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/veli-talepleri')}>
                <Layout>
                  <ParentRequestsAdminPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Öğrenci/Veli Kitap Mağazası */}
            <Route path="/kitap-magazasi" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/kitap-magazasi')}>
                <Layout>
                  <KitapMagazasiPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/kitap-magazasi/:slug" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/kitap-magazasi/:slug')}>
                <Layout>
                  <KitapDetayPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/sepet" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/sepet')}>
                <Layout>
                  <SepetPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/kitap-odeme" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/kitap-odeme')}>
                <KitapOdemePage />
              </ProtectedRoute>
            } />

            {/* Kitap Pazaryeri — Süper Admin yönetim paneli */}
            <Route path="/kitap-pazaryeri" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/kitap-pazaryeri')}>
                <Layout>
                  <KitapPazaryeriPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Satıcı Paneli — vendor_admin */}
            <Route path="/vendor-panel" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/vendor-panel')}>
                <Layout>
                  <VendorPanelPage />
                </Layout>
              </ProtectedRoute>
            } />
            <Route path="/vendor-panel/:tab" element={
              <ProtectedRoute allowedRoles={rolesForProtectedRoute('/vendor-panel')}>
                <Layout>
                  <VendorPanelPage />
                </Layout>
              </ProtectedRoute>
            } />

            {/* Bulunamadı sayfası */}
            <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <GirisPencereleri />
            <Toaster position="top-center" richColors closeButton duration={3500} />
          </Router>
        </AppProvider>
      </OrganizationProvider>
      </NotificationAuthBridge>
    </AuthProvider>
    </>
  );
}

export default App;
