#!/usr/bin/env node
// Rectifier Yazılım Merkezi — site üretici
// urunler/ klasörünü tarar, her sürümü doğrular, SHA-256 hesaplar,
// dist/ içine indirme sitesini ve manifest.json'u yazar.
// Bağımlılık yok: Node 18+ yeterli.  Kullanım:  node scripts/build.mjs

import { readdir, readFile, mkdir, copyFile, writeFile, rm, stat, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const URUNLER = path.join(KOK, 'urunler');
const SITE = path.join(KOK, 'site');
const CIKTI = path.join(KOK, 'dist');
const MAX_BOYUT = 25 * 1024 * 1024; // Cloudflare Pages tek dosya sınırı: 25 MiB
const DURUMLAR = ['kararli', 'test', 'geri-cekildi'];
// Site alt klasörde yayınlanıyorsa (GitHub Pages proje sitesi gibi) taban yolu: /depo-adi/
const TABAN = ('/' + (process.env.SITE_TABAN || '').replace(/^\/+|\/+$/g, '') + '/').replace('//', '/');

const hatalar = [];
const uyarilar = [];
const goreli = (p) => path.relative(KOK, p).split(path.sep).join('/');

async function jsonOku(p, zorunlu = true) {
  let metin;
  try { metin = await readFile(p, 'utf8'); }
  catch { if (zorunlu) hatalar.push(`${goreli(p)} bulunamadı.`); return null; }
  try { return JSON.parse(metin.replace(/^﻿/, '')); }
  catch (e) { hatalar.push(`${goreli(p)} geçerli JSON değil: ${e.message} (virgül veya tırnak eksik olabilir).`); return null; }
}

async function klasorler(p) {
  try {
    return (await readdir(p, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name).sort();
  } catch { return []; }
}

const kimlikGecerli = (s) => /^[a-z0-9][a-z0-9-]*$/.test(s);
const surumGecerli = (s) => /^\d+\.\d+\.\d+$/.test(s);
const surumKarsilastir = (a, b) => { // yeniden eskiye
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
};
// Dosyanın depoya son yüklendiği zaman (git geçmişinden); git yoksa dosya tarihi.
async function yuklemeZamani(p) {
  try {
    const t = execFileSync('git', ['log', '-1', '--format=%cI', '--', p], { cwd: KOK, encoding: 'utf8' }).trim();
    if (t) return new Date(t);
  } catch {}
  return (await stat(p)).mtime;
}
// Dosya adından sürüm: ..._V213.7.7z → 213.7 ; yoksa dosya adı (uzantısız)
function addanSurum(dosyaAdi) {
  const ad = dosyaAdi.replace(/\.[^.]+$/, '');
  const m = ad.match(/[_\-. ]V(\d+(?:\.\d+)*)/i) || ad.match(/^V(\d+(?:\.\d+)*)/i);
  if (m) return m[1].replace(/\.$/, '');
  return ad;
}
// YouTube linkinden video kimliği: youtu.be/ID, watch?v=ID, /shorts/ID, /embed/ID, /live/ID
function youtubeId(url) {
  const m = url.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}
const yerelTarih = (d) => new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10); // Türkiye saati
const sha256 = async (p) => createHash('sha256').update(await readFile(p)).digest('hex');
const yonlendirme = (hedef) => `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${hedef}"><title>Yönlendiriliyor…</title></head><body><p>Dosya indiriliyor. Başlamazsa <a href="${hedef}">buraya tıklayın</a>.</p></body></html>\n`;

async function main() {
  const ayar = await jsonOku(path.join(KOK, 'ayarlar.json'));
  if (!ayar) return bitir();

  await rm(CIKTI, { recursive: true, force: true });
  await mkdir(CIKTI, { recursive: true });

  const manifest = {
    baslik: ayar.baslik || 'Yazılım Merkezi',
    aciklama: ayar.aciklama || '',
    olusturma: new Date().toISOString(),
    commit: process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || null,
    urunler: [],
  };

  const urunIdleri = await klasorler(URUNLER);
  if (!urunIdleri.length) hatalar.push('urunler/ klasöründe hiç ürün yok.');

  for (const urunId of urunIdleri) {
    const urunDir = path.join(URUNLER, urunId);
    if (!kimlikGecerli(urunId)) hatalar.push(`Ürün klasör adı "${urunId}" geçersiz: küçük harf, rakam ve tire kullanın.`);
    const bilgi = (await jsonOku(path.join(urunDir, 'urun.json'), false)) || {};
    const urun = { id: urunId, ad: bilgi.ad || urunId, aciklama: bilgi.aciklama || '', sira: bilgi.sira ?? 99, kategoriler: [] };

    // Bölümler ayarlar.json'dan gelir; klasörü henüz olmayan bölüm de "henüz yayınlanmadı" olarak görünür.
    const tanimlar = ayar.kategoriler || {};
    for (const katId of await klasorler(urunDir)) {
      if (!tanimlar[katId]) hatalar.push(`urunler/${urunId}/${katId}: "${katId}" bölümü ayarlar.json'da tanımlı değil.`);
    }
    for (const katId of Object.keys(tanimlar)) {
      const tanim = tanimlar[katId];
      const katDir = path.join(urunDir, katId);
      const surumler = [];

      for (const s of await klasorler(katDir)) {
        const sDir = path.join(katDir, s);
        const yer = `urunler/${urunId}/${katId}/${s}`;
        if (!surumGecerli(s)) { hatalar.push(`${yer}: sürüm klasörü 2.1.1 gibi üç sayıdan oluşmalı.`); continue; }
        const sj = await jsonOku(path.join(sDir, 'surum.json'));
        if (!sj) continue;
        if (!DURUMLAR.includes(sj.durum)) hatalar.push(`${yer}/surum.json: "durum" şunlardan biri olmalı: ${DURUMLAR.join(', ')}.`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(sj.tarih || '')) hatalar.push(`${yer}/surum.json: "tarih" YYYY-AA-GG biçiminde olmalı (örn. 2026-11-23).`);

        const girdiler = (await readdir(sDir, { withFileTypes: true }))
          .filter((f) => f.isFile() && f.name !== 'surum.json' && !f.name.startsWith('.'))
          .map((f) => f.name).sort();
        if (!girdiler.length) { hatalar.push(`${yer}: surum.json dışında yüklenecek dosya yok.`); continue; }

        const dosyalar = [];
        for (const ad of girdiler) {
          const kaynak = path.join(sDir, ad);
          const { size } = await stat(kaynak);
          if (size > MAX_BOYUT) { hatalar.push(`${yer}/${ad}: ${(size / 1048576).toFixed(1)} MiB, sınır 25 MiB.`); continue; }
          if (size === 0) uyarilar.push(`${yer}/${ad}: dosya boş.`);
          const hedefDir = path.join(CIKTI, 'dosyalar', urunId, katId, s);
          await mkdir(hedefDir, { recursive: true });
          await copyFile(kaynak, path.join(hedefDir, ad));
          dosyalar.push({ ad, boyut: size, sha256: await sha256(kaynak), yol: `dosyalar/${urunId}/${katId}/${s}/${encodeURIComponent(ad)}` });
        }
        const notlar = Array.isArray(sj.notlar) ? sj.notlar.map(String) : (sj.notlar ? [String(sj.notlar)] : []);
        surumler.push({ surum: s, tarih: sj.tarih, durum: sj.durum, notlar, donanim: sj.donanim || null, dosyalar });
      }

      // Kolay yol: dosya doğrudan bölüm klasörüne yüklendiyse her dosya bir sürümdür.
      let gevsek = [];
      try {
        gevsek = (await readdir(katDir, { withFileTypes: true }))
          .filter((f) => f.isFile() && !f.name.startsWith('.') && !/^readme\.md$/i.test(f.name))
          .map((f) => f.name);
      } catch {}
      for (const ad of gevsek) {
        const kaynak = path.join(katDir, ad);
        const yer = `urunler/${urunId}/${katId}/${ad}`;
        const { size } = await stat(kaynak);
        if (size > MAX_BOYUT) { hatalar.push(`${yer}: ${(size / 1048576).toFixed(1)} MiB, sınır 25 MiB.`); continue; }
        const zaman = await yuklemeZamani(kaynak);
        const hedefDir = path.join(CIKTI, 'dosyalar', urunId, katId);
        await mkdir(hedefDir, { recursive: true });
        await copyFile(kaynak, path.join(hedefDir, ad));
        surumler.push({
          surum: addanSurum(ad), tarih: yerelTarih(zaman), zaman: zaman.toISOString(), durum: 'kararli', notlar: [], donanim: null,
          dosyalar: [{ ad, boyut: size, sha256: await sha256(kaynak), yol: `dosyalar/${urunId}/${katId}/${encodeURIComponent(ad)}` }],
        });
      }

      // Sıralama: en yeni yükleme/tarih önce; aynı günse sürüm numarası büyük olan önce.
      for (const x of surumler) if (!x.zaman) x.zaman = `${x.tarih}T23:59:59Z`;
      surumler.sort((a, b) => (b.zaman > a.zaman ? 1 : b.zaman < a.zaman ? -1 : 0) ||
        (surumGecerli(a.surum) && surumGecerli(b.surum) ? surumKarsilastir(a.surum, b.surum) : 0));
      const son = surumler.find((x) => x.durum === 'kararli') || null;
      if (!son && surumler.length) uyarilar.push(`urunler/${urunId}/${katId}: kararlı sürüm yok, sitede "henüz yayınlanmadı" görünecek.`);

      // Sabit link: /son/<urun>/<kategori>/ her zaman son kararlı sürümün dosyasına gider.
      if (son) {
        const linkDir = path.join(CIKTI, 'son', urunId, katId);
        await mkdir(linkDir, { recursive: true });
        const hedef = son.dosyalar.length === 1 ? `${TABAN}${son.dosyalar[0].yol}` : `${TABAN}#${urunId}`;
        await writeFile(path.join(linkDir, 'index.html'), yonlendirme(hedef));
      }

      urun.kategoriler.push({
        id: katId, ad: tanim.ad || katId, aciklama: tanim.aciklama || '', kurulum: tanim.kurulum || [],
        sira: tanim.sira ?? 99, son: son ? son.surum : null, sabitLink: son ? `son/${urunId}/${katId}/` : null, surumler,
      });
    }
    urun.kategoriler.sort((a, b) => a.sira - b.sira);
    manifest.urunler.push(urun);
  }
  manifest.urunler.sort((a, b) => a.sira - b.sira);

  // Kurulum sekmesi: indoor ve outdoor için ortak videolar (YouTube) ve dokümanlar (PDF vb.)
  const DOK = path.join(KOK, 'dokumanlar');
  const kurulum = { videolar: [], dokumanlar: [] };
  let videoMetni = null;
  try { videoMetni = await readFile(path.join(DOK, 'videolar.txt'), 'utf8'); } catch {}
  if (videoMetni) {
    videoMetni.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((satir, i) => {
      const s = satir.trim();
      if (!s || s.startsWith('#')) return;
      const parca = s.split('|');
      const url = parca.pop().trim();
      const baslik = parca.join('|').trim();
      const id = youtubeId(url);
      if (!id) { hatalar.push(`dokumanlar/videolar.txt satır ${i + 1}: YouTube linki tanınmadı (${url}). Biçim: Başlık | https://youtu.be/...`); return; }
      kurulum.videolar.push({ baslik: baslik || `Video ${kurulum.videolar.length + 1}`, id, url });
    });
  }
  let dokAdlari = [];
  try {
    dokAdlari = (await readdir(DOK, { withFileTypes: true }))
      .filter((f) => f.isFile() && !f.name.startsWith('.') && !/^(readme\.md|videolar\.txt)$/i.test(f.name))
      .map((f) => f.name).sort((a, b) => a.localeCompare(b, 'tr'));
  } catch {}
  for (const ad of dokAdlari) {
    const kaynak = path.join(DOK, ad);
    const { size } = await stat(kaynak);
    if (size > MAX_BOYUT) { hatalar.push(`dokumanlar/${ad}: ${(size / 1048576).toFixed(1)} MiB, sınır 25 MiB. Videoları YouTube'a yükleyip linkini videolar.txt'ye yazın.`); continue; }
    const zaman = await yuklemeZamani(kaynak);
    await mkdir(path.join(CIKTI, 'dokumanlar'), { recursive: true });
    await copyFile(kaynak, path.join(CIKTI, 'dokumanlar', ad));
    kurulum.dokumanlar.push({
      ad, boyut: size, sha256: await sha256(kaynak), yol: `dokumanlar/${encodeURIComponent(ad)}`,
      tarih: yerelTarih(zaman), tur: (ad.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase(),
    });
  }
  // Saha programları: güncellenmeyen, sürüm takibi olmayan yardımcı programlar (örn. klima arayüz programı).
  // araclar/<program>/ içine yüklenen her dosya listelenir; program.json başlık/açıklama/adımları verir.
  const ARACLAR = path.join(KOK, 'araclar');
  kurulum.araclar = [];
  for (const aracId of await klasorler(ARACLAR)) {
    const aDir = path.join(ARACLAR, aracId);
    if (!kimlikGecerli(aracId)) hatalar.push(`araclar/${aracId}: klasör adı küçük harf, rakam ve tire olmalı (örn. klima).`);
    const bilgi = (await jsonOku(path.join(aDir, 'program.json'), false)) || {};
    const adlar = (await readdir(aDir, { withFileTypes: true }))
      .filter((f) => f.isFile() && !f.name.startsWith('.') && !/^(readme\.md|program\.json)$/i.test(f.name))
      .map((f) => f.name).sort((a, b) => a.localeCompare(b, 'tr'));
    const dosyalar = [];
    for (const ad of adlar) {
      const kaynak = path.join(aDir, ad);
      const { size } = await stat(kaynak);
      if (size > MAX_BOYUT) { hatalar.push(`araclar/${aracId}/${ad}: ${(size / 1048576).toFixed(1)} MiB, sınır 25 MiB. Dosyayı .zip/.7z ile sıkıştırıp parçalara bölün.`); continue; }
      const zaman = await yuklemeZamani(kaynak);
      await mkdir(path.join(CIKTI, 'araclar', aracId), { recursive: true });
      await copyFile(kaynak, path.join(CIKTI, 'araclar', aracId, ad));
      dosyalar.push({
        ad, boyut: size, sha256: await sha256(kaynak), yol: `araclar/${aracId}/${encodeURIComponent(ad)}`,
        tarih: yerelTarih(zaman), tur: (ad.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase(),
      });
    }
    // 25 MB'tan büyük dosyalar GitHub Releases'te durur; program.json "harici" listesiyle karta eklenir.
    for (const h of Array.isArray(bilgi.harici) ? bilgi.harici : []) {
      if (!h || !/^https:\/\//.test(h.url || '') || !h.ad) { hatalar.push(`araclar/${aracId}/program.json: "harici" satırında "ad" ve https ile başlayan "url" olmalı.`); continue; }
      dosyalar.push({
        ad: String(h.ad), boyut: Number(h.boyut) || 0, sha256: String(h.sha256 || ''), yol: h.url,
        tarih: h.tarih || '', tur: (String(h.ad).match(/\.([^.]+)$/) || [, ''])[1].toLowerCase(), harici: true,
      });
    }
    kurulum.araclar.push({
      id: aracId, ad: bilgi.ad || aracId, aciklama: bilgi.aciklama || '', uretici: bilgi.uretici || '',
      kapsam: bilgi.kapsam || '', kurulum: Array.isArray(bilgi.kurulum) ? bilgi.kurulum.map(String) : [],
      sira: bilgi.sira ?? 99, dosyalar,
    });
  }
  kurulum.araclar.sort((a, b) => a.sira - b.sira || a.ad.localeCompare(b.ad, 'tr'));
  manifest.kurulum = kurulum;

  if (hatalar.length) return bitir();

  await cp(SITE, CIKTI, { recursive: true });
  await writeFile(path.join(CIKTI, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(path.join(CIKTI, '_headers'),
    '/*\n  X-Robots-Tag: noindex, nofollow\n/\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n/manifest.json\n  Cache-Control: no-cache\n/son/*\n  Cache-Control: no-cache\n/dosyalar/*\n  Cache-Control: public, max-age=86400\n');

  bitir(manifest);
}

function bitir(manifest) {
  for (const u of uyarilar) console.warn(`UYARI  ${u}`);
  if (hatalar.length) {
    console.error(`\n${hatalar.length} hata bulundu, site yayınlanmadı:\n`);
    for (const h of hatalar) console.error(`  ✗ ${h}`);
    console.error('');
    process.exit(1);
  }
  for (const u of manifest.urunler) {
    console.log(`${u.ad}`);
    for (const k of u.kategoriler) console.log(`  ${k.ad.padEnd(32)} son kararlı: ${k.son || '-'}  (${k.surumler.length} sürüm)`);
  }
  console.log(`Kurulum: ${manifest.kurulum.araclar.length} saha programı, ${manifest.kurulum.videolar.length} video, ${manifest.kurulum.dokumanlar.length} doküman`);
  console.log(`\nSite hazır: ${goreli(CIKTI)}/`);
}

main().catch((e) => { console.error(e); process.exit(1); });
