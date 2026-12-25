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

# Yeni Node sürümleri varsayılan olarak TAP yazmaz; biçim açıkça istenir.
node --test --test-reporter=tap api/_lib/*.test.js > "$OUT" 2>&1
# Windows'ta dosya adları "api\\_lib\\x.test.js" diye çıkar; listeyle aynı biçime getirilir.
grep -E "^not ok " "$OUT" | sed -E 's/^not ok [0-9]+ - //; s/ # (TODO|SKIP).*$//; /\.test\.js$/s#\\+#/#g' | LC_ALL=C sort -u > "$OUT.fail"
grep -E "^# (tests|pass|fail)" "$OUT"
# Çıktı okunamadıysa "kırık yok" denmez.
if ! grep -qE "^# tests [1-9]" "$OUT" || { ! grep -qE "^# fail 0$" "$OUT" && [ ! -s "$OUT.fail" ]; }; then
  echo "❌ Test sonucu okunamadı; kontrol geçersiz."; tail -20 "$OUT"; exit 2
fi

if [ "${1:-}" = "--update-baseline" ]; then
  cp "$OUT.fail" "$BASE"; echo "Baseline güncellendi ($(wc -l < "$BASE") bilinen kırık)."; exit 0
fi

tr -d '\r' < "$BASE" | LC_ALL=C sort -u > "$OUT.base"
NEW=$(LC_ALL=C comm -13 "$OUT.base" "$OUT.fail")
status=0
if [ -n "$NEW" ]; then
  echo "❌ YENİ başarısız testler (önceden geçiyordu):"; echo "$NEW" | sed 's/^/  - /'; status=1
else
  echo "✅ Arka uç: yeni kırık yok."
fi
FIXED=$(LC_ALL=C comm -23 "$OUT.base" "$OUT.fail")
[ -n "$FIXED" ] && echo "ℹ️  Artık geçen eski kırıklar (baseline'dan çıkarılabilir):" && echo "$FIXED" | sed 's/^/  - /'

( cd student-coaching-system && npx tsc --noEmit -p . ) > "$OUT.tsc" 2>&1
TSC_EXIT=$?
TSC_ERR=$(grep -c "error TS" "$OUT.tsc" || true)
TSC_BASE=$(tr -d '\r' < scripts/regression-tsc-baseline.txt 2>/dev/null || echo 0)
if [ "$TSC_EXIT" -ne 0 ] && [ "$TSC_ERR" -eq 0 ]; then
  echo "❌ TypeScript denetimi çalışmadı; kontrol geçersiz."; tail -5 "$OUT.tsc"; status=1
elif [ "$TSC_ERR" -gt "$TSC_BASE" ]; then
  echo "❌ TypeScript hata sayısı arttı: $TSC_BASE → $TSC_ERR"; grep "error TS" "$OUT.tsc" | head -20; status=1
else
  echo "✅ TypeScript: $TSC_ERR hata (sınır $TSC_BASE)."
fi
exit $status
