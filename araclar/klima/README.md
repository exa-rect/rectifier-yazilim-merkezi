# Klima Arayüz Programı

Klimayı sahada ayarlamak için kullanılan, klima üreticisine ait program. **Güncellenmez**: bir kez yüklenir, sürüm takibi yapılmaz. Sitede **Kurulum & Programlar** sekmesinin en başında görünür.

**Programı yüklemek:** Bu klasörde **Add file → Upload files** → dosyayı sürükleyin → **Commit changes**.

- Birden fazla dosya koyabilirsiniz (kurulum dosyası, sürücü, PDF kılavuz). Hepsi aynı kartta listelenir.
- Tek dosya en fazla 25 MB. Daha büyükse .zip/.7z ile sıkıştırın, gerekirse parçalara bölün.
- Değiştirmek gerekirse eski dosyayı silip yenisini yükleyin.

**Kart bilgileri (`program.json`):** Dosyayı açıp kalem simgesine basın.

| Alan | Ne yazılır |
| --- | --- |
| `ad` | Kart başlığı |
| `aciklama` | Başlığın altındaki kısa açıklama |
| `uretici` | Klima üreticisi / model (boş bırakılabilir) |
| `kapsam` | Örn. `Sadece Outdoor` (boş bırakılabilir) |
| `kurulum` | Kullanım adımları, örn. `["Programı kurun", "Klimaya USB-RS485 ile bağlanın"]` |

Doğrudan link: `https://exa-rect.github.io/rectifier-yazilim-merkezi/#klima`

Yeni bir saha programı eklemek için `araclar/` altında yeni bir klasör açın (küçük harf, örn. `araclar/jenerator/`) ve içine dosyayı yükleyin.
