/**
 * Uygulama içi bildirim.
 * Web push iskelet: sağlayıcı anahtarı yok, gönderim yok.
 * E-posta yok.
 */

export const NOTIFICATION_KINDS = [
  'new_viral',
  'rising_in_branch',
  'new_account',
  'weekly_report',
  'ai_ideas'
];

export const NOTIFICATION_TITLES = {
  new_viral: 'Yeni viral video',
  rising_in_branch: 'Branşında yükselen içerik',
  new_account: 'Yeni hesap',
  weekly_report: 'Haftalık rapor hazır',
  ai_ideas: 'Yeni içerik fikirleri'
};

export function webPushPlan(preference) {
  const wanted = preference?.webPush === true || preference?.web_push === true;
  return {
    enabled: false,
    vendorKey: null,
    sent: false,
    reason: wanted ? 'skeleton_no_vendor_key' : 'preference_off'
  };
}

export function normalizePreferences(rows) {
  return NOTIFICATION_KINDS.map((kind) => {
    const row = (rows || []).find((item) => item.kind === kind);
    return {
      kind,
      inApp: row ? row.in_app === true || row.inApp === true : true,
      webPush: row ? row.web_push === true || row.webPush === true : false
    };
  });
}

export function parsePreferencePatch(input) {
  const list = Array.isArray(input) ? input : input?.preferences;
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: 'empty' };
  const seen = new Set();
  const preferences = [];
  for (const row of list) {
    if (!NOTIFICATION_KINDS.includes(row?.kind) || seen.has(row.kind)) {
      return { ok: false, reason: 'bad_kind' };
    }
    seen.add(row.kind);
    preferences.push({
      kind: row.kind,
      inApp: row.inApp === true || row.in_app === true,
      webPush: row.webPush === true || row.web_push === true
    });
  }
  return { ok: true, preferences };
}

function preferenceFor(preferences, profileId, kind) {
  const row = (preferences || []).find((item) => item.profileId === profileId && item.kind === kind);
  if (!row) return { inApp: true, webPush: false };
  return {
    inApp: row.inApp === true || row.in_app === true,
    webPush: row.webPush === true || row.web_push === true
  };
}

function sharesBranch(left, right) {
  const allowed = new Set(right || []);
  return (left || []).some((id) => allowed.has(id));
}

export function fanOutNotifications({ events, teachers, preferences, existingKeys }) {
  const rows = [];
  const skipped = [];
  const known = existingKeys instanceof Set ? existingKeys : new Set(existingKeys || []);
  for (const event of events || []) {
    if (!NOTIFICATION_KINDS.includes(event?.kind) || !event.dedupe) continue;
    const targets = event.profileId
      ? (teachers || []).filter((teacher) => teacher.profileId === event.profileId)
      : (teachers || []).filter((teacher) => sharesBranch(teacher.branchIds, event.branchIds));
    for (const teacher of targets) {
      const key = `${teacher.profileId}:${event.kind}:${event.dedupe}`;
      const preference = preferenceFor(preferences, teacher.profileId, event.kind);
      const push = webPushPlan(preference);
      if (known.has(key)) {
        skipped.push({ key, reason: 'duplicate', push });
        continue;
      }
      if (!preference.inApp) {
        skipped.push({ key, reason: 'preference_off', push });
        continue;
      }
      known.add(key);
      const payload = { ...(event.payload || {}), dedupe: event.dedupe, push, email: false };
      if (event.kind === 'weekly_report' && payload.report) {
        const allowed = new Set(teacher.branchIds || []);
        payload.report = {
          ...payload.report,
          branches: (payload.report.branches || []).filter((branch) => allowed.has(branch.id)),
          topViewed: payload.report.topViewed == null
            ? null
            : payload.report.topViewed.filter((item) => !item.branchId || allowed.has(item.branchId))
        };
      }
      rows.push({
        profileId: teacher.profileId,
        kind: event.kind,
        title: event.title || NOTIFICATION_TITLES[event.kind],
        body: event.body || null,
        payload
      });
    }
  }
  return { rows, skipped, emailsSent: 0, pushSent: 0 };
}

export function aiIdeaEvent({ profileId, analysisId, count }) {
  return {
    kind: 'ai_ideas',
    profileId,
    dedupe: `analysis:${analysisId}`,
    title: NOTIFICATION_TITLES.ai_ideas,
    body: count ? `${count} yeni fikir kaydedildi.` : 'Yeni fikirler kaydedildi.',
    branchIds: [],
    payload: { analysisId }
  };
}
