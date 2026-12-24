const TOKEN_KEY = 'coaching_auth_token';

/** Giriş gerektirmeyen sayfalar — burada 401 ile /login’e atılmamalı (veli e-imza vb.). */
export function isGuestPublicPath(pathname?: string): boolean {
  const path =
    pathname ??
    (typeof window !== 'undefined' && window.location?.pathname ? window.location.pathname : '');
  if (!path) return false;
  return (
    path.startsWith('/review/public') ||
    path === '/review/public' ||
    path.startsWith('/veli-imza/') ||
    path.startsWith('/sign-contract/') ||
    path.startsWith('/kitapci/') ||
    path.startsWith('/kitap/paket/') ||
    path.startsWith('/kitap/urun/') ||
    path.startsWith('/verify-document') ||
    path.startsWith('/veli-kayit-metin/') ||
    path.startsWith('/d/') ||
    path.startsWith('/f/') ||
    path.startsWith('/anket/') ||
    path.startsWith('/misafir-katil') ||
    path === '/marketing' ||
    path === '/hakkimizda' ||
    path === '/fiyat' ||
    path === '/gizlilik' ||
    path === '/kullanim-kosullari'
  );
}

/**
 * VITE_API_BASE_URL tanımlıysa tüm /api istekleri bu adrese gider (kendi barındırdığınız API).
 * Boş bırakın: istekler aynı origin (ör. Vercel) üzerinden gider.
 */
export function resolveApiUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const base = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/$/, '') || '';
  if (!base) return trimmed;
  const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${base}${path}`;
}
/** Doğrulama yapmaz; sessiz yüklemede kullanıcıyı JWT ile tamamlamak için yük (client-only). */
export function peekJwtClaims(token: string | null): {
  sub?: string;
  role?: string;
  roles?: string[];
  institution_id?: string | null;
  coach_id?: string | null;
  student_id?: string | null;
} | null {
  if (!token || !token.includes('.')) return null;
  try {
    let b64 = token.split('.')[1];
    const padLen = (4 - (b64.length % 4)) % 4;
    if (padLen) b64 += '='.repeat(padLen);
    const json = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as ReturnType<typeof peekJwtClaims>;
  } catch {
    return null;
  }
}

export const getAuthToken = (): string | null => localStorage.getItem(TOKEN_KEY);

export const setAuthToken = (token: string) => {
  localStorage.setItem(TOKEN_KEY, token);
};

export const clearAuthToken = () => {
  localStorage.removeItem(TOKEN_KEY);
};

/**
 * WhatsApp gateway URL'lerindeki oturum id = JWT `sub` (users.id) olmalıdır.
 * effectiveUser (taklit) veya eski localStorage ile uyuşmazlık 403 coach_scope_mismatch üretir.
 */
export function getGatewaySessionUserId(fallbackUserId?: string): string {
  const sub = peekJwtClaims(getAuthToken())?.sub;
  if (sub && sub !== 'anonymous') return String(sub).trim();
  return String(fallbackUserId || '').trim();
}

/** «Başka kullanıcı adına görünüm» açıksa o kullanıcının adı (AuthContext'in sakladığı kayıt). */
export function getImpersonatedUserName(): string {
  try {
    const raw = localStorage.getItem('coaching_impersonation');
    return raw ? String((JSON.parse(raw) as { name?: string })?.name || '').trim() : '';
  } catch {
    return '';
  }
}

/** auth-login 404: yanlış domain, eski Vercel preview veya API'siz statik host. */
export function authLoginUnavailableMessage(status: number): string | null {
  if (status !== 404) return null;
  return (
    'Giriş sunucusu bu adreste bulunamadı (404). ' +
    'Lütfen https://www.dersonlinevipkocluk.com adresini kullanın. ' +
    'Yerel geliştirmede `npm run dev` ile çalıştırın (Vite /api proxy).'
  );
}

/** JWT göndermez: /api/auth-login gibi oturumsuz istekleri eski Bearer ile bozmamak için. */
export async function fetchPublicPost(pathOrUrl: string, body: Record<string, unknown>): Promise<Response> {
  try {
    return await fetch(resolveApiUrl(pathOrUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error(
      'Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edin; mobil uygulamayı güncelleyin veya tarayıcıdan www.dersonlinevipkocluk.com adresine girin.'
    );
  }
}

/** Aynı anda çoklu 401 → çoklu window.location Chrome’da "Throttling navigation" üretir; tek yönlendirme. */
let authRedirectToLoginInProgress = false;

/**
 * Sayfa kapsamı (ör. Kullanıcı Yönetimi). Sunucu `user_manager` yetkisini yalnız bu başlıkla uygular.
 */
let apiRequestScope: string | null = null;
export const setApiRequestScope = (scope: string | null) => {
  apiRequestScope = scope;
};

export const apiFetch = async (url: string, options: RequestInit = {}) => {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});
  if (apiRequestScope && !headers.has('X-Scs-Scope')) headers.set('X-Scs-Scope', apiRequestScope);
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(resolveApiUrl(url), { ...options, headers, redirect: 'follow' });

  // Token süresi dolduysa kullanıcıyı otomatik login'e yönlendir.
  // Böylece UI'da "giriş var" görünüp tüm API çağrılarının 401 ile düşmesi engellenir.
  if (res.status === 401) {
    try {
      const payload = await res.clone().json();
      const err = payload?.error;
      const isTokenIssue =
        err === 'Token expired' ||
        err === 'Invalid token' ||
        err === 'Invalid signature' ||
        err === 'Missing token';

      if (isTokenIssue && !authRedirectToLoginInProgress) {
        clearAuthToken();
        localStorage.removeItem('coaching_user');
        localStorage.removeItem('coaching_acting_as');
        // Veli e-imza / misafir sayfalarında eski JWT 401’i login’e zorlamasın.
        if (isGuestPublicPath()) {
          return res;
        }
        authRedirectToLoginInProgress = true;
        // Oturum CRM'de düştüyse CRM girişine, girişten sonra aynı sayfaya dön
        const here = `${window.location.pathname}${window.location.search}`;
        if (window.location.pathname.startsWith('/crm') && !window.location.pathname.startsWith('/crm/giris')) {
          window.location.replace(`/crm/giris?next=${encodeURIComponent(here)}`);
        } else {
          window.location.replace('/login');
        }
      }
    } catch {
      // Body parse edilemezse hiç bozmayalım.
    }
  }

  return res;
};

