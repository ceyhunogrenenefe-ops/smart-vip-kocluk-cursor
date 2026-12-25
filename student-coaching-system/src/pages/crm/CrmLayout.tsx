import { useEffect } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BarChart3, Bell, Building2, CalendarCheck, ClipboardList, FileBarChart, Inbox, LayoutGrid, LogOut, MessageCircle, Puzzle, Send, ShoppingBag, Users } from 'lucide-react';
import CrmAlarmHost from './CrmAlarmHost';
import CrmLiveOpsHost from './CrmLiveOpsHost';
import CrmNotificationBell from './CrmNotificationBell';
import { ensureCrmManifest } from '../../lib/crmPush';
import { setCrmInstitutionScope } from '../../lib/crmInboxApi';
import { PLATFORM_PRIMARY_INSTITUTION_ID, readActiveInstitutionIdForRole } from '../../lib/activeInstitutionScope';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { userRoleTags } from '../../config/rolePermissions';
import CrmModuleGate from '../../features/crmModule/CrmModuleGate';

/** İzole CRM kabuğu — yalnız temsilci (crm_agent) ana sidebar / faturalama görmez */
export default function CrmLayout() {
  // FAZ 4: CRM'i telefonda "Ana ekrana ekle" ile uygulama gibi açabilmek için manifest
  useEffect(() => {
    ensureCrmManifest();
  }, []);
  const { effectiveUser, logout } = useAuth();
  const { institution, institutions, setActiveInstitution } = useApp();
  const navigate = useNavigate();
  const tags = userRoleTags(effectiveUser);
  const isSuperAdmin = tags.includes('super_admin');
  // CRM istekleri açık olan kurumla sınırlansın. Alt ekranların ilk isteği de doğru
  // kuruma gitsin diye effect yerine render sırasında yazılır.
  const crmScopeId =
    institution?.id ||
    (isSuperAdmin ? readActiveInstitutionIdForRole('super_admin') || PLATFORM_PRIMARY_INSTITUTION_ID : null);
  setCrmInstitutionScope(crmScopeId);
  const isAdmin = tags.includes('super_admin') || tags.includes('admin');
  const canSeePipeline = isAdmin || tags.includes('crm_agent');
  const agentOnly =
    tags.includes('crm_agent') &&
    !tags.some((t) =>
      ['super_admin', 'admin', 'coach', 'teacher', 'student', 'vendor_admin'].includes(t)
    );

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-sky-50 to-emerald-50 text-slate-900">
      <header className="border-b border-slate-200/80 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 py-3">
          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-700">
                {institution?.name || 'CRM'}
              </p>
              <h1 className="font-serif text-xl font-semibold tracking-tight text-slate-900">CRM</h1>
            </div>
            <nav className="flex flex-wrap items-center gap-1">
              <NavLink
                to="/crm/bugun"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <CalendarCheck className="h-4 w-4" />
                {isAdmin ? 'Bugün / SLA' : 'Bugünkü işlerim'}
              </NavLink>
              <NavLink
                to="/crm/dashboard"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <BarChart3 className="h-4 w-4" />
                Dashboard
              </NavLink>
              <NavLink
                to="/crm/gorevler"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <Bell className="h-4 w-4" />
                Görevler
              </NavLink>
              <NavLink
                to="/crm/toplu-mesaj"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <Send className="h-4 w-4" />
                Toplu mesaj
              </NavLink>
              <NavLink
                to="/crm/gunluk-rapor"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <FileBarChart className="h-4 w-4" />
                Günlük rapor
              </NavLink>
              <NavLink
                to="/crm/inbox"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <Inbox className="h-4 w-4" />
                Gelen Kutusu
              </NavLink>
              {canSeePipeline && (
              <NavLink
                to="/crm/web-siparisler"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <ShoppingBag className="h-4 w-4" />
                Web Sitesinden Gelen Siparişler
              </NavLink>
              )}
              {canSeePipeline && (
              <NavLink
                to="/crm/etkinlik-formlari"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <ClipboardList className="h-4 w-4" />
                Etkinlik formları
              </NavLink>
              )}
              {isAdmin && (
                <NavLink
                  to="/crm/yorumlar"
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`
                  }
                >
                  <MessageCircle className="h-4 w-4" />
                  Yorumlar
                </NavLink>
              )}
              {isAdmin && (
                <NavLink
                  to="/crm/widgetler"
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`
                  }
                >
                  <Puzzle className="h-4 w-4" />
                  Widgetler
                </NavLink>
              )}
              {canSeePipeline && (
                <NavLink
                  to="/crm"
                  end
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`
                  }
                >
                  <LayoutGrid className="h-4 w-4" />
                  Pipeline
                </NavLink>
              )}
              {(isAdmin || canSeePipeline) && (
                <>
                  <NavLink
                    to="/crm/agents"
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                        isActive ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                      }`
                    }
                  >
                    <Users className="h-4 w-4" />
                    Temsilciler
                  </NavLink>
                </>
              )}
            </nav>
          </div>
          <div className="flex items-center gap-2 text-sm sm:gap-3">
            {isSuperAdmin && institutions.length > 1 && (
              <label
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-emerald-900"
                title="CRM'de yalnız seçtiğiniz kurumun kayıtları görünür. Bu seçimi yalnız siz görürsünüz."
              >
                <Building2 className="h-4 w-4 shrink-0" />
                <span className="sr-only">Kurum süzgeci</span>
                <select
                  value={crmScopeId || ''}
                  onChange={(e) => {
                    // Önceki kurumun açık sohbet / kart bağlantısı yeni kuruma taşınmasın
                    navigate(window.location.pathname, { replace: true });
                    setActiveInstitution(e.target.value);
                  }}
                  className="max-w-[190px] truncate bg-transparent text-sm font-semibold outline-none"
                >
                  {institutions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <CrmNotificationBell />
            <span className="hidden max-w-[160px] truncate text-slate-600 sm:inline">
              {effectiveUser?.name || effectiveUser?.email}
              {agentOnly ? ' · Temsilci' : ''}
            </span>
            {!agentOnly && (
              <button
                type="button"
                onClick={() => navigate('/')}
                className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100"
              >
                Ana panel
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                logout();
                navigate('/crm/giris', { replace: true });
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-white hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Çıkış
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-2 py-2 sm:px-4 sm:py-4">
        <CrmModuleGate
          institutionId={institution?.id}
          institutionName={institution?.name}
          isSuperAdmin={tags.includes('super_admin')}
        >
          {/* Kurum değişince ekran sıfırdan yüklensin, önceki kurumun listesi kalmasın */}
          <Outlet key={crmScopeId || 'none'} />
        </CrmModuleGate>
      </main>
      <CrmAlarmHost />
      <CrmLiveOpsHost key={`ops-${crmScopeId || 'none'}`} />
    </div>
  );
}
