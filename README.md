# Isim Sehir Oyunu

Ayni agdaki oyuncularin tarayici uzerinden birlikte oynayabildigi, Socket.IO destekli cok oyunculu Isim Sehir oyunu.

## Ozellikler

- Tek sunucu uzerinden ayni agdaki tum oyuncular baglanabilir.
- Ilk katilan oyuncu juri olur ve oyunu baslatir.
- Her turde rastgele bir harf verilir.
- Kategoriler: Isim, Sehir, Bitki, Hayvan, Esya, Unlu.
- Bir oyuncu bitirdiginde geri sayim baslar.
- Juri cevaplari kategori kategori puanlar.
- Oyuncularin toplam skoru ve kendi cevap gecmisi goruntulenebilir.
- Sekmeden ayrilma suresi juriye bilgi olarak gosterilir.

## Gereksinimler

- Node.js
- npm

## Kurulum

Projeyi klonladiktan sonra asagidaki komutlari calistir:

```bash
npm install
node server.js
```

## Calistirma

Sunucu varsayilan olarak `3000` portunda calisir.

Tarayicida su adreslerden biri acilabilir:

- Kendi bilgisayarinizdan: `http://localhost:3000`
- Ayni agdaki diger cihazlardan: terminalde yazan yerel IP adresi uzerinden `http://IP_ADRESI:3000`

## Oynanis

1. Her oyuncu oyuna ismini girerek katilir.
2. En az 3 oyuncu baglandiginda juri oyunu baslatabilir.
3. Juri harfi verir ve tum oyuncular kategorileri doldurur.
4. Ilk bitiren oyuncudan sonra 10 saniyelik geri sayim baslar.
5. Sure dolunca juri cevaplari puanlar.
6. Tum harfler tukendiginde oyun biter.

## Proje Yapisi

- `server.js`: Express ve Socket.IO sunucusu, oyun mantigi ve oda yonetimi
- `public/index.html`: Arayuz iskeleti
- `public/client.js`: Istemci tarafli oyun akisi
- `public/style.css`: Arayuz stilleri

## Notlar

- Oyun durumu bellekte tutulur; sunucu yeniden baslatilirsa aktif oyun sifirlanir.
- Ayni cihazdan yeniden baglanma icin istemci tarafinda yerel saklama kullanilir.