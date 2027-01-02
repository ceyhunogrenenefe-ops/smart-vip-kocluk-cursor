/**
 * Facebook sayfası yorum otomasyonu — yoruma özel mesajla PDF.
 *
 * NEDEN (Aralık 2026): Instagram'daki "PDF yaz" videoları Facebook'ta da
 * yayınlanıyor; oraya yazan yüzlerce kişiye hiç PDF gitmiyordu.
 *
 * Instagram'dan farkları:
 *  - Meta, Facebook'ta kişinin sayfayı takip edip etmediğini söylemez.
 *    follow_gate_enabled açıksa önce "takip et + Takip Ettim butonu" gider,
 *    butona basana PDF KONTROLSÜZ gönderilir; kapalıysa PDF doğrudan gider.
 *  - Meta bir yoruma tek özel mesaja izin verir; sonrası için kişinin yazması
 *    gerekir. Bu yüzden kamp daveti PDF ile AYNI mesajdadır.
 *  - dm_text'teki {{kitaplar}} yorumda geçen sınıfların bağlantılarıyla dolar
 *    ("PDF 6 ve 9. sınıf" → iki kitap); sınıf yoksa 5–11'in tamamı.
 *    {{fizik_senaryo}} aynı işi 9, 10, 11. sınıf fizik senaryo PDF'leriyle yapar.
 *
 * Kayıtlar crm_comment_automations'ta platform='facebook', media_id = gönderi
 * kimliği (sayfa_gönderi). Instagram akışı platform='instagram' süzdüğü için
 * bu kayıtları hiç görmez.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { loadOptOutIndex } from './crm-opt-out.js';
import { mesajdakiBagi, pickAutomation, tekrarGonderilmesin } from './crm-comment-automation-core.js';
import { isFollowGateMessage } from './crm-human-dm.js';
import { ADIMLAR, gonderimHakkiAl, gonderimIncelemeyeAl, gonderimSonucu } from './ig-gonderim-kilidi.js';
import { collectFacebookFeedCommentChanges, normalizeFacebookFeedCommentChange } from './facebook-comments-normalize.js';

const TABLE = 'crm_comment_automations';
const LOG_TABLE = 'crm_comment_automation_logs';
const KITAP_KOKU = 'https://onlinevipdershane.com/assets/kitap/2026-2027';
const SINIFLAR = [5, 6, 7, 8, 9, 10, 11];
const KONU_KOKU = 'https://onlinevipdershane.com/yazili-sorulari/2026-2027-1-donem-2-yazili';
/** Sınıfa göre dolan yer tutucular */
const LISTELER = [
  {
    re: /\{\{\s*kitaplar\s*\}\}/i,
    siniflar: SINIFLAR,
    satir: (s) => `${s}. sınıf: ${KITAP_KOKU}/${s}-sinif-yaziliya-hazirlik-kitabi.pdf`
  },
  {
    re: /\{\{\s*fizik_senaryo\s*\}\}/i,
    siniflar: [9, 10, 11],
    satir: (s) =>
      `📥 ${s}. sınıf PDF: ${KITAP_KOKU}/${s}-sinif-fizik-5-senaryo-35-soru.pdf\n📘 Konu anlatımı: ${KONU_KOKU}/${s}-sinif-fizik`
  }
];
const listeBul = (a) => LISTELER.find((l) => l.re.test(a?.dm_text || '')) || null;
const TAKIP_YUKU = 'fb_takip:';
const VARSAYILAN_DAVET =
  'Merhaba! 👋 PDF\'iniz hazır.\n\n1️⃣ Sayfamızı takip edin\n2️⃣ Aşağıdaki "✅ Takip Ettim" butonuna dokunun\n\nPDF hemen gelsin. 📩';
const PENCERE_MS = 6.5 * 24 * 60 * 60 * 1000;
const TAZE_MS = 10 * 60 * 1000;
const EN_UZUN = 2000;
/** Telafi mesajının başına eklenir: kişi bizim yüzümüzden bekledi */
const GECIKME_OZRU =
  'Yorumunuza geç dönebildiğimiz için özür dileriz. 🙏 Facebook yorumlarına PDF gönderimimiz çalışmıyordu, şimdi düzelttik.\n\n';

const DAVET_OZRU = 'Yorumunuza geç dönebildiğimiz için özür dileriz. 🙏\n\n';
/** n. denemeden sonra en az bu kadar beklenir; liste bitince vazgeçilir */
const YENIDEN_BEKLE_MS = [10 * 60 * 1000, 60 * 60 * 1000, 6 * 60 * 60 * 1000];
const GECICI_ON_EK = 'gecici';

/** Meta'nın anlık hatası (1, 2): mesaj gitmedi, aynı istek sonra geçer. */
export function geciciHataMi(e) {
  return [1, 2].includes(Number(e?.metaCode));
}

export function geciciHataNotu(deneme, mesaj, simdi = Date.now()) {
  return `${GECICI_ON_EK}:${deneme}:${simdi}|${mesaj || ''}`.slice(0, 500);
}

/**
 * Başarısız kayıt şimdi yeniden denenmeli mi? Yorum başına Meta tek özel mesaj
 * kabul ettiği için yeniden deneme çift mesaja yol açmaz.
 * @returns {number} sıradaki deneme numarası; 0 = deneme
 */
export function yenidenDenemeNo(kayit, simdi = Date.now()) {
  if (kayit?.dm_status !== 'failed') return 0;
  const hata = String(kayit.dm_error || '');
  const m = hata.match(/^gecici:(\d+):(\d+)\|/);
  // Ön eksiz eski kayıtlar (2 Ocak 2027 öncesi) ilk deneme sayılır
  if (!m && !/^Please reduce the amount of data/i.test(hata)) return 0;
  const deneme = m ? Number(m[1]) : 1;
  const son = m ? Number(m[2]) : Date.parse(kayit.created_at || '');
  const bekle = YENIDEN_BEKLE_MS[deneme - 1];
  return bekle && simdi - son >= bekle ? deneme + 1 : 0;
}

/** Yorumda geçen sınıflar: "Pdf7 ve 9 .sınıf" → [7, 9] */
export function yorumdakiSiniflar(text, siniflar = SINIFLAR) {
  const bulunan = new Set();
  for (const m of String(text || '').matchAll(/\d+/g)) {
    const n = Number(m[0]);
    if (siniflar.includes(n)) bulunan.add(n);
  }
  return [...bulunan].sort((a, b) => a - b);
}

/** İşlenecek yorum mu? Sayfanın kendi yorumu, yanıtlar, düzenlemeler hariç. */
export function islenecekFbYorumu(change) {
  const c = normalizeFacebookFeedCommentChange(change);
  if (!c?.commentId || !c.rawText || !c.postId) return null;
  if (String(change?.value?.verb || 'add').toLowerCase() !== 'add') return null;
  if (c.parentId && c.parentId !== c.postId) return null;
  const pageId = c.postId.split('_')[0];
  if (c.fromId === pageId) return null;
  return { ...c, pageId };
}

/** Yoruma uyan otomasyon. Kitap otomasyonunda yalnız sınıf yazmak da yeterlidir. */
export function fbOtomasyonuBul(otomasyonlar, yorum) {
  const buGonderi = (otomasyonlar || []).filter((a) => a.media_id && String(a.media_id) === yorum.postId);
  const hit = pickAutomation(buGonderi, { mediaId: yorum.postId, text: yorum.rawText });
  if (hit) return hit.automation;
  if (/^[\s\d.,ve\-/]+$/i.test(yorum.rawText) && yorumdakiSiniflar(yorum.rawText).length) {
    return buGonderi.find((a) => a.is_active !== false && listeBul(a)) || null;
  }
  return null;
}

/** Gönderilecek metin; 2000 karakteri aşarsa boş (kesik bağlantı gitmesin). */
export function fbMetni(automation, siniflar, { gecikti = false } = {}) {
  const liste = listeBul(automation);
  let govde = String(automation?.dm_text || '');
  if (liste) govde = govde.replace(liste.re, (siniflar?.length ? siniflar : liste.siniflar).map(liste.satir).join('\n'));
  govde = govde.trim();
  // Özür selamdan sonra gelir
  const selam = govde.match(/^Merhaba!?( 👋)?\s*/)?.[0] || '';
  const metin = gecikti && govde ? `Merhaba! 👋 ${GECIKME_OZRU}${govde.slice(selam.length)}` : govde;
  return metin.length <= EN_UZUN ? metin : '';
}

/**
 * Daha önce gönderilenlere göre şimdi ne gitmeli?
 * @param {string[]} oncekiler gönderilmiş kayıtların matched_keyword değerleri
 * @returns {number[]|null} sınıflar ([] = hepsi); null = gönderme
 */
export function gonderilecekSiniflar(istenen, oncekiler, kitapMi) {
  if (!oncekiler.length) return istenen;
  if (!kitapMi || !istenen.length || oncekiler.includes('hepsi')) return null;
  const alinan = new Set(oncekiler.flatMap((k) => String(k || '').split(',').map(Number)));
  const yeni = istenen.filter((s) => !alinan.has(s));
  return yeni.length ? yeni : null;
}

/** "Takip Ettim" butonunun yükü: otomasyon, sınıflar, yorum. */
export function fbTakipYuku(automationId, siniflar, commentId) {
  return `${TAKIP_YUKU}${automationId}:${siniflar?.length ? siniflar.join(',') : 'hepsi'}:${commentId || ''}`;
}

export function fbTakipYukunuCoz(payload) {
  const p = String(payload || '');
  if (!p.startsWith(TAKIP_YUKU)) return null;
  const [automationId, siniflar, commentId] = p.slice(TAKIP_YUKU.length).split(':');
  if (!automationId) return null;
  return { automationId, siniflar: yorumdakiSiniflar(siniflar), commentId: commentId || null };
}

/** Takip daveti: metin + buton (şablon metni en çok 640, başlık 20 karakter). */
export function fbDavetMesaji(automation, siniflar, commentId, { gecikti = false } = {}) {
  let davet = String(automation?.follow_invite_text || '').trim() || VARSAYILAN_DAVET;
  if (gecikti) {
    const selam = davet.match(/^Merhaba!?( 👋)?\s*/)?.[0] || '';
    const ozurlu = `Merhaba! 👋 ${DAVET_OZRU}${davet.slice(selam.length)}`;
    if (ozurlu.length <= 640) davet = ozurlu;
  }
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: davet.slice(0, 640),
        buttons: [
          {
            type: 'postback',
            title: (String(automation?.follow_button_text || '').trim() || '✅ Takip Ettim').slice(0, 20),
            payload: fbTakipYuku(automation?.id, siniflar, commentId)
          }
        ]
      }
    }
  };
}

/** İzin ya da istek sınırı hatası: kişiye özgü değil, tüm gönderim durmalı. */
export function gonderimDurmali(e) {
  const k = Number(e?.metaCode);
  return [4, 10, 17, 32, 190, 368, 613].includes(k) || (k >= 200 && k < 300) || e?.code === 'ENV';
}

async function graphPost(path, token, body) {
  const ver = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const res = await fetch(`https://graph.facebook.com/${ver}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.error) {
    const err = new Error(json?.error?.message || `facebook_http_${res.status}`);
    err.metaCode = json?.error?.code ?? null;
    throw err;
  }
  return json;
}

async function aktifOtomasyonlar() {
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('platform', 'facebook').eq('is_active', true);
  if (error) throw error;
  return data || [];
}

async function acikYanit(automation, commentId, creds) {
  const yanit = String(automation.reply_comment_text || '').trim();
  if (!yanit || !commentId) return {};
  try {
    await graphPost(`${encodeURIComponent(commentId)}/comments`, creds.token, { message: yanit });
    return { reply_status: 'sent' };
  } catch (e) {
    return { reply_status: 'failed', reply_error: errorMessage(e).slice(0, 500) };
  }
}

async function gelenKutusunaYaz(automation, { id, name, text }) {
  try {
    const { upsertCrmMessage } = await import('./crm-inbox.js');
    await upsertCrmMessage({
      channel: 'facebook',
      contactIdentifier: id,
      contactName: name || null,
      body: text,
      direction: 'outbound',
      senderType: 'bot',
      institutionId: automation.institution_id || null
    });
  } catch (e) {
    console.warn('[fb-yorum] gelen kutusu:', errorMessage(e));
  }
}

/**
 * Aynı kişinin aynı otomasyona yazdığı yorum(lar)a TEK mesaj.
 * @returns {Promise<'sent'|'skipped'|'failed'>} izin/sınır hatasında fırlatır
 */
async function kisiyeGonder({ automation, yorumlar, creds, gecikti = false }) {
  const son = yorumlar[yorumlar.length - 1];
  const liste = listeBul(automation);
  const kitapMi = Boolean(liste);
  const istenen = kitapMi ? yorumdakiSiniflar(yorumlar.map((y) => y.rawText).join(' '), liste.siniflar) : [];

  const { data: onceki, error: oErr } = await supabaseAdmin
    .from(LOG_TABLE)
    .select('matched_keyword, follow_state, created_at')
    .eq('automation_id', automation.id)
    .eq('ig_user_id', son.fromId)
    .in('dm_status', ['sent', 'pending']);
  if (oErr) throw oErr;
  // Yalnız takip daveti almış kişi yeni yorum yazarsa (1 saat sonra) davet yinelenir
  const gidenler = (onceki || []).filter((l) => tekrarGonderilmesin([l], { davetDeSayilir: gecikti }));
  const siniflar = gonderilecekSiniflar(istenen, gidenler.map((l) => String(l.matched_keyword || '')), kitapMi);
  if (siniflar === null) return 'skipped';
  const metin = fbMetni(automation, siniflar, { gecikti });
  if (!metin) return 'skipped';

  const ortak = {
    automation_id: automation.id,
    institution_id: automation.institution_id || null,
    media_id: son.postId,
    ig_user_id: son.fromId,
    username: son.fromName || null
  };
  // Kayıt göndermeden ÖNCE: comment_id tekil, aynı yorum iki kez işlenmez
  const kayit = {
    ...ortak,
    comment_id: son.commentId,
    matched_keyword: kitapMi ? siniflar.join(',') || 'hepsi' : String(automation.keywords?.[0] || ''),
    sent_link: mesajdakiBagi(metin),
    dm_status: 'pending'
  };
  const deneme = son.deneme || 1;
  if (son.onceki) {
    // Koşullu güncelleme: aynı anda çalışan iki telafiden yalnız biri alır
    const { data: alinan, error: gErr } = await supabaseAdmin
      .from(LOG_TABLE)
      .update({ ...kayit, dm_error: null })
      .eq('comment_id', son.commentId)
      .eq('dm_status', 'failed')
      .eq('dm_error', son.onceki.dm_error)
      .select('comment_id');
    if (gErr) throw gErr;
    if (!alinan?.length) return 'skipped';
  } else {
    const { error: kErr } = await supabaseAdmin.from(LOG_TABLE).insert(kayit);
    if (kErr) {
      if (/duplicate|unique/i.test(kErr.message || '')) return 'skipped';
      throw kErr;
    }
  }

  const yama = { dm_status: 'sent', dm_error: null };
  const gonder = (message) =>
    graphPost(`${encodeURIComponent(creds.pageId)}/messages`, creds.token, {
      recipient: { comment_id: son.commentId },
      message
    });
  let giden = metin;
  let davet = automation.follow_gate_enabled === true;
  try {
    if (davet) {
      const mesaj = fbDavetMesaji(automation, siniflar, son.commentId, { gecikti });
      try {
        await gonder(mesaj);
        giden = mesaj.attachment.payload.text;
        yama.follow_state = 'invite_sent';
      } catch (e) {
        // Meta butonlu mesajı kabul etmedi (#100): kişi PDF'siz kalmasın
        if (Number(e?.metaCode) !== 100) throw e;
        davet = false;
        yama.follow_state = 'pdf_sent';
        yama.follow_check_error = `buton_reddedildi | ${errorMessage(e)}`.slice(0, 500);
        await gonder({ text: metin });
      }
    } else {
      await gonder({ text: metin });
    }
  } catch (e) {
    if (gonderimDurmali(e)) {
      // Mesaj kesin gitmedi ve sorun kişiye özgü değil: hakkı yanmasın
      await supabaseAdmin.from(LOG_TABLE).delete().eq('comment_id', son.commentId).eq('dm_status', 'pending');
      e.durdur = true;
      throw e;
    }
    await supabaseAdmin
      .from(LOG_TABLE)
      .update({
        dm_status: 'failed',
        dm_error: geciciHataMi(e) ? geciciHataNotu(deneme, errorMessage(e)) : errorMessage(e).slice(0, 500)
      })
      .eq('comment_id', son.commentId);
    return 'failed';
  }

  // Açık yanıt yalnız PDF gerçekten gittikten sonra
  if (!davet) Object.assign(yama, await acikYanit(automation, son.commentId, creds));
  await supabaseAdmin.from(LOG_TABLE).update(yama).eq('comment_id', son.commentId);

  const digerleri = yorumlar.slice(0, -1);
  if (digerleri.length) {
    await supabaseAdmin.from(LOG_TABLE).upsert(
      digerleri.map((y) => ({ ...ortak, comment_id: y.commentId, dm_status: 'skipped', dm_error: 'tek_mesajda_birlestirildi' })),
      { onConflict: 'comment_id', ignoreDuplicates: true }
    );
  }
  const { count } = await supabaseAdmin
    .from(LOG_TABLE)
    .select('id', { count: 'exact', head: true })
    .eq('automation_id', automation.id)
    .eq('dm_status', 'sent');
  await supabaseAdmin
    .from(TABLE)
    .update({ sent_count: count || 0, last_sent_at: new Date().toISOString() })
    .eq('id', automation.id);

  await gelenKutusunaYaz(automation, { id: son.fromId, name: son.fromName, text: giden });
  return 'sent';
}

/** Yeni gelen Facebook yorumu (webhook). Hata CRM kaydını etkilemez. */
export async function fbYorumOtomasyonu(change) {
  try {
    const yorum = islenecekFbYorumu(change);
    if (!yorum) return { ran: false };
    const automation = fbOtomasyonuBul(await aktifOtomasyonlar(), yorum);
    if (!automation) return { ran: false };
    const { resolveInstagramSendCreds } = await import('./crm-inbox.js');
    const creds = await resolveInstagramSendCreds();
    if (!creds.token || creds.pageId !== yorum.pageId) return { ran: false, reason: 'page_mismatch' };
    const r = await kisiyeGonder({ automation, yorumlar: [yorum], creds });
    return { ran: r === 'sent', reason: r };
  } catch (e) {
    console.warn('[fb-yorum] otomasyon:', errorMessage(e));
    return { ran: false, reason: 'error' };
  }
}

/**
 * "Takip Ettim" butonu (ya da elle "takip ettim" yazılması) → PDF.
 * Facebook takip bilgisini vermediği için kontrol YAPILMAZ; kişi başı,
 * istenen sınıflar için bir kez gider.
 */
export async function fbTakipButonunuIsle({ payload, text, senderId }) {
  const kisi = String(senderId || '').trim();
  let coz = fbTakipYukunuCoz(payload);
  if (!kisi || (!coz && (payload || !isFollowGateMessage(text)))) return { handled: false };
  try {
    let log = null;
    if (coz?.commentId) {
      ({ data: log } = await supabaseAdmin.from(LOG_TABLE).select('*').eq('comment_id', coz.commentId).maybeSingle());
    } else if (!coz) {
      const { data } = await supabaseAdmin
        .from(LOG_TABLE)
        .select('*')
        .eq('ig_user_id', kisi)
        .eq('follow_state', 'invite_sent')
        .order('created_at', { ascending: false })
        .limit(1);
      log = data?.[0] || null;
      if (!log) return { handled: false };
      coz = { automationId: log.automation_id, siniflar: yorumdakiSiniflar(log.matched_keyword), commentId: log.comment_id };
    }
    const { data: automation } = await supabaseAdmin
      .from(TABLE)
      .select('*')
      .eq('id', coz.automationId)
      .eq('platform', 'facebook')
      .maybeSingle();
    if (!automation) return { handled: false };
    const metin = fbMetni(automation, coz.siniflar);
    if (!metin) return { handled: true, reason: 'dm_text_empty' };
    const { resolveInstagramSendCreds } = await import('./crm-inbox.js');
    const creds = await resolveInstagramSendCreds();
    if (!creds.token || !creds.pageId) return { handled: true, reason: 'facebook_not_configured' };

    const dedupKey = `fbpdf:${automation.id}:${kisi}:${coz.siniflar.join(',') || 'hepsi'}`;
    const hak = await gonderimHakkiAl({ dedupKey, automationId: automation.id, igUserId: kisi, step: ADIMLAR.PDF });
    if (!hak.alindi) return { handled: true, reason: 'pdf_zaten_gonderildi' };

    const yama = { follow_state: 'pdf_sent', dm_status: 'sent', dm_error: null };
    try {
      await graphPost(`${encodeURIComponent(creds.pageId)}/messages`, creds.token, {
        recipient: { id: kisi },
        messaging_type: 'RESPONSE',
        message: { text: metin }
      });
    } catch (e) {
      // Meta açıkça reddettiyse mesaj gitmedi: butona yeniden basılabilsin
      if (e?.metaCode != null) await supabaseAdmin.from('crm_ig_send_locks').delete().eq('dedup_key', dedupKey);
      else await gonderimIncelemeyeAl({ dedupKey, error: errorMessage(e) });
      if (log) await supabaseAdmin.from(LOG_TABLE).update({ dm_error: errorMessage(e).slice(0, 500) }).eq('id', log.id);
      return { handled: true, reason: errorMessage(e) };
    }
    await gonderimSonucu({ dedupKey, status: 'sent' });
    await gelenKutusunaYaz(automation, { id: kisi, name: log?.username, text: metin });
    if (log) {
      Object.assign(yama, await acikYanit(automation, log.comment_id, creds));
      await supabaseAdmin.from(LOG_TABLE).update(yama).eq('id', log.id);
    }
    return { handled: true, state: 'pdf_sent' };
  } catch (e) {
    console.warn('[fb-yorum] takip butonu:', errorMessage(e));
    return { handled: true, reason: 'error' };
  }
}

/** Telafi: yanıtsız Facebook yorumları (son 6,5 gün), kişi başı tek mesaj. */
export async function yanitsizFbYorumlariIsle({ limit = 10, simdi = Date.now() } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, failed: 0 };
  const otomasyonlar = await aktifOtomasyonlar();
  if (!otomasyonlar.length) return { ...sonuc, inactive: true };
  const { resolveInstagramSendCreds } = await import('./crm-inbox.js');
  const creds = await resolveInstagramSendCreds();
  if (!creds.token || !creds.pageId) return { ...sonuc, error: 'facebook_not_configured' };
  const istemeyenler = await loadOptOutIndex(supabaseAdmin);

  const yorumlar = new Map();
  for (let i = 0; i < 10; i += 1) {
    const { data, error } = await supabaseAdmin
      .from('meta_webhook_logs')
      .select('id, payload_json')
      .eq('payload_json->>object', 'page')
      .not('comment_id', 'is', null)
      .gte('received_at', new Date(simdi - PENCERE_MS).toISOString())
      .lte('received_at', new Date(simdi - TAZE_MS).toISOString())
      .order('received_at', { ascending: true })
      .order('id', { ascending: true })
      .range(i * 500, i * 500 + 499);
    if (error) return { ...sonuc, error: error.message };
    for (const s of data || []) {
      for (const entry of s.payload_json?.entry || []) {
        for (const ch of collectFacebookFeedCommentChanges(entry)) {
          const y = islenecekFbYorumu(ch);
          if (y && y.pageId === creds.pageId) yorumlar.set(y.commentId, y);
        }
      }
    }
    if ((data || []).length < 500) break;
  }

  const kimlikler = [...yorumlar.keys()];
  for (let i = 0; i < kimlikler.length; i += 100) {
    const { data, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('comment_id, dm_status, dm_error, created_at')
      .in('comment_id', kimlikler.slice(i, i + 100));
    if (error) return { ...sonuc, error: error.message };
    for (const l of data || []) {
      const id = String(l.comment_id);
      // Anlık Meta hatasına takılanlar yeniden denenir, diğer her kayıt kapanmıştır
      const deneme = yenidenDenemeNo(l, simdi);
      if (deneme) yorumlar.set(id, { ...yorumlar.get(id), onceki: l, deneme });
      else yorumlar.delete(id);
    }
  }

  const kisiler = new Map();
  for (const y of yorumlar.values()) {
    const automation = fbOtomasyonuBul(otomasyonlar, y);
    if (!automation) continue;
    const k = `${automation.id}:${y.fromId}`;
    if (!kisiler.has(k)) kisiler.set(k, { automation, yorumlar: [] });
    kisiler.get(k).yorumlar.push(y);
  }

  for (const kisi of kisiler.values()) {
    if (sonuc.sent + sonuc.failed >= limit) break;
    sonuc.scanned += 1;
    if (istemeyenler.igUserIds.has(kisi.yorumlar[0].fromId)) {
      sonuc.skipped += 1;
      continue;
    }
    try {
      sonuc[await kisiyeGonder({ ...kisi, creds, gecikti: true })] += 1;
    } catch (e) {
      return { ...sonuc, stopped: true, error: errorMessage(e).slice(0, 300), code: e?.metaCode ?? null };
    }
  }
  return sonuc;
}
