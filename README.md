# Watch Party

İki kişilik özel izleme odası (şifreli giriş, yazılı sohbet, sesli/görüntülü görüşme ve sesli ekran paylaşımı).

## İlk Kurulum
1. `.env.example` dosyasını kopyalayıp `.env` adıyla kaydet ve içine güçlü bir `ROOM_PASSWORD` yaz.
2. Docker Desktop'ın açık olduğundan emin ol.

## Başlatma ve Linki Alma
```powershell
docker compose up -d
docker logs watch-party-tunnel
```
Çıktıdaki `https://...trycloudflare.com` adresini paylaş.

## Kapatma
```powershell
docker compose down
```
