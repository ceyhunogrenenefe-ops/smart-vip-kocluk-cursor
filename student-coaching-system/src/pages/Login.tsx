// Türkçe: Giriş Sayfası - Güvenlik Sistemi ile
import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { PRIVACY_POLICY_PATH } from '../lib/playStoreLinks';
import { useAuth } from '../context/AuthContext';
import BrandLogo from '../components/brand/BrandLogo';
import { GraduationCap, Lock, Mail, Eye, EyeOff, AlertCircle, CheckCircle, Shield, AlertTriangle } from 'lucide-react';
import { isGuestPublicPath } from '../lib/session';

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, user } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const demoEmails = new Set([
    'admin@smartkocluk.com',
    'admin@smartvip.com',
    'ogretmen@smartvip.com',
    'ogrenci@smartvip.com'
  ]);
  const isDemoEmail = demoEmails.has(String(email || '').toLowerCase().trim());

  const fromPath =
    typeof (location.state as { from?: { pathname?: string } } | null)?.from?.pathname === 'string'
      ? String((location.state as { from?: { pathname?: string } }).from?.pathname || '')
      : '';
  const fromSearch =
    typeof (location.state as { from?: { search?: string } } | null)?.from?.search === 'string'
      ? String((location.state as { from?: { search?: string } }).from?.search || '')
      : '';
  const returnTo = fromPath ? `${fromPath}${fromSearch}` : '';
  const lookingForVeliImza =
    isGuestPublicPath(fromPath) ||
    fromPath === '/veli-onay' ||
    /veli-imza|sign-contract|veli.?onay|e-?imza/i.test(String(location.search || ''));

  // Zaten oturum varsa veya giriş başarılı olduktan sonra tek seferlik yönlendirme (çift navigate / throttling önlenir)
  useEffect(() => {
    if (user) {
      if (returnTo) {
        // Paylaşılan /crm (ve diğer korumalı) linklere dönüş
        navigate(returnTo, { replace: true });
      } else {
        navigate('/', { replace: true });
      }
    }
  }, [user, navigate, returnTo, fromPath]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const result = await login(email, password);

      if (result.success) {
        setSuccess(result.message);
        // Yönlendirme: user set edilince yukarıdaki useEffect navigate yapar — burada tekrarlamayın.
      } else {
        setError(result.message);
      }
    } catch (err) {
      setError('Giriş sırasında beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center p-4">
      {/* Background Pattern */}
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -right-40 w-80 h-80 bg-red-500/10 rounded-full blur-3xl"></div>
        <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-blue-500/10 rounded-full blur-3xl"></div>
      </div>

      {/* Login Card */}
      <div className="relative w-full max-w-md">
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-slate-800 to-slate-700 p-8 text-center">
            <BrandLogo variant="full" className="mx-auto mb-4 w-full max-w-[300px] shadow-lg ring-1 ring-white/20" />
            <p className="text-slate-300 mt-1 text-sm">Öğrenci Takip Sistemi</p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="p-8 space-y-5">
            {lookingForVeliImza ? (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-amber-900 text-sm">
                <p className="font-semibold">Veli misiniz?</p>
                <p className="mt-1">
                  Kayıt / e-imza için kullanıcı adı veya şifre gerekmez. Size gelen{' '}
                  <code className="rounded bg-amber-100 px-1 text-xs">…/veli-imza/…</code> linkini
                  tarayıcıda açın. Bu sayfa yalnızca kurum paneli girişidir.
                </p>
              </div>
            ) : null}

            {/* Error Message */}
            {error && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3 text-red-700">
                <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">Giriş Başarısız</p>
                  <p className="text-sm mt-1">{error}</p>
                </div>
              </div>
            )}

            {/* Success Message */}
            {success && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-center gap-2 text-green-700">
                <CheckCircle className="w-5 h-5 flex-shrink-0" />
                <span className="text-sm">{success}</span>
              </div>
            )}

            {/* Security Notice */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start gap-2 text-blue-700">
              <Shield className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-medium">Güvenlik Bilgilendirmesi</p>
                <p className="mt-1">5 başarısız giriş denemesinden sonra hesabınız 15 dakika kilitlenir.</p>
              </div>
            </div>

            {/* Email */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                <Mail className="w-4 h-4 inline mr-1" />
                E-posta veya veli telefonu
              </label>
              <input
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@email.com veya 05xx xxx xx xx"
                required
                className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent transition-all"
              />
              <p className="mt-1.5 text-xs text-gray-500">
                Veliler: kullanıcı adınız telefon numaranızdır (yurt dışı numaralar ülke koduyla, ör. +49 …). Şifrenizi
                unuttuysanız kurumumuzdan WhatsApp ile yeniden göndermesini isteyin.
              </p>
            </div>

            {/* Password */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-gray-700">
                  <Lock className="w-4 h-4 inline mr-1" />
                  Şifre
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-red-600 hover:text-red-700 hover:underline"
                >
                  Şifremi unuttum
                </Link>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Şifrenizi girin"
                  required
                  className="w-full px-4 py-3 pr-12 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showPassword ? (
                    <EyeOff className="w-5 h-5" />
                  ) : (
                    <Eye className="w-5 h-5" />
                  )}
                </button>
              </div>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-red-500 text-white rounded-xl font-semibold hover:bg-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                  Giriş yapılıyor...
                </>
              ) : (
                <>
                  <GraduationCap className="w-5 h-5" />
                  Giriş Yap
                </>
              )}
            </button>

            {/* Info */}
            <div className="text-center text-sm text-gray-600 pt-2 space-y-2">
              <p>Hesabınız yok mu? Kayıt talebi oluşturabilirsiniz.</p>
              {isDemoEmail ? (
                <p className="text-xs text-amber-700">
                  Demo hesaplar için kayıt gerekmez, doğrudan giriş yapabilirsiniz.
                </p>
              ) : null}
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                <Link to="/register" className="text-amber-700 text-xs inline-flex items-center gap-2 hover:text-amber-800">
                  <AlertTriangle className="w-4 h-4" />
                  Kayıt Ol (Yönetici Onayı Gereklidir)
                </Link>
              </div>
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="mt-6 text-center">
          <Link
            to="/marketing"
            className="inline-flex items-center gap-2 text-red-500 hover:text-red-600 font-medium text-sm transition-colors"
          >
            Kurumsal Sayfayı Görüntüle
          </Link>
        </div>
        <p className="text-center text-slate-400 text-sm mt-4">
          © 2024 Online VIP Ders ve Koçluk ·{' '}
          <Link to={PRIVACY_POLICY_PATH} className="underline hover:text-slate-300">
            Gizlilik
          </Link>
        </p>
      </div>
    </div>
  );
}
