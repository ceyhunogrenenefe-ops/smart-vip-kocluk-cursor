#!/usr/bin/env bash
# Gerileme (regression) kontrolü: "yeni bir özellik eklerken eskisini bozma".
#
# 1) Arka uç testlerini çalıştırır ve başarısız testleri
#    scripts/regression-baseline.txt ile karşılaştırır. Listede olmayan
#    YENİ bir başarısızlık varsa hata verir (eski, bilinen kırıklar engellemez).
# 2) Ön yüzü TypeScript ile denetler (tsc --noEmit).
#
# Kullanım:  bash scripts/regression-check.sh
#            bash scripts/regression-check.sh --update-baseline   (yalnız bilinçli olarak)
set -uo pipefail
cd "$(dirname "$0")/.."
BASE=scripts/regression-baseline.txt
OUT=$(mktemp)

node --test api/_lib/*.test.js > "$OUT" 2>&1
grep -E "^not ok " "$OUT" | sed -E 's/^not ok [0-9]+ - //' | sort -u > "$OUT.fail"
grep -E "^# (tests|pass|fail)" "$OUT"

if [ "${1:-}" = "--update-baseline" ]; then
  cp "$OUT.fail" "$BASE"; echo "Baseline güncellendi ($(wc -l < "$BASE") bilinen kırık)."; exit 0
fi

NEW=$(comm -13 "$BASE" "$OUT.fail")
status=0
if [ -n "$NEW" ]; then
  echo "❌ YENİ başarısız testler (önceden geçiyordu):"; echo "$NEW" | sed 's/^/  - /'; status=1
else
  echo "✅ Arka uç: yeni kırık yok."
fi
FIXED=$(comm -23 "$BASE" "$OUT.fail")
[ -n "$FIXED" ] && echo "ℹ️  Artık geçen eski kırıklar (baseline'dan çıkarılabilir):" && echo "$FIXED" | sed 's/^/  - /'

( cd student-coaching-system && npx tsc --noEmit -p . ) > "$OUT.tsc" 2>&1
TSC_ERR=$(grep -c "error TS" "$OUT.tsc" || true)
TSC_BASE=$(cat scripts/regression-tsc-baseline.txt 2>/dev/null || echo 0)
if [ "$TSC_ERR" -gt "$TSC_BASE" ]; then
  echo "❌ TypeScript hata sayısı arttı: $TSC_BASE → $TSC_ERR"; grep "error TS" "$OUT.tsc" | head -20; status=1
else
  echo "✅ TypeScript: $TSC_ERR hata (sınır $TSC_BASE)."
fi
exit $status
