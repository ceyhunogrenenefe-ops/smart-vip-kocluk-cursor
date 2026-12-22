import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, EyeOff, Instagram, Loader2, RefreshCw, Reply, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/session';
import { useApp } from '../../context/AppContext';

type Media = {
  id: string;
  caption?: string;
  permalink?: string;
  thumbnail_url?: string;
  media_url?: string;
  timestamp?: string;
};

type IgComment = {
  id: string;
  text: string;
  username: string | null;
  timestamp: string | null;
  like_count: number;
  hidden: boolean;
  replies?: IgComment[];
};

type Account = { ig_user_id: string; name: string };
type Lang = 'tr' | 'en';

const LANG_KEY = 'crm_comments_lang';

/** İngilizce görünüm: Meta incelemesi ve Türkçe bilmeyen kullanıcılar için */
const TEXT = {
  tr: {
    title: 'Instagram Yorumları',
    intro: 'Bir gönderi seçin; yorumları görün, yanıtlayın, gizleyin ya da silin.',
    account: 'Instagram hesabı',
    mainAccount: 'Ana hesap',
    posts: 'Gönderiler',
    noPosts: 'Gönderi bulunamadı.',
    noCaption: 'Açıklamasız gönderi',
    pickPost: 'Yorumları görmek için bir gönderi seçin.',
    openOnInstagram: "Instagram'da aç",
    refresh: 'Yenile',
    addPlaceholder: 'Bu gönderiye yorum yazın…',
    add: 'Yorum ekle',
    replyPlaceholder: 'Herkese açık yanıt yazın…',
    reply: 'Yanıtla',
    sendReply: 'Yanıtı gönder',
    cancel: 'Vazgeç',
    hide: 'Gizle',
    unhide: 'Göster',
    delete: 'Sil',
    hiddenBadge: 'Gizli',
    noComments: 'Bu gönderide henüz yorum yok.',
    more: 'Daha fazla yorum',
    confirmYes: 'Evet, sil',
    confirmDelete: 'Bu yorum Instagram’dan kalıcı olarak silinsin mi? Geri alınamaz.',
    added: 'Yorum yayınlandı',
    replied: 'Yanıt yayınlandı',
    hiddenOk: 'Yorum gizlendi',
    shownOk: 'Yorum yeniden görünür',
    deleted: 'Yorum silindi',
    failed: 'İşlem yapılamadı',
    notConnected: 'Instagram hesabı bağlı değil. Widgetler sayfasından bağlayın.',
    noPermission: 'Yorum izni yok ya da bağlantının süresi doldu. Widgetler sayfasından Instagram’ı yeniden bağlayın.'
  },
  en: {
    title: 'Instagram Comments',
    intro: 'Select a post to view, reply to, hide or delete its comments.',
    account: 'Instagram account',
    mainAccount: 'Main account',
    posts: 'Posts',
    noPosts: 'No posts found.',
    noCaption: 'Post without caption',
    pickPost: 'Select a post to see its comments.',
    openOnInstagram: 'Open on Instagram',
    refresh: 'Refresh',
    addPlaceholder: 'Write a comment on this post…',
    add: 'Add comment',
    replyPlaceholder: 'Write a public reply…',
    reply: 'Reply',
    sendReply: 'Send reply',
    cancel: 'Cancel',
    hide: 'Hide',
    unhide: 'Unhide',
    delete: 'Delete',
    hiddenBadge: 'Hidden',
    noComments: 'This post has no comments yet.',
    more: 'Load more comments',
    confirmYes: 'Yes, delete',
    confirmDelete: 'Permanently delete this comment from Instagram? This cannot be undone.',
    added: 'Comment published',
    replied: 'Reply published',
    hiddenOk: 'Comment hidden',
    shownOk: 'Comment is visible again',
    deleted: 'Comment deleted',
    failed: 'The action could not be completed',
    notConnected: 'No Instagram account is connected. Connect one on the Widgets page.',
    noPermission: 'Comment permission is missing or the connection has expired. Reconnect Instagram on the Widgets page.'
  }
} as const;

class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

function readLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'tr';
  } catch {
    return 'tr';
  }
}

export default function CrmCommentsPage() {
  const { institution } = useApp();
  const institutionId = institution?.id || '';
  const [lang, setLang] = useState<Lang>(readLang);
  const t = TEXT[lang];

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [mainName, setMainName] = useState('');
  const [igUserId, setIgUserId] = useState('');
  const [media, setMedia] = useState<Media[]>([]);
  const [selected, setSelected] = useState<Media | null>(null);
  const [comments, setComments] = useState<IgComment[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<{ code: string; message: string } | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(true);
  const [loadingComments, setLoadingComments] = useState(false);
  const [busy, setBusy] = useState('');
  const [newText, setNewText] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [replyText, setReplyText] = useState('');
  const [deleteId, setDeleteId] = useState('');
  /** Geç gelen yanıt başka gönderinin yorumlarını göstermesin */
  const commentRequest = useRef(0);

  const changeLang = (l: Lang) => {
    setLang(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {
      /* depolama kapalı */
    }
  };

  const call = useCallback(
    async (op: string, input: Record<string, string | boolean> = {}, write = false) => {
      const all: Record<string, string | boolean> = { ...input };
      if (institutionId) all.institution_id = institutionId;
      if (igUserId) all.ig_user_id = igUserId;
      const qs = new URLSearchParams({ op });
      if (!write) Object.entries(all).forEach(([k, v]) => qs.set(k, String(v)));
      const res = await apiFetch(
        `/api/crm-instagram-comments?${qs}`,
        write
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(all) }
          : undefined
      );
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError(String(j.error || ''), String(j.message || j.error || ''));
      return j.data;
    },
    [institutionId, igUserId]
  );

  const errorText = (e: { code: string; message: string }) => {
    if (e.code === 'instagram_not_connected') return t.notConnected;
    if (e.code === 'permission_missing') return `${t.noPermission} (${e.message})`;
    return e.message || t.failed;
  };
  const asError = (e: unknown) =>
    e instanceof ApiError ? { code: e.code, message: e.message } : { code: '', message: e instanceof Error ? e.message : '' };

  useEffect(() => {
    let alive = true;
    setIgUserId('');
    apiFetch('/api/crm-comment-automations?op=accounts')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive || !j) return;
        setMainName(j.primary?.username ? `@${j.primary.username}` : '');
        setAccounts(
          (j.items || [])
            .filter((a: { is_active: boolean }) => a.is_active)
            .map((a: { ig_user_id: string; ig_username: string | null }) => ({
              ig_user_id: a.ig_user_id,
              name: a.ig_username ? `@${a.ig_username}` : a.ig_user_id
            }))
        );
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [institutionId]);

  useEffect(() => {
    let alive = true;
    commentRequest.current += 1;
    setSelected(null);
    setComments([]);
    setMedia([]);
    setErrorCode(null);
    setLoadingMedia(true);
    call('media')
      .then((d) => alive && setMedia(d || []))
      .catch((e) => alive && setErrorCode(asError(e)))
      .finally(() => alive && setLoadingMedia(false));
    return () => {
      alive = false;
    };
  }, [call]);

  const loadComments = useCallback(
    async (m: Media, after?: string) => {
      const id = ++commentRequest.current;
      setLoadingComments(true);
      setErrorCode(null);
      try {
        const d = await call('comments', { media_id: m.id, ...(after ? { after } : {}) });
        if (commentRequest.current !== id) return;
        setComments((prev) => 
          after ? [...prev.filter((p) => !d.items.some((c: IgComment) => c.id === p.id)), ...d.items] : d.items
        );
        setNext(d.next);
      } catch (e) {
        if (commentRequest.current === id) setErrorCode(asError(e));
      } finally {
        if (commentRequest.current === id) setLoadingComments(false);
      }
    },
    [call]
  );

  const pick = (m: Media) => {
    setSelected(m);
    setComments([]);
    setNext(null);
    setNewText('');
    setReplyTo('');
    setReplyText('');
    setDeleteId('');
    void loadComments(m);
  };

  /** İşlemi yapar, başarılıysa listeyi Instagram'dan yeniden okur */
  const act = async (key: string, op: string, input: Record<string, string | boolean>, okText: string) => {
    if (busy || !selected) return;
    const post = selected;
    setBusy(key);
    try {
      await call(op, input, true);
      toast.success(okText);
      if (op === 'add') setNewText('');
      if (op === 'reply') {
        setReplyTo('');
        setReplyText('');
      }
      await loadComments(post);
    } catch (e) {
      toast.error(errorText(asError(e)));
    } finally {
      setBusy('');
    }
  };

  const date = (v?: string | null) =>
    v ? new Date(v).toLocaleString(lang === 'en' ? 'en-US' : 'tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '';

  const actionButton =
    'inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

  const renderComment = (c: IgComment, isReply = false) => (
    <li key={c.id} className={isReply ? 'ml-6 border-l-2 border-slate-100 pl-3' : 'rounded-xl border border-slate-200 p-3'}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="font-semibold text-slate-900">{c.username ? `@${c.username}` : '—'}</span>
        <span>{date(c.timestamp)}</span>
        {c.hidden && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">{t.hiddenBadge}</span>}
      </div>
      <p className={`mt-1 whitespace-pre-wrap break-words text-sm ${c.hidden ? 'text-slate-400' : 'text-slate-800'}`}>{c.text}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {!isReply && (
          <button
            type="button"
            className={actionButton}
            disabled={Boolean(busy)}
            onClick={() => {
              setReplyTo(replyTo === c.id ? '' : c.id);
              setReplyText('');
            }}
          >
            <Reply className="h-3.5 w-3.5" /> {t.reply}
          </button>
        )}
        <button
          type="button"
          className={actionButton}
          disabled={Boolean(busy)}
          onClick={() => act(`hide:${c.id}`, 'hide', { comment_id: c.id, media_id: selected?.id || '', hidden: !c.hidden }, c.hidden ? t.shownOk : t.hiddenOk)}
        >
          {busy === `hide:${c.id}` ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : c.hidden ? (
            <Eye className="h-3.5 w-3.5" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" />
          )}
          {c.hidden ? t.unhide : t.hide}
        </button>
        <button
          type="button"
          className={`${actionButton} text-red-700`}
          disabled={Boolean(busy)}
          onClick={() => setDeleteId(deleteId === c.id ? '' : c.id)}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {t.delete}
        </button>
      </div>
      {deleteId === c.id && (
        <div role="alertdialog" aria-label={t.confirmDelete} className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">{t.confirmDelete}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={async () => {
                await act(`delete:${c.id}`, 'delete', { comment_id: c.id }, t.deleted);
                setDeleteId('');
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              {busy === `delete:${c.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t.confirmYes}
            </button>
            <button type="button" className={actionButton} disabled={Boolean(busy)} onClick={() => setDeleteId('')}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      {replyTo === c.id && (
        <form
          className="mt-2 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (replyText.trim()) void act(`reply:${c.id}`, 'reply', { comment_id: c.id, text: replyText.trim() }, t.replied);
          }}
        >
          <input
            autoFocus
            maxLength={2200}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={t.replyPlaceholder}
            aria-label={t.replyPlaceholder}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            disabled={Boolean(busy) || !replyText.trim()}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {t.sendReply}
          </button>
          <button type="button" className={actionButton} onClick={() => setReplyTo('')}>
            {t.cancel}
          </button>
        </form>
      )}
      {Boolean(c.replies?.length) && <ul className="mt-3 space-y-3">{c.replies?.map((r) => renderComment(r, true))}</ul>}
    </li>
  );

  return (
    <div className="space-y-4" lang={lang}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
            <Instagram className="h-5 w-5 text-pink-600" /> {t.title}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t.intro}</p>
        </div>
        <div className="flex items-center gap-3">
          {accounts.length > 0 && (
            <label className="text-xs text-slate-600">
              {t.account}
              <select
                value={igUserId}
                disabled={Boolean(busy)}
                onChange={(e) => setIgUserId(e.target.value)}
                className="ml-2 rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
              >
                <option value="">{mainName || t.mainAccount}</option>
                {accounts.map((a) => (
                  <option key={a.ig_user_id} value={a.ig_user_id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {accounts.length === 0 && mainName && <span className="text-sm font-medium text-slate-700">{mainName}</span>}
          <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white text-xs font-semibold">
            {(['tr', 'en'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={lang === l}
                onClick={() => changeLang(l)}
                className={`px-2.5 py-1.5 ${lang === l ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorCode && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorText(errorCode)}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-3">
          <h3 className="mb-2 text-sm font-semibold text-slate-900">{t.posts}</h3>
          {loadingMedia ? (
            <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-slate-400" />
          ) : media.length === 0 ? (
            <p className="py-4 text-sm text-slate-500">{t.noPosts}</p>
          ) : (
            <ul className="max-h-60 space-y-1 overflow-y-auto lg:max-h-[70vh]">
              {media.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => pick(m)}
                    className={`flex w-full items-center gap-3 rounded-xl p-2 text-left ${
                      selected?.id === m.id ? 'bg-emerald-50 ring-1 ring-emerald-300' : 'hover:bg-slate-50'
                    }`}
                  >
                    <img src={m.thumbnail_url || m.media_url} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-slate-100 object-cover" />
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-xs text-slate-800">{m.caption || t.noCaption}</span>
                      <span className="text-[11px] text-slate-500">{date(m.timestamp)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          {!selected ? (
            <p className="py-10 text-center text-sm text-slate-500">{t.pickPost}</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="line-clamp-1 min-w-0 flex-1 text-sm font-medium text-slate-900">{selected.caption || t.noCaption}</p>
                {selected.permalink && (
                  <a href={selected.permalink} target="_blank" rel="noreferrer" className={actionButton}>
                    <ExternalLink className="h-3.5 w-3.5" /> {t.openOnInstagram}
                  </a>
                )}
                <button type="button" className={actionButton} disabled={loadingComments} onClick={() => loadComments(selected)}>
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingComments ? 'animate-spin' : ''}`} /> {t.refresh}
                </button>
              </div>
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (newText.trim()) void act('add', 'add', { media_id: selected.id, text: newText.trim() }, t.added);
                }}
              >
                <input
                  maxLength={2200}
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                  placeholder={t.addPlaceholder}
                  aria-label={t.addPlaceholder}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={Boolean(busy) || !newText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {t.add}
                </button>
              </form>
              {loadingComments && comments.length === 0 ? (
                <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-slate-400" />
              ) : comments.length === 0 ? (
                !errorCode && <p className="py-6 text-center text-sm text-slate-500">{t.noComments}</p>
              ) : (
                <ul className="space-y-3">{comments.map((c) => renderComment(c))}</ul>
              )}
              {next && (
                <button type="button" className={actionButton} disabled={loadingComments} onClick={() => loadComments(selected, next)}>
                  {t.more}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
