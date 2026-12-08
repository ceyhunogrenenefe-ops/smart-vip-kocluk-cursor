# Çalışma kuralları — smart-vip-kocluk-cursor

## Temel ilke: Yeni özellik eklerken mevcut özellikleri bozma

Bu sistem canlıda, her gün kullanılıyor. Bir özelliği eklemek ya da düzeltmek,
çalışan başka bir şeyi bozmamalı. Her değişiklikte aşağıdaki adımlar zorunludur.

### 1. Değiştirmeden önce: neye dokunduğunu bul
- Değiştireceğin fonksiyonun / düğmenin / API ucunun **bütün çağrıldığı yerleri** bul
  (`grep -rn`). Ön yüz + `handlers/` + `api/_lib/` + cron işleri dahil.
- Var olan bir çağrıyı yenisiyle **değiştiriyorsan**, eskisinin yaptığı her yan etkiyi
  listele ve yenisinde de koru: ekrandaki state güncellemesi (`setStudents` vb.),
  önbellek temizleme (`invalidateSessionCache`), bildirim/yayın (`notifyUsersDataChanged`),
  susturma önbelleği (`resetMutedPhoneCache`), Edesis senkronu, WhatsApp kapıları.
  > Örnek ders (Aralık 2026): "Arşive kaldır" düğmesi `AppContext.deleteStudent` yerine
  > doğrudan `db.deleteStudent` çağıracak şekilde değiştirildi. Sunucu öğrenciyi arşivledi
  > ama ekrandaki liste güncellenmedi ve öğrenci aktif görünmeye devam etti. Çözüm:
  > `forgetStudentLocally`. Bir çağrıyı değiştirirken eskisinin state güncellemesini unutma.
- İstenmeyen davranışları değiştirme. Görev "X'i ekle" ise Y'nin metnini, akışını, yetkisini
  ya da varsayılanını değiştirme. Gerekli görürsen önce sor.

### 2. Değiştirdikten sonra: gerileme kontrolü
- `bash scripts/regression-check.sh` çalıştır. **Yeni** bir başarısız test ya da TypeScript
  hatası varsa birleştirme/canlıya alma yok; önce düzelt.
  - `scripts/regression-baseline.txt` bilinen eski kırıkların listesidir. Yeni kırığı buraya
    ekleyerek susturmak yasak. Listeden yalnız bir kırık düzeldiğinde satır çıkarılır.
- Ön yüz değiştiyse `cd student-coaching-system && npm run build` da geçmeli.
- Düzelttiğin her hata için mümkünse bir test ekle (`api/_lib/*.test.js`, `node --test`),
  ki aynı hata bir daha sessizce geri gelmesin.
- Değişikliğin dokunduğu kritik akışları aşağıdaki listeden kontrol et.

### 3. Raporlarken
- PR açıklamasına ve kullanıcıya yazılan özete **"Kontrol edilen mevcut özellikler"**
  başlığı ekle: hangi akışlara bakıldı, hangisi testle, hangisi kod okuyarak doğrulandı,
  hangisi doğrulanamadı. Doğrulanamayanı "çalışıyor" diye yazma.

## Kritik akışlar (dokunduğun alana göre kontrol et)
- **Öğrenci:** ekleme (Edesis'e rol + sınıf ile tanımlanma), düzenleme, kayıt durumu
  değiştirme, *Arşive kaldır* (listeden düşmeli, mesajlar susmalı, Edesis'ten silinmeli),
  *Kalıcı sil* (yalnız admin), arşivden geri alma, deneme sonuçlarının görünmesi.
- **WhatsApp / mesajlar:** arşivdeki ya da "WhatsApp otomasyonu" kapalı öğrenciye otomatik
  mesaj gitmemeli; temsilcinin elle gönderimi engellenmemeli; kardeş numarası korunmalı.
- **CRM:** gelen kutusu (Instagram/WhatsApp), 24 saat penceresi, yorum → takip → PDF
  otomasyonu, AI asistan (vardiyada susma), vardiya planı, görev araması.
- **Muhasebe:** özel ders ödeme mesajı (ders/saat/gün, ek ödemeler, geçmiş borç, banka),
  mükerrer borç oluşmaması.
- **Yetkiler:** admin / süper admin / koç / öğretmen / temsilci görünürlükleri.

## Yayına alma
- `regression-check.sh` ve derleme geçmeden birleştirme / canlıya alma yapılmaz.
- Canlıya aldıktan sonra Vercel dağıtımının READY olduğunu kontrol et.
- Kullanıcıya Türkçe, teknik olmayan bir dille yaz.
