// Türkçe: Korumalı Route Bileşeni
import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { userHasAnyRole } from '../../config/rolePermissions';
import { CRM_ONLY_HOME_PATH, isPathAllowedForProductScope } from '../../config/productScope';
import { useProductScope } from '../../features/crmModule/useProductScope';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: (
    | 'super_admin'
    | 'admin'
    | 'coach'
    | 'teacher'
    | 'student'
    | 'crm_agent'
    | 'vendor_admin'
    | 'user_manager'
    | 'parent'
  )[];
}

function isCrmAgentOnly(user: { role?: string; roles?: string[] } | null | undefined): boolean {
  if (!user) return false;
  const tags = new Set<string>([
    String(user.role || '').toLowerCase(),
    ...((user.roles || []).map((r) => String(r || '').toLowerCase()))
  ]);
  if (!tags.has('crm_agent')) return false;
  const elevated = ['super_admin', 'admin', 'coach', 'teacher', 'student', 'vendor_admin'];
  return !elevated.some((r) => tags.has(r));
}

export default function ProtectedRoute({ children, allowedRoles }: ProtectedRouteProps) {
  const { effectiveUser, isAuthenticated, isLoading } = useAuth();
  const location = useLocation();
  const productScope = useProductScope();

  /** Oturum localStorage'dan okunmadan yanlışlıkla login’e düşmesin / yeni sekmede prefetch URL doğru yüklensin */
  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] w-full flex-col items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-9 w-9 animate-spin text-slate-400" aria-hidden />
        <span className="sr-only">Yükleniyor</span>
      </div>
    );
  }

  // Giriş yapılmamışsa login sayfasına yönlendir
  if (!isAuthenticated || !effectiveUser) {
    // CRM linkleri kendi giriş sayfasına gider; girişten sonra aynı CRM sayfasına döner
    if ((location.pathname || '').startsWith('/crm')) {
      const next = `${location.pathname}${location.search || ''}`;
      return <Navigate to={`/crm/giris?next=${encodeURIComponent(next)}`} replace />;
    }
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // CRM agent: yalnızca /crm/* — diğer tüm panelleri kilitle
  if (isCrmAgentOnly(effectiveUser)) {
    const path = location.pathname || '';
    // Kurgu ekibine eklenen temsilci, bildirimden Reklam Videoları'nı açabilsin (yetki sunucuda)
    // Kullanıcı Yönetimi: temsilci buradan kullanıcı ekleyebilir (kurum kapsamı sunucuda)
    if (!path.startsWith('/crm') && !path.startsWith('/reklam-videolari') && !path.startsWith('/user-management')) {
      return <Navigate to="/crm/inbox" replace />;
    }
  }

  // "Sadece CRM" paketi: ders / koçluk sayfaları kapalı, CRM paneline yönlendir (süper admin hariç)
  if (!isPathAllowedForProductScope(location.pathname || '', productScope)) {
    return <Navigate to={CRM_ONLY_HOME_PATH} replace />;
  }

  // Rol kontrolü
  if (allowedRoles && !userHasAnyRole(effectiveUser, allowedRoles)) {
    if (isCrmAgentOnly(effectiveUser)) {
      return <Navigate to="/crm/inbox" replace />;
    }
    // CRM yetkisi olmayan hesap: koçluk paneline sessizce düşmek yerine CRM girişinde uyarı
    if ((location.pathname || '').startsWith('/crm')) {
      return <Navigate to="/crm/giris" replace />;
    }
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
