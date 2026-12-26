const DEFAULT_TITLE = 'Deneme sınavı sınıfına yönlendiriliyorsunuz';
const DEFAULT_SUBTITLE = 'Lütfen bekleyiniz…';

type WaitingCopy = {
  title?: string;
  subtitle?: string;
  error?: string;
};

/** Öğretmen bekleme ekranı: derse katılacak deneme dersi öğrencileri */
export type TrialAlertCopy = {
  names: string[];
  url: string;
  seconds: number;
  /** «Nerede Kaldım?» hatırlatması gibi ek not */
  note?: string;
  /** Ardından aynı sınıfla ders varsa saati: «oturumu kapatmayın» kutusu gösterilir */
  nextLessonTime?: string;
};

/** Arka arkaya ders uyarısının metni (masaüstü penceresi ve mobil sayfa ortak kullanır) */
export const RECORD_NOTICE_TEXT = {
  lead: 'Oturumu kapatmayın, sistemden çıkmayın.',
  body: (time: string) =>
    `Bu dersten sonra aynı sınıfla bir dersiniz daha var (${time.replace(':', '.')}). İkinci derse buradan devam edin; böylece iki ders tek kayıt olur.`
};

function esc(v: string): string {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Deneme dersi uyarısı — büyük punto, dikkat çeken renkler.
 * Öğretmen «Derse gir»e basar ya da geri sayım bitince derse geçilir.
 */
export function trialAlertHtml({ names, url, seconds, note, nextLessonTime }: TrialAlertCopy): string {
  const safeUrl = JSON.stringify(String(url || ''));
  const items = names.map((n) => `<li>${esc(n)}</li>`).join('');
  const trialHeading = `⚠️ DENEME DERSİ ÖĞRENCİSİ VAR<small>${names.length} öğrenci bu derse deneme amaçlı katılıyor</small>`;
  const recordBox = nextLessonTime
    ? `<div class="rec"><b>🔴 ${esc(RECORD_NOTICE_TEXT.lead)}</b><span>${esc(RECORD_NOTICE_TEXT.body(nextLessonTime))}</span></div>`
    : '';
  const trialBox = names.length
    ? `<p class="lead">Derse katılacak deneme öğrencileri:</p>
      <ul>${items}</ul>
      <p class="info">Lütfen bu öğrencileri derste <b>karşılayın ve ilgilenin</b>. Yoklamada <b>«Deneme dersi»</b> olarak görünürler; katılım durumu <b>koça ve yöneticilere</b> rapor edilir.</p>`
    : '';
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${nextLessonTime ? 'Derse başlamadan' : 'Deneme dersi öğrencisi var'}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; min-height: 100dvh;
      display: flex; align-items: center; justify-content: center;
      padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      background: linear-gradient(160deg, #fff7ed 0%, #fef3c7 50%, #fee2e2 100%);
      color: #0f172a;
    }
    .card {
      width: min(600px, 100%); background: #fff; border-radius: 22px;
      border: 4px solid #f59e0b; box-shadow: 0 18px 50px rgba(180, 83, 9, 0.25);
      overflow: hidden; text-align: center;
    }
    .head {
      background: linear-gradient(90deg, #ea580c, #dc2626); color: #fff;
      padding: 22px 20px; font-size: clamp(1.5rem, 6vw, 2.1rem); font-weight: 900;
      letter-spacing: .02em; line-height: 1.2;
    }
    .head small { display: block; margin-top: 6px; font-size: clamp(.95rem, 3.8vw, 1.1rem); font-weight: 600; opacity: .95; }
    .body { padding: 22px 22px 26px; }
    .lead { margin: 0 0 14px; font-size: clamp(1.05rem, 4.2vw, 1.25rem); font-weight: 700; color: #9a3412; }
    ul { list-style: none; margin: 0 0 18px; padding: 0; display: grid; gap: 10px; }
    li {
      background: #fef3c7; border: 2px solid #fbbf24; border-radius: 14px;
      padding: 12px 14px; font-size: clamp(1.25rem, 5.5vw, 1.6rem); font-weight: 800; color: #7c2d12;
    }
    li::before { content: "🧪 "; }
    .info { margin: 0 0 18px; font-size: clamp(.98rem, 3.8vw, 1.08rem); line-height: 1.55; color: #334155; }
    .info b { color: #b91c1c; }
    .rec {
      margin: 0 0 18px; padding: 16px; border-radius: 14px; background: #eef2ff;
      border: 2px solid #818cf8; text-align: left; color: #1e1b4b;
    }
    .rec b { display: block; margin-bottom: 6px; font-size: clamp(1.15rem, 5vw, 1.4rem); line-height: 1.3; }
    .rec span { font-size: clamp(1rem, 4vw, 1.12rem); line-height: 1.5; }
    .note {
      margin: 0 0 18px; padding: 10px 12px; border-radius: 12px; background: #f1f5f9;
      font-size: .95rem; line-height: 1.5; color: #475569; text-align: left;
    }
    .go {
      display: inline-block; min-width: 240px; padding: 16px 26px; border-radius: 14px;
      background: #059669; color: #fff; font-size: clamp(1.15rem, 4.8vw, 1.35rem); font-weight: 800;
      text-decoration: none; box-shadow: 0 8px 20px rgba(5, 150, 105, .35);
    }
    .go:hover { background: #047857; }
    .count { margin-top: 12px; font-size: 1rem; color: #64748b; }
  </style>
</head>
<body>
  <div class="card" role="alertdialog" aria-labelledby="t">
    <div class="head" id="t">${nextLessonTime ? 'DERSE BAŞLAMADAN' : trialHeading}</div>
    <div class="body">
      ${recordBox}
      ${trialBox}
      ${note ? `<p class="note">${esc(note)}</p>` : ''}
      <a class="go" id="go" href="#">${nextLessonTime ? 'Anladım, derse gir' : 'Derse gir'}</a>
      <div class="count" id="count">${seconds} sn sonra derse otomatik geçilecek</div>
    </div>
  </div>
  <script>
    (function () {
      var url = ${safeUrl};
      var left = ${Math.max(1, Math.round(seconds))};
      var go = document.getElementById('go');
      var count = document.getElementById('count');
      function enter() { if (url) location.replace(url); }
      go.setAttribute('href', url);
      go.addEventListener('click', function (e) { e.preventDefault(); enter(); });
      var t = setInterval(function () {
        left -= 1;
        if (left <= 0) { clearInterval(t); count.textContent = 'Derse geçiliyor…'; enter(); return; }
        count.textContent = left + ' sn sonra derse otomatik geçilecek';
      }, 1000);
    })();
  </script>
</body>
</html>`;
}

function waitingHtml({ title, subtitle, error }: WaitingCopy): string {
  const heading = error ? 'Bağlantı kurulamadı' : title || DEFAULT_TITLE;
  const body = error
    ? error
    : subtitle !== undefined
      ? subtitle
      : title
        ? ''
        : DEFAULT_SUBTITLE;
  const accent = error ? '#dc2626' : '#059669';
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${heading}</title>
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html { -webkit-text-size-adjust: 100%; }
    body {
      margin: 0;
      min-height: 100vh;
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      background: linear-gradient(160deg, #ecfdf5 0%, #f8fafc 45%, #eef2ff 100%);
      color: #0f172a;
    }
    .card {
      width: min(420px, 100%);
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 28px 20px;
      text-align: center;
      box-shadow: 0 10px 40px rgba(15, 23, 42, 0.08);
    }
    @media (min-width: 480px) {
      .card { padding: 32px 28px; }
    }
    @media (min-width: 768px) {
      .card { padding: 36px 32px; border-radius: 20px; }
    }
    .spinner {
      width: 44px;
      height: 44px;
      margin: 0 auto 20px;
      border: 3px solid #d1fae5;
      border-top-color: ${accent};
      border-radius: 50%;
      animation: spin 0.85s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    h1 {
      margin: 0 0 10px;
      font-size: clamp(1rem, 4.5vw, 1.125rem);
      line-height: 1.45;
      font-weight: 700;
      color: #0f172a;
    }
    p {
      margin: 0;
      font-size: clamp(0.9rem, 3.8vw, 0.95rem);
      line-height: 1.55;
      color: #475569;
    }
    .error-icon {
      width: 44px;
      height: 44px;
      margin: 0 auto 16px;
      border-radius: 999px;
      background: #fef2f2;
      color: #dc2626;
      font-size: 1.5rem;
      line-height: 44px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="card">
    ${error ? '<div class="error-icon">!</div>' : '<div class="spinner" aria-hidden="true"></div>'}
    <h1>${heading}</h1>
    ${body ? `<p>${body}</p>` : ''}
  </div>
</body>
</html>`;
}

/** BBB katılım URL'si hazırlanırken boş sekme yerine bekleme ekranı açar. */
export function openBbbWaitingPopup(copy?: WaitingCopy): Window | null {
  const popup = window.open('about:blank', '_blank');
  if (!popup) return null;
  paintBbbWaitingPopup(popup, copy);
  return popup;
}

export function paintBbbWaitingPopup(popup: Window, copy?: WaitingCopy): void {
  try {
    popup.document.open();
    popup.document.write(waitingHtml(copy || {}));
    popup.document.close();
  } catch {
    /* popup erişilemezse yok say */
  }
}

/** Deneme dersi uyarısını bekleme sekmesinde gösterir; sekme yoksa false döner. */
export function paintTrialAlertPopup(popup: Window | null | undefined, copy: TrialAlertCopy): boolean {
  if (!popup || popup.closed) return false;
  try {
    popup.document.open();
    popup.document.write(trialAlertHtml(copy));
    popup.document.close();
    return true;
  } catch {
    return false;
  }
}

export function assignBbbWaitingPopup(popup: Window | null | undefined, url: string): void {
  if (popup && !popup.closed) {
    popup.location.href = url;
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function showBbbWaitingPopupError(
  popup: Window | null | undefined,
  message: string,
  copy?: Pick<WaitingCopy, 'title'>
): void {
  if (popup && !popup.closed) {
    paintBbbWaitingPopup(popup, { ...copy, error: message });
    return;
  }
}
