/**
 * Edesis yerel deneme atama — katalog senkron + sınıf/öğrenci junction.
 * Öğrenci Sınava Gir listesi bu atamalara göre backend’de filtrelenir.
 * Şema yoksa SUPABASE_DB_URL / DATABASE_URL / SUPABASE_DB_PASSWORD ile otomatik kurulur.
 */
import { supabaseAdmin } from './supabase-admin.js';
import {
  fetchEdesisExamsCatalog,
  invalidateEdesisExamsCatalogCache,
  pickEdesisCatalogExamId
} from './edesis-client.js';
import { errorMessage } from './error-msg.js';
import {
  ensureEdesisAssignStorageBackend,
  storageCountAssignments,
  storageCreateAssignments,
  storageDeleteAssignment,
  storageListAssignments,
  storageListExams,
  storageResolveExamIdsForStudent,
  storageUpsertExams,
  storagePruneExamsNotInCatalog
} from './edesis-exam-assignments-storage.js';

const EDESIS_ASSIGN_SCHEMA_SQL = `
create table if not exists public.edesis_exams (
  id uuid primary key default gen_random_uuid(),
  institution_id text references public.institutions (id) on delete cascade,
  edesis_exam_id text not null,
  title text not null default '',
  exam_date date,
  exam_type text,
  grade_name text,
  is_online boolean not null default true,
  status text,
  duration_seconds integer,
  raw jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.edesis_exams add column if not exists institution_id text;
alter table public.edesis_exams add column if not exists edesis_exam_id text;
alter table public.edesis_exams add column if not exists title text not null default '';
alter table public.edesis_exams add column if not exists exam_date date;
alter table public.edesis_exams add column if not exists exam_type text;
alter table public.edesis_exams add column if not exists grade_name text;
alter table public.edesis_exams add column if not exists is_online boolean not null default true;
alter table public.edesis_exams add column if not exists status text;
alter table public.edesis_exams add column if not exists duration_seconds integer;
alter table public.edesis_exams add column if not exists raw jsonb not null default '{}'::jsonb;
alter table public.edesis_exams add column if not exists synced_at timestamptz not null default now();
alter table public.edesis_exams add column if not exists created_at timestamptz not null default now();
alter table public.edesis_exams add column if not exists updated_at timestamptz not null default now();
do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'edesis_exams_institution_id_edesis_exam_id_key'
      and conrelid = 'public.edesis_exams'::regclass
  ) then
    begin
      alter table public.edesis_exams
        add constraint edesis_exams_institution_id_edesis_exam_id_key
        unique (institution_id, edesis_exam_id);
    exception when others then null;
    end;
  end if;
end $$;
create index if not exists edesis_exams_institution_idx
  on public.edesis_exams (institution_id, exam_date desc nulls last);
create index if not exists edesis_exams_edesis_id_idx
  on public.edesis_exams (edesis_exam_id);

create table if not exists public.edesis_exam_assignments (
  id uuid primary key default gen_random_uuid(),
  institution_id text references public.institutions (id) on delete cascade,
  edesis_exam_id text not null,
  target_type text not null check (target_type in ('class', 'student')),
  class_id text references public.classes (id) on delete cascade,
  student_id text references public.students (id) on delete cascade,
  assigned_by text references public.users (id) on delete set null,
  starts_at timestamptz,
  ends_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);
alter table public.edesis_exam_assignments add column if not exists institution_id text;
alter table public.edesis_exam_assignments add column if not exists edesis_exam_id text;
alter table public.edesis_exam_assignments add column if not exists target_type text;
alter table public.edesis_exam_assignments add column if not exists class_id text;
alter table public.edesis_exam_assignments add column if not exists student_id text;
alter table public.edesis_exam_assignments add column if not exists assigned_by text;
alter table public.edesis_exam_assignments add column if not exists starts_at timestamptz;
alter table public.edesis_exam_assignments add column if not exists ends_at timestamptz;
alter table public.edesis_exam_assignments add column if not exists notes text;
alter table public.edesis_exam_assignments add column if not exists created_at timestamptz not null default now();
-- Sinif atamasinda student_id NULL olmak zorunda; eski surumde NOT NULL kalmisti
do $$ begin
  begin
    alter table public.edesis_exam_assignments alter column student_id drop not null;
  exception when others then null;
  end;
end $$;
do $$ begin
  update public.edesis_exam_assignments
  set target_type = case
    when class_id is not null and student_id is null then 'class'
    when student_id is not null and class_id is null then 'student'
    else target_type
  end
  where target_type is null;
  delete from public.edesis_exam_assignments
  where target_type is null or target_type not in ('class', 'student');
  begin
    alter table public.edesis_exam_assignments alter column target_type set not null;
  exception when others then null;
  end;
  begin
    alter table public.edesis_exam_assignments
      drop constraint if exists edesis_exam_assignments_target_type_check;
    alter table public.edesis_exam_assignments
      add constraint edesis_exam_assignments_target_type_check
      check (target_type in ('class', 'student'));
  exception when others then null;
  end;
  begin
    alter table public.edesis_exam_assignments
      drop constraint if exists edesis_exam_assignments_target_chk;
    alter table public.edesis_exam_assignments
      add constraint edesis_exam_assignments_target_chk check (
        (target_type = 'class' and class_id is not null and student_id is null)
        or (target_type = 'student' and student_id is not null and class_id is null)
      );
  exception when others then null;
  end;
end $$;
create unique index if not exists edesis_exam_assignments_class_unq
  on public.edesis_exam_assignments (institution_id, edesis_exam_id, class_id)
  where target_type = 'class' and class_id is not null;
create unique index if not exists edesis_exam_assignments_student_unq
  on public.edesis_exam_assignments (institution_id, edesis_exam_id, student_id)
  where target_type = 'student' and student_id is not null;
create index if not exists edesis_exam_assignments_exam_idx
  on public.edesis_exam_assignments (institution_id, edesis_exam_id);
create index if not exists edesis_exam_assignments_student_idx
  on public.edesis_exam_assignments (student_id)
  where student_id is not null;
create index if not exists edesis_exam_assignments_class_idx
  on public.edesis_exam_assignments (class_id)
  where class_id is not null;
notify pgrst, 'reload schema';
`.trim();

/** Tek seferlik kurulum — her sınav için tablo yok; junction tablosu tüm denemeleri tutar. */
const AUTO_SCHEMA_HINT =
  'Tablolar otomatik kurulamadı. Vercel ortamına bir kez SUPABASE_DB_URL / DATABASE_URL / POSTGRES_URL (veya SUPABASE_DB_PASSWORD) ekleyip Redeploy edin; senkron/atama veya /api/setup-edesis-exam-assignments-table ilk kullanımda şemayı kurar.';

let schemaReadyCache = null; // true when sql or storage ready
let schemaBackendMode = null; // 'sql' | 'storage'
let schemaEnsureInFlight = null;

export function getEdesisAssignBackendMode() {
  return schemaBackendMode;
}

function supabaseProjectRef() {
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const m = url.match(/https:\/\/([^.]+)\.supabase\.co/);
  return m?.[1] || '';
}

function buildDatabaseUrl() {
  const direct =
    process.env.SUPABASE_DB_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.POSTGRES_PRISMA_URL?.trim() ||
    process.env.POSTGRES_URL_NON_POOLING?.trim() ||
    process.env.SUPABASE_DATABASE_URL?.trim();
  if (direct) return direct;
  const password =
    process.env.SUPABASE_DB_PASSWORD?.trim() ||
    process.env.POSTGRES_PASSWORD?.trim() ||
    process.env.SUPABASE_DATABASE_PASSWORD?.trim();
  const ref = supabaseProjectRef();
  if (!password || !ref) return '';
  // Direct (session) connection — DDL için pooler (6543) yerine 5432
  return `postgresql://postgres:${encodeURIComponent(password)}@db.${ref}.supabase.co:5432/postgres`;
}

/** Gercekten "tablo/kolon yok" diyen Postgres + PostgREST kodlari */
const SCHEMA_MISSING_CODES = new Set([
  '42P01', // undefined_table
  '42703', // undefined_column
  'PGRST106', // schema not exposed
  'PGRST202', // function not found
  'PGRST204', // column not found in schema cache
  'PGRST205' // table not found in schema cache
]);

/**
 * Eski surum tablo adini veya "relation" kelimesini gordugu an sema-eksik sayiyordu.
 * Bu yuzden not-null / foreign key / check ihlalleri de "SUPABASE_DB_URL ekleyin"
 * uyarisina donusuyor, asil hata hic gorunmuyordu (sinif atamasi vakasi).
 * Artik once hata kodu, kod yoksa dar bir mesaj kalibi kullanilir.
 */
export function isSchemaMissingError(error) {
  const code = String(error?.code || '').trim();
  if (code) return SCHEMA_MISSING_CODES.has(code);
  const msg = errorMessage(error);
  return (
    /schema cache/i.test(msg) ||
    /could not find the (table|column|function)/i.test(msg) ||
    /relation\s+"[^"]+"\s+does not exist/i.test(msg) ||
    /column\s+[^\s]+\s+does not exist/i.test(msg)
  );
}

async function probeEdesisAssignSchema() {
  const exams = await supabaseAdmin.from('edesis_exams').select('id').limit(1);
  if (exams.error && isSchemaMissingError(exams.error)) return false;
  if (exams.error) throw exams.error;
  const assigns = await supabaseAdmin.from('edesis_exam_assignments').select('id, target_type').limit(1);
  if (assigns.error && isSchemaMissingError(assigns.error)) return false;
  if (assigns.error) throw assigns.error;
  return true;
}

async function runEdesisAssignSchemaSql() {
  const dbUrl = buildDatabaseUrl();
  if (!dbUrl) {
    return {
      ok: false,
      code: 'missing_db_url',
      message: AUTO_SCHEMA_HINT
    };
  }
  const postgres = (await import('postgres')).default;
  const sql = postgres(dbUrl, { ssl: 'require', max: 1 });
  try {
    await sql.unsafe(EDESIS_ASSIGN_SCHEMA_SQL);
    return { ok: true, via: 'postgres' };
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

/**
 * Tablolar yoksa bir kez otomatik oluşturur.
 * DB URL/password yoksa Supabase Storage JSON yedeğine düşer (service role yeter).
 */
export async function ensureEdesisExamAssignmentSchema({ force = false } = {}) {
  if (!force && schemaReadyCache === true && schemaBackendMode) {
    return { ok: true, created: false, cached: true, via: schemaBackendMode };
  }
  if (!force && schemaEnsureInFlight) return schemaEnsureInFlight;

  schemaEnsureInFlight = (async () => {
    try {
      if (!force) {
        const ready = await probeEdesisAssignSchema();
        if (ready) {
          schemaReadyCache = true;
          schemaBackendMode = 'sql';
          return { ok: true, created: false, via: 'sql' };
        }
      }

      const ran = await runEdesisAssignSchemaSql();
      if (ran.ok) {
        let ready = false;
        for (let i = 0; i < 6; i += 1) {
          await new Promise((r) => setTimeout(r, 250 * (i + 1)));
          ready = await probeEdesisAssignSchema().catch(() => false);
          if (ready) break;
        }
        if (ready) {
          schemaReadyCache = true;
          schemaBackendMode = 'sql';
          return { ok: true, created: true, via: ran.via || 'postgres' };
        }
      }

      // SQL kurulamadı → Storage fallback (DB password gerekmez)
      const storage = await ensureEdesisAssignStorageBackend();
      schemaReadyCache = true;
      schemaBackendMode = 'storage';
      return {
        ok: true,
        created: Boolean(storage?.created),
        via: 'storage',
        sqlAttempt: ran?.ok ? 'created_but_invisible' : ran?.code || 'failed',
        hint:
          ran?.ok === false
            ? 'SQL şeması kurulamadı; Storage JSON yedeği kullanılıyor (SUPABASE_DB_PASSWORD eklenince tablolara geçilebilir).'
            : 'SQL tabloları henüz görünür değil; geçici olarak Storage kullanılıyor.'
      };
    } finally {
      schemaEnsureInFlight = null;
    }
  })();

  return schemaEnsureInFlight;
}

function pickExamTitle(row) {
  return String(
    row?.name ||
      row?.Name ||
      row?.examName ||
      row?.ExamName ||
      row?.sinavAdi ||
      row?.SinavAdi ||
      row?.title ||
      row?.Title ||
      ''
  ).trim();
}

function pickExamDate(row) {
  const raw =
    row?.examDate ||
    row?.ExamDate ||
    row?.date ||
    row?.Date ||
    row?.sinavTarihi ||
    row?.SinavTarihi ||
    null;
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    const s = String(raw).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  }
  return d.toISOString().slice(0, 10);
}

function pickExamType(row) {
  return String(
    row?.examType ||
      row?.ExamType ||
      row?.sinavTuru ||
      row?.SinavTuru ||
      row?.type ||
      row?.Type ||
      ''
  ).trim() || null;
}

function mapCatalogRowToExamUpsert(row, institutionId) {
  const edesisExamId = pickEdesisCatalogExamId(row);
  if (!edesisExamId) return null;
  const now = new Date().toISOString();
  return {
    institution_id: institutionId || null,
    edesis_exam_id: String(edesisExamId),
    title: pickExamTitle(row) || `Deneme ${edesisExamId}`,
    exam_date: pickExamDate(row),
    exam_type: pickExamType(row),
    grade_name: String(row?.gradeName || row?.GradeName || row?.sinifAdi || '').trim() || null,
    is_online: row?.isOnline !== false && row?.IsOnline !== false,
    status: String(row?.status || row?.Status || row?.state || '').trim() || null,
    duration_seconds: Number(row?.durationSeconds || row?.sinavSuresi || row?.sure || 0) || null,
    raw: row,
    synced_at: now,
    updated_at: now
  };
}

/**
 * Edesis'te silinen denemeleri yerel edesis_exams + atamalardan kaldır.
 * Yalnızca canlı katalog başarıyla dolu geldiğinde çalışır (boş yanıtta silme yok).
 */
export async function pruneEdesisCatalogStaleRecords({ institutionId, liveExamIds } = {}) {
  const live = [...new Set((liveExamIds || []).map((id) => String(id)).filter(Boolean))];
  if (!live.length) return { prunedExams: 0, prunedAssignments: 0, skipped: 'empty_live_set' };

  const inst = String(institutionId || '').trim() || null;
  await ensureEdesisExamAssignmentSchema().catch(() => null);

  if (getEdesisAssignBackendMode() === 'storage') {
    return storagePruneExamsNotInCatalog({ institutionId: inst, liveExamIds: live });
  }

  let examQuery = supabaseAdmin.from('edesis_exams').select('edesis_exam_id, institution_id');
  if (inst) {
    examQuery = examQuery.or(`institution_id.eq.${inst},institution_id.is.null`);
  }
  const { data: localRows, error: readErr } = await examQuery.limit(8000);
  if (readErr) {
    if (isSchemaMissingError(readErr)) return { prunedExams: 0, prunedAssignments: 0, skipped: 'schema_missing' };
    throw readErr;
  }
  const liveSet = new Set(live);
  const staleIds = (localRows || [])
    .map((r) => String(r.edesis_exam_id || ''))
    .filter((id) => id && !liveSet.has(id));
  const uniqueStale = [...new Set(staleIds)];
  if (!uniqueStale.length) return { prunedExams: 0, prunedAssignments: 0 };

  let prunedAssignments = 0;
  const chunk = 80;
  for (let i = 0; i < uniqueStale.length; i += chunk) {
    const slice = uniqueStale.slice(i, i + chunk);
    const { error: asgErr, count } = await supabaseAdmin
      .from('edesis_exam_assignments')
      .delete({ count: 'exact' })
      .in('edesis_exam_id', slice);
    if (asgErr && !isSchemaMissingError(asgErr)) throw asgErr;
    if (typeof count === 'number') prunedAssignments += count;
  }

  let prunedExams = 0;
  for (let i = 0; i < uniqueStale.length; i += chunk) {
    const slice = uniqueStale.slice(i, i + chunk);
    let del = supabaseAdmin.from('edesis_exams').delete({ count: 'exact' }).in('edesis_exam_id', slice);
    if (inst) del = del.or(`institution_id.eq.${inst},institution_id.is.null`);
    const { error: exErr, count } = await del;
    if (exErr && !isSchemaMissingError(exErr)) throw exErr;
    if (typeof count === 'number') prunedExams += count;
  }

  return { prunedExams, prunedAssignments, staleExamIds: uniqueStale.slice(0, 40) };
}

/** Edesis GET /exams → edesis_exams upsert (veya Storage JSON) */
export async function syncEdesisExamCatalogToDb({ institutionId, cfg } = {}) {
  const ensured = await ensureEdesisExamAssignmentSchema();
  const inst = String(institutionId || '').trim() || null;
  invalidateEdesisExamsCatalogCache();
  const catalog = await fetchEdesisExamsCatalog(cfg || {}, {});
  const rows = Array.isArray(catalog.rows) ? catalog.rows : [];
  // Edesis kataloğu aynı sınavı birden çok kez döndürebiliyor (sayfalama tekrarı). Aynı toplu
  // upsert içinde aynı anahtar iki kez olursa Postgres "ON CONFLICT DO UPDATE command cannot
  // affect row a second time" verir → sınav kimliğine göre tekilleştir (son gelen kalır).
  const byExamId = new Map();
  for (const r of rows) {
    const u = mapCatalogRowToExamUpsert(r, inst);
    if (u && u.edesis_exam_id) byExamId.set(String(u.edesis_exam_id), u);
  }
  const upserts = [...byExamId.values()];

  let prune = { prunedExams: 0, prunedAssignments: 0, skipped: 'not_run' };
  const liveIds = upserts.map((u) => u.edesis_exam_id);
  const mayPrune = rows.length > 0 && !catalog.error;
  if (mayPrune) {
    try {
      prune = await pruneEdesisCatalogStaleRecords({ institutionId: inst, liveExamIds: liveIds });
    } catch (e) {
      prune = { prunedExams: 0, prunedAssignments: 0, error: errorMessage(e) };
    }
  }

  if (ensured?.via === 'storage' || schemaBackendMode === 'storage') {
    const result = await storageUpsertExams(upserts);
    return {
      ok: true,
      fetched: rows.length,
      upserted: result.upserted,
      cached: Boolean(catalog.cached),
      totalCount: catalog.totalCount ?? rows.length,
      backend: 'storage',
      prune
    };
  }

  let upserted = 0;
  const chunk = 80;
  for (let i = 0; i < upserts.length; i += chunk) {
    const slice = upserts.slice(i, i + chunk);
    // Kurum geneli (institution_id NULL) satırlarda Postgres NULL'ları eşit saymaz: upsert
    // çakışma bulamayıp her senkronda kopya üretiyordu. Global satırlarda önce eski kayıt silinir.
    if (!inst) {
      const ids = slice.map((r) => String(r.edesis_exam_id));
      const { error: delErr } = await supabaseAdmin
        .from('edesis_exams')
        .delete()
        .is('institution_id', null)
        .in('edesis_exam_id', ids);
      if (delErr && !isSchemaMissingError(delErr)) throw delErr;
    }
    let { error } = await supabaseAdmin.from('edesis_exams').upsert(slice, {
      onConflict: 'institution_id,edesis_exam_id',
      ignoreDuplicates: false
    });
    if (error && isSchemaMissingError(error)) {
      await ensureEdesisExamAssignmentSchema({ force: true });
      if (schemaBackendMode === 'storage') {
        const result = await storageUpsertExams(upserts);
        return {
          ok: true,
          fetched: rows.length,
          upserted: result.upserted,
          cached: Boolean(catalog.cached),
          totalCount: catalog.totalCount ?? rows.length,
          backend: 'storage'
        };
      }
      ({ error } = await supabaseAdmin.from('edesis_exams').upsert(slice, {
        onConflict: 'institution_id,edesis_exam_id',
        ignoreDuplicates: false
      }));
    }
    if (error) {
      if (isSchemaMissingError(error)) {
        throw Object.assign(new Error('edesis_exams_table_missing'), {
          code: 'SCHEMA_MISSING',
          hint: AUTO_SCHEMA_HINT
        });
      }
      throw error;
    }
    upserted += slice.length;
  }

  return {
    ok: true,
    fetched: rows.length,
    upserted,
    cached: Boolean(catalog.cached),
    totalCount: catalog.totalCount ?? rows.length,
    backend: 'sql',
    prune
  };
}

/** Öğrenci / koç listesinden Edesis'te artık olmayan sınavları çıkar */
export function filterExamItemsToLiveEdesisCatalog(items, liveExamIdSet) {
  if (!liveExamIdSet || liveExamIdSet.size < 1) return items || [];
  return (items || []).filter((it) => liveExamIdSet.has(String(it.examId || it.edesisExamId || '')));
}


export async function listSyncedEdesisExams({ institutionId, limit = 200 } = {}) {
  let schemaHint = null;
  let ensured = null;
  try {
    ensured = await ensureEdesisExamAssignmentSchema();
  } catch (e) {
    schemaHint = e?.hint || e?.message || AUTO_SCHEMA_HINT;
  }
  if (ensured?.via === 'storage' || getEdesisAssignBackendMode() === 'storage') {
    const items = await storageListExams({ institutionId, limit });
    return { items, schemaMissing: false, schemaHint: null, backend: 'storage' };
  }
  let q = supabaseAdmin
    .from('edesis_exams')
    .select(
      'id, institution_id, edesis_exam_id, title, exam_date, exam_type, grade_name, is_online, status, duration_seconds, synced_at'
    )
    .order('exam_date', { ascending: false, nullsFirst: false })
    .order('synced_at', { ascending: false })
    .limit(Math.min(1000, Math.max(1, (Number(limit) || 200) * 2)));
  // Süper admin senkronu katalogu institution_id NULL yazar; kurum satırları ise en son o kurumdan
  // biri senkronladığında güncellenir. Yalnız kurum satırına bakılınca koç eski kataloğu görüyordu.
  if (institutionId) q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  let { data, error } = await q;
  if (error && isSchemaMissingError(error)) {
    try {
      ensured = await ensureEdesisExamAssignmentSchema({ force: true });
      if (getEdesisAssignBackendMode() === 'storage') {
        const items = await storageListExams({ institutionId, limit });
        return { items, schemaMissing: false, schemaHint: null, backend: 'storage' };
      }
      ({ data, error } = await q);
    } catch (e) {
      schemaHint = e?.hint || e?.message || schemaHint || AUTO_SCHEMA_HINT;
    }
  }
  if (error) {
    if (isSchemaMissingError(error)) {
      return { items: [], schemaMissing: true, schemaHint: schemaHint || AUTO_SCHEMA_HINT };
    }
    throw error;
  }
  const items = dedupeSyncedExamsById(data || []).slice(0, Math.min(500, Math.max(1, Number(limit) || 200)));
  return { items, schemaMissing: false, schemaHint: null, backend: 'sql' };
}

/** Aynı Edesis sınavının kurum + kurumsuz kopyalarından en son senkronlananı tut (sıra korunur). */
export function dedupeSyncedExamsById(rows) {
  const best = new Map();
  for (const r of rows || []) {
    const id = String(r?.edesis_exam_id || '');
    if (!id) continue;
    const prev = best.get(id);
    if (!prev || String(r.synced_at || '') > String(prev.synced_at || '')) best.set(id, r);
  }
  const out = [];
  const seen = new Set();
  for (const r of rows || []) {
    const id = String(r?.edesis_exam_id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(best.get(id));
  }
  return out;
}

/** "0001-01-01" gibi Edesis boş tarihlerini null say */
function normalizeCatalogDate(value) {
  const s = String(value || '').slice(0, 10);
  if (!s || s < '1900-01-01') return null;
  return s;
}

/**
 * "Tüm denemelerden ata" — kurum geneli (institution_id NULL) + kuruma özel katalog satırlarını
 * edesis_exam_id'ye göre tekilleştirir; arama, tür, tarih ve atama durumu filtresi + sayfalama.
 */
export async function listAllEdesisExams({
  institutionId,
  q = '',
  examType = '',
  assigned = 'all',
  dateFrom = '',
  dateTo = '',
  page = 1,
  pageSize = 50
} = {}) {
  const instRaw = String(institutionId || '').trim();
  // PostgREST .or() filtresine giriyor → yalnız güvenli karakterler
  const inst = /^[A-Za-z0-9_-]+$/.test(instRaw) ? instRaw : null;
  let ensured = null;
  let schemaHint = null;
  try {
    ensured = await ensureEdesisExamAssignmentSchema();
  } catch (e) {
    schemaHint = e?.hint || e?.message || AUTO_SCHEMA_HINT;
  }
  const useStorage = ensured?.via === 'storage' || getEdesisAssignBackendMode() === 'storage';

  // 1) Katalog satırları
  let rows = [];
  if (useStorage) {
    rows = await storageListExams({ institutionId: null, limit: 100000, maxCap: 100000 });
  } else {
    const cols =
      'id, institution_id, edesis_exam_id, title, exam_date, exam_type, grade_name, is_online, status, duration_seconds, synced_at';
    const step = 1000;
    for (let from = 0; from < 50000; from += step) {
      let qq = supabaseAdmin
        .from('edesis_exams')
        .select(cols)
        .order('id', { ascending: true })
        .range(from, from + step - 1);
      qq = inst ? qq.or(`institution_id.is.null,institution_id.eq.${inst}`) : qq.is('institution_id', null);
      const { data, error } = await qq;
      if (error) {
        if (isSchemaMissingError(error)) {
          return {
            items: [],
            total: 0,
            totalAll: 0,
            examTypes: [],
            schemaMissing: true,
            schemaHint: schemaHint || AUTO_SCHEMA_HINT
          };
        }
        throw error;
      }
      rows.push(...(data || []));
      if (!data || data.length < step) break;
    }
  }
  if (inst && useStorage) {
    rows = rows.filter((r) => !r.institution_id || String(r.institution_id) === inst);
  } else if (!inst && useStorage) {
    rows = rows.filter((r) => !r.institution_id);
  }

  // 2) Tekilleştir — en son senkronlanan satır kalır
  const byId = new Map();
  for (const r of rows) {
    const id = String(r.edesis_exam_id || '').trim();
    if (!id) continue;
    const prev = byId.get(id);
    if (!prev || String(r.synced_at || '') > String(prev.synced_at || '')) byId.set(id, r);
  }
  let list = [...byId.values()].map((r) => ({ ...r, exam_date: normalizeCatalogDate(r.exam_date) }));
  const totalAll = list.length;
  const examTypes = [...new Set(list.map((r) => String(r.exam_type || '').trim()).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'tr')
  );

  // 3) Atama sayıları
  let assignRows = [];
  if (useStorage) {
    assignRows = await storageListAssignments({ institutionId: inst, limit: 100000 });
  } else {
    const step = 1000;
    for (let from = 0; from < 100000; from += step) {
      let aq = supabaseAdmin
        .from('edesis_exam_assignments')
        .select('id, edesis_exam_id, target_type')
        .order('id', { ascending: true })
        .range(from, from + step - 1);
      if (inst) aq = aq.eq('institution_id', inst);
      const { data, error } = await aq;
      if (error) {
        if (isSchemaMissingError(error)) break;
        throw error;
      }
      assignRows.push(...(data || []));
      if (!data || data.length < step) break;
    }
  }
  const countByExam = new Map();
  for (const a of assignRows) {
    const id = String(a.edesis_exam_id || '');
    const c = countByExam.get(id) || { classes: 0, students: 0 };
    if (a.target_type === 'class') c.classes += 1;
    else c.students += 1;
    countByExam.set(id, c);
  }
  list = list.map((r) => {
    const c = countByExam.get(String(r.edesis_exam_id)) || { classes: 0, students: 0 };
    return { ...r, assigned_class_count: c.classes, assigned_student_count: c.students };
  });

  // 4) Filtreler
  const needle = String(q || '').trim().toLocaleLowerCase('tr');
  if (needle) {
    list = list.filter((r) =>
      `${r.title || ''} ${r.exam_type || ''} ${r.edesis_exam_id} ${r.grade_name || ''}`
        .toLocaleLowerCase('tr')
        .includes(needle)
    );
  }
  const type = String(examType || '').trim();
  if (type) list = list.filter((r) => String(r.exam_type || '').trim() === type);
  const isAssigned = (r) => r.assigned_class_count + r.assigned_student_count > 0;
  if (assigned === 'yes') list = list.filter(isAssigned);
  else if (assigned === 'no') list = list.filter((r) => !isAssigned(r));
  const df = normalizeCatalogDate(dateFrom);
  const dt = normalizeCatalogDate(dateTo);
  if (df) list = list.filter((r) => r.exam_date && r.exam_date >= df);
  if (dt) list = list.filter((r) => r.exam_date && r.exam_date <= dt);

  // 5) Sırala (yeni tarih önce, tarihsizler sonda) + sayfala
  list.sort((a, b) => {
    const da = a.exam_date || '';
    const db = b.exam_date || '';
    if (da !== db) return db.localeCompare(da);
    return String(a.title || '').localeCompare(String(b.title || ''), 'tr');
  });
  const size = Math.min(200, Math.max(10, Number(pageSize) || 50));
  const total = list.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const p = Math.min(pageCount, Math.max(1, Number(page) || 1));
  const items = list.slice((p - 1) * size, p * size);

  return {
    items,
    total,
    totalAll,
    page: p,
    pageSize: size,
    pageCount,
    examTypes,
    schemaMissing: false,
    schemaHint: null,
    backend: useStorage ? 'storage' : 'sql'
  };
}

export async function listEdesisExamAssignments({
  institutionId,
  edesisExamId,
  limit = 300
} = {}) {
  let schemaHint = null;
  let ensured = null;
  try {
    ensured = await ensureEdesisExamAssignmentSchema();
  } catch (e) {
    schemaHint = e?.hint || e?.message || AUTO_SCHEMA_HINT;
  }
  if (ensured?.via === 'storage' || getEdesisAssignBackendMode() === 'storage') {
    const items = await storageListAssignments({ institutionId, edesisExamId, limit });
    const enriched = await enrichEdesisExamAssignmentRows(items);
    return { items: enriched, schemaMissing: false, schemaHint: null, backend: 'storage' };
  }
  let q = supabaseAdmin
    .from('edesis_exam_assignments')
    .select(
      'id, institution_id, edesis_exam_id, target_type, class_id, student_id, assigned_by, starts_at, ends_at, notes, created_at'
    )
    .order('created_at', { ascending: false })
    .limit(Math.min(1000, Math.max(1, Number(limit) || 300)));
  // Kurumsuz (süper admin) yapılan atamalar institution_id NULL kaydolur; öğrenci kapısı bunları
  // zaten sayıyor. Liste de saymazsa koç / kurum admini bu atamaları hiç görmüyordu.
  if (institutionId) q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  if (edesisExamId) q = q.eq('edesis_exam_id', String(edesisExamId));
  let { data, error } = await q;
  if (error && isSchemaMissingError(error)) {
    try {
      ensured = await ensureEdesisExamAssignmentSchema({ force: true });
      if (getEdesisAssignBackendMode() === 'storage') {
        const items = await storageListAssignments({ institutionId, edesisExamId, limit });
        const enriched = await enrichEdesisExamAssignmentRows(items);
        return { items: enriched, schemaMissing: false, schemaHint: null, backend: 'storage' };
      }
      ({ data, error } = await q);
    } catch (e) {
      schemaHint = e?.hint || e?.message || schemaHint || AUTO_SCHEMA_HINT;
    }
  }
  if (error) {
    if (isSchemaMissingError(error)) {
      return { items: [], schemaMissing: true, schemaHint: schemaHint || AUTO_SCHEMA_HINT };
    }
    throw error;
  }
  const items = await enrichEdesisExamAssignmentRows(data || []);
  return { items, schemaMissing: false, schemaHint: null, backend: 'sql' };
}


async function enrichEdesisExamAssignmentRows(rows) {
  if (!rows.length) return [];
  const classIds = [...new Set(rows.map((r) => r.class_id).filter(Boolean))];
  const studentIds = [...new Set(rows.map((r) => r.student_id).filter(Boolean))];
  const classNameById = new Map();
  const studentNameById = new Map();
  if (classIds.length) {
    const { data } = await supabaseAdmin.from('classes').select('id, name').in('id', classIds);
    for (const c of data || []) classNameById.set(c.id, c.name);
  }
  if (studentIds.length) {
    const { data } = await supabaseAdmin.from('students').select('id, name').in('id', studentIds);
    for (const s of data || []) studentNameById.set(s.id, s.name);
  }
  return rows.map((r) => ({
    ...r,
    class_name: r.class_id ? classNameById.get(r.class_id) || null : null,
    student_name: r.student_id ? studentNameById.get(r.student_id) || null : null
  }));
}

/**
 * Atama oluştur.
 * targetType=class → classIds[]
 * targetType=student → studentIds[] (students.id)
 */

/**
 * Atama oluştur.
 * targetType=class → classIds[]
 * targetType=student → studentIds[] (students.id)
 */
export async function createEdesisExamAssignments({
  institutionId,
  edesisExamId,
  targetType,
  classIds = [],
  studentIds = [],
  assignedBy = null,
  startsAt = null,
  endsAt = null,
  notes = null
} = {}) {
  const ensured = await ensureEdesisExamAssignmentSchema();
  const examId = String(edesisExamId || '').trim();
  const type = String(targetType || '').trim();
  if (!examId) throw new Error('edesis_exam_id_required');
  if (type !== 'class' && type !== 'student') throw new Error('target_type_invalid');

  const inst = String(institutionId || '').trim() || null;
  const rows = [];

  if (type === 'class') {
    const ids = [...new Set((classIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (!ids.length) throw new Error('class_ids_required');
    for (const classId of ids) {
      rows.push({
        institution_id: inst,
        edesis_exam_id: examId,
        target_type: 'class',
        class_id: classId,
        student_id: null,
        assigned_by: assignedBy || null,
        starts_at: startsAt || null,
        ends_at: endsAt || null,
        notes: notes || null
      });
    }
  } else {
    const ids = [...new Set((studentIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (!ids.length) throw new Error('student_ids_required');
    for (const studentId of ids) {
      rows.push({
        institution_id: inst,
        edesis_exam_id: examId,
        target_type: 'student',
        class_id: null,
        student_id: studentId,
        assigned_by: assignedBy || null,
        starts_at: startsAt || null,
        ends_at: endsAt || null,
        notes: notes || null
      });
    }
  }

  if (ensured?.via === 'storage' || getEdesisAssignBackendMode() === 'storage') {
    const inserted = await storageCreateAssignments(rows);
    return { ok: true, assigned: inserted.length, items: inserted, backend: 'storage' };
  }

  const runUpsert = () =>
    supabaseAdmin
      .from('edesis_exam_assignments')
      .upsert(rows, {
        onConflict:
          type === 'class'
            ? 'institution_id,edesis_exam_id,class_id'
            : 'institution_id,edesis_exam_id,student_id',
        ignoreDuplicates: false
      })
      .select('id, edesis_exam_id, target_type, class_id, student_id');

  let { data, error } = await runUpsert();
  if (error && isSchemaMissingError(error)) {
    await ensureEdesisExamAssignmentSchema({ force: true });
    if (getEdesisAssignBackendMode() === 'storage') {
      const inserted = await storageCreateAssignments(rows);
      return { ok: true, assigned: inserted.length, items: inserted, backend: 'storage' };
    }
    ({ data, error } = await runUpsert());
  }

  if (error) {
    if (/no unique|ON CONFLICT|42P10/i.test(errorMessage(error))) {
      const inserted = [];
      for (const row of rows) {
        const { data: one, error: e2 } = await supabaseAdmin
          .from('edesis_exam_assignments')
          .insert(row)
          .select('id, edesis_exam_id, target_type, class_id, student_id')
          .maybeSingle();
        if (e2) {
          if (/duplicate|unique/i.test(errorMessage(e2))) continue;
          if (isSchemaMissingError(e2)) {
            throw Object.assign(new Error('edesis_exam_assignments_table_missing'), {
              code: 'SCHEMA_MISSING',
              hint: AUTO_SCHEMA_HINT
            });
          }
          throw e2;
        }
        if (one) inserted.push(one);
      }
      return { ok: true, assigned: inserted.length, items: inserted };
    }
    if (isSchemaMissingError(error)) {
      throw Object.assign(new Error('edesis_exam_assignments_table_missing'), {
        code: 'SCHEMA_MISSING',
        hint: AUTO_SCHEMA_HINT
      });
    }
    throw error;
  }

  return { ok: true, assigned: (data || []).length, items: data || [], backend: 'sql' };
}



export async function deleteEdesisExamAssignment(assignmentId) {
  const id = String(assignmentId || '').trim();
  if (!id) throw new Error('assignment_id_required');
  await ensureEdesisExamAssignmentSchema().catch(() => null);
  if (getEdesisAssignBackendMode() === 'storage') {
    return storageDeleteAssignment(id);
  }
  const { error } = await supabaseAdmin.from('edesis_exam_assignments').delete().eq('id', id);
  if (error) {
    if (isSchemaMissingError(error)) {
      await ensureEdesisExamAssignmentSchema({ force: true });
      if (getEdesisAssignBackendMode() === 'storage') return storageDeleteAssignment(id);
    }
    throw error;
  }
  return { ok: true };
}

/**
 * Kurumda en az bir yerel platform ataması var mı?
 * Yoksa kapı pasif → Edesis atamaları olduğu gibi gösterilir.
 */
async function countInstitutionLocalAssignments(institutionId = null) {
  const mode = getEdesisAssignBackendMode();
  if (mode === 'storage') {
    return storageCountAssignments({ institutionId });
  }
  let q = supabaseAdmin
    .from('edesis_exam_assignments')
    .select('id', { count: 'exact', head: true });
  if (institutionId) {
    q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  }
  const { count, error } = await q;
  if (error) {
    if (/edesis_exam_assignments|schema cache|PGRST|does not exist/i.test(errorMessage(error))) {
      return 0;
    }
    throw error;
  }
  return Number(count || 0);
}

/**
 * Öğrencinin (students.id) erişebileceği Edesis sınav ID seti.
 * Kapı yalnızca kurumda gerçekten yerel atama varken aktif olur.
 * Storage boş bootstrap → gateActive=false (Edesis listesi passthrough).
 */
export async function resolveLocallyAssignedEdesisExamIdsForStudent({
  studentId,
  institutionId = null
} = {}) {
  const sid = String(studentId || '').trim();
  if (!sid) {
    return {
      examIds: new Set(),
      classIds: [],
      schemaMissing: true,
      gateActive: false,
      assignmentCount: 0,
      institutionAssignmentCount: 0,
      backend: null
    };
  }

  let classIds = [];
  const { data: memberships, error: memErr } = await supabaseAdmin
    .from('class_students')
    .select('class_id')
    .eq('student_id', sid)
    .limit(200);
  if (!memErr && memberships?.length) {
    classIds = memberships.map((m) => String(m.class_id)).filter(Boolean);
  }

  let backend = null;
  try {
    await ensureEdesisExamAssignmentSchema();
    backend = getEdesisAssignBackendMode();
  } catch (_) {
    return {
      examIds: new Set(),
      classIds,
      schemaMissing: true,
      gateActive: false,
      assignmentCount: 0,
      institutionAssignmentCount: 0,
      backend: null
    };
  }

  let institutionAssignmentCount = 0;
  try {
    institutionAssignmentCount = await countInstitutionLocalAssignments(institutionId);
  } catch (_) {
    institutionAssignmentCount = 0;
  }

  // Platformda henüz atama yoksa kapıyı açma — Edesis atamaları görünsün
  if (!institutionAssignmentCount) {
    return {
      examIds: new Set(),
      classIds,
      schemaMissing: false,
      gateActive: false,
      assignmentCount: 0,
      institutionAssignmentCount: 0,
      backend
    };
  }

  if (backend === 'storage') {
    const resolved = await storageResolveExamIdsForStudent({
      studentId: sid,
      classIds,
      institutionId
    });
    return {
      examIds: resolved.examIds,
      classIds,
      schemaMissing: false,
      gateActive: true,
      assignmentCount: resolved.assignmentCount,
      institutionAssignmentCount,
      backend: 'storage'
    };
  }

  let q = supabaseAdmin
    .from('edesis_exam_assignments')
    .select('id, edesis_exam_id, target_type, class_id, student_id, starts_at, ends_at, institution_id')
    .limit(2000);
  if (institutionId) {
    q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  }

  if (classIds.length) {
    q = q.or(`student_id.eq.${sid},class_id.in.(${classIds.join(',')})`);
  } else {
    q = q.eq('student_id', sid);
  }

  const { data, error } = await q;
  if (error) {
    if (/edesis_exam_assignments|schema cache|PGRST/i.test(errorMessage(error))) {
      try {
        await ensureEdesisExamAssignmentSchema({ force: true });
        if (getEdesisAssignBackendMode() === 'storage') {
          const resolved = await storageResolveExamIdsForStudent({
            studentId: sid,
            classIds,
            institutionId
          });
          const instCount = await storageCountAssignments({ institutionId });
          return {
            examIds: resolved.examIds,
            classIds,
            schemaMissing: false,
            gateActive: instCount > 0,
            assignmentCount: resolved.assignmentCount,
            institutionAssignmentCount: instCount,
            backend: 'storage'
          };
        }
      } catch (_) {
        /* ignore */
      }
      return {
        examIds: new Set(),
        classIds,
        schemaMissing: true,
        gateActive: false,
        assignmentCount: 0,
        institutionAssignmentCount: 0,
        backend: null
      };
    }
    throw error;
  }

  const now = Date.now();
  const examIds = new Set();
  for (const row of data || []) {
    if (row.starts_at && new Date(row.starts_at).getTime() > now) continue;
    if (row.ends_at && new Date(row.ends_at).getTime() < now) continue;
    const eid = String(row.edesis_exam_id || '').trim();
    if (eid) examIds.add(eid);
  }

  return {
    examIds,
    classIds,
    schemaMissing: false,
    gateActive: true,
    assignmentCount: (data || []).length,
    institutionAssignmentCount,
    backend: 'sql'
  };
}

/** available-exams items → yalnızca yerel atananlar */
export function filterExamItemsByLocalAssignment(items, allowedExamIds) {
  if (!(allowedExamIds instanceof Set)) return [];
  return (items || []).filter((it) => {
    const id = String(it?.examId || it?.id || '').trim();
    return id && allowedExamIds.has(id);
  });
}

/**
 * Sınava giriş / booklet / structure için yetki.
 * Yerel Deneme Atama kapısı listeyi gizlemez ve take’i engellemez —
 * kaynak Edesis tanımlı/atanmış denemelerdir (available-exams zaten filtreler).
 */
export async function assertStudentMayAccessEdesisExam({
  studentId,
  edesisExamId,
  institutionId = null
} = {}) {
  const examId = String(edesisExamId || '').trim();
  if (!examId) return { ok: false, reason: 'exam_id_required' };
  // Telemetri için resolve et; sonucu yetki için kullanma (Edesis otoritesi).
  await resolveLocallyAssignedEdesisExamIdsForStudent({
    studentId,
    institutionId
  }).catch(() => null);
  return { ok: true, gated: false, reason: 'edesis_assignment_authority' };
}
