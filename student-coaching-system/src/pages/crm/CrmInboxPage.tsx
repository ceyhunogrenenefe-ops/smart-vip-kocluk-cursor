import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useSearchParams, Link } from 'react-router-dom';
import {
  ChevronLeft,
  Facebook,
  FileText,
  Image as ImageIcon,
  Instagram,
  Loader2,
  Paperclip,
  Plus,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UserPlus,
  X
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { userRoleTags } from '../../config/rolePermissions';
import CrmTeacherApplicationBar from '../../components/crm/CrmTeacherApplicationBar';
import CrmAiConversationBar from '../../components/crm/CrmAiConversationBar';
import CrmAiMasterSwitch from '../../components/crm/CrmAiMasterSwitch';
import CrmAdSourceCard, { CrmAdChip } from '../../components/crm/CrmAdSourceCard';
import CrmMediaAttachment, { isMediaPlaceholder, whatsappMediaType } from '../../components/crm/CrmMediaAttachment';
import { CrmCommentOriginChip, CrmOriginTabs, type CrmOrigin } from '../../components/crm/CrmOriginFilter';
import {
  crmAddNote,
  crmAssignConversation,
  crmEnsureInbound,
  crmInboundStatus,
  readCachedInboundStatus,
  crmListAgents,
  crmListCanned,
  fillCannedVars,
  CANNED_CATEGORIES,
  type CrmCannedReply,
  crmListConversations,
  crmListMessages,
  crmListMetaTemplates,
  crmListNotes,
  crmMarkRead,
  crmDeleteMessage,
  crmPoll,
  crmSendMessage,
  crmSetTags,
  crmTakeConversation,
  crmUpdateStatus,
  crmSetInternal,
  crmDeleteConversation,
  type CrmConversation,
  type CrmInboundStatus,
  type CrmMessage,
  type CrmMetaTemplate
} from '../../lib/crmInboxApi';
import { contactInitials, contactSubtitle, contactTitle } from '../../lib/crmContactDisplay';
import { playCrmLeadChime, shouldChimeForConversation } from '../../lib/crmLiveSound';
import { rtCreateTask, rtGetLead, rtUpdateLead } from '../../lib/registrationTrackingApi';
import { STAGE_LABELS } from '../../lib/registrationTrackingConfig';
import { CrmTemplateSendPreviewModal } from './CrmTemplateModals';

/** Profil fotoğrafı varsa o, yoksa baş harfler */
function ContactAvatar({ c, size = 'sm' }: { c: CrmConversation; size?: 'sm' | 'md' }) {
  const [broken, setBroken] = useState(false);
  const cls = size === 'md' ? 'h-9 w-9 text-xs' : 'h-8 w-8 text-[11px]';
  if (c.contact_avatar_url && !broken) {
    return (
      <img
        src={c.contact_avatar_url}
        alt=""
        onError={() => setBroken(true)}
        className={`${cls} shrink-0 rounded-full object-cover ring-1 ring-slate-200`}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`${cls} inline-flex shrink-0 items-center justify-center rounded-full bg-slate-200 font-semibold text-slate-600`}
    >
      {contactInitials(c)}
    </span>
  );
}

function ChannelBadge({ channel, contactIdentifier, adSourceData }: { channel: string; contactIdentifier?: string | null; adSourceData?: Record<string, unknown> | null }) {
  const isFbFallback =
    String(contactIdentifier || '').startsWith('fb:') ||
    adSourceData?.source_platform === 'facebook' ||
    adSourceData?.original_channel === 'facebook';
  const ch = isFbFallback ? 'facebook' : channel;
  if (ch === 'instagram') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-gradient-to-r from-purple-500 to-pink-500 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
        <Instagram className="h-3 w-3" /> IG
      </span>
    );
  }
  if (ch === 'facebook') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
        <Facebook className="h-3 w-3" /> FB
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
      <MessageCircle className="h-3 w-3" /> WA
    </span>
  );
}

function formatTime(iso?: string | null) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

function slashQuery(text: string): string | null {
  const lastLine = text.split('\n').pop() ?? '';
  const m = lastLine.match(/(^|\s)\/([^\s]*)$/);
  if (!m) return null;
  return m[2] ?? '';
}

/**
 * Arama anahtarı.
 *
 * Şablon adları `10_agustos_matematik_kampi` gibi ASCII ve alt çizgili
 * yazılıyor; kullanıcı ise Türkçe harflerle ve alt çizgi koymadan arıyor.
 * Türkçe büyük I küçültülünce `i` değil `ı` olduğu için `/Ingilizce` aramasi
 * `ingilizce` ile eşleşmiyordu. İkisini aynı zemine indirir.
 */
function searchKey(text: string): string {
  return String(text || '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function replaceSlashToken(text: string, replacement: string) {
  return text.replace(/(^|\s)\/([^\s]*)$/, `$1${replacement}`);
}

/** API gövde sınırıyla aynı: ham dosya en fazla 2,5 MB. */
const CRM_ATTACH_MAX = 2_621_440;
const CRM_FILE_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'png', 'jpg', 'jpeg']);

type ComposerFile = { name: string; mime: string; base64: string; previewUrl: string | null };

function fileExt(name: string) {
  return (name.split('.').pop() || '').toLowerCase();
}

function readFileBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const comma = raw.indexOf(',');
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(new Error('Dosya okunamadı'));
    reader.readAsDataURL(file);
  });
}

function isImageMessage(m: CrmMessage) {
  const t = String(m.message_type || '').toLowerCase();
  if (t === 'image' || t.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp)(\?|$)/i.test(String(m.media_url || ''));
}

function MessageBody({ m, mine, teacherVideo }: { m: CrmMessage; mine: boolean; teacherVideo: boolean }) {
  const url = m.media_url && /^https?:\/\//i.test(m.media_url) ? m.media_url : '';
  const [broken, setBroken] = useState(false);
  const showImage = Boolean(url) && !broken && isImageMessage(m);
  const waMedia = whatsappMediaType(m);
  const hidePlaceholder = (showImage && m.body === 'Fotoğraf') || (waMedia !== null && isMediaPlaceholder(m, waMedia));
  const linkCls = `mt-1 inline-flex items-center gap-1 text-[11px] font-medium underline ${
    mine ? 'text-emerald-50' : 'text-emerald-700'
  }`;
  return (
    <>
      {waMedia ? <CrmMediaAttachment m={m} type={waMedia} mine={mine} teacherVideo={teacherVideo} /> : null}
      {showImage ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="mb-1 block">
          <img
            src={url}
            alt={m.body && m.body !== 'Fotoğraf' ? m.body : 'Fotoğraf'}
            onError={() => setBroken(true)}
            className="max-h-52 w-full rounded-lg object-contain"
          />
        </a>
      ) : null}
      {m.body && !hidePlaceholder ? <p className="whitespace-pre-wrap break-words">{m.body}</p> : null}
      {!m.body && !showImage && !waMedia && m.media_url ? <p className="whitespace-pre-wrap break-words">[medya]</p> : null}
      {url && !showImage ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className={linkCls}>
          Dosyayı aç
        </a>
      ) : null}
    </>
  );
}

export default function CrmInboxPage() {
  const { effectiveUser } = useAuth();
  const tags = userRoleTags(effectiveUser);
  const isAdmin = tags.includes('super_admin') || tags.includes('admin');
  /**
   * Sohbet silme artik temsilcide de var. Sunucu tarafi yine erisim kontrolu
   * yapiyor: temsilci yalnizca kendine atanmis veya havuzdaki sohbeti silebilir.
   */
  const canDeleteConversation = isAdmin || tags.includes('crm_agent');

  const [conversations, setConversations] = useState<CrmConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Telefonda kayıt kartı tam ekran açılır. Masaüstünde sağ panel hep durur. */
  const [cardOpen, setCardOpen] = useState(false);
  // FAZ 4: bildirimden gelen /crm/inbox?c=<id> ilgili sohbeti açar
  const [searchParams] = useSearchParams();
  const deepLinkId = searchParams.get('c');
  useEffect(() => {
    if (!deepLinkId) return;
    setSelectedId(deepLinkId);
    if (window.matchMedia('(max-width: 1023px)').matches) setCardOpen(true);
  }, [deepLinkId]);
  useEffect(() => {
    if (!selectedId) setCardOpen(false);
  }, [selectedId]);
  const [messages, setMessages] = useState<CrmMessage[]>([]);
  const [selected, setSelected] = useState<CrmConversation | null>(null);
  const [q, setQ] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('open');
  /** Adaylar: reklam / yeni kişiler · Kurum içi: mevcut öğrenci, veli, personel */
  const [internalTab, setInternalTab] = useState<'all' | 'exclude' | 'only'>('all');
  /** FAZ 2: sorumlu filtresi */
  const [assignedFilter, setAssignedFilter] = useState<'' | 'mine' | 'unassigned'>('');
  const [markingInternal, setMarkingInternal] = useState(false);
  const internalTabRef = useRef(internalTab);
  internalTabRef.current = internalTab;
  /** Kaynak: PDF·Yorum / Reklam / Normal mesaj (reklam ve PDF mesajları karışmasın) */
  const [originFilter, setOriginFilter] = useState<Exclude<CrmOrigin, 'other'> | ''>('');
  const originFilterRef = useRef(originFilter);
  originFilterRef.current = originFilter;
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<ComposerFile | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [agents, setAgents] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const [inbound, setInbound] = useState<CrmInboundStatus | null>(() => readCachedInboundStatus());
  /** Meta durumu sorgulanırken sarı “Hattı bağla” uyarısı gösterilmez */
  const [inboundChecking, setInboundChecking] = useState(true);
  const [binding, setBinding] = useState(false);
  const [canned, setCanned] = useState<CrmCannedReply[]>([]);
  const [cannedCat, setCannedCat] = useState('');
  const [cannedQ, setCannedQ] = useState('');
  const [metaTemplates, setMetaTemplates] = useState<CrmMetaTemplate[]>([]);
  const [pendingMetaTemplates, setPendingMetaTemplates] = useState<CrmMetaTemplate[]>([]);
  const [metaTplHint, setMetaTplHint] = useState<string | null>(null);
  const [metaTplLoading, setMetaTplLoading] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashHighlight, setSlashHighlight] = useState(0);
  const [pendingTpl, setPendingTpl] = useState<CrmMetaTemplate | null>(null);
  const [tplParams, setTplParams] = useState<string[]>([]);
  const [notes, setNotes] = useState<
    Array<{ id: string; body: string; created_at: string; source?: string; interaction_type?: string | null }>
  >([]);
  const [noteDraft, setNoteDraft] = useState('');
  /**
   * Pipeline kartının alanları gelen kutusunda da görünsün.
   *
   * Temsilci, konuşurken kişinin hangi aşamada olduğunu, sıcaklığını ve
   * sonraki aksiyonunu görmek için başka ekrana gitmek zorunda kalmasın.
   */
  const [leadOzet, setLeadOzet] = useState<Record<string, unknown> | null>(null);
  /** Pipeline işlemleri gelen kutusundan da yapılsın: aşama, alarm, not. */
  const [alarmAt, setAlarmAt] = useState('');
  const [leadBusy, setLeadBusy] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const pollSinceRef = useRef(new Date().toISOString());
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composeRef = useRef<HTMLTextAreaElement | null>(null);

  const loadMetaTemplates = useCallback(async (refresh = false) => {
    setMetaTplLoading(true);
    try {
      const res = await crmListMetaTemplates(refresh);
      setMetaTemplates(res.data || []);
      setPendingMetaTemplates(res.pending || []);
      setMetaTplHint(res.hint || null);
    } catch (e) {
      setMetaTplHint(e instanceof Error ? e.message : 'Şablonlar yüklenemedi');
    } finally {
      setMetaTplLoading(false);
    }
  }, []);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await crmListConversations({
        q: q || undefined,
        channel: channelFilter || undefined,
        status: statusFilter || undefined,
        internal: internalTab,
        assigned: assignedFilter || undefined,
        origin: originFilter || undefined
      });
      setConversations(res.data || []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Konuşmalar yüklenemedi');
    } finally {
      setLoadingList(false);
    }
  }, [q, channelFilter, statusFilter, internalTab, assignedFilter, originFilter]);

  const deleteConversation = async (conv: CrmConversation) => {
    const who = conv.contact_name || conv.contact_identifier;
    const ok = window.confirm(
      `“${who}” sohbeti ve tüm mesajları kalıcı olarak silinsin mi?\n\nAday kartı ve raporlar etkilenmez. Kişi yeniden yazarsa yeni sohbet açılır.`
    );
    if (!ok) return;
    try {
      await crmDeleteConversation(conv.id);
      setConversations((prev) => prev.filter((c) => c.id !== conv.id));
      if (selectedId === conv.id) {
        setSelectedId(null);
        setSelected(null);
        setMessages([]);
      }
      toast.success('Sohbet silindi');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Silinemedi');
    }
  };

  const toggleInternal = async (conv: CrmConversation) => {
    if (markingInternal) return;
    const next = !conv.is_internal;
    setMarkingInternal(true);
    try {
      const r = await crmSetInternal(conv.id, next);
      toast.success(
        next ? 'Kurum içi olarak işaretlendi — raporlara girmeyecek' : 'Aday olarak işaretlendi — raporlara girecek'
      );
      if (selectedId === conv.id) setSelected(r.data);
      setConversations((prev) =>
        internalTabRef.current === 'all'
          ? prev.map((c) => (c.id === conv.id ? { ...c, ...r.data } : c))
          : prev.filter((c) => c.id !== conv.id)
      );
      if (internalTabRef.current !== 'all' && selectedId === conv.id) setSelectedId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'İşaretlenemedi');
    } finally {
      setMarkingInternal(false);
    }
  };

  const loadMessages = useCallback(async (id: string) => {
    setLoadingMsgs(true);
    try {
      const res = await crmListMessages(id);
      setMessages(res.data || []);
      setSelected(res.conversation || null);
      await crmMarkRead(id).catch(() => undefined);
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c)));
      pollSinceRef.current = new Date().toISOString();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Mesajlar yüklenemedi');
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  const deleteMessage = useCallback(async (messageId: string) => {
    if (!window.confirm('Bu mesajı gelen kutusundan silmek istiyor musunuz?')) return;
    setDeletingId(messageId);
    try {
      const res = await crmDeleteMessage(messageId);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      if (res.data?.conversation) {
        setSelected(res.data.conversation);
        setConversations((prev) =>
          prev.map((c) => (c.id === res.data.conversation?.id ? { ...c, ...res.data.conversation } : c))
        );
      }
      toast.success('Mesaj silindi');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Mesaj silinemedi');
    } finally {
      setDeletingId(null);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void crmInboundStatus()
      .then((res) => {
        if (res.data) setInbound(res.data);
      })
      .finally(() => setInboundChecking(false))
      .catch(() => undefined);
    void crmListCanned()
      .then((res) => setCanned(res.data || []))
      .catch(() => undefined);
    void loadMetaTemplates(false);
  }, [loadMetaTemplates]);

  useEffect(() => {
    if (!selectedId) {
      setNotes([]);
      return;
    }
    void crmListNotes(selectedId)
      .then((res) => setNotes(res.data || []))
      .catch(() => setNotes([]));
  }, [selectedId]);

  useEffect(() => {
    if (selectedId) void loadMessages(selectedId);
  }, [selectedId, loadMessages]);

  // Konuşma bir kayda bağlıysa pipeline kartının alanlarını getir
  useEffect(() => {
    const leadId = selected?.lead_id;
    if (!leadId) {
      setLeadOzet(null);
      return;
    }
    let iptal = false;
    void rtGetLead(String(leadId))
      .then((res) => {
        if (!iptal) setLeadOzet((res.data?.lead as Record<string, unknown>) || null);
      })
      .catch(() => {
        if (!iptal) setLeadOzet(null);
      });
    return () => {
      iptal = true;
    };
  }, [selected?.lead_id]);

  /** Kayıt kartının aşamasını gelen kutusundan değiştir. */
  const asamaDegistir = async (stage: string) => {
    const leadId = selected?.lead_id;
    if (!leadId || !stage) return;
    setLeadBusy(true);
    try {
      await rtUpdateLead(String(leadId), { stage });
      setLeadOzet((p) => (p ? { ...p, stage } : p));
      toast.success(`Aşama: ${STAGE_LABELS[stage] || stage}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Aşama değiştirilemedi');
    } finally {
      setLeadBusy(false);
    }
  };

  /**
   * Bu kişi için arama alarmı kur.
   *
   * Pipeline görevi olarak açılır ve kartın "sonraki aksiyon" alanı da
   * güncellenir; böylece alarm hem görev listesinde hem pipeline kartında
   * görünür, iki yer ayrışmaz.
   */
  const alarmKur = async () => {
    const leadId = selected?.lead_id;
    if (!leadId || !alarmAt) return;
    setLeadBusy(true);
    try {
      const iso = new Date(alarmAt).toISOString();
      await rtCreateTask({
        lead_id: String(leadId),
        title: `Arama — ${selected?.contact_name || 'kişi'}`,
        task_type: 'call',
        due_at: iso
      });
      await rtUpdateLead(String(leadId), { next_action_at: iso, next_action_type: 'call' }).catch(
        () => null
      );
      setLeadOzet((p) => (p ? { ...p, next_action_at: iso } : p));
      setAlarmAt('');
      toast.success('Alarm kuruldu');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Alarm kurulamadı');
    } finally {
      setLeadBusy(false);
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (!isAdmin) return;
    void crmListAgents()
      .then((res) => {
        const fromRoles = (res.data?.role_users || []).map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email
        }));
        const fromAssign = (res.data?.assignments || [])
          .map((a) => {
            const u = (a as { users?: { id: string; name: string; email: string } }).users;
            return u ? { id: u.id, name: u.name, email: u.email } : null;
          })
          .filter(Boolean) as Array<{ id: string; name: string; email: string }>;
        const map = new Map<string, { id: string; name: string; email: string }>();
        for (const u of [...fromRoles, ...fromAssign]) map.set(u.id, u);
        setAgents([...map.values()]);
      })
      .catch(() => undefined);
  }, [isAdmin]);

  useEffect(() => {
    const t = window.setInterval(() => {
      void crmPoll(pollSinceRef.current, selectedId || undefined)
        .then((res) => {
          if (res.data?.server_time) pollSinceRef.current = res.data.server_time;
          if (selectedId && res.data?.messages?.length) {
            setMessages((prev) => {
              const ids = new Set(prev.map((m) => m.id));
              const next = [...prev];
              let addedInbound = false;
              for (const m of res.data!.messages!) {
                if (ids.has(m.id)) continue;
                next.push(m);
                if (
                  (m.direction === 'inbound' || m.sender_type === 'lead') &&
                  m.message_type !== 'comment' &&
                  !/^\s*(✅\s*)?takip ettim\s*$/i.test(m.body || '')
                )
                  addedInbound = true;
              }
              if (addedInbound) playCrmLeadChime();
              return next;
            });
          }
          if (res.data?.conversations?.length) {
            setConversations((prev) => {
              const map = new Map(prev.map((c) => [c.id, c]));
              let newConv = false;
              for (const c of res.data!.conversations!) {
                // Açık sekmeye ait olmayan konuşmayı listeye alma / listeden çıkar
                const wantInternal = internalTabRef.current === 'only';
                if (
                  internalTabRef.current !== 'all' &&
                  c.is_internal !== undefined &&
                  Boolean(c.is_internal) !== wantInternal
                ) {
                  map.delete(c.id);
                  continue;
                }
                // Kaynak süzgeci açıksa başka kaynaktan gelen konuşmayı listeye alma
                if (originFilterRef.current && c.origin && c.origin !== originFilterRef.current) {
                  map.delete(c.id);
                  continue;
                }
                // Yalnız cevap bekleyen yeni konuşma çalar (bot/temsilci hareketi değil)
                if (!map.has(c.id) && shouldChimeForConversation(c)) newConv = true;
                map.set(c.id, { ...(map.get(c.id) || ({} as CrmConversation)), ...c });
              }
              if (newConv) playCrmLeadChime();
              return [...map.values()].sort((a, b) =>
                String(b.last_message_at || '').localeCompare(String(a.last_message_at || ''))
              );
            });
          }
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(t);
  }, [selectedId]);

  const clearAttachment = useCallback(() => {
    setAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  useEffect(() => {
    clearAttachment();
  }, [selectedId, clearAttachment]);

  const onPickFile = async (list: FileList | null, mode: 'photo' | 'file') => {
    const file = list?.[0];
    if (!file) return;
    if (file.size > CRM_ATTACH_MAX) {
      toast.error('Dosya en fazla 2,5 MB olabilir.');
      return;
    }
    const ext = fileExt(file.name);
    const isPhoto =
      file.type === 'image/png' || file.type === 'image/jpeg' || ext === 'png' || ext === 'jpg' || ext === 'jpeg';
    if (mode === 'photo' && !isPhoto) {
      toast.error('Fotoğraf PNG veya JPG olmalı.');
      return;
    }
    if (mode === 'file' && !CRM_FILE_EXTS.has(ext)) {
      toast.error('PNG, JPG, PDF, Word, Excel, PowerPoint veya metin dosyası seçin.');
      return;
    }
    try {
      const base64 = await readFileBase64(file);
      const previewUrl = isPhoto ? URL.createObjectURL(file) : null;
      setAttachment((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return { name: file.name, mime: file.type || '', base64, previewUrl };
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Dosya okunamadı');
    }
  };

  const onSend = async () => {
    if (!selectedId || sending) return;
    const text = draft.trim();
    const file = attachment;
    if (!text && !file) return;
    setSending(true);
    try {
      const res = await crmSendMessage(
        selectedId,
        text,
        undefined,
        file
          ? { media_base64: file.base64, media_mime: file.mime, media_filename: file.name }
          : undefined
      );
      if (res.data) setMessages((prev) => [...prev, res.data]);
      setDraft('');
      clearAttachment();
      setSlashOpen(false);
      void loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gönderilemedi');
    } finally {
      setSending(false);
    }
  };

  const onSendTemplate = async (tpl: CrmMetaTemplate, params: string[]) => {
    if (!selectedId) return;
    const names = tpl.variableNames || [];
    if (tpl.variableCount > 0 && params.some((p) => !String(p || '').trim())) {
      toast.error('Şablon değişkenlerini doldurun.');
      return;
    }
    setSending(true);
    try {
      const res = await crmSendMessage(selectedId, '', {
        template_name: tpl.name,
        template_language: tpl.language,
        template_params: params,
        template_param_names: tpl.variableFormat === 'named' ? names : undefined,
        template_body: tpl.body
      });
      if (res.data) setMessages((prev) => [...prev, res.data]);
      setDraft('');
      setPendingTpl(null);
      setTplParams([]);
      setSlashOpen(false);
      toast.success(
        selected?.channel === 'whatsapp'
          ? `Şablon gönderildi: ${tpl.name}`
          : `Şablon metni ${selected?.channel === 'facebook' ? 'Facebook' : 'Instagram'}’a gönderildi: ${tpl.name}`
      );
      void loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Şablon gönderilemedi');
    } finally {
      setSending(false);
    }
  };

  /** Hazır mesaj yalnız taslağa yazılır; temsilci düzenleyip kendisi gönderir (otomatik gönderim yok). */
  const pickCanned = (raw: string) => {
    const who = selected ? contactTitle(selected) : '';
    const body = fillCannedVars(raw, {
      ad: who && !who.startsWith('@') && !/kullanıcısı/.test(who) && !/^\+?\d[\d\s]+$/.test(who) ? who.split(/\s+/)[0] : '',
      temsilci: effectiveUser?.name || ''
    }).replace(/\s*\{ad\}/g, ''); // isim bilinmiyorsa "Merhaba {ad}," → "Merhaba,"
    setDraft(slashQuery(draft) != null ? replaceSlashToken(draft, body) : body);
    setSlashOpen(false);
    composeRef.current?.focus();
  };

  /**
   * Instagram / Messenger 24 saat kuralı.
   *
   * Kişi son 24 saat içinde yazmadıysa Meta normal mesajı reddeder. Temsilci
   * bunu göndermeye çalışmadan önce görsün; WhatsApp'ta böyle bir kısıt yok
   * (orada şablon devreye girer).
   */
  const socialWindow = useMemo(() => {
    const ch = String(selected?.channel || '').toLowerCase();
    if (ch !== 'instagram' && ch !== 'facebook') return null;
    const inbound = messages.filter((m) => m.sender_type === 'lead');
    const last = inbound.length ? inbound[inbound.length - 1] : null;
    const iso = last?.created_at || null;
    if (!iso) return null;
    const ms = Date.now() - new Date(iso).getTime();
    const kalanSaat = 24 - ms / 3_600_000;
    return {
      closed: kalanSaat <= 0,
      hoursLeft: Math.max(0, Math.floor(kalanSaat)),
      label: ch === 'facebook' ? 'Messenger' : 'Instagram'
    };
  }, [selected?.channel, messages]);

  const pickTemplate = (tpl: CrmMetaTemplate) => {
    if (!selectedId) {
      toast.error('Önce bir konuşma seçin.');
      return;
    }
    setDraft(replaceSlashToken(draft, '').replace(/\s+$/, ''));
    setSlashOpen(false);
    setPendingTpl(tpl);
    setTplParams(Array.from({ length: tpl.variableCount }, () => ''));
  };

  const slashNeedle = slashQuery(draft);
  const slashItems = useMemo(() => {
    if (slashNeedle == null) return [];
    // Alt çizgi boşluğa döndüğü için `/matematik_kampi` iki kelimeye ayrılır;
    // her kelimenin ayrı ayrı bulunması aranır
    const words = searchKey(slashNeedle).split(' ').filter(Boolean);
    const hits = (haystack: string) => {
      if (!words.length) return true;
      const hay = searchKey(haystack);
      return words.every((w) => hay.includes(w));
    };
    // Ad eşleşmesi metin eşleşmesinden önde gelsin: kullanıcı şablon adını yazıyor
    const rank = (name: string) => (words.length && hits(name) ? 0 : 1);

    const tpls = metaTemplates
      .filter((t) => hits(`${t.name} ${t.body} ${t.category || ''}`))
      .sort((a, b) => rank(a.name) - rank(b.name))
      .map((t) => ({ kind: 'meta' as const, id: t.id, title: t.name, subtitle: t.body, tpl: t }));
    const cans = canned
      .filter((c) => hits(`${c.category} ${c.title} ${c.body}`))
      .sort((a, b) => rank(a.title) - rank(b.title))
      .map((c) => ({ kind: 'canned' as const, id: c.id, title: `${c.category} · ${c.title}`, subtitle: c.body, canned: c }));
    return [...tpls, ...cans].slice(0, 12);
  }, [slashNeedle, metaTemplates, canned]);

  useEffect(() => {
    setSlashOpen(slashNeedle != null && !pendingTpl);
    setSlashHighlight(0);
  }, [slashNeedle, pendingTpl]);

  const adSource = useMemo(() => {
    const d = selected?.ad_source_data;
    if (!d || typeof d !== 'object') return null;
    return d as Record<string, unknown>;
  }, [selected]);

  // Kurum hattı: platform numarası asla yedek olarak gösterilmez
  const lineLabel = inbound?.institution_scoped
    ? inbound?.display_phone || inbound?.company_line || ''
    : inbound?.display_phone || inbound?.company_line || '0506 187 74 94';
  const inboundOk = Boolean(inbound?.bound_to_production);
  const inboundPending = inboundChecking && !inbound;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs ${
          inboundOk
            ? 'border-emerald-100 bg-emerald-50/90 text-emerald-900'
            : inboundPending
              ? 'border-slate-100 bg-slate-50 text-slate-600'
              : 'border-amber-100 bg-amber-50/90 text-amber-950'
        }`}
      >
        <p className="min-w-0 leading-snug">
          <span className="font-semibold">{lineLabel ? `Kurumsal WhatsApp ${lineLabel}` : 'Kurumsal WhatsApp'}</span>
          <span className="mx-1.5 text-current/50">·</span>
          {inboundPending
            ? 'Bağlantı durumu kontrol ediliyor…'
            : inboundOk
              ? 'Kurumsal WhatsApp hattı bağlı.'
              : inbound?.hint || 'WhatsApp hattını bağlayın.'}{' '}
          {inboundPending
            ? null
            : inbound?.social?.ok
              ? `Facebook/Instagram: ${inbound.social.page_name || 'sayfa bağlı'}.`
              : inbound?.social?.hint ||
                'Instagram / Facebook için Widgetler’den bağlayın (Kommo gibi tek tık).'}
        </p>
        {isAdmin && (
          <div className="flex shrink-0 items-center gap-1.5">
          <Link
            to="/crm/widgetler"
            className="rounded-lg border border-current/20 bg-white/80 px-2.5 py-1 text-[11px] font-semibold hover:bg-white"
          >
            Widgetler
          </Link>
          {!inbound?.institution_scoped && (
          <button
            type="button"
            disabled={binding}
            onClick={() => {
              setBinding(true);
              void crmEnsureInbound()
                .then((res) => {
                  setInbound(res.data || inbound);
                  toast.success(
                    res.data?.bound_to_production
                      ? 'Kurumsal hat bağlandı — hatta tekrar yazın'
                      : res.data?.hint || 'Bağlama denendi'
                  );
                })
                .catch((e) => toast.error(e instanceof Error ? e.message : 'Bağlanamadı'))
                .finally(() => setBinding(false));
            }}
            className="shrink-0 rounded-lg border border-current/20 bg-white/80 px-2.5 py-1 text-[11px] font-semibold hover:bg-white disabled:opacity-60"
          >
            {binding ? 'Bağlanıyor…' : inboundOk || inboundPending ? 'Hattı yenile' : 'Hattı bağla'}
          </button>
          )}
          </div>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <aside
        className={`${selectedId ? 'hidden lg:flex' : 'flex'} w-full max-w-none flex-col border-r border-slate-200 bg-slate-50/80 lg:w-80 lg:max-w-sm`}
      >
        <div className="space-y-2 border-b border-slate-200 p-3">
          <CrmAiMasterSwitch />
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/70 p-1 text-xs font-semibold">
            {(
              [
                { id: 'all', label: 'Tümü' },
                { id: 'exclude', label: 'Adaylar' },
                { id: 'only', label: 'Kurum içi' }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setInternalTab(t.id);
                  setSelectedId(null);
                }}
                className={`rounded-md px-2 py-1.5 transition ${
                  internalTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
                title={t.id === 'only' ? 'Mevcut öğrenci, veli ve personel mesajları — raporlara girmez' : 'Reklam ve yeni kişiler'}
              >
                {t.label}
              </button>
            ))}
          </div>
          <CrmOriginTabs
            value={originFilter}
            onChange={(v) => {
              setOriginFilter(v === 'other' ? '' : v);
              setSelectedId(null);
            }}
          />
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Ara…"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-emerald-500"
            />
          </div>
          <div className="flex gap-2">
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
            >
              <option value="">Tüm kanallar</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="instagram">Instagram</option>
              <option value="facebook">Facebook</option>
            </select>
            <select
              value={assignedFilter}
              onChange={(e) => setAssignedFilter(e.target.value as '' | 'mine' | 'unassigned')}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
              aria-label="Sorumlu"
            >
              <option value="">Herkes</option>
              <option value="mine">Benimkiler</option>
              <option value="unassigned">Atanmamış</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
            >
              <option value="open">Açık</option>
              <option value="pending">Beklemede</option>
              <option value="closed">Kapalı</option>
              <option value="">Hepsi</option>
            </select>
            <button
              type="button"
              onClick={() => void loadList()}
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
              title="Yenile"
            >
              <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {loadingList && !conversations.length ? (
            <div className="flex justify-center py-10 text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : conversations.length === 0 ? (
            <p className="p-4 text-center text-sm text-slate-500">Konuşma yok</p>
          ) : (
            conversations.map((c) => {
              const active = c.id === selectedId;
              const unread = Number(c.unread_count || 0) > 0;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    if (window.matchMedia('(max-width: 1023px)').matches) setCardOpen(true);
                  }}
                  className={`flex w-full flex-col gap-1 border-b px-3 py-3 text-left transition ${
                    unread
                      ? // Okunmamış: yapay zekâ yanıtlamış olsa da temsilci açana kadar belirgin kalır
                        `border-l-4 border-b-sky-300 border-l-sky-700 ${active ? 'bg-sky-300' : 'bg-sky-200 hover:bg-sky-300'}`
                      : `border-slate-100 ${active ? 'bg-emerald-50' : 'hover:bg-white'}`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <ContactAvatar c={c} />
                      <span className="min-w-0">
                        <span
                          className={`block truncate text-sm ${
                            unread ? 'font-bold text-slate-900' : 'font-medium text-slate-800'
                          }`}
                        >
                          {contactTitle(c)}
                        </span>
                        <span className="block truncate text-[11px] text-slate-500">{contactSubtitle(c)}</span>
                      </span>
                    </span>
                    <ChannelBadge channel={c.channel} contactIdentifier={c.contact_identifier} adSourceData={c.ad_source_data as Record<string, unknown> | null} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`truncate text-xs ${unread ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                      {c.last_message_preview || '—'}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {unread ? (
                        <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                          Yeni · {Number(c.unread_count)}
                        </span>
                      ) : null}
                      <span className={`text-[10px] ${unread ? 'font-semibold text-sky-900' : 'text-slate-400'}`}>
                        {formatTime(c.last_message_at)}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.is_internal ? (
                      <span
                        className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                        title={c.internal_reason === 'student_phone' ? 'Kayıtlı öğrenci / veli numarası' : 'Elle işaretlendi'}
                      >
                        Kurum içi · raporlara girmez
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        Aday
                      </span>
                    )}
                    <CrmCommentOriginChip origin={c.origin} />
                    <CrmAdChip data={c.ad_source_data as Record<string, unknown> | null} />
                    {!c.assigned_user_id && (
                      <span className="text-[10px] font-medium text-amber-600">Havuz · atanmamış</span>
                    )}
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleInternal(c);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          void toggleInternal(c);
                        }
                      }}
                      className="ml-auto rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-amber-300 hover:text-amber-800"
                      title={c.is_internal ? 'Aday olarak say (raporlara girer)' : 'Öğrenci / veli / personel: raporlardan çıkar'}
                    >
                      {c.is_internal ? 'Adaya çevir' : 'Kurum içi yap'}
                    </span>
                    {canDeleteConversation ? (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label="Sohbeti sil"
                        title="Sohbeti sil"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteConversation(c);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            void deleteConversation(c);
                          }
                        }}
                        className="rounded-md border border-slate-200 bg-white p-1 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className={`${selectedId ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col`}>
        {!selectedId ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            Bir konuşma seçin
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2 py-3 sm:px-4">
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setCardOpen(false);
                    setSelectedId(null);
                  }}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden"
                  aria-label="Gelen kutusuna dön"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {selected ? <ContactAvatar c={selected} size="md" /> : null}
                  <h2 className="min-w-0 truncate font-semibold text-slate-900">
                    {selected ? contactTitle(selected) : '…'}
                  </h2>
                  {selected && <ChannelBadge channel={selected.channel} contactIdentifier={selected.contact_identifier} adSourceData={selected.ad_source_data as Record<string, unknown> | null} />}
                  {selected?.is_internal ? (
                    <span
                      className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                      title={selected.internal_reason === 'student_phone' ? 'Kayıtlı öğrenci / veli numarası' : 'Elle işaretlendi'}
                    >
                      Kurum içi
                    </span>
                  ) : null}
                </div>
                <p className="truncate text-xs text-slate-500" title={selected?.contact_identifier || ''}>
                  {selected ? contactSubtitle(selected) : ''}
                </p>
              </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              {selected ? (
                <button
                  type="button"
                  disabled={markingInternal}
                  onClick={() => void toggleInternal(selected)}
                  className={`rounded-lg border px-2 py-1 text-xs font-semibold disabled:opacity-50 ${
                    selected.is_internal
                      ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  }`}
                  title={
                    selected.is_internal
                      ? 'Aday olarak say: pipeline ve raporlara girer'
                      : 'Mevcut öğrenci / veli / personel: raporlardan çıkar'
                  }
                >
                  {selected.is_internal ? 'Adaya çevir' : 'Kurum içi'}
                </button>
              ) : null}
              {selected && canDeleteConversation ? (
                <button
                  type="button"
                  onClick={() => void deleteConversation(selected)}
                  title="Sohbeti sil"
                  aria-label="Sohbeti sil"
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
              {selected && !selected.assigned_user_id ? (
                <button
                  type="button"
                  onClick={() => {
                    void crmTakeConversation(selected.id)
                      .then((r) => {
                        setSelected(r.data);
                        toast.success('Konuşma üzerinize alındı');
                        void loadList();
                      })
                      .catch((err) => toast.error(err instanceof Error ? err.message : 'Alınamadı'));
                  }}
                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Üzerime al
                </button>
              ) : null}
              <select
                value={selected?.status || 'open'}
                onChange={(e) => {
                  const status = e.target.value as 'open' | 'pending' | 'closed';
                  void crmUpdateStatus(selectedId, status)
                    .then((r) => {
                      setSelected(r.data);
                      void loadList();
                    })
                    .catch((err) => toast.error(err.message));
                }}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
              >
                <option value="open">Açık</option>
                <option value="pending">Beklemede</option>
                <option value="closed">Kapalı</option>
              </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setCardOpen(true)}
              className="flex w-full items-center justify-between gap-2 border-b border-emerald-100 bg-emerald-50/80 px-3 py-2 text-left lg:hidden"
            >
              <span className="min-w-0">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                  Kayıt kartı
                </span>
                <span className="block truncate text-xs font-medium text-slate-800">
                  {leadOzet
                    ? `${STAGE_LABELS[String(leadOzet.stage || '')] || leadOzet.stage || 'Aşama yok'} · ${String(leadOzet.primary_status || 'durum yok')}`
                    : 'İletişim, not ve aşama'}
                </span>
              </span>
              <span className="shrink-0 rounded-lg bg-white px-2 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200">
                Aç
              </span>
            </button>

            <div className="flex-1 space-y-2 overflow-y-auto bg-gradient-to-b from-white to-slate-50 px-4 py-3">
              {loadingMsgs ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                </div>
              ) : (
                messages.map((m) => {
                  const mine = m.sender_type === 'agent' || m.sender_type === 'bot';
                  return (
                    <div key={m.id} className={`group flex items-end gap-1 ${mine ? 'justify-end' : 'justify-start'}`}>
                      {!mine ? (
                        <button
                          type="button"
                          title="Mesajı sil"
                          disabled={deletingId === m.id}
                          onClick={() => void deleteMessage(m.id)}
                          className="mb-1 rounded-full p-1 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                        >
                          {deletingId === m.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : null}
                      <div
                        className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm shadow-sm ${
                          mine
                            ? 'rounded-br-md bg-emerald-600 text-white'
                            : 'rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-200'
                        }`}
                      >
                        <MessageBody m={m} mine={mine} teacherVideo={isAdmin && Boolean(selected?.is_internal)} />
                        <p className={`mt-1 text-[10px] ${mine ? 'text-emerald-100' : 'text-slate-400'}`}>
                          {formatTime(m.created_at)}
                          {m.delivery_status ? ` · ${m.delivery_status}` : ''}
                        </p>
                      </div>
                      {mine ? (
                        <button
                          type="button"
                          title="Mesajı sil"
                          disabled={deletingId === m.id}
                          onClick={() => void deleteMessage(m.id)}
                          className="mb-1 rounded-full p-1 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                        >
                          {deletingId === m.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            <div className="relative border-t border-slate-200 p-3">
              {slashOpen && slashNeedle != null ? (
                <div
                  className="absolute bottom-full left-3 right-3 z-20 mb-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
                  role="listbox"
                >
                  <p className="border-b border-slate-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    / şablon ve hazır yanıt
                  </p>
                  {slashItems.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-slate-500">Eşleşen onaylı şablon veya hazır yanıt yok.</p>
                  ) : null}
                  {slashItems.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={idx === slashHighlight}
                      onMouseEnter={() => setSlashHighlight(idx)}
                      onClick={() => {
                        if (item.kind === 'meta') pickTemplate(item.tpl);
                        else pickCanned(item.canned.body);
                      }}
                      className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm ${
                        idx === slashHighlight ? 'bg-emerald-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            item.kind === 'meta'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {item.kind === 'meta' ? 'Meta' : 'Hazır'}
                        </span>
                        <span className="font-medium text-slate-900">{item.title}</span>
                        {item.kind === 'meta' ? (
                          <span className="text-[10px] text-slate-400">{item.tpl.language}</span>
                        ) : null}
                      </span>
                      {item.subtitle ? (
                        <span className="line-clamp-2 text-[11px] text-slate-500">{item.subtitle}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}

              {socialWindow?.closed ? (
                <div className="mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                  <b>{socialWindow.label} yanıt penceresi kapandı.</b> Kişi 24 saattir yazmadığı için
                  Meta yeni mesaja izin vermiyor — WhatsApp şablonları {socialWindow.label}’da geçerli
                  değildir. Telefon numarası varsa WhatsApp’tan ulaşabilirsiniz.
                </div>
              ) : socialWindow && socialWindow.hoursLeft <= 4 ? (
                <div className="mb-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] text-amber-900">
                  {socialWindow.label} yanıt penceresi kapanmak üzere — yaklaşık{' '}
                  <b>{socialWindow.hoursLeft} saat</b> kaldı.
                </div>
              ) : null}

              {attachment ? (
                <div className="mb-2 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5">
                  {attachment.previewUrl ? (
                    <img src={attachment.previewUrl} alt="" className="h-12 w-12 rounded-lg object-cover" />
                  ) : (
                    <FileText className="h-5 w-5 shrink-0 text-slate-500" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-xs text-slate-700">{attachment.name}</span>
                  <button
                    type="button"
                    title="Kaldır"
                    onClick={clearAttachment}
                    className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : null}

              <div className="flex items-end gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                  className="hidden"
                  onChange={(e) => {
                    void onPickFile(e.target.files, 'photo');
                    e.target.value = '';
                  }}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                  className="hidden"
                  onChange={(e) => {
                    void onPickFile(e.target.files, 'file');
                    e.target.value = '';
                  }}
                />
                <div className="flex shrink-0 items-center gap-1 self-end">
                  <button
                    type="button"
                    aria-label="Fotoğraf ekle"
                    title="PNG veya JPG fotoğraf, en fazla 2,5 MB"
                    disabled={sending}
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex h-11 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <ImageIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Dosya ekle"
                    title="Dosya: PDF, Word, Excel, PowerPoint veya metin. En fazla 2,5 MB"
                    disabled={sending}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-11 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>
                </div>
                <textarea
                  ref={composeRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (slashOpen && slashItems.length) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setSlashHighlight((i) => (i + 1) % slashItems.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setSlashHighlight((i) => (i - 1 + slashItems.length) % slashItems.length);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setSlashOpen(false);
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        const item = slashItems[slashHighlight];
                        if (item?.kind === 'meta') pickTemplate(item.tpl);
                        else if (item?.kind === 'canned') pickCanned(item.canned.body);
                        return;
                      }
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void onSend();
                    }
                  }}
                  rows={2}
                  placeholder="Yanıt yazın…  / ile şablon · fotoğraf veya dosya ekleyin · Enter = gönder"
                  className="min-h-[44px] flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={sending || (!draft.trim() && !attachment)}
                  onClick={() => void onSend()}
                  className="inline-flex h-11 items-center gap-1 rounded-xl bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Gönder
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Sağ panel genişletildi: not alma ve pipeline işlemleri daralmasın — mesaj
          sütunu flex-1 olduğu için kendiliğinden küçülür */}
      <aside
        className={`${
          cardOpen ? 'absolute inset-0 z-30 flex w-full max-lg:overflow-y-auto' : 'hidden'
        } shrink-0 flex-col border-l border-slate-200 bg-slate-50/60 lg:static lg:z-auto lg:flex lg:min-h-0 lg:w-80 xl:w-96`}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-3 py-2 lg:hidden">
          <p className="text-sm font-semibold text-slate-900">Kayıt kartı</p>
          <button
            type="button"
            onClick={() => setCardOpen(false)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
            Kapat
          </button>
        </div>
        <div className="border-b border-slate-200 p-4 max-lg:order-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <FileText className="h-3.5 w-3.5" />
              Meta şablonları
            </h3>
            <button
              type="button"
              title="Yenile"
              onClick={() => void loadMetaTemplates(true)}
              className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
            >
              {metaTplLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          <p className="mb-2 text-[10px] text-slate-400">
            WA / IG / FB. <span className="font-mono">/</span> ile seçin. Başlık görseli, alt bilgi ve butonlu şablonlar
            Şablon Yöneticisi’nde hazırlanır.
          </p>
          <Link
            to="/crm/sablonlar"
            className="mb-2 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Şablon ekle
          </Link>
          {metaTemplates.length ? (
            <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
              {metaTemplates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={!selectedId}
                  onClick={() => pickTemplate(t)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-left hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-semibold text-slate-800">{t.name}</span>
                    <span className="shrink-0 rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-bold uppercase text-emerald-800">
                      {t.status || 'onaylı'}
                    </span>
                  </span>
                  {t.body ? (
                    <span className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">{t.body}</span>
                  ) : (
                    <span className="mt-0.5 text-[10px] text-slate-400">{t.language}</span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">
              {metaTplLoading ? 'Yükleniyor…' : metaTplHint || 'Onaylı şablon yok.'}
            </p>
          )}
          {pendingMetaTemplates.length ? (
            <div className="mt-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700">Onay bekleyen</p>
              <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
                {pendingMetaTemplates.map((t) => (
                  <div key={t.id} className="rounded-lg border border-amber-100 bg-amber-50 px-2 py-1.5">
                    <p className="truncate text-[11px] font-semibold text-amber-950">{t.name}</p>
                    <p className="text-[10px] text-amber-800">{t.status}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
        {selected ? (
          <div className="max-lg:order-1 space-y-4 overflow-y-auto p-4 text-sm lg:min-h-0 lg:flex-1">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">İletişim</h3>
              <p className="mt-1 font-medium text-slate-900">{selected.contact_name || '—'}</p>
              <p className="text-slate-600">{selected.contact_identifier}</p>
              <p className="mt-1">
                <ChannelBadge channel={selected.channel} contactIdentifier={selected.contact_identifier} adSourceData={selected.ad_source_data as Record<string, unknown> | null} />
              </p>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Reklam / Kaynak
              </h3>
              <CrmAdSourceCard data={adSource} />
            </div>

            {isAdmin && (
              <div>
                <h3 className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <UserPlus className="h-3.5 w-3.5" />
                  Temsilciye ata
                </h3>
                <select
                  value={selected.assigned_user_id || ''}
                  onChange={(e) => {
                    const val = e.target.value || null;
                    void crmAssignConversation(selected.id, val)
                      .then((r) => {
                        setSelected(r.data);
                        toast.success(val ? 'Atandı' : 'Havuza alındı');
                        void loadList();
                      })
                      .catch((err) => toast.error(err.message));
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
                >
                  <option value="">— Atanmamış (havuz) —</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name || a.email}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {canned.length > 0 && selectedId ? (
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Hazır mesajlar
                </h3>
                <p className="mb-1.5 text-[10px] leading-snug text-slate-400">
                  Seçince yazma alanına gelir; düzenleyip siz gönderirsiniz. WhatsApp’ta 24 saati geçen konuşmalarda Meta şablonu gerekir.
                </p>
                <div className="mb-1.5 flex gap-1">
                  <select
                    value={cannedCat}
                    onChange={(e) => setCannedCat(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[11px]"
                  >
                    <option value="">Tüm kategoriler</option>
                    {CANNED_CATEGORIES.filter((cat) => canned.some((c) => c.category === cat)).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                    {[...new Set(canned.map((c) => c.category))]
                      .filter((cat) => !CANNED_CATEGORIES.includes(cat))
                      .map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                  </select>
                  <input
                    value={cannedQ}
                    onChange={(e) => setCannedQ(e.target.value)}
                    placeholder="Ara…"
                    className="w-20 rounded-lg border border-slate-200 px-1.5 py-1 text-[11px]"
                  />
                </div>
                <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
                  {canned
                    .filter((c) => !cannedCat || c.category === cannedCat)
                    .filter((c) => {
                      const q = cannedQ.trim().toLocaleLowerCase('tr');
                      return !q || `${c.category} ${c.title} ${c.body}`.toLocaleLowerCase('tr').includes(q);
                    })
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        title={c.body}
                        onClick={() => pickCanned(c.body)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-left text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <span className="mr-1 rounded bg-emerald-50 px-1 py-px text-[9px] font-semibold text-emerald-700">
                          {c.category}
                        </span>
                        {c.title}
                      </button>
                    ))}
                </div>
              </div>
            ) : null}

            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                İç not (ekip)
              </h3>
              <div className="mb-2 max-h-56 space-y-1 overflow-y-auto">
                {notes.length ? (
                  notes.map((n) => (
                    <p
                      key={n.id}
                      className={`rounded-md px-2 py-1 text-[11px] text-slate-700 ring-1 ${
                        n.source === 'pipeline'
                          ? 'bg-indigo-50/70 ring-indigo-100'
                          : 'bg-white ring-slate-100'
                      }`}
                    >
                      {n.body}
                      <span className="mt-0.5 block text-[10px] text-slate-400">
                        {formatTime(n.created_at)}
                        {/* Notun nerede alındığı belli olsun: iki ekran aynı listeyi gösteriyor */}
                        {n.source === 'pipeline' ? ' · Pipeline görüşmesi' : ''}
                      </span>
                    </p>
                  ))
                ) : (
                  <p className="text-[11px] text-slate-400">Not yok</p>
                )}
              </div>
              <div className="flex items-end gap-1">
                {/* Çok satırlı: görüşme notu tek satıra sıkışmasın */}
                <textarea
                  rows={2}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Not ekle…"
                  className="min-w-0 flex-1 resize-none rounded-lg border border-slate-200 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={!selectedId || !noteDraft.trim()}
                  onClick={() => {
                    if (!selectedId || !noteDraft.trim()) return;
                    void crmAddNote(selectedId, noteDraft.trim())
                      .then((r) => {
                        if (r.data) setNotes((prev) => [r.data, ...prev]);
                        setNoteDraft('');
                      })
                      .catch((e) => toast.error(e instanceof Error ? e.message : 'Not eklenemedi'));
                  }}
                  className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                >
                  Ekle
                </button>
              </div>
            </div>

            <div className="mb-3">
              <CrmAiConversationBar conversationId={selected.id} refreshKey={selected.last_message_at} />
            </div>

            {selected.metadata?.teacher_application ? (
              <div className="mb-3">
                <CrmTeacherApplicationBar
                  conversationId={selected.id}
                  isAdmin={isAdmin}
                  onSent={() => void loadMessages(selected.id)}
                />
              </div>
            ) : null}

            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Etiketler
              </h3>
              <div className="mb-2 flex flex-wrap gap-1">
                {(selected.metadata?.tags || []).length ? (
                  (selected.metadata?.tags || []).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      title="Kaldır"
                      onClick={() => {
                        const next = (selected.metadata?.tags || []).filter((t) => t !== tag);
                        void crmSetTags(selected.id, next)
                          .then((r) => setSelected(r.data))
                          .catch((e) => toast.error(e instanceof Error ? e.message : 'Etiket silinemedi'));
                      }}
                      className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-rose-100"
                    >
                      {tag} ×
                    </button>
                  ))
                ) : (
                  <p className="text-[11px] text-slate-400">Etiket yok</p>
                )}
              </div>
              <div className="flex gap-1">
                <input
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    const t = tagDraft.trim();
                    if (!t) return;
                    const next = [...new Set([...(selected.metadata?.tags || []), t])].slice(0, 12);
                    void crmSetTags(selected.id, next)
                      .then((r) => {
                        setSelected(r.data);
                        setTagDraft('');
                      })
                      .catch((err) => toast.error(err instanceof Error ? err.message : 'Eklenemedi'));
                  }}
                  placeholder="Etiket + Enter"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                />
              </div>
            </div>

            {leadOzet ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Kayıt kartı
                </p>
                <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                  {[
                    ['Aşama', String(leadOzet.stage || '—')],
                    ['Durum', String(leadOzet.primary_status || '—')],
                    ['Sınıf / Program', String(leadOzet.grade_program || '—')],
                    [
                      'Sıcaklık',
                      leadOzet.temperature === 'hot'
                        ? '🔥 Sıcak'
                        : leadOzet.temperature === 'cold'
                          ? '🧊 Soğuk'
                          : '🌤️ Ilık'
                    ],
                    ['Veli', String(leadOzet.parent_full_name || '—')],
                    [
                      'Sonraki aksiyon',
                      leadOzet.next_action_at
                        ? new Date(String(leadOzet.next_action_at)).toLocaleString('tr-TR')
                        : '—'
                    ]
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-slate-400">{k}</dt>
                      <dd className="font-medium text-slate-800">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}

            {/* Pipeline işlemleri: aşama ve alarm — kişiyle konuşurken buradan */}
            {selected.lead_id && leadOzet ? (
              <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-2.5">
                <label className="block text-[11px] font-medium text-slate-600">
                  Aşama
                  <select
                    disabled={leadBusy}
                    value={String(leadOzet.stage || '')}
                    onChange={(e) => void asamaDegistir(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs disabled:opacity-60"
                  >
                    {Object.entries(STAGE_LABELS).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <p className="mb-1 text-[11px] font-medium text-slate-600">Alarm kur</p>
                  <div className="flex gap-1">
                    <input
                      type="datetime-local"
                      value={alarmAt}
                      onChange={(e) => setAlarmAt(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!alarmAt || leadBusy}
                      onClick={() => void alarmKur()}
                      className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      Kur
                    </button>
                  </div>
                  {leadOzet.next_action_at ? (
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Sıradaki: {new Date(String(leadOzet.next_action_at)).toLocaleString('tr-TR')}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}

            {selected.lead_id && (
              <p className="text-xs text-slate-500">
                Kayıt:{' '}
                <Link
                  to={`/crm?rt_lead=${encodeURIComponent(selected.lead_id)}`}
                  className="font-medium text-emerald-700 underline"
                >
                  Hunide aç
                </Link>
              </p>
            )}
          </div>
        ) : (
          <p className="p-4 text-xs text-slate-400">Detay için konuşma seçin</p>
        )}
      </aside>
      </div>

      <CrmTemplateSendPreviewModal
        open={Boolean(pendingTpl)}
        template={pendingTpl}
        params={tplParams}
        channel={selected?.channel || 'whatsapp'}
        sending={sending}
        onParams={setTplParams}
        onClose={() => {
          setPendingTpl(null);
          setTplParams([]);
        }}
        onConfirm={() => {
          if (pendingTpl) void onSendTemplate(pendingTpl, tplParams);
        }}
      />
    </div>
  );
}
