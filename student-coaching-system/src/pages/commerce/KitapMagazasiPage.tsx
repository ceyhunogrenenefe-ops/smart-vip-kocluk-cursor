/**
 * Öğrenci/Veli Kitap Mağazası
 * Sekmeler: Tüm Kitaplar | Önerilen | Sınıf Paketleri | Atanmış | (personel) Mağaza Siparişleri
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Gift,
  Eye,
  LayoutGrid,
  List,
  Loader2,
  Package,
  Pencil,
  Link2,
  Search,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  csAddToCart,
  csGetAssigned,
  csGetCart,
  csGetSettings,
  csListBrowse,
  csListCatalog,
  csListPackages,
  csStaffAssign,
  csStaffCreatePackage,
  csStaffDeleteOrders,
  csStaffDeletePackage,
  csStaffListOrders,
  csStaffRoster,
  csStaffSetPackageItems,
  csStaffUpdatePackage,
  type CatalogListParams,
  type StaffRosterClass,
  type StaffRosterStudent,
  type StaffStoreOrder,
  type StaffStoreOrderClass,
  type OfferWithBook,
  type StoreBrowseCategoryWithBooks,
  type StoreCollectionBook,
} from '../../lib/commerceStoreApi';
import { rememberStoreClass } from '../../lib/commerce/orderSinif';
import {
  copyTextToClipboard,
  kitapBookShareUrl,
  kitapPackageShareUrl
} from '../../lib/kitapShareLinks';
import type { CommerceBookPackage, CommerceSettings, CommerceStudentBookAssignment, StoreBrowseClass } from '../../types/commerce.types';
import { COMMERCE_ORDER_STATUS_LABELS, formatCommerceTry } from '../../types/commerce.types';
import { useAuth } from '../../context/AuthContext';
import BookCoverImage from '../../components/commerce/BookCoverImage';
import { GIFT_SENDER_ROLES, userHasAnyRole } from '../../config/rolePermissions';

type Tab = 'tum-kitaplar' | 'onerilen' | 'paketler' | 'atanmis' | 'siparisler';

const BASE_TABS: { key: Tab; label: string }[] = [
  { key: 'tum-kitaplar', label: 'Tüm Kitaplar' },
  { key: 'onerilen', label: 'Öğretmen Önerileri' },
  { key: 'paketler', label: 'Sınıf Paketleri' },
  { key: 'atanmis', label: 'Atanmış Kitaplarım' },
];

function paymentMethodLabel(method?: string | null) {
  const m = String(method || '').toLowerCase();
  if (m === 'iban') return 'IBAN';
  if (m === 'paytr' || m === 'garanti') return 'Kart';
  return method || '—';
}

/**
 * Hangi sanal POS kullanildi. Onceki surumde "Kart" yaziyordu ve PayTR ile
 * Garanti ayirt edilemiyordu; mutabakat icin saglayicinin adi gerekli.
 */
const POS_ETIKET: Record<string, string> = {
  paytr: 'PayTR',
  garanti: 'Garanti',
  ziraat: 'Ziraat',
  iban: 'Havale / EFT',
};

function posEtiketi(saglayici?: string | null): string {
  const k = String(saglayici || '').toLowerCase();
  return POS_ETIKET[k] || (saglayici ? String(saglayici) : '—');
}

const POS_RENK: Record<string, string> = {
  paytr: 'bg-sky-100 text-sky-800',
  garanti: 'bg-emerald-100 text-emerald-800',
  ziraat: 'bg-red-100 text-red-800',
  iban: 'bg-slate-100 text-slate-700',
};

function PosRozeti({ saglayici }: { saglayici?: string | null }) {
  const k = String(saglayici || '').toLowerCase();
  if (!k) return <span className="text-gray-400">—</span>;
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
        POS_RENK[k] || 'bg-gray-100 text-gray-700'
      }`}
    >
      {posEtiketi(k)}
    </span>
  );
}

function OrderStatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    paid: 'bg-blue-100 text-blue-800',
    confirmed: 'bg-teal-100 text-teal-800',
    preparing: 'bg-indigo-100 text-indigo-800',
    shipped: 'bg-violet-100 text-violet-800',
    delivered: 'bg-emerald-100 text-emerald-800',
    cancelled: 'bg-red-100 text-red-700',
    pending_payment: 'bg-amber-100 text-amber-800',
    refunded: 'bg-red-50 text-red-600',
    payment_failed: 'bg-red-50 text-red-600',
  };
  const label = COMMERCE_ORDER_STATUS_LABELS[status as keyof typeof COMMERCE_ORDER_STATUS_LABELS] ?? status;
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${colors[status] ?? 'bg-gray-100 text-gray-600'}`}>
      {label}
    </span>
  );
}

/** Koç / öğretmen: kendi öğrencilerinin mağaza siparişleri */
function StaffOrdersTab() {
  const [orders, setOrders] = useState<StaffStoreOrder[]>([]);
  const [classes, setClasses] = useState<StaffStoreOrderClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState('');
  const [filterClassId, setFilterClassId] = useState('');
  const [filterClassLevel, setFilterClassLevel] = useState('');
  const [filterPos, setFilterPos] = useState('');
  const [posSecenekleri, setPosSecenekleri] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'coach' | 'institution'>('coach');
  const [studentCount, setStudentCount] = useState(0);
  /** Kapsamdaki gercek siparis sayisi — limit yuzunden kesilen var mi */
  const [toplamSiparis, setToplamSiparis] = useState(0);
  const [misafirSayisi, setMisafirSayisi] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (params: {
    status?: string;
    search?: string;
    class_id?: string;
    class_level?: string;
    payment_provider?: string;
  }) => {
    setLoading(true);
    try {
      const r = await csStaffListOrders({
        status: params.status || undefined,
        search: params.search || undefined,
        class_id: params.class_id || undefined,
        class_level: params.class_level || undefined,
        payment_provider: params.payment_provider || undefined,
        // 100 sabitti ve 132 siparisin 32'si sessizce dusuyordu
        limit: 300,
      });
      setOrders(r.orders || []);
      setClasses(r.classes || []);
      setScope(r.scope);
      // Secenekler filtreyle daralmasin: yalniz filtre yokken tazelenir
      if (!params.payment_provider && Array.isArray(r.payment_providers)) {
        setPosSecenekleri(r.payment_providers);
      }
      setStudentCount(r.student_count ?? 0);
      setToplamSiparis(r.total_in_scope ?? (r.orders || []).length);
      setMisafirSayisi(r.guest_count ?? 0);
      setSelectedIds(new Set());
    } catch (e: unknown) {
      toast.error((e as Error).message);
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      load({
        status: filterStatus || undefined,
        search: search.trim() || undefined,
        class_id: filterClassId || undefined,
        class_level: filterClassLevel || undefined,
        payment_provider: filterPos || undefined,
      });
    }, 300);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [filterStatus, filterClassId, filterClassLevel, filterPos, search, load]);

  const classLevels = useMemo(() => {
    const set = new Set<string>();
    for (const c of classes) {
      if (c.class_level) set.add(String(c.class_level));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  }, [classes]);

  const allSelected = orders.length > 0 && orders.every((o) => selectedIds.has(o.id));
  const someSelected = selectedIds.size > 0;

  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(orders.map((o) => o.id)));
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const deleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    if (!confirm(`${ids.length} siparişi silmek istediğinize emin misiniz? Ödenmiş siparişler atlanır.`)) return;
    setBulkBusy(true);
    try {
      const r = await csStaffDeleteOrders(ids);
      const skippedPaid = (r.skipped || []).filter((s) => s.reason === 'ödenmiş').length;
      if (r.deleted_count > 0) {
        toast.success(
          skippedPaid
            ? `${r.deleted_count} silindi · ${skippedPaid} ödenmiş atlandı`
            : `${r.deleted_count} sipariş silindi`
        );
      } else if (skippedPaid) {
        toast.error('Ödenmiş siparişler silinemez');
      } else {
        toast.error('Sipariş silinemedi');
      }
      await load({
        status: filterStatus || undefined,
        search: search.trim() || undefined,
        class_id: filterClassId || undefined,
        class_level: filterClassLevel || undefined,
      });
    } catch (e: unknown) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">
            Mağaza siparişleri{' '}
            <span className="text-sm font-normal text-gray-500" data-test="siparis-sayaci">
              ({orders.length === toplamSiparis ? toplamSiparis : `${orders.length} / ${toplamSiparis}`})
            </span>
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            {scope === 'coach'
              ? `Koç listenizdeki ${studentCount} öğrencinin siparişleri`
              : `Kapsamdaki ${studentCount} öğrencinin siparişleri`}
            {misafirSayisi > 0 ? ` + öğrenciye bağlı olmayan ${misafirSayisi} sipariş` : ''}.
            {orders.length < toplamSiparis
              ? ` Listede ilk ${orders.length} kayıt var; daraltmak için filtre kullanın.`
              : ''}
            {' '}Soldan seçip toplu silebilirsiniz (ödenmişler hariç).
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {someSelected && (
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void deleteSelected()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {bulkBusy ? 'Siliniyor…' : `Seçilenleri sil (${selectedIds.size})`}
            </button>
          )}
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
            <input
              className="pl-8 pr-3 py-1.5 border rounded-lg text-sm w-44 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              placeholder="Sipariş no / öğrenci / müşteri"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="border rounded-lg text-sm px-2 py-1.5 focus:outline-none max-w-[11rem]"
            value={filterClassId}
            onChange={(e) => setFilterClassId(e.target.value)}
          >
            <option value="">Tüm sınıflar</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name || 'Sınıf'}{c.class_level ? ` (${c.class_level})` : ''}
              </option>
            ))}
          </select>
          <select
            className="border rounded-lg text-sm px-2 py-1.5 focus:outline-none"
            value={filterClassLevel}
            onChange={(e) => setFilterClassLevel(e.target.value)}
          >
            <option value="">Tüm kademeler</option>
            {classLevels.map((lv) => (
              <option key={lv} value={lv}>{classLevelLabel(lv) || lv}</option>
            ))}
          </select>
          <select
            className="border rounded-lg text-sm px-2 py-1.5 focus:outline-none"
            value={filterPos}
            onChange={(e) => setFilterPos(e.target.value)}
            data-test="pos-filtresi"
          >
            <option value="">Tüm ödeme yolları</option>
            {posSecenekleri.map((p) => (
              <option key={p} value={p}>{posEtiketi(p)}</option>
            ))}
          </select>
          <select
            className="border rounded-lg text-sm px-2 py-1.5 focus:outline-none"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="">Tüm durumlar</option>
            {Object.entries(COMMERCE_ORDER_STATUS_LABELS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center p-10"><Loader2 className="animate-spin w-6 h-6 text-gray-400" /></div>
      ) : orders.length === 0 ? (
        <div className="text-center py-14 text-gray-500 text-sm border border-dashed border-gray-200 rounded-2xl bg-white">
          Filtreye uyan mağaza siparişi yok.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-left">
              <tr>
                <th className="px-3 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    disabled={bulkBusy || !orders.length}
                    className="rounded border-gray-300"
                    aria-label="Tümünü seç"
                    title="Tümünü seç / kaldır"
                  />
                </th>
                <th className="px-4 py-3 font-medium">Sipariş</th>
                <th className="px-4 py-3 font-medium">Öğrenci</th>
                <th className="px-4 py-3 font-medium">Sınıf</th>
                <th className="px-4 py-3 font-medium">Müşteri</th>
                <th className="px-4 py-3 font-medium">Toplam</th>
                <th className="px-4 py-3 font-medium">Ödeme</th>
                <th className="px-4 py-3 font-medium">Durum</th>
                <th className="px-4 py-3 font-medium">Tarih</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const items = o.commerce_order_items || [];
                const open = expanded === o.id;
                const checked = selectedIds.has(o.id);
                return (
                  <React.Fragment key={o.id}>
                    <tr className={`border-t border-gray-100 hover:bg-gray-50/80 ${checked ? 'bg-red-50/40' : ''}`}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(o.id)}
                          disabled={bulkBusy}
                          className="rounded border-gray-300"
                          aria-label={`${o.order_number} seç`}
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-medium">{o.order_number}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{o.student_name || '—'}</div>
                        {o.student_class_level && (
                          <div className="text-[11px] text-gray-500">{o.student_class_level}. sınıf</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-700">{o.class_name || '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span>{o.customer_name ?? '—'}</span>
                          {o.misafir_siparis ? (
                            <span
                              className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800"
                              title={
                                o.misafir_atif === 'kurum'
                                  ? 'Öğrenci hesabına bağlı değil; kuruma kayıtlı sipariş'
                                  : o.misafir_atif === 'eposta'
                                    ? 'Öğrenci hesabına bağlı değil; e-posta ile eşleşti'
                                    : 'Öğrenci hesabına bağlı değil; telefon ile eşleşti'
                              }
                              data-test="misafir-rozeti"
                            >
                              Misafir
                            </span>
                          ) : null}
                        </div>
                        {o.customer_phone && <div className="text-[11px] text-gray-500">{o.customer_phone}</div>}
                      </td>
                      <td className="px-4 py-3 font-medium">{formatCommerceTry(o.total_kurus)}</td>
                      <td className="px-4 py-3 text-xs" data-test="odeme-hucresi">
                        <PosRozeti saglayici={o.payment_provider} />
                        {o.receipt_url && (
                          <a
                            href={o.receipt_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline mt-0.5"
                          >
                            <Eye className="w-3 h-3" /> Dekont
                          </a>
                        )}
                      </td>
                      <td className="px-4 py-3"><OrderStatusBadge status={o.status} /></td>
                      <td className="px-4 py-3 text-gray-500 whitespace-nowrap">
                        {new Date(o.created_at).toLocaleDateString('tr-TR')}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setExpanded(open ? null : o.id)}
                          className="text-xs font-semibold text-indigo-700 hover:underline"
                        >
                          {open ? 'Gizle' : `Ürünler (${items.length})`}
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-indigo-50/40 border-t border-indigo-50">
                        <td colSpan={10} className="px-4 py-3">
                          <ul className="space-y-1.5 text-xs text-gray-700">
                            {items.length === 0 && <li className="text-gray-400">Kalem yok</li>}
                            {items.map((it) => (
                              <li key={it.id} className="flex flex-wrap gap-x-3 gap-y-0.5">
                                <span className="font-medium">{it.title_snapshot || 'Ürün'}</span>
                                <span className="text-gray-500">×{it.quantity}</span>
                                <span>{formatCommerceTry((it.unit_price_kurus || 0) * (it.quantity || 1))}</span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Yardımcı bileşenler ────────────────────────────────────────────

function DiscountBadge({ original, current }: { original: number | null; current: number }) {
  if (!original || original <= current) return null;
  const pct = Math.round((1 - current / original) * 100);
  return (
    <span className="absolute top-2 left-2 bg-red-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full">
      %{pct}
    </span>
  );
}

function CartButton({ offerId, stock, onAdded }: { offerId: string; stock: number; onAdded?: () => void }) {
  const [loading, setLoading] = useState(false);
  const [added, setAdded] = useState(false);
  const { effectiveUser } = useAuth();

  const handle = async () => {
    if (!effectiveUser) { toast.error('Sepete eklemek için giriş yapın'); return; }
    setLoading(true);
    try {
      await csAddToCart(offerId, undefined, 1);
      setAdded(true);
      onAdded?.();
      toast.success('Sepete eklendi');
      setTimeout(() => setAdded(false), 2000);
    } catch (e: unknown) { toast.error((e as Error).message); }
    finally { setLoading(false); }
  };

  if (stock === 0) return <span className="text-xs text-gray-400">Stok Yok</span>;
  return (
    <button
      onClick={handle}
      disabled={loading}
      className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-colors ${
        added
          ? 'bg-green-500 text-white'
          : 'bg-indigo-600 text-white hover:bg-indigo-700'
      } disabled:opacity-50`}
    >
      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : added ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ShoppingCart className="w-3.5 h-3.5" />}
      {added ? 'Eklendi' : 'Sepete Ekle'}
    </button>
  );
}

function BookCard({
  offer,
  onCartChange,
  canBuy = true,
  staffSelect = false,
  selected = false,
  onToggleSelect,
  showShareLink = false,
}: {
  offer: OfferWithBook;
  onCartChange?: () => void;
  canBuy?: boolean;
  staffSelect?: boolean;
  selected?: boolean;
  onToggleSelect?: (bookId: string) => void;
  showShareLink?: boolean;
}) {
  const navigate = useNavigate();
  const book = offer.commerce_books;
  if (!book) return null;

  const copyShare = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await copyTextToClipboard(kitapBookShareUrl(book.slug));
      toast.success('Veli kitap linki kopyalandı');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kopyalanamadı');
    }
  };

  return (
    <div
      className={`bg-white rounded-2xl border overflow-hidden hover:shadow-md transition-shadow cursor-pointer ${
        selected ? 'border-indigo-500 ring-2 ring-indigo-200' : 'border-gray-200'
      }`}
      onClick={() => navigate(`/kitap-magazasi/${book.slug}`)}
    >
      <div className="relative">
        <div className="aspect-[3/4] bg-gray-100 flex items-center justify-center overflow-hidden">
          <BookCoverImage src={book.cover_image_url} alt={book.title} className="w-full h-full" fit="contain" />
        </div>
        <DiscountBadge original={offer.compare_at_price_kurus} current={offer.price_kurus} />
        {offer.teacher_recommended && (
          <span className="absolute top-2 right-2 bg-yellow-400 text-yellow-900 text-xs font-bold px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
            <Star className="w-3 h-3" /> Önerilen
          </span>
        )}
        {offer.is_new_arrival && !offer.teacher_recommended && (
          <span className="absolute top-2 right-2 bg-blue-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full">
            Yeni
          </span>
        )}
        {staffSelect && (
          <label
            className="absolute bottom-2 left-2 bg-white/95 border border-indigo-200 rounded-lg px-2 py-1 flex items-center gap-1 text-[11px] font-medium text-indigo-700 shadow-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect?.(book.id)}
            />
            Seç
          </label>
        )}
      </div>
      <div className="p-3">
        <div className="font-semibold text-sm leading-tight line-clamp-2 min-h-[2.5rem]">{book.title}</div>
        <div className="text-xs text-gray-500 mt-0.5">{book.author ?? offer.commerce_vendors.name}</div>
        {book.publisher && <div className="text-xs text-gray-400">{book.publisher}</div>}
        {typeof book.metadata?.fascicle_count === 'number' && (
          <div className="text-xs text-indigo-600 mt-0.5">{book.metadata.fascicle_count} fasikül</div>
        )}
        <div className="mt-2 flex items-center justify-between">
          <div>
            {offer.unpriced || offer.price_kurus <= 0 ? (
              <span className="text-xs font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Fiyat yakında</span>
            ) : (
              <>
                <span className="text-base font-bold text-indigo-700">{formatCommerceTry(offer.price_kurus)}</span>
                {offer.compare_at_price_kurus && offer.compare_at_price_kurus > offer.price_kurus && (
                  <span className="ml-1.5 text-xs text-gray-400 line-through">{formatCommerceTry(offer.compare_at_price_kurus)}</span>
                )}
              </>
            )}
          </div>
          {!offer.unpriced && offer.price_kurus > 0 && (
            <div className="flex items-center gap-1 text-xs text-gray-400">
              <Truck className="w-3 h-3" />
              {offer.shipping_days}g
            </div>
          )}
        </div>
        {canBuy && !offer.unpriced && offer.price_kurus > 0 && (
          <div className="mt-2" onClick={(e) => e.stopPropagation()}>
            <CartButton offerId={offer.id} stock={offer.stock_quantity} onAdded={onCartChange} />
          </div>
        )}
        {showShareLink && book.slug ? (
          <button
            type="button"
            onClick={(e) => void copyShare(e)}
            className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-white"
            title="Veliye atmak için paylaşım linkini kopyala"
          >
            <Link2 className="h-3.5 w-3.5" /> Linki kopyala
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ─── Filtre panel ────────────────────────────────────────────────────
const SUBJECTS = ['Matematik', 'Türkçe', 'Fen Bilimleri', 'İngilizce', 'Din Kültürü ve Ahlak Bilgisi', 'T.C. İnkılap Tarihi ve Atatürkçülük', 'Sosyal Bilgiler', 'Fizik', 'Kimya', 'Biyoloji'];
const STORE_KINDS = [
  { key: 'egitim-setleri', label: 'Eğitim Setleri' },
  { key: 'soru-bankalari', label: 'Soru Bankaları' },
  { key: 'denemeler', label: 'Denemeler' },
];

function isLgs8ClassLevel(value: unknown): boolean {
  if (value == null || value === '') return false;
  const s = String(value).trim().toLocaleUpperCase('tr');
  if (s === 'LGS' || s === '8' || s.startsWith('8.') || s.startsWith('8 ')) return true;
  return parseInt(String(value), 10) === 8;
}

function classKeysEqual(a: string, b: string) {
  const left = String(a ?? '').trim().toLocaleUpperCase('tr');
  const right = String(b ?? '').trim().toLocaleUpperCase('tr');
  if (!left || !right) return false;
  if (left === right) return true;
  const ln = parseInt(left, 10);
  const rn = parseInt(right, 10);
  if (/^\d+$/.test(left) && Number.isFinite(rn) && ln === rn) return true;
  if (/^\d+$/.test(right) && Number.isFinite(ln) && ln === rn) return true;
  return false;
}

function kurusToTlInput(kurus: number) {
  if (!(Number(kurus) > 0)) return '';
  const tl = Number(kurus) / 100;
  return Number.isInteger(tl) ? String(tl) : String(Math.round(tl * 100) / 100);
}

function sumSelectedBookPrices(offers: OfferWithBook[], bookIds: string[]) {
  const want = new Set(bookIds);
  const best = new Map<string, number>();
  for (const o of offers) {
    const id = o.commerce_books?.id;
    const price = Number(o.price_kurus) || 0;
    if (!id || !want.has(id) || price <= 0 || o.unpriced) continue;
    const prev = best.get(id);
    if (prev == null || price < prev) best.set(id, price);
  }
  let total = 0;
  for (const p of best.values()) total += p;
  return { total, pricedCount: best.size };
}

function classLevelLabel(value: string | null | undefined) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (/^\d+$/.test(s)) return `${s}. Sınıf`;
  return s;
}

function studentMatchesClass(studentLevel: unknown, classKey: string) {
  if (studentLevel == null || studentLevel === '') return false;
  if (classKeysEqual(String(studentLevel), classKey)) return true;
  if (isLgs8ClassLevel(studentLevel) && (classKeysEqual(classKey, '8') || classKeysEqual(classKey, 'LGS'))) return true;
  return false;
}

function categoryBelongsToClass(cat: { class_keys?: string[] }, classKey: string) {
  const keys = cat.class_keys ?? [];
  if (keys.some((k) => classKeysEqual(k, classKey))) return true;
  if (isLgs8ClassLevel(classKey) && keys.some((k) => isLgs8ClassLevel(k))) return true;
  return false;
}

function CollectionBookCard({ book }: { book: StoreCollectionBook }) {
  const navigate = useNavigate();
  const offer = (book.commerce_vendor_offers ?? []).find((o) => Number(o.price_kurus) > 0) ?? book.commerce_vendor_offers?.[0];
  const fascicle = book.metadata?.fascicle_count;
  return (
    <div
      className="bg-white rounded-2xl border border-gray-200 overflow-hidden hover:shadow-md transition-shadow cursor-pointer"
      onClick={() => navigate(`/kitap-magazasi/${book.slug}`)}
    >
      <div className="aspect-[3/4] bg-gray-100 flex items-center justify-center overflow-hidden">
        <BookCoverImage src={book.cover_image_url} alt={book.title} className="w-full h-full" fit="cover" />
      </div>
      <div className="p-3">
        <div className="font-semibold text-sm leading-tight line-clamp-2 min-h-[2.5rem]">{book.title}</div>
        <div className="text-xs text-gray-400">{book.publisher}</div>
        {typeof fascicle === 'number' && <div className="text-xs text-indigo-600 mt-0.5">{fascicle} fasikül</div>}
        {book.metadata?.is_set && typeof book.metadata?.book_count === 'number' && (
          <div className="text-xs text-indigo-600 mt-0.5">
            {typeof book.metadata.set_size_label === 'string' ? book.metadata.set_size_label : `${book.metadata.book_count} kitaplık set`}
          </div>
        )}
        <div className="mt-2">
          {book.buyable && offer ? (
            <span className="text-base font-bold text-indigo-700">{formatCommerceTry(offer.price_kurus)}</span>
          ) : (
            <span className="text-xs font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Fiyat yakında</span>
          )}
        </div>
        {book.buyable && offer && (
          <div className="mt-2" onClick={(e) => e.stopPropagation()}>
            <CartButton offerId={offer.id} stock={offer.stock_quantity} />
          </div>
        )}
      </div>
    </div>
  );
}

function FilterPanel({
  filters, onChange, onClose, settings
}: {
  filters: CatalogListParams;
  onChange: (f: CatalogListParams) => void;
  onClose: () => void;
  settings: CommerceSettings | null;
}) {
  const [local, setLocal] = useState(filters);
  const apply = () => { onChange(local); onClose(); };
  const reset = () => { setLocal({}); onChange({}); onClose(); };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-sm p-5 shadow-xl">
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-semibold text-gray-800">Filtrele</h3>
          <button onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Ders</label>
            <select
              className="border rounded-lg px-3 py-2 text-sm w-full"
              value={local.subject ?? ''}
              onChange={(e) => setLocal({ ...local, subject: e.target.value || undefined })}
            >
              <option value="">Tüm Dersler</option>
              {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Fiyat Aralığı</label>
            <div className="flex gap-2 items-center">
              <input
                type="number" placeholder="Min ₺" className="border rounded-lg px-2 py-1.5 text-sm w-1/2"
                value={local.price_min !== undefined ? local.price_min / 100 : ''}
                onChange={(e) => setLocal({ ...local, price_min: e.target.value ? Math.round(parseFloat(e.target.value) * 100) : undefined })}
              />
              <span className="text-gray-400">–</span>
              <input
                type="number" placeholder="Max ₺" className="border rounded-lg px-2 py-1.5 text-sm w-1/2"
                value={local.price_max !== undefined ? local.price_max / 100 : ''}
                onChange={(e) => setLocal({ ...local, price_max: e.target.value ? Math.round(parseFloat(e.target.value) * 100) : undefined })}
              />
            </div>
          </div>
          <div className="space-y-2">
            {([
              ['teacher_recommended', '⭐ Öğretmen Önerileri'],
              ['is_featured', '🔥 Öne Çıkanlar'],
              ['is_bestseller', '📈 Çok Satanlar'],
              ['is_new_arrival', '✨ Yeni Gelenler'],
            ] as [keyof CatalogListParams, string][]).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="rounded"
                  checked={Boolean(local[key])}
                  onChange={(e) => setLocal({ ...local, [key]: e.target.checked || undefined })}
                />
                {label}
              </label>
            ))}
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Sırala</label>
            <select
              className="border rounded-lg px-3 py-2 text-sm w-full"
              value={local.sort ?? 'newest'}
              onChange={(e) => setLocal({ ...local, sort: e.target.value as CatalogListParams['sort'] })}
            >
              <option value="newest">Yeniden Eskiye</option>
              <option value="price_asc">Fiyat: Düşükten Yükseğe</option>
              <option value="price_desc">Fiyat: Yüksekten Düşüğe</option>
            </select>
          </div>
        </div>
        <div className="flex gap-2 mt-5">
          <button onClick={reset} className="flex-1 border border-gray-300 text-gray-600 text-sm py-2 rounded-lg">Sıfırla</button>
          <button onClick={apply} className="flex-1 bg-indigo-600 text-white text-sm py-2 rounded-lg">Uygula</button>
        </div>
      </div>
    </div>
  );
}

// ─── Paketler sekmesi ────────────────────────────────────────────────
type PackageItemRow = {
  book_id?: string;
  is_required?: boolean;
  commerce_books?: { id?: string; title?: string; cover_image_url?: string | null } | null;
};

function packageItemsOf(pkg: CommerceBookPackage): PackageItemRow[] {
  return ((pkg as unknown as { commerce_book_package_items?: PackageItemRow[] }).commerce_book_package_items ?? []);
}

function packageCoverUrls(items: PackageItemRow[]) {
  return items
    .map((it) => ({
      url: String(it.commerce_books?.cover_image_url || '').trim(),
      title: it.commerce_books?.title || 'Kitap',
    }))
    .filter((c) => c.url);
}

/** Seçilen kitap / set kapakları FULL PAKET görselinde yan yana. */
function PackageCoverStrip({
  items,
  name,
  compact = false,
}: {
  items: PackageItemRow[];
  name: string;
  compact?: boolean;
}) {
  const covers = packageCoverUrls(items);
  if (!covers.length) {
    return (
      <div className={`relative ${compact ? 'h-28' : 'h-44 md:h-52'} bg-gradient-to-br from-indigo-100 to-purple-100 flex items-center justify-center`}>
        <BookOpen className={compact ? 'w-10 h-10 text-indigo-300' : 'w-16 h-16 text-indigo-300'} />
      </div>
    );
  }
  return (
    <div className={`relative ${compact ? 'h-28' : 'h-44 md:h-52'} bg-gradient-to-br from-slate-800 via-indigo-900 to-violet-900 overflow-hidden`}>
      <div className="absolute inset-0 flex">
        {covers.map((c, i) => (
          <div key={`${c.url}-${i}`} className="relative min-w-0 flex-1 h-full border-r border-white/10 last:border-r-0">
            <img
              src={c.url}
              alt={c.title}
              className="w-full h-full object-cover"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
              }}
            />
          </div>
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/55 to-transparent pointer-events-none" />
      <div className="absolute bottom-2 left-2 right-2 flex items-end justify-between gap-2">
        <span className="text-[10px] font-bold tracking-wide text-white/95 bg-black/35 backdrop-blur-sm px-2 py-0.5 rounded-full">
          {covers.length} kitap
        </span>
      </div>
      <span className="sr-only">{name}</span>
    </div>
  );
}

function PackageEditModal({
  pkg,
  onClose,
  onSaved,
}: {
  pkg: CommerceBookPackage;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initialItems = packageItemsOf(pkg);
  const [name, setName] = useState(pkg.name);
  const [desc, setDesc] = useState(pkg.description || '');
  const [classLevel, setClassLevel] = useState(pkg.class_level || '');
  const [priceTl, setPriceTl] = useState(pkg.price_kurus > 0 ? String(pkg.price_kurus / 100) : '');
  const [items, setItems] = useState<{ id: string; title: string; cover?: string | null }[]>(
    initialItems
      .map((it) => ({
        id: String(it.book_id || it.commerce_books?.id || ''),
        title: it.commerce_books?.title || 'Kitap',
        cover: it.commerce_books?.cover_image_url || null,
      }))
      .filter((it) => it.id)
  );
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<OfferWithBook[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) { setHits([]); return; }
    const t = setTimeout(() => {
      setSearching(true);
      csListCatalog({ search: q, limit: 12 })
        .then((r) => setHits(r.offers ?? []))
        .catch((e: Error) => toast.error(e.message))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const addBook = (offer: OfferWithBook) => {
    const id = offer.commerce_books?.id;
    const title = offer.commerce_books?.title;
    if (!id) return;
    setItems((prev) => (prev.some((x) => x.id === id) ? prev : [...prev, { id, title: title || 'Kitap', cover: offer.commerce_books?.cover_image_url || null }]));
    setSearch('');
    setHits([]);
  };

  const save = async () => {
    if (!name.trim()) { toast.error('Paket adı gerekli'); return; }
    if (!items.length) { toast.error('Pakette en az bir kitap olmalı'); return; }
    const priceTlTrim = priceTl.trim();
    const price_kurus = priceTlTrim ? Math.round(parseFloat(priceTlTrim.replace(',', '.')) * 100) : 0;
    if (priceTlTrim && (!Number.isFinite(price_kurus) || price_kurus < 0)) {
      toast.error('Geçerli bir fiyat yazın veya boş bırakın');
      return;
    }
    setSaving(true);
    try {
      const patch: Parameters<typeof csStaffUpdatePackage>[0] = {
        id: pkg.id,
        name: name.trim(),
        description: desc.trim() || null,
        class_level: classLevel || null,
      };
      if (priceTlTrim) patch.price_kurus = price_kurus;
      await csStaffUpdatePackage(patch);
      const itemsRes = await csStaffSetPackageItems({
        package_id: pkg.id,
        book_ids: items.map((it) => it.id),
        auto_sum: !priceTlTrim,
      });
      const summed = Number(itemsRes.price_kurus) || 0;
      toast.success(summed > 0 && !priceTlTrim
        ? `Paket güncellendi — ${formatCommerceTry(summed)}`
        : 'Paket güncellendi');
      onSaved();
      onClose();
    } catch (e: unknown) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`“${pkg.name}” paketini silmek istiyor musunuz?`)) return;
    setDeleting(true);
    try {
      await csStaffDeletePackage(pkg.id);
      toast.success('Paket silindi');
      onSaved();
      onClose();
    } catch (e: unknown) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 shadow-xl">
        <div className="flex justify-between items-center mb-3">
          <h3 className="font-semibold text-gray-800">Sınıf paketini düzelt</h3>
          <button type="button" onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <div className="rounded-xl overflow-hidden mb-3 border border-gray-100">
          <PackageCoverStrip
            compact
            name={name}
            items={items.map((it) => ({ commerce_books: { id: it.id, title: it.title, cover_image_url: it.cover } }))}
          />
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Paket adı</label>
            <input className="border rounded-lg px-3 py-2 text-sm w-full" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Açıklama</label>
            <textarea className="border rounded-lg px-3 py-2 text-sm w-full" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Kademe</label>
            <select className="border rounded-lg px-3 py-2 text-sm w-full" value={classLevel} onChange={(e) => setClassLevel(e.target.value)}>
              <option value="">Kademe yok</option>
              {['5', '6', '7', 'LGS', '9', '10', '11', '12', 'YKS'].map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Paket fiyatı (₺) — boş = kitapları otomatik topla</label>
            <input className="border rounded-lg px-3 py-2 text-sm w-full" inputMode="decimal" value={priceTl} onChange={(e) => setPriceTl(e.target.value)} placeholder="Otomatik toplam" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Kitaplar ({items.length})</label>
            <div className="border rounded-lg divide-y max-h-40 overflow-y-auto">
              {items.map((it) => (
                <div key={it.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="flex-1 truncate">{it.title}</span>
                  <button type="button" className="text-red-500 text-xs" onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}>Çıkar</button>
                </div>
              ))}
              {items.length === 0 && <div className="px-3 py-2 text-xs text-gray-400">Kitap yok</div>}
            </div>
            <input
              className="border rounded-lg px-3 py-2 text-sm w-full mt-2"
              placeholder="Kitap ara ve ekle"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {searching && <div className="text-xs text-gray-400 mt-1">Aranıyor…</div>}
            {hits.length > 0 && (
              <div className="border rounded-lg divide-y mt-1 max-h-36 overflow-y-auto">
                {hits.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    className="w-full text-left px-3 py-1.5 text-sm hover:bg-indigo-50"
                    onClick={() => addBook(o)}
                  >
                    {o.commerce_books?.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-5">
          <button type="button" onClick={remove} disabled={deleting || saving} className="text-sm text-red-600 px-3 py-2">
            {deleting ? 'Siliniyor…' : 'Paketi sil'}
          </button>
          <button type="button" onClick={onClose} className="ml-auto border border-gray-300 text-gray-600 text-sm px-4 py-2 rounded-lg">Vazgeç</button>
          <button type="button" onClick={save} disabled={saving} className="bg-indigo-600 text-white text-sm px-4 py-2 rounded-lg disabled:opacity-50">
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </div>
    </div>
  );
}

function PaketlerTab({ classLevel, staffRole }: { classLevel?: string; staffRole?: boolean }) {
  const [packages, setPackages] = useState<CommerceBookPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CommerceBookPackage | null>(null);
  const { effectiveUser } = useAuth();
  const navigate = useNavigate();
  // Hediye: admin / süper admin / CRM temsilcisi. Paket sepete eklenir, sepette hediye seçili açılır.
  const canGift = userHasAnyRole(effectiveUser, GIFT_SENDER_ROLES);

  const reload = useCallback(() => {
    setLoading(true);
    csListPackages(classLevel)
      .then((r) => setPackages(r.packages))
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, [classLevel]);

  useEffect(() => { reload(); }, [reload]);

  const handleAddPackage = async (pkgId: string) => {
    if (!effectiveUser) { toast.error('Sepete eklemek için giriş yapın'); return; }
    setAddingId(pkgId);
    try {
      await csAddToCart(undefined, pkgId, 1);
      toast.success('Paket sepete eklendi');
    } catch (e: unknown) { toast.error((e as Error).message); }
    finally { setAddingId(null); }
  };

  const handleGiftPackage = async (pkgId: string) => {
    setAddingId(pkgId);
    try {
      await csAddToCart(undefined, pkgId, 1);
      toast.success('Hediye sepetine eklendi');
      navigate('/sepet?hediye=1');
    } catch (e: unknown) {
      toast.error((e as Error).message);
      setAddingId(null);
    }
  };

  if (loading) return <div className="flex justify-center p-10"><Loader2 className="animate-spin w-6 h-6 text-gray-400" /></div>;
  if (packages.length === 0) return (
    <div className="text-center py-12 text-gray-400">
      <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
      <p className="text-sm">Henüz aktif paket yok</p>
      {staffRole && <p className="text-xs mt-1">Tüm Kitaplar’dan kitap seçip “Sınıf paketi oluştur” deyin</p>}
    </div>
  );

  return (
    <>
      {staffRole && (
        <p className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2 mb-3">
          Yanlış paket: karttaki <b>Düzenle</b> ile düzeltin. Veliye göndermek için <b>Link</b> ile paylaşım URL’sini kopyalayın — veli giriş yapmadan satın alabilir.
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {packages.map((pkg) => {
          const items = packageItemsOf(pkg);
          return (
            <div key={pkg.id} className="bg-white border border-gray-200 rounded-2xl overflow-hidden hover:shadow-md transition-shadow">
              <div className="relative">
                <PackageCoverStrip items={items} name={pkg.name} />
                {pkg.compare_at_price_kurus && pkg.compare_at_price_kurus > pkg.price_kurus && (
                  <span className="absolute top-2 left-2 bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                    %{Math.round((1 - pkg.price_kurus / pkg.compare_at_price_kurus) * 100)} İndirim
                  </span>
                )}
              </div>
              <div className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-base">{pkg.name}</div>
                  <div className="flex flex-shrink-0 items-center gap-1">
                    {pkg.slug ? (
                      <button
                        type="button"
                        onClick={() => {
                          void (async () => {
                            try {
                              await copyTextToClipboard(kitapPackageShareUrl(pkg.slug));
                              toast.success('Veli paket linki kopyalandı');
                            } catch (e) {
                              toast.error(e instanceof Error ? e.message : 'Kopyalanamadı');
                            }
                          })();
                        }}
                        className="flex items-center gap-1 text-xs font-medium text-emerald-800 bg-emerald-50 px-2 py-1 rounded-lg"
                        title="Veliye WhatsApp için paylaşım linki"
                      >
                        <Link2 className="w-3 h-3" /> Link
                      </button>
                    ) : null}
                    {canGift && (
                      <button
                        type="button"
                        onClick={() => void handleGiftPackage(pkg.id)}
                        disabled={addingId === pkg.id}
                        className="flex items-center gap-1 text-xs font-medium text-rose-700 bg-rose-50 px-2 py-1 rounded-lg"
                        title="Hediye sepetine ekle — sepette öğrenciyi seçip tek siparişte gönderin"
                      >
                        <Gift className="w-3 h-3" /> Hediye
                      </button>
                    )}
                    {staffRole && (
                      <button
                        type="button"
                        onClick={() => setEditing(pkg)}
                        className="flex items-center gap-1 text-xs font-medium text-indigo-700 bg-indigo-50 px-2 py-1 rounded-lg"
                      >
                        <Pencil className="w-3 h-3" /> Düzenle
                      </button>
                    )}
                  </div>
                </div>
                {pkg.class_level && <div className="text-xs text-indigo-600 font-medium mt-0.5">{classLevelLabel(pkg.class_level)}</div>}
                {pkg.description && <div className="text-sm text-gray-500 mt-1 line-clamp-2">{pkg.description}</div>}
                {items.length > 0 && (
                  <div className="mt-3 space-y-1">
                    {items.slice(0, 6).map((item, i) => (
                      <div key={i} className="flex items-center gap-1.5 text-xs text-gray-600">
                        {item.commerce_books?.cover_image_url ? (
                          <img src={item.commerce_books.cover_image_url} alt="" className="w-5 h-7 object-cover rounded-sm flex-shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3 text-green-500 flex-shrink-0" />
                        )}
                        <span className="truncate">{item.commerce_books?.title ?? '—'}</span>
                        {!item.is_required && <span className="text-gray-400">(opsiyonel)</span>}
                      </div>
                    ))}
                    {items.length > 6 && <div className="text-xs text-gray-400">+{items.length - 6} kitap daha</div>}
                  </div>
                )}
                <div className="mt-4 flex items-center justify-between">
                  <div>
                    {pkg.price_kurus > 0 ? (
                      <>
                        <span className="text-xl font-bold text-indigo-700">{formatCommerceTry(pkg.price_kurus)}</span>
                        {pkg.compare_at_price_kurus && pkg.compare_at_price_kurus > pkg.price_kurus && (
                          <span className="ml-2 text-sm text-gray-400 line-through">{formatCommerceTry(pkg.compare_at_price_kurus)}</span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Fiyat yakında</span>
                    )}
                  </div>
                  {pkg.price_kurus > 0 && (
                    <button
                      onClick={() => handleAddPackage(pkg.id)}
                      disabled={addingId === pkg.id}
                      className="flex items-center gap-1.5 bg-indigo-600 text-white text-sm px-4 py-2 rounded-xl hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {addingId === pkg.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
                      Paketi Al
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {editing && <PackageEditModal pkg={editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </>
  );
}

// ─── Atanmış Kitaplar sekmesi ────────────────────────────────────────
function AtanmisTab() {
  const { effectiveUser } = useAuth();
  const [assignments, setAssignments] = useState<(CommerceStudentBookAssignment & { commerce_books: { id: string; slug: string; title: string; author: string | null; cover_image_url: string | null; publisher: string | null } | null })[]>([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    csGetAssigned()
      .then((r) => setAssignments(r.assignments as typeof assignments))
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex justify-center p-10"><Loader2 className="animate-spin w-6 h-6 text-gray-400" /></div>;
  if (!effectiveUser || !assignments.length) return (
    <div className="text-center py-12 text-gray-400">
      <BookOpen className="w-10 h-10 mx-auto mb-2 opacity-40" />
      <p className="text-sm">Henüz kitap atanmamış</p>
    </div>
  );

  const TYPE_LABELS: Record<string, string> = { required: '📌 Zorunlu', recommended: '⭐ Önerilen', optional: 'Opsiyonel' };
  const STATUS_LABELS: Record<string, string> = { assigned: 'Atandı', purchased: 'Satın Alındı', owned: 'Sahip Olunuyor', declined: 'Reddedildi' };

  return (
    <div className="space-y-3">
      {assignments.map((a) => {
        const book = a.commerce_books;
        return (
          <div key={a.id} className="flex gap-3 bg-white border border-gray-200 rounded-xl p-3 items-center">
            <div
              className="w-12 h-16 bg-gray-100 rounded overflow-hidden flex-shrink-0 cursor-pointer"
              onClick={() => book?.slug && navigate(`/kitap-magazasi/${book.slug}`)}
            >
              <BookCoverImage
                src={book?.cover_image_url}
                alt={book?.title}
                className="w-full h-full"
                fit="contain"
                placeholderClassName="w-full h-full p-2 text-gray-300"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-sm truncate">{book?.title ?? '—'}</div>
              <div className="text-xs text-gray-400">{book?.author ?? book?.publisher ?? ''}</div>
              <div className="flex gap-2 mt-1">
                <span className="text-xs text-gray-500">{TYPE_LABELS[a.assignment_type] ?? a.assignment_type}</span>
                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                  a.status === 'purchased' ? 'bg-green-100 text-green-700' :
                  a.status === 'owned' ? 'bg-blue-100 text-blue-700' :
                  'bg-gray-100 text-gray-500'
                }`}>{STATUS_LABELS[a.status] ?? a.status}</span>
              </div>
            </div>
            {a.status === 'assigned' && (
              <button
                onClick={() => book?.slug && navigate(`/kitap-magazasi/${book.slug}`)}
                className="text-xs bg-indigo-600 text-white px-3 py-1.5 rounded-lg flex-shrink-0"
              >
                İncele
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

type StaffAction = 'recommend' | 'assign' | 'package';

function StaffActionModal({
  action,
  bookIds,
  bookTitles,
  offers,
  onClose,
  onDone,
}: {
  action: StaffAction;
  bookIds: string[];
  bookTitles: string[];
  offers: OfferWithBook[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [rosterClasses, setRosterClasses] = useState<StaffRosterClass[]>([]);
  const [rosterStudents, setRosterStudents] = useState<StaffRosterStudent[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(true);
  const [saving, setSaving] = useState(false);
  const [classId, setClassId] = useState('');
  const [classLevel, setClassLevel] = useState('');
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [studentQuery, setStudentQuery] = useState('');
  const [assignmentType, setAssignmentType] = useState<'recommended' | 'required' | 'optional'>('recommended');
  const [notes, setNotes] = useState('');
  const [pkgName, setPkgName] = useState('');
  const [pkgDesc, setPkgDesc] = useState('');
  const autoPrice = useMemo(() => sumSelectedBookPrices(offers, bookIds), [offers, bookIds]);
  const [pkgPriceTl, setPkgPriceTl] = useState(() => kurusToTlInput(autoPrice.total));
  const [priceTouched, setPriceTouched] = useState(false);

  useEffect(() => {
    if (!priceTouched) setPkgPriceTl(kurusToTlInput(autoPrice.total));
  }, [autoPrice.total, priceTouched]);

  useEffect(() => {
    csStaffRoster()
      .then((r) => {
        setRosterClasses(r.classes ?? []);
        setRosterStudents(r.students ?? []);
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoadingRoster(false));
  }, []);

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLocaleLowerCase('tr');
    return rosterStudents.filter((s) => {
      if (classId && s.class_id !== classId) return false;
      if (classLevel && !studentMatchesClass(s.class_level, classLevel)) return false;
      if (!q) return true;
      return String(s.name || '').toLocaleLowerCase('tr').includes(q);
    });
  }, [rosterStudents, classId, classLevel, studentQuery]);

  const toggleStudent = (id: string) => {
    setStudentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submit = async () => {
    setSaving(true);
    try {
      if (action === 'package') {
        const name = pkgName.trim();
        if (!name) { toast.error('Paket adı gerekli'); return; }
        const priceTl = pkgPriceTl.trim();
        const typed = priceTl ? Math.round(parseFloat(priceTl.replace(',', '.')) * 100) : 0;
        if (priceTl && (!Number.isFinite(typed) || typed < 0)) {
          toast.error('Geçerli bir fiyat yazın veya boş bırakın');
          return;
        }
        const r = await csStaffCreatePackage({
          name,
          book_ids: bookIds,
          class_level: classLevel || undefined,
          description: pkgDesc.trim() || undefined,
          price_kurus: priceTouched ? typed : undefined,
        });
        const saved = Number(r.package?.price_kurus) || 0;
        toast.success(saved > 0
          ? `Sınıf paketi oluşturuldu — ${formatCommerceTry(saved)}`
          : 'Paket oluşturuldu — seçilen kitaplarda fiyat olmadığı için “Fiyat yakında”');
      } else if (action === 'recommend' && !classId && !classLevel && studentIds.length === 0) {
        await csStaffAssign({
          book_ids: bookIds,
          assignment_type: 'recommended',
          notes: notes.trim() || undefined,
        });
        toast.success('Kitap öğretmen önerilerine eklendi');
      } else {
        if (!classId && !classLevel && studentIds.length === 0) {
          toast.error('Sınıf, kademe veya öğrenci seçin');
          return;
        }
        const r = await csStaffAssign({
          book_ids: bookIds,
          student_ids: studentIds.length ? studentIds : undefined,
          class_id: classId || undefined,
          class_level: !classId && classLevel ? classLevel : undefined,
          assignment_type: action === 'recommend' ? 'recommended' : assignmentType,
          notes: notes.trim() || undefined,
        });
        toast.success(`${r.student_count} öğrenciye ${r.book_count} kitap atandı`);
      }
      onDone();
      onClose();
    } catch (e: unknown) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const title = action === 'package' ? 'Sınıf paketi oluştur' : action === 'recommend' ? 'Kitap öner' : 'Sınıfa / kişiye ata';

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 shadow-xl">
        <div className="flex justify-between items-center mb-3">
          <h3 className="font-semibold text-gray-800">{title}</h3>
          <button type="button" onClick={onClose}><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <div className="text-xs text-gray-500 mb-3">
          {bookTitles.slice(0, 4).join(' · ')}
          {bookTitles.length > 4 ? ` +${bookTitles.length - 4}` : ''}
        </div>
        {loadingRoster ? (
          <div className="flex justify-center py-8"><Loader2 className="animate-spin w-6 h-6 text-gray-400" /></div>
        ) : (
          <div className="space-y-3">
            {action === 'package' && (
              <>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Paket adı</label>
                  <input className="border rounded-lg px-3 py-2 text-sm w-full" value={pkgName} onChange={(e) => setPkgName(e.target.value)} placeholder="Örn. 8-F LGS seti" />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Açıklama (opsiyonel)</label>
                  <textarea className="border rounded-lg px-3 py-2 text-sm w-full" rows={2} value={pkgDesc} onChange={(e) => setPkgDesc(e.target.value)} />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Paket fiyatı (₺) — kitap fiyatları otomatik toplanır</label>
                  <input
                    className="border rounded-lg px-3 py-2 text-sm w-full"
                    inputMode="decimal"
                    value={pkgPriceTl}
                    onChange={(e) => { setPriceTouched(true); setPkgPriceTl(e.target.value); }}
                    placeholder="Otomatik toplam"
                  />
                  {autoPrice.total > 0 && (
                    <p className="text-xs text-indigo-700 mt-1">
                      Otomatik toplam: <b>{formatCommerceTry(autoPrice.total)}</b>
                      {autoPrice.pricedCount < bookIds.length
                        ? ` · ${autoPrice.pricedCount}/${bookIds.length} kitapta fiyat var, diğerleri toplama girmedi`
                        : ` · ${autoPrice.pricedCount} kitap`}
                      {priceTouched ? ' — elle değiştirildi' : ''}
                    </p>
                  )}
                  {autoPrice.total === 0 && (
                    <p className="text-xs text-amber-700 mt-1">Seçilen kitaplarda onaylı fiyat yok — “Fiyat yakında” kalır</p>
                  )}
                </div>
              </>
            )}
            {(action === 'assign' || action === 'package' || action === 'recommend') && (
              <>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Sınıf (şube)</label>
                  <select className="border rounded-lg px-3 py-2 text-sm w-full" value={classId} onChange={(e) => setClassId(e.target.value)}>
                    <option value="">Şube seçme</option>
                    {rosterClasses.map((c) => (
                      <option key={c.id} value={c.id}>{c.name || c.id}{c.class_level ? ` · ${c.class_level}` : ''}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Kademe</label>
                  <select className="border rounded-lg px-3 py-2 text-sm w-full" value={classLevel} onChange={(e) => setClassLevel(e.target.value)}>
                    <option value="">Tüm kademeler</option>
                    {['5', '6', '7', 'LGS', '9', '10', '11', '12', 'YKS'].map((k) => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>
                </div>
              </>
            )}
            {action !== 'package' && (
              <>
                {action === 'assign' && (
                  <div>
                    <label className="text-xs font-medium text-gray-500 mb-1 block">Atama tipi</label>
                    <select className="border rounded-lg px-3 py-2 text-sm w-full" value={assignmentType} onChange={(e) => setAssignmentType(e.target.value as typeof assignmentType)}>
                      <option value="recommended">Önerilen (alsın diye)</option>
                      <option value="required">Zorunlu</option>
                      <option value="optional">Opsiyonel</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Kişiye ata (opsiyonel)</label>
                  <input className="border rounded-lg px-3 py-2 text-sm w-full mb-2" placeholder="Öğrenci ara" value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} />
                  <div className="max-h-40 overflow-y-auto border rounded-lg divide-y">
                    {filteredStudents.slice(0, 80).map((s) => (
                      <label key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-gray-50">
                        <input type="checkbox" checked={studentIds.includes(s.id)} onChange={() => toggleStudent(s.id)} />
                        <span className="truncate">{s.name || s.id}</span>
                        {s.class_level && <span className="text-xs text-gray-400 ml-auto">{s.class_level}</span>}
                      </label>
                    ))}
                    {filteredStudents.length === 0 && <div className="px-3 py-2 text-xs text-gray-400">Öğrenci yok</div>}
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Not (opsiyonel)</label>
                  <input className="border rounded-lg px-3 py-2 text-sm w-full" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
                {action === 'recommend' && !classId && !classLevel && studentIds.length === 0 && (
                  <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">Hedef seçilmezse kitap tüm mağazada “Öğretmen önerisi” olarak görünür.</p>
                )}
              </>
            )}
          </div>
        )}
        <div className="flex gap-2 mt-5">
          <button type="button" onClick={onClose} className="flex-1 border border-gray-300 text-gray-600 text-sm py-2 rounded-lg">Vazgeç</button>
          <button type="button" onClick={submit} disabled={saving} className="flex-1 bg-indigo-600 text-white text-sm py-2 rounded-lg disabled:opacity-50">
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </div>
    </div>
  );
}

function BrowseBox({
  title,
  subtitle,
  badge,
  selected,
  highlight,
  onClick,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  selected?: boolean;
  highlight?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left rounded-2xl border bg-white px-4 py-4 min-h-[7.5rem] transition-all ${
        selected
          ? 'border-indigo-600 bg-indigo-600 text-white shadow-md'
          : highlight
            ? 'border-indigo-300 ring-2 ring-indigo-100 hover:border-indigo-400'
            : 'border-gray-200 hover:border-indigo-300 hover:shadow-sm'
      }`}
    >
      <div className={`text-base font-bold leading-tight ${selected ? 'text-white' : 'text-gray-900'}`}>{title}</div>
      {subtitle && (
        <div className={`text-xs mt-1.5 line-clamp-2 ${selected ? 'text-indigo-100' : 'text-gray-500'}`}>{subtitle}</div>
      )}
      {badge && (
        <span className={`inline-block mt-2.5 text-[11px] px-2 py-0.5 rounded-full ${
          selected ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-700'
        }`}>
          {badge}
        </span>
      )}
    </button>
  );
}

// ─── Ana Sayfa ───────────────────────────────────────────────────────
export default function KitapMagazasiPage() {
  const [tab, setTab] = useState<Tab>('tum-kitaplar');
  const [offers, setOffers] = useState<OfferWithBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [browseLoading, setBrowseLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<CatalogListParams>({});
  const [showFilter, setShowFilter] = useState(false);
  const [settings, setSettings] = useState<CommerceSettings | null>(null);
  const [cartCount, setCartCount] = useState(0);
  const [classes, setClasses] = useState<StoreBrowseClass[]>([]);
  const [categories, setCategories] = useState<StoreBrowseCategoryWithBooks[]>([]);
  const [activeClassKey, setActiveClassKey] = useState<string | null>(null);
  const [activeCategoryKey, setActiveCategoryKey] = useState<string | null>(null);
  const navigate = useNavigate();
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { effectiveUser, linkedStudent } = useAuth();
  const role = String(effectiveUser?.role || '');
  const staffRole = ['super_admin', 'admin', 'coach', 'teacher'].includes(role);
  const canBuy = ['student', 'parent', 'super_admin', 'admin'].includes(role);
  const tabs = useMemo(() => {
    if (!staffRole) return BASE_TABS;
    return [...BASE_TABS, { key: 'siparisler' as Tab, label: 'Mağaza Siparişleri' }];
  }, [staffRole]);
  const [viewMode, setViewMode] = useState<'list' | 'categories'>('list');
  const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
  const [staffAction, setStaffAction] = useState<StaffAction | null>(null);

  useEffect(() => {
    csGetSettings().then((r) => setSettings(r.settings)).catch(() => null);
  }, []);

  useEffect(() => {
    setBrowseLoading(true);
    csListBrowse()
      .then((r) => {
        setClasses(r.classes ?? []);
        setCategories(r.categories ?? []);
      })
      .catch(() => { setClasses([]); setCategories([]); })
      .finally(() => setBrowseLoading(false));
  }, []);

  const refreshCartCount = useCallback(() => {
    if (!effectiveUser) { setCartCount(0); return; }
    csGetCart()
      .then((r) => setCartCount(r.items.reduce((n, i) => n + i.quantity, 0)))
      .catch(() => setCartCount(0));
  }, [effectiveUser]);

  useEffect(() => {
    refreshCartCount();
  }, [refreshCartCount]);

  const loadCatalog = useCallback(async (params: CatalogListParams) => {
    setLoading(true);
    try {
      const isRecommended = tab === 'onerilen';
      const r = await csListCatalog({
        ...params,
        teacher_recommended: isRecommended || params.teacher_recommended,
        limit: 96,
      });
      setOffers(r.offers ?? []);
    } catch (e: unknown) { toast.error((e as Error).message); }
    finally { setLoading(false); }
  }, [tab]);

  useEffect(() => {
    const needList = tab === 'onerilen' || (tab === 'tum-kitaplar' && viewMode === 'list');
    if (!needList) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      loadCatalog({ ...filters, search: search || undefined });
    }, 350);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [tab, search, filters, loadCatalog, viewMode]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const activeClass = classes.find((c) => c.key === activeClassKey) ?? null;
  const classCategories = useMemo(
    () => (activeClassKey
      ? categories.filter((c) => (c.class_keys ?? []).length === 1 && c.class_keys[0] === activeClassKey)
      : []),
    [categories, activeClassKey]
  );
  const activeCategory = classCategories.find((c) => c.key === activeCategoryKey) ?? null;

  const freeShippingMsg = useMemo(() => {
    if (!settings) return null;
    const threshold = settings.free_shipping_threshold_kurus;
    if (threshold <= 0) return 'Kargo ücretsiz!';
    return `${formatCommerceTry(threshold)} üzeri alışverişlerde kargo bedava`;
  }, [settings]);

  const showCatalog = tab === 'tum-kitaplar' || tab === 'onerilen';

  const resetBrowse = () => {
    setActiveClassKey(null);
    setActiveCategoryKey(null);
  };

  const renderBrowse = () => {
    if (browseLoading) {
      return <div className="flex justify-center py-16"><Loader2 className="animate-spin w-8 h-8 text-indigo-400" /></div>;
    }

    const crumb = (
      <div className="flex flex-wrap items-center gap-1 text-sm mb-4">
        <button
          type="button"
          onClick={resetBrowse}
          className={`font-bold tracking-wide ${activeClass ? 'text-indigo-600 hover:underline' : 'text-gray-900'}`}
        >
          SINIFLAR
        </button>
        {activeClass && (
          <>
            <ChevronRight className="w-4 h-4 text-gray-300" />
            <button
              type="button"
              onClick={() => setActiveCategoryKey(null)}
              className={`font-semibold ${activeCategory ? 'text-indigo-600 hover:underline' : 'text-gray-900'}`}
            >
              {activeClass.label}
            </button>
          </>
        )}
        {activeCategory && (
          <>
            <ChevronRight className="w-4 h-4 text-gray-300" />
            <span className="font-semibold text-gray-900">{activeCategory.label}</span>
          </>
        )}
      </div>
    );

    if (!activeClass) {
      return (
        <div>
          {crumb}
          <p className="text-sm text-gray-500 mb-4">Sınıfını seç — ardından kitap kategorisi açılır.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {classes.map((cl) => (
              <BrowseBox
                key={cl.key}
                title={cl.label}
                subtitle={cl.category_count ? `${cl.category_count} kategori` : 'Kategori yakında'}
                badge={cl.book_count ? `${cl.book_count} kitap` : 'Yakında'}
                highlight={studentMatchesClass(linkedStudent?.classLevel, cl.key)}
                onClick={() => { setActiveClassKey(cl.key); setActiveCategoryKey(null); }}
              />
            ))}
          </div>
        </div>
      );
    }

    if (!activeCategory) {
      return (
        <div>
          {crumb}
          <p className="text-sm text-gray-500 mb-4">{activeClass.label} için bir kategori seç.</p>
          {classCategories.length === 0 ? (
            <div className="text-center py-12 text-gray-400">
              <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
              <p className="text-sm">Bu sınıf için henüz kategori yok.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {classCategories.map((cat) => (
                <BrowseBox
                  key={cat.key}
                  title={cat.label}
                  subtitle={cat.description || undefined}
                  badge={cat.book_count ? `${cat.book_count} kitap` : 'Yakında'}
                  onClick={() => setActiveCategoryKey(cat.key)}
                />
              ))}
            </div>
          )}
        </div>
      );
    }

    return (
      <div>
        {crumb}
        {activeCategory.books.length ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {activeCategory.books.map((b) => <CollectionBookCard key={b.id} book={b} />)}
          </div>
        ) : (
          <div className="text-center py-12 text-gray-400">
            <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
            <p className="text-sm">{activeCategory.label} henüz ürün yok.</p>
          </div>
        )}
      </div>
    );
  };

  const renderSearchOrRecommended = () => {
    if (loading) {
      return <div className="flex justify-center py-16"><Loader2 className="animate-spin w-8 h-8 text-indigo-400" /></div>;
    }
    if (offers.length === 0) {
      return (
        <div className="text-center py-16 text-gray-400">
          <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p>Kitap bulunamadı</p>
          {activeFilterCount > 0 && (
            <button onClick={() => setFilters({})} className="mt-2 text-sm text-indigo-600">Filtreleri temizle</button>
          )}
        </div>
      );
    }
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
        {offers.map((o) => (
          <BookCard
            key={o.id}
            offer={o}
            onCartChange={refreshCartCount}
            canBuy={canBuy}
            staffSelect={staffRole && (tab === 'tum-kitaplar' || tab === 'onerilen')}
            selected={selectedBookIds.includes(o.commerce_books.id)}
            onToggleSelect={(id) => setSelectedBookIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])}
            showShareLink={staffRole}
          />
        ))}
      </div>
    );
  };

  const selectedTitles = offers
    .filter((o) => selectedBookIds.includes(o.commerce_books.id))
    .map((o) => o.commerce_books.title);

  const classChips = classes.length
    ? classes
    : [
        { key: '5', label: '5' }, { key: '6', label: '6' }, { key: '7', label: '7' },
        { key: 'LGS', label: 'LGS' }, { key: '9', label: '9' },
        { key: '10', label: '10' }, { key: '11', label: '11' }, { key: '12', label: '12' },
        { key: 'YKS', label: 'YKS' },
      ];

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <ShoppingBag className="w-7 h-7 text-indigo-600" />
          <div>
            <h1 className="text-xl font-bold text-gray-900">Kitap Mağazası</h1>
            {freeShippingMsg && (
              <div className="flex items-center gap-1 text-xs text-green-600 mt-0.5">
                <Truck className="w-3 h-3" /> {freeShippingMsg}
              </div>
            )}
          </div>
        </div>
        {canBuy && (
          <button
            onClick={() => navigate('/sepet')}
            className="relative p-2.5 bg-indigo-50 text-indigo-700 rounded-xl hover:bg-indigo-100"
          >
            <ShoppingCart className="w-5 h-5" />
            {cartCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full w-4 h-4 flex items-center justify-center leading-none">{cartCount}</span>
            )}
          </button>
        )}
      </div>

      <div className="flex gap-1 overflow-x-auto pb-1 mb-4 border-b border-gray-200">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => { setTab(t.key); setSearch(''); setFilters({}); if (t.key === 'tum-kitaplar') resetBrowse(); }}
            className={`px-4 py-2 text-sm whitespace-nowrap rounded-t-lg transition-colors ${
              tab === t.key ? 'bg-indigo-50 text-indigo-700 font-semibold border-b-2 border-indigo-600' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {showCatalog && (
        <div className="mb-5 space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                className="pl-9 pr-3 py-2 border rounded-xl text-sm w-full focus:outline-none focus:ring-2 focus:ring-indigo-400"
                placeholder="Kitap, yazar veya yayınevi ara..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button
              onClick={() => setShowFilter(true)}
              className={`flex items-center gap-1.5 px-3 py-2 border rounded-xl text-sm ${activeFilterCount > 0 ? 'bg-indigo-600 text-white border-indigo-600' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              Daha fazla
              {activeFilterCount > 0 && <span className="bg-white text-indigo-700 text-xs rounded-full w-4 h-4 flex items-center justify-center">{activeFilterCount}</span>}
            </button>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => { setFilters({ ...filters, class_level: undefined }); setActiveClassKey(null); setActiveCategoryKey(null); }}
              className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap ${
                !filters.class_level ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              Tüm sınıflar
            </button>
            {classChips.map((cl) => (
              <button
                key={cl.key}
                type="button"
                onClick={() => {
                  setFilters({ ...filters, class_level: cl.key });
                  rememberStoreClass(cl.key);
                  setActiveClassKey(cl.key);
                  setActiveCategoryKey(null);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap ${
                  filters.class_level === cl.key ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {cl.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => { setFilters({ ...filters, series: undefined }); setActiveCategoryKey(null); }}
              className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap ${
                !filters.series ? 'bg-violet-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              Tüm kategoriler
            </button>
            {STORE_KINDS.map((k) => (
              <button
                key={k.key}
                type="button"
                onClick={() => {
                  setFilters({ ...filters, series: k.key });
                  setViewMode('list');
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap ${
                  filters.series === k.key ? 'bg-violet-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              className="border rounded-xl px-3 py-2 text-sm bg-white"
              value={filters.subject ?? ''}
              onChange={(e) => setFilters({ ...filters, subject: e.target.value || undefined })}
            >
              <option value="">Tüm dersler</option>
              {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              className="border rounded-xl px-3 py-2 text-sm bg-white"
              value={filters.sort ?? 'newest'}
              onChange={(e) => setFilters({ ...filters, sort: e.target.value as CatalogListParams['sort'] })}
            >
              <option value="newest">Yeniden eskiye</option>
              <option value="price_asc">Fiyat: düşük → yüksek</option>
              <option value="price_desc">Fiyat: yüksek → düşük</option>
            </select>
            {tab === 'tum-kitaplar' && (
              <div className="flex rounded-xl border overflow-hidden">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`flex items-center gap-1 px-3 py-2 text-xs font-medium ${viewMode === 'list' ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600'}`}
                >
                  <List className="w-3.5 h-3.5" /> Liste
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('categories')}
                  className={`flex items-center gap-1 px-3 py-2 text-xs font-medium ${viewMode === 'categories' ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600'}`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" /> Kategoriler
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {staffRole && (tab === 'tum-kitaplar' || tab === 'onerilen' || tab === 'paketler') && (
        <div className="mb-4 rounded-2xl border border-indigo-100 bg-indigo-50/70 px-3 py-3 flex flex-wrap items-center gap-2">
          <Users className="w-4 h-4 text-indigo-700" />
          <span className="text-xs text-indigo-800 font-medium">
            {selectedBookIds.length ? `${selectedBookIds.length} kitap seçili` : 'Kitap seç → öner, ata veya paket yap'}
          </span>
          <div className="flex flex-wrap gap-1.5 ml-auto">
            <button
              type="button"
              disabled={selectedBookIds.length !== 1}
              onClick={() => setStaffAction('recommend')}
              className="text-xs px-3 py-1.5 rounded-lg bg-yellow-400 text-yellow-950 font-medium disabled:opacity-40"
            >
              Tek kitap öner
            </button>
            <button
              type="button"
              disabled={selectedBookIds.length === 0}
              onClick={() => setStaffAction('assign')}
              className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-40"
            >
              Sınıfa / kişiye ata
            </button>
            <button
              type="button"
              disabled={selectedBookIds.length === 0}
              onClick={() => setStaffAction('package')}
              className="text-xs px-3 py-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-800 font-medium disabled:opacity-40"
            >
              Sınıf paketi oluştur
            </button>
          </div>
        </div>
      )}

      {showCatalog && activeFilterCount > 0 && (
        <div className="flex gap-2 flex-wrap mb-4">
          {filters.subject && (
            <span className="flex items-center gap-1 bg-indigo-100 text-indigo-700 text-xs px-2 py-1 rounded-full">
              <Tag className="w-3 h-3" /> {filters.subject}
              <button onClick={() => setFilters({ ...filters, subject: undefined })}><X className="w-3 h-3" /></button>
            </span>
          )}
          {filters.teacher_recommended && (
            <span className="flex items-center gap-1 bg-yellow-100 text-yellow-700 text-xs px-2 py-1 rounded-full">
              ⭐ Önerilen <button onClick={() => setFilters({ ...filters, teacher_recommended: undefined })}><X className="w-3 h-3" /></button>
            </span>
          )}
          {(filters.price_min || filters.price_max) && (
            <span className="flex items-center gap-1 bg-green-100 text-green-700 text-xs px-2 py-1 rounded-full">
              ₺{filters.price_min ? filters.price_min / 100 : '0'} – {filters.price_max ? '₺' + filters.price_max / 100 : '∞'}
              <button onClick={() => setFilters({ ...filters, price_min: undefined, price_max: undefined })}><X className="w-3 h-3" /></button>
            </span>
          )}
        </div>
      )}

      {tab === 'siparisler' && staffRole ? (
        <StaffOrdersTab />
      ) : tab === 'paketler' ? (
        <PaketlerTab classLevel={filters.class_level} staffRole={staffRole} />
      ) : tab === 'atanmis' ? (
        <AtanmisTab />
      ) : tab === 'onerilen' || (tab === 'tum-kitaplar' && viewMode === 'list') ? (
        renderSearchOrRecommended()
      ) : (
        renderBrowse()
      )}

      {showFilter && (
        <FilterPanel filters={filters} onChange={setFilters} onClose={() => setShowFilter(false)} settings={settings} />
      )}
      {staffAction && (
        <StaffActionModal
          action={staffAction}
          bookIds={selectedBookIds}
          bookTitles={selectedTitles}
          offers={offers}
          onClose={() => setStaffAction(null)}
          onDone={() => { setSelectedBookIds([]); if (tab === 'onerilen' || viewMode === 'list') loadCatalog({ ...filters, search: search || undefined }); }}
        />
      )}
    </div>
  );
}
