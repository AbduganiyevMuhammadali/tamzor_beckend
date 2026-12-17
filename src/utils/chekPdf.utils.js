'use strict';
/* TELEGRAM CHEK PDF (2026-12-15) — mijozga sotuv / to'lov / vozvrat / almashtirish cheki fayl bo'lib boradi.

   Ko'rinish mobil ilovadagi chek bilan bir xil (distributsiya_mobile lib/core/print/chek_maket.dart, pdf_chek.dart):
   80 mm termo qog'oz, 48 belgili monospace (Courier) qatorlar, kirill → lotin, faqat ASCII.
   Firma rekvizitlari — sozlama chek_nomi / chek_telefon / chek_manzil / chek_izoh (web: Sozlamalar → Chek). */
const PDFDocument = require('pdfkit');
const SozlamaModel = require('../models/sozlama.model');

const KENGLIK = 48;                 // belgilar (80 mm)
const MM = 72 / 25.4;
const ENI = 80 * MM, CHET = 3 * MM;
const FONT = (ENI - 2 * CHET) / (KENGLIK * 0.6);
const QATOR = FONT * 1.18;

const n = (v) => Number(v) || 0;
const s = (v) => Math.round(n(v)).toLocaleString('ru-RU').replace(/\s/g, ' ');
const son = (v) => { const x = Math.round(n(v) * 1000) / 1000; return String(x).replace('.', ','); };
const p2 = (k) => String(k).padStart(2, '0');
const sanaVaqt = (d) => { const x = d ? new Date(d) : new Date(); return `${p2(x.getDate())}.${p2(x.getMonth() + 1)}.${x.getFullYear()} ${p2(x.getHours())}:${p2(x.getMinutes())}`; };
const sanaKun = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };

const KIR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: "'", ы: 'i', ь: '', э: 'e', ю: 'yu',
  я: 'ya', ў: "o'", қ: 'q', ғ: "g'", ҳ: 'h',
};

/** Kirill → lotin, maxsus apostrof/qo'shtirnoq → ASCII, qolgani '?' (mobil chekMatn bilan bir xil) */
function chekMatn(t) {
  let out = '';
  for (const ch of String(t ?? '')) {
    const lo = ch.toLowerCase();
    const tr = KIR[lo];
    const r = ch.codePointAt(0);
    if (tr !== undefined) out += ch === lo || !tr ? tr : tr[0].toUpperCase() + tr.slice(1);
    else if ('‘’ʻʼ`´'.includes(ch)) out += "'";
    else if ('«»“”„'.includes(ch)) out += '"';
    else if ('–—−'.includes(ch)) out += '-';
    else if (r === 0x2116) out += 'No';
    else if (r > 126 || (r < 32 && r !== 10)) out += '?';
    else out += ch;
  }
  return out;
}

function bol(t, w) {
  const out = [];
  let cur = '';
  for (let word of String(t).split(/\s+/).filter(Boolean)) {
    while (word.length > w) { if (cur) { out.push(cur); cur = ''; } out.push(word.slice(0, w)); word = word.slice(w); }
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= w) cur = `${cur} ${word}`;
    else { out.push(cur); cur = word; }
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

function ikkiUstun(chap, ong, w) {
  if (chap.length + 1 + ong.length <= w) return [chap + ' '.repeat(w - chap.length - ong.length) + ong];
  return [...bol(chap, w), ong.padStart(w)];
}

const SARLAVHA = { sotuv: 'SAVDO CHEKI', vozvrat: 'QAYTARISH (VOZVRAT)', tolov: "TO'LOV KVITANSIYASI", almashtirish: 'TOVAR ALMASHTIRISH' };

/** Chek → qatorlar [{ text, markaz, qalin, katta, chiziq }] */
function maket(c) {
  const w = KENGLIK, out = [];
  const chap = (t, o = {}) => bol(chekMatn(t), w).forEach(l => out.push({ text: l, ...o }));
  const markaz = (t, o = {}) => bol(chekMatn(t), o.katta ? Math.floor(w / 2) : w).forEach(l => out.push({ text: l, markaz: true, ...o }));
  const ikki = (k, v, o = {}) => ikkiUstun(chekMatn(k), chekMatn(v), w).forEach(l => out.push({ text: l, ...o }));
  const chiziq = () => out.push({ chiziq: true });
  const tovarlar = (qq) => {
    for (const q of qq) {
      chap(`${q.nomi || 'Tovar'}${q.yaroqli === false ? ' (yaroqsiz)' : ''}`);
      // 2026-12-17: miqdor birlik bilan — "3 dona (9 kg)" (telegram.utils chekQatorlar → birlik.utils)
      const m = q.miqdor || son(q.dona);
      if (n(q.narx) > 0) ikki(`  ${m} x ${s(q.narx)}`, s(q.summa ?? n(q.dona) * n(q.narx)));
      else chap(`  ${m}`);
    }
  };

  const f = c.firma || {};
  if (f.nomi) markaz(f.nomi, { qalin: true, katta: true });
  if (f.telefon) markaz(`Tel: ${f.telefon}`);
  if (f.manzil) markaz(f.manzil);
  chiziq();
  markaz(SARLAVHA[c.tur] || 'CHEK', { qalin: true });
  if (c.raqam) ikki('Chek:', c.raqam);
  ikki('Sana:', sanaVaqt(c.sana));
  if (c.sotuvchi) chap(`Sotuvchi: ${c.sotuvchi}`);
  chap(`Mijoz: ${c.mijoz || ''}`);
  if (c.mijozTel) chap(`Tel: ${c.mijozTel}`);
  chiziq();

  if (c.tur === 'sotuv') {
    const qq = (c.qatorlar || []).filter(q => n(q.dona) > 0);
    tovarlar(qq);
    chiziq();
    const jami = qq.reduce((a, q) => a + n(q.summa), 0);
    ikki('Jami:', s(jami));
    if (n(c.chegirma) > 0.5) ikki('Chegirma:', `-${s(c.chegirma)}`);
    const tolanadi = Math.max(0, jami - n(c.chegirma));
    ikki("TO'LANADI:", s(tolanadi), { qalin: true });
    if (n(c.naqd) > 0.5 || n(c.plastik) <= 0.5) ikki("Naqd to'landi:", s(c.naqd));
    if (n(c.plastik) > 0.5) ikki('Karta (tasdiq kutilmoqda):', s(c.plastik));
    const qarzga = Math.max(0, tolanadi - n(c.naqd) - n(c.plastik));
    if (qarzga > 0.5) {
      ikki('Qarzga:', s(qarzga), { qalin: true });
      if (c.tolovSana) ikki("To'lov sanasi:", sanaKun(c.tolovSana));
    }
  } else if (c.tur === 'vozvrat') {
    tovarlar(c.qatorlar || []);
    chiziq();
    if (c.asosRaqam) ikki('Sotuv:', c.asosRaqam);
    ikki(c.usul === 'naqd' ? 'Naqd qaytarildi:' : 'Qarzdan ayirildi:', s(c.summa), { qalin: true });
  } else if (c.tur === 'tolov') {
    if (n(c.naqd) > 0.5) ikki('Naqd:', s(c.naqd));
    if (n(c.plastik) > 0.5) ikki('Karta (tasdiq kutilmoqda):', s(c.plastik));
    ikki("TO'LANDI:", s(n(c.naqd) + n(c.plastik)), { qalin: true });
  } else if (c.tur === 'almashtirish') {
    if (c.asosRaqam) ikki('Asl chek:', c.asosRaqam);
    chap('Qaytarildi:', { qalin: true });
    tovarlar(c.qaytgan || []);
    ikki('Qaytgan summa:', s(c.qaytganSumma));
    chiziq();
    chap("O'rniga berildi:", { qalin: true });
    tovarlar((c.yangi || []).filter(q => n(q.dona) > 0));
    ikki('Yangi summa:', s(c.yangiSumma));
    chiziq();
    const d = n(c.farq);
    if (Math.abs(d) < 0.5) ikki('Farq:', "yo'q", { qalin: true });
    else if (d > 0) ikki(c.usul === 'naqd' ? "Farq (naqd to'landi):" : 'Farq (qarzga):', s(d), { qalin: true });
    else ikki(c.usul === 'naqd' ? 'Farq (naqd qaytarildi):' : 'Farq (qarzdan ayirildi):', s(-d), { qalin: true });
  }
  if (c.balans !== undefined && c.balans !== null) {
    const b = n(c.balans);
    if (b < -0.5) ikki('Umumiy qarz:', s(-b), { qalin: true });
    else if (b > 0.5) ikki('Haqingiz:', s(b));
    else ikki('Umumiy qarz:', "yo'q");
  }
  chiziq();
  markaz(f.izoh || 'Xaridingiz uchun rahmat!');
  return out;
}

/** Qatorlar → PDF Buffer (80 mm eni, uzunligi matnga qarab) */
function pdf(satrlar) {
  const balandlik = satrlar.reduce((a, l) => a + (l.chiziq ? QATOR * 0.8 : (l.katta ? QATOR * 2 : QATOR)), 0) + 2 * CHET + 4;
  const doc = new PDFDocument({ size: [ENI, Math.max(balandlik, 60 * MM)], margin: CHET, compress: false, info: { Title: 'Chek', Creator: "Ta'mzor" } });
  const bufs = [];
  doc.on('data', (b) => bufs.push(b));
  const tayyor = new Promise((res, rej) => { doc.on('end', () => res(Buffer.concat(bufs))); doc.on('error', rej); });
  let y = CHET;
  for (const l of satrlar) {
    if (l.chiziq) {
      const yy = y + QATOR * 0.4;
      doc.save().moveTo(CHET, yy).lineTo(ENI - CHET, yy).lineWidth(0.6).dash(2, { space: 2 }).stroke().undash().restore();
      y += QATOR * 0.8;
      continue;
    }
    const fs = l.katta ? FONT * 2 : FONT;
    doc.font(l.qalin ? 'Courier-Bold' : 'Courier').fontSize(fs)
      .text(l.text, CHET, y, { width: ENI - 2 * CHET, align: l.markaz ? 'center' : 'left', lineBreak: false });
    y += l.katta ? QATOR * 2 : QATOR;
  }
  doc.end();
  return tayyor;
}

async function firma() {
  const rows = await SozlamaModel.findAll({ where: { kalit: ['chek_nomi', 'chek_telefon', 'chek_manzil', 'chek_izoh'] }, raw: true });
  const m = Object.fromEntries(rows.map(r => [r.kalit.slice(5), String(r.qiymat || '').trim()]));
  return { nomi: m.nomi || '', telefon: m.telefon || '', manzil: m.manzil || '', izoh: m.izoh || '' };
}

/** Chek ma'lumotidan PDF Buffer (firma rekvizitlari sozlamadan) */
async function chekPdf(c) {
  return pdf(maket({ ...c, firma: c.firma || await firma() }));
}

const faylNomi = (c) => `chek-${chekMatn(c.raqam || c.tur || 'chek').replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;

module.exports = { chekPdf, maket, pdf, chekMatn, faylNomi, KENGLIK };
