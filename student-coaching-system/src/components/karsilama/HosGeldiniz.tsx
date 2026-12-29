import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MessageCircle, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { JUNIOR_VIP_AC } from '../../juniorVip/juniorVipApi';

export type HosGeldinizVerisi = {
  panel: 'student' | 'parent' | 'teacher';
  secenekler: { id: string; ad: string; path?: string; metin?: string }[];
};

/** Yeni kayıt karşılaması. Öğrencide düğme sayfayı açar, veli ve öğretmende tarifi gösterir. */
export default function HosGeldiniz({ veri, onKapat }: { veri: HosGeldinizVerisi; onKapat: () => void }) {
  const navigate = useNavigate();
  const [seciliId, setSeciliId] = useState('');
  const kutu = useRef<HTMLDivElement>(null);
  const veli = veri.panel === 'parent';
  const ogretmen = veri.panel === 'teacher';
  const secili = veri.secenekler.find((s) => s.id === seciliId);

  useEffect(() => {
    kutu.current?.focus();
    const tus = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onKapat();
    };
    window.addEventListener('keydown', tus);
    return () => window.removeEventListener('keydown', tus);
  }, [onKapat]);

  const git = (path: string) => {
    onKapat();
    navigate(path);
  };

  const sec = (s: HosGeldinizVerisi['secenekler'][number]) => {
    if (s.metin || !s.path) {
      setSeciliId(s.id);
      return;
    }
    git(s.path);
  };

  return (
    <div className="fixed inset-0 z-[280] flex items-center justify-center bg-slate-950/55 p-4">
      <div
        ref={kutu}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hos-geldiniz-baslik"
        className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl outline-none"
      >
        <div className="flex items-start justify-between gap-3 bg-[#173b70] px-5 py-4 text-white">
          <h2 id="hos-geldiniz-baslik" className="text-lg font-bold leading-snug">
            {ogretmen ? 'Hoş geldiniz hocam!' : 'Online VIP Ders ailesine hoş geldiniz!'}
          </h2>
          <button type="button" onClick={onKapat} aria-label="Kapat" className="rounded-lg p-1.5 hover:bg-white/15">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto px-5 py-5">
          {veli ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900">
              Derslere öğrencinin hesabıyla girilir. Veli hesabınızdan programı, devamsızlığı ve sonuçları takip edersiniz.
            </p>
          ) : null}

          {secili ? (
            <>
              <button
                type="button"
                onClick={() => setSeciliId('')}
                className="flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#173b70]"
              >
                <ArrowLeft className="h-4 w-4" /> Diğer seçenekler
              </button>
              <h3 className="text-base font-bold text-slate-900">{secili.ad}</h3>
              <p className="whitespace-pre-line text-[15px] leading-relaxed text-slate-700">{secili.metin}</p>
              {secili.path ? (
                <button
                  type="button"
                  onClick={() => git(secili.path || '')}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#173b70] px-4 text-sm font-semibold text-[#173b70] hover:bg-slate-50"
                >
                  Sayfayı aç <ArrowRight className="h-4 w-4" />
                </button>
              ) : null}
            </>
          ) : (
            <>
              <p className="text-[15px] font-semibold text-slate-800">
                {veli
                  ? 'Hangisine nasıl katılacağınızı anlatalım?'
                  : ogretmen
                    ? 'Aramıza katıldığınız için mutluyuz. Hangisini anlatalım?'
                    : 'Nereden başlamak istersin?'}
              </p>
              <div className="space-y-2">
                {veri.secenekler.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => sec(s)}
                    className="flex min-h-[48px] w-full items-center justify-between rounded-xl border border-slate-200 px-4 text-left text-[15px] font-semibold text-slate-800 hover:border-[#173b70] hover:bg-slate-50"
                  >
                    {s.ad}
                    <ArrowRight className="h-4 w-4 text-slate-400" />
                  </button>
                ))}
              </div>
            </>
          )}

          <p className="text-sm leading-relaxed text-slate-600">
            {ogretmen
              ? "İlk gün için: profilinizi tamamlayın, müsait saatlerinizi işaretleyin. Takıldığınız her şeyi sağ alttaki Junior VIP'e sorabilirsiniz."
              : veli
              ? "Panelinizdeki sekmelerden de ilerleyebilir ya da sağ alttaki Junior VIP'e sorabilirsiniz."
              : "Menüden de ilerleyebilir ya da sağ alttaki Junior VIP'e sorabilirsin."}
          </p>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-4">
          <button
            type="button"
            onClick={onKapat}
            className="min-h-[44px] rounded-xl px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            Kapat
          </button>
          <button
            type="button"
            onClick={() => {
              onKapat();
              window.dispatchEvent(new Event(JUNIOR_VIP_AC));
            }}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#173b70] px-4 text-sm font-semibold text-white hover:bg-[#122f5a]"
          >
            <MessageCircle className="h-4 w-4" /> Junior VIP&apos;e sor
          </button>
        </div>
      </div>
    </div>
  );
}
