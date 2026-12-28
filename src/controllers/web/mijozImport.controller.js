/**
 * MIJOZLAR IMPORTI — Excel/CSV ro'yxatni tizimga o'tkazish (boshqa tizimdan ko'chish yoki ommaviy qo'shish).
 *
 * Oqim:
 *   1. POST /mijozlar/import/oqish  — fayl o'qiladi; ustunlar bizning maydonlarga avtomatik moslanadi,
 *                                     "mas'ul shaxs" nomlari mavjud agentlarga taklif qilinadi. Hech narsa yozilmaydi.
 *   2. POST /mijozlar/import  rejim=tekshir — har qator: yangi / yangilanadi / o'zgarishsiz / xato (+ ogohlantirishlar).
 *   3. POST /mijozlar/import  rejim=saqla   — xuddi shu hisob, bitta tranzaksiyada saqlanadi.
 *
 * Qoidalar:
 *   - Mavjud mijoz telefon (oxirgi 9 raqam, telefon yoki telefon2) bo'yicha, bo'lmasa aynan shu nom bo'yicha topiladi.
 *     Topilsa YANGILANADI: fayldagi to'ldirilgan kataklar yoziladi, bo'sh katak bordagini o'chirmaydi.
 *   - «Balans» ustuni faqat YANGI mijozga yoziladi — mavjud mijozning balansi savdo va to'lovlardan yuradi.
 *     Standart: manfiy son = mijoz qarzi (bizning `mijoz.balans` bilan bir xil ishora); sozlamada teskarisi ham bor.
 *   - «Qarzdorlik» ustuni (musbat son = mijozning bizga qarzi, eski tizimdan) yangi va tizimda BOR mijozga ham
 *     boshlang'ich qoldiq bo'lib yoziladi — kartadagi "Boshlang'ich qoldiq" va scripts/mijozlar-qarz.js bilan bir xil:
 *     boshlangich_balans = −qarz, joriy balans faqat farqqa suriladi (savdo/to'lovlar joyida), boshlangich_izoh
 *     "Eski tizimdan qarz …". Qayta yuklash qarzni ikki marta qo'shmaydi; bo'sh katak — tegilmaydi, 0 — import
 *     yozgan qarz olib tashlanadi. Kartada qo'lda kiritilgan boshlang'ich qoldiq (izohi "Eski tizim…" emas) o'zgartirilmaydi.
 *   - Hudud (territoriya) va toifa nomi bo'yicha topiladi, bo'lmasa yaratiladi.
 *   - Mas'ul shaxs → agent: ilova bergan xarita bo'yicha (mavjud agent id | 'yangi' — agent yaratiladi | null — biriktirilmaydi).
 *   - Eski tizim tarixi (birinchi/oxirgi savdo, xaridlar soni, ko'chirilgan qarz) yangi mijoz izohiga yoziladi.
 *   - Bir necha varaqli Excel (har varaq — bitta agentning mijozlari, varaq nomi = agent): hamma varaq bitta
 *     ro'yxatga qo'shiladi, varaq nomi «Varaq (agent)» ustuni bo'lib mas'ul shaxs o'rnida turadi — bitta
 *     yuklashda hamma agentning hamma mijozi kiradi. Varaqlardagi ustunlar sarlavha nomi bo'yicha birlashadi.
 *   - Eski tizim ID ustuni bo'lsa ("ИД клиента"), mijoz shu ID bo'yicha topiladi (izohda "Eski tizim ID: <id>") —
 *     qayta yuklash takror yaratmaydi; ID bor faylda bir xil nom/telefon xato emas (boshqa-boshqa do'konlar).
 *   - Tizimda BOSHQA agentga (diller ham) biriktirilgan mijoz standart holatda o'zgartirilmaydi va takror
 *     yaratilmaydi — u boshqa agentning ishlayotgan mijozi. sozlama.agentKochir=true bo'lsa fayldagi agentga o'tadi.
 *   - Tizimdagi bitta mijozga fayldan faqat bitta qator moslanadi.
 */
const ExcelJS = require('exceljs');
const { MijozModel, TerritoriyaModel, MijozKategoriyaModel, AgentModel } = require('../../models/index');
const HttpException = require('../../utils/HttpException.utils');
const sequelize = require('../../db/db-sequelize');

const MAX_QATOR = 5000;
const KUNLAR = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
/* Ko'p varaqli faylda qo'shiladigan ustun: varaq nomi (= agent) */
const VARAQ_USTUN = 'Varaq (agent)';
const VARAQ_KALIT = 'varaq (agent)';
/* Rus/qisqa kun nomlari → bizning qisqartma; raqam 1–7 = Du…Ya */
const KUN_SINONIM = { 'пн': 'Du', 'вт': 'Se', 'ср': 'Ch', 'чт': 'Pa', 'пт': 'Ju', 'сб': 'Sh', 'вс': 'Ya', 'mo': 'Du', 'tu': 'Se', 'we': 'Ch', 'th': 'Pa', 'fr': 'Ju', 'sa': 'Sh', 'su': 'Ya' };
/* Boshqa tizim toifa nomlari → tizimdagi nomlar (birinchi topilgani olinadi) */
const TOIFA_SINONIM = {
  'супермаркеты': ['supermarket', 'supermarketlar'], 'супермаркет': ['supermarket', 'supermarketlar'],
  'розница': ['chakana savdo', 'chakana'], 'розничная торговля': ['chakana savdo', 'chakana'],
  'оптовая торговля': ['ulgurji savdo', 'ulgurji', 'optom'], 'опт': ['ulgurji savdo', 'ulgurji', 'optom'],
  'horeca': ['horeca'], 'хорека': ['horeca'],
};

/* Bizning maydonlar va ular fayl sarlavhasida qanday atalishi mumkinligi (ustuvorlik tartibida) */
const MAYDONLAR = [
  { k: 'nomi',            nom: 'Mijoz nomi',          majburiy: true,
    kalitlar: ["to'liq ismi", 'mijoz nomi', 'nomi', 'mijoz', "do'kon", "do'kon nomi", 'name', 'название', 'наименование', 'клиент', 'название клиента', 'наименование клиента', 'fio', 'f.i.o'] },
  { k: 'eski_id',         nom: 'Eski tizim ID',
    kalitlar: ['eski id', 'eski tizim id', 'ид клиента', 'id клиента', 'client id', 'код клиента'] },
  { k: 'telefon',         nom: 'Telefon',
    kalitlar: ['telefon raqami', 'telefon', 'tel', 'phone', 'телефон', 'telefon 1'] },
  { k: 'telefon2',        nom: "Qo'shimcha telefon",
    kalitlar: ['telefon 2', "qo'shimcha telefon", 'kompaniya telefon raqami', 'tel 2', 'phone 2'] },
  { k: 'masul',           nom: "Mas'ul shaxs (agent)",
    kalitlar: [VARAQ_KALIT, "ma'sul shaxs fio", "mas'ul shaxs", "ma'sul shaxs", 'agent', 'agent nomi', 'agent fio', 'ответственный', 'агент', 'торговый агент'] },
  { k: 'hudud',           nom: 'Hudud (tuman)',
    kalitlar: ['hudud', 'tuman', 'territoriya', 'hudud (tuman)', 'kategoriya', 'район', 'регион', 'region', 'viloyat', 'город', 'область'] },
  { k: 'tuman',           nom: "Tuman (manzilga qo'shiladi)",
    kalitlar: ['территория', 'tuman / shahar'] },
  { k: 'toifa',           nom: 'Toifa (narx ro\'yxati)',
    kalitlar: ['toifa', 'mijoz toifasi', 'категория клиента'] },
  { k: 'holat',           nom: 'Holati',
    kalitlar: ['holati', 'holat', 'status', 'статус'] },
  { k: 'turi',            nom: 'Mijoz turi',
    kalitlar: ['mijoz turi', 'turi', 'тип клиента'] },
  { k: 'manzil',          nom: 'Manzil',
    kalitlar: ['manzil', 'joylashuv', 'address', 'адрес', 'manzili'] },
  { k: 'mo_ljal',         nom: "Mo'ljal",
    kalitlar: ["mo'ljal", 'moljal', 'ориентир'] },
  { k: 'yuridik_nomi',    nom: 'Yuridik nomi',
    kalitlar: ['yuridik nomi', 'yuridik nom', 'tashkilot', 'korxona', 'юридическое название', 'название фирмы', 'фирма'] },
  { k: 'inn',             nom: 'STIR (INN)',
    kalitlar: ['stir', 'inn', 'инн', 'stir (inn)'] },
  { k: 'bank',            nom: 'Bank',           kalitlar: ['bank', 'банк'] },
  { k: 'hisob_raqam',     nom: 'Hisob raqami',   kalitlar: ['hisob raqami', 'hisob raqam', 'h/r', 'р/с', 'расчетный счет'] },
  { k: 'mfo',             nom: 'MFO',            kalitlar: ['mfo', 'мфо'] },
  { k: 'narx_turi',       nom: 'Narx turi',      kalitlar: ['narx turi', 'narx', 'тип цены'] },
  { k: 'kredit_limit',    nom: 'Kredit limiti',  kalitlar: ['kredit limiti', 'kredit limit', 'limit', 'кредитный лимит'] },
  { k: 'tolov_muddati_kun', nom: "To'lov muddati (kun)", kalitlar: ["to'lov muddati", "to'lov muddati (kun)", 'muddat', 'срок оплаты'] },
  { k: 'tashrif_kunlari', nom: 'Tashrif kunlari', kalitlar: ['tashrif kunlari', 'kunlar', 'hafta kunlari', 'дни посещения', 'дни посишения', 'дни визита'] },
  { k: 'sinf',            nom: 'Sinf (A–D)',     kalitlar: ['sinf', 'class', 'класс'] },
  { k: 'lat',             nom: 'Kenglik (lat)',  kalitlar: ['lat', 'latitude', 'kenglik', 'широта'] },
  { k: 'lng',             nom: 'Uzunlik (lng)',  kalitlar: ['lng', 'lon', 'long', 'longitude', 'uzunlik', 'долгота'] },
  { k: 'qarz',            nom: 'Qarzdorlik (musbat = qarz)',
    kalitlar: ['qarzdorlik', 'qarzdorligi', 'qarz', 'qarzi', 'qarz summasi', 'долг', 'задолженность', 'дебиторская задолженность', 'debt'] },
  { k: 'balans',          nom: 'Balans (faqat yangi mijozga)', kalitlar: ['balans', 'qoldiq', 'saldo', 'баланс', 'сальдо', 'balance'] },
  { k: 'kontakt',         nom: "Kontakt shaxs (izohga)", kalitlar: ['kontakt shaxs', 'контактное лицо', 'contact'] },
  { k: 'izoh',            nom: 'Izoh',           kalitlar: ['izoh', 'eslatma', 'комментарий', 'примечание', 'comment', 'note'] },
  { k: 'birinchi_savdo',  nom: 'Birinchi savdo (tarix)', kalitlar: ['birinchi savdo', 'birinchi xarid', 'первая продажа'] },
  { k: 'oxirgi_savdo',    nom: 'Oxirgi savdo (tarix)',   kalitlar: ['oxirgi savdo', 'oxirgi xarid', 'последняя продажа'] },
  { k: 'xaridlar_soni',   nom: 'Xaridlar soni (tarix)',  kalitlar: ['xaridlar soni', 'karidor soni', 'xaridlar', 'количество покупок'] },
];

/* ── Yordamchilar ── */
const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const norm = s => String(s ?? '').toLowerCase().replace(/[ʻʼ‘’`´']/g, "'").replace(/\s+/g, ' ').trim();
const toza = s => String(s ?? '').replace(/[ʻʼ‘’`´]/g, "'").replace(/\s+/g, ' ').trim();
const tel9 = s => { const d = String(s ?? '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };
/* Telefon to'g'ri shakldami (+998 va 9 raqam) */
const telTogri = s => /^\+998\d{9}$/.test(String(s || ''));
const bosh = v => v === null || v === undefined || String(v).trim() === '';

/* Kirill → lotin (taqqoslash uchun, saqlanmaydi): "Самарканд" ≈ "Samarqand", "Навои" ≈ "Navoiy" */
const KIRILL = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'j','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'x','ц':'ts','ч':'ch','ш':'sh','щ':'sh','ъ':'','ы':'i','ь':'','э':'e','ю':'yu','я':'ya','ў':'o','қ':'q','ғ':'g','ҳ':'h' };
const lotin = s => norm(s).replace(/[а-яёўқғҳ]/g, c => KIRILL[c] ?? c);
/* Joy nomi kaliti: lotin, apostrofsiz, "sh/t/tumani/viloyati/г./обл." kabi qo'shimchalarsiz */
const JOY_QOSHIMCHA = new Set(['sh', 'sh.', 'shahar', 'shahri', 't', 't.', 'tuman', 'tumani', 'viloyat', 'viloyati', 'vil', 'vil.', 'g', 'g.', 'gorod', 'oblast', 'obl', 'obl.', 'rayon', 'r-n', 'resp', 'respublikasi']);
const joyKalit = s => lotin(s).replace(/'/g, '').split(/[\s,()]+/).filter(t => t && !JOY_QOSHIMCHA.has(t)).join(' ');
/* Ikki nom bir-biriga yaqinmi (imlo farqi: samarkand ↔ samarqand) */
function yaqin(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const L = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < 5) return false;
  return levenshtein(a, b) <= (L >= 8 ? 2 : 1);
}

function telefonNormal(v) {
  const s = toza(v);
  if (!s) return '';
  const d = s.replace(/\D/g, '');
  if (d.length === 9) return '+998' + d;
  if (d.length === 12 && d.startsWith('998')) return '+' + d;
  // "998998901234567" — kod ikki marta yozilgan
  if (d.length === 15 && d.startsWith('998998')) return '+' + d.slice(3);
  // "8 90 123 45 67" / "0901234567" — eski shakl
  if (d.length === 10 && (d[0] === '8' || d[0] === '0')) return '+998' + d.slice(1);
  return s.slice(0, 20);
}
function sonParse(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const matn = String(v).trim();
  const manfiy = /^[-−–]/.test(matn) || /^\(.*\)$/.test(matn);
  // Bo'sh joy (oddiy/NBSP/ingichka), valyuta va boshqa belgilar olib tashlanadi — faqat raqam , .
  let s = matn.replace(/[^\d,.]/g, '');
  if (!s || !/\d/.test(s)) return null;
  const nuqta = (s.match(/\./g) || []).length, vergul = (s.match(/,/g) || []).length;
  if (nuqta && vergul) {
    // Ikkalasi bor: oxirgisi — kasr, qolgani minglik ("1.250.000,50" / "1,250,000.50")
    const kasr = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
    const ming = kasr === ',' ? '.' : ',';
    s = s.split(ming).join('').replace(kasr, '.');
  } else if (nuqta > 1 || vergul > 1) {
    // Bir xil belgi bir necha marta — minglik ajratgich ("1.250.000", "1,250,000")
    s = s.replace(/[.,]/g, '');
  } else if (vergul === 1) {
    // Bitta vergul: aniq 3 xona — minglik ("1,250"), aks holda kasr ("1,5", "41,311081")
    s = /^\d{1,3},\d{3}$/.test(s) ? s.replace(',', '') : s.replace(',', '.');
  }
  // Bitta nuqta — kasr ("12.5", "41.311")
  const x = parseFloat(s);
  if (!Number.isFinite(x)) return null;
  return manfiy ? -x : x;
}
function sanaMatn(v) {
  if (v instanceof Date && !isNaN(v)) return `${String(v.getDate()).padStart(2, '0')}.${String(v.getMonth() + 1).padStart(2, '0')}.${v.getFullYear()}`;
  return toza(v);
}
/* exceljs katagi: richText / hyperlink / formula / Date → oddiy qiymat */
function katak(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return sanaMatn(v);
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map(r => r.text).join('');
    if ('result' in v) return katak(v.result);
    if ('text' in v) return katak(v.text);
    if ('hyperlink' in v) return katak(v.text || v.hyperlink);
    return String(v);
  }
  return v;
}
function levenshtein(a, b) {
  const m = a.length, k = b.length; if (!m) return k; if (!k) return m;
  let prev = Array.from({ length: k + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= k; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[k];
}
/* Varaq / mas'ul shaxs nomi → agent taklifi. Nom so'zlari agent ismi so'zlari bilan solishtiriladi:
   "Azizbek Kattaqorgon" → "Azizbek K" (K — Kattaqo'rg'on boshi), "Azizbek Samarqand" → "Azizbek",
   "Jahongir" → "Johongir Saydullayev" (imlo farqi). Eng ko'p so'zi mos, ortiqcha so'zi kam agent tanlanadi. */
const sozlar = s => lotin(s).replace(/'/g, '').split(/[\s,.()\-_/]+/).filter(Boolean);
function sozMos(x, t) {
  if (x === t) return 1;
  if (t.length <= 2) return x.startsWith(t) ? 0.8 : 0;               // bosh harf: "K" ↔ "Kattaqorgon"
  if (Math.min(x.length, t.length) >= 4 && (x.startsWith(t) || t.startsWith(x))) return 0.9;   // "Aziz" ↔ "Azizbek"
  return yaqin(x, t) ? 0.85 : 0;
}
function agentTaklif(nom, agentlar) {
  const s = norm(nom); if (!s) return null;
  const aniq = agentlar.find(a => norm(a.fullname) === s); if (aniq) return aniq.id;
  const ns = sozlar(nom);
  if (!ns.length) return null;
  let eng = null, engBall = 0, teng = false;
  for (const a of agentlar) {
    const as = sozlar(a.fullname);
    if (!as.length) continue;
    let ball = 0, kuchli = false;
    const band = new Set();
    for (const t of as) {
      let b = 0, bi = -1;
      ns.forEach((x, i) => { if (band.has(i)) return; const m = sozMos(x, t); if (m > b) { b = m; bi = i; } });
      if (b > 0) { ball += b; band.add(bi); if (b >= 0.85 && t.length >= 3) kuchli = true; }
      else ball -= 0.5;                                                  // agent ismida nomda yo'q so'z
    }
    if (!kuchli || ball <= 0) continue;
    if (ball > engBall + 1e-9) { eng = a.id; engBall = ball; teng = false; }
    else if (Math.abs(ball - engBall) < 1e-9) teng = true;
  }
  return teng ? null : eng;
}

/* ── CSV ── */
function csvOqi(matn) {
  const t = matn.replace(/^﻿/, '');
  const birinchi = t.split(/\r?\n/)[0] || '';
  const ajr = (birinchi.match(/;/g) || []).length > (birinchi.match(/,/g) || []).length ? ';' : ',';
  const qatorlar = []; let qator = [], katak = '', tirnoq = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (tirnoq) {
      if (c === '"') { if (t[i + 1] === '"') { katak += '"'; i++; } else tirnoq = false; }
      else katak += c;
    } else if (c === '"') tirnoq = true;
    else if (c === ajr) { qator.push(katak); katak = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; qator.push(katak); qatorlar.push(qator); qator = []; katak = ''; }
    else katak += c;
  }
  if (katak !== '' || qator.length) { qator.push(katak); qatorlar.push(qator); }
  return qatorlar;
}

async function faylniOqi(file) {
  const nom = (file.originalname || '').toLowerCase();
  if (nom.endsWith('.csv') || nom.endsWith('.txt')) {
    const jadval = csvOqi(file.buffer.toString('utf8'));
    while (jadval.length && jadval[0].every(bosh)) jadval.shift();
    if (!jadval.length) throw new HttpException(400, "Fayl bo'sh");
    const ustunlar = jadval[0].map(h => toza(h));
    const qatorlar = jadval.slice(1).filter(r => r.some(c => !bosh(c))).slice(0, MAX_QATOR)
      .map(r => ustunlar.map((_, i) => (r[i] === undefined ? '' : r[i])));
    return { ustunlar, qatorlar, raqamlar: qatorlar.map((_, i) => i + 2), varaqlar: [] };
  }

  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(file.buffer); }
  catch { throw new HttpException(400, "Fayl o'qilmadi — .xlsx (Excel 2007+) yoki .csv yuboring"); }
  // Har varaq alohida o'qiladi (yashirin varaqlar tashlanadi); ma'lumotli varaqlar ro'yxati
  const varaqlar = [];
  for (const ws of wb.worksheets) {
    if (ws.state && ws.state !== 'visible') continue;
    const jadval = [];
    ws.eachRow({ includeEmpty: false }, (row, raqam) => { jadval.push({ q: row.values.slice(1).map(katak), raqam }); });
    const birinchi = jadval.findIndex(r => r.q.some(c => !bosh(c)));
    if (birinchi < 0) continue;
    const sarlavha = jadval[birinchi].q.map(h => toza(h));
    const qatorlar = jadval.slice(birinchi + 1).filter(r => r.q.some(c => !bosh(c)));
    if (!qatorlar.length) continue;
    varaqlar.push({ nom: toza(ws.name) || `Varaq ${varaqlar.length + 1}`, sarlavha, qatorlar });
  }
  if (!varaqlar.length) throw new HttpException(400, "Fayl bo'sh");

  // Bitta varaq — avvalgidek. Bir nechta — ustunlar sarlavha nomi bo'yicha birlashadi, boshiga varaq nomi qo'shiladi
  const kop = varaqlar.length > 1;
  const ustunlar = kop ? [VARAQ_USTUN] : [];
  const ustunIdx = new Map();                     // norm(sarlavha) → umumiy ustun indeksi
  for (const v of varaqlar) {
    v.xarita = v.sarlavha.map((h, i) => {
      // Sarlavhasiz ustun: bo'sh bo'lsa tashlanadi (masalan, chap chetdagi bo'sh ustun), to'ldirilgan bo'lsa nomlanadi
      const k = norm(h);
      if (!k) {
        if (!v.qatorlar.some(r => !bosh(r.q[i]))) return -1;
        const nomi = `${kop ? v.nom + ': ' : ''}Ustun ${i + 1}`;
        ustunlar.push(nomi); return ustunlar.length - 1;
      }
      if (!ustunIdx.has(k)) { ustunlar.push(h); ustunIdx.set(k, ustunlar.length - 1); }
      return ustunIdx.get(k);
    });
    // Sarlavha qatoridan o'ngda qolgan, sarlavhasiz ustunlar ham bo'lishi mumkin — ular yuqoridagi qoida bilan
    const enKop = Math.max(0, ...v.qatorlar.map(r => r.q.length));
    for (let i = v.sarlavha.length; i < enKop; i++) {
      if (!v.qatorlar.some(r => !bosh(r.q[i]))) { v.xarita[i] = -1; continue; }
      ustunlar.push(`${kop ? v.nom + ': ' : ''}Ustun ${i + 1}`); v.xarita[i] = ustunlar.length - 1;
    }
  }
  const qatorlar = [], raqamlar = [], varaqIdx = [];
  varaqlar.forEach((v, vi) => {
    for (const r of v.qatorlar) {
      if (qatorlar.length >= MAX_QATOR) return;
      const q = ustunlar.map(() => '');
      if (kop) q[0] = v.nom;
      v.xarita.forEach((ui, i) => { if (ui >= 0 && r.q[i] !== undefined && r.q[i] !== null) q[ui] = r.q[i]; });
      qatorlar.push(q); raqamlar.push(r.raqam); varaqIdx.push(vi);
    }
  });
  return {
    ustunlar, qatorlar, raqamlar,
    varaqlar: kop ? varaqlar.map((v, vi) => ({ nom: v.nom, soni: varaqIdx.filter(x => x === vi).length, jami: v.qatorlar.length })) : [],
  };
}

/* Avto moslash: har maydon uchun mos sarlavhalar ichidan eng to'liq to'ldirilgani */
function avtoXarita(ustunlar, qatorlar) {
  const nu = ustunlar.map(norm);
  const toldirilgan = ustunlar.map((_, i) => qatorlar.reduce((s, r) => s + (bosh(r[i]) ? 0 : 1), 0));
  const band = new Set();
  const xarita = {};
  for (const m of MAYDONLAR) {
    let tanlov = null, engYaxshi = -1;
    m.kalitlar.forEach((kal, ustuvorlik) => {
      nu.forEach((h, i) => {
        if (h !== kal || band.has(i)) return;
        const ball = toldirilgan[i] * 1000 - ustuvorlik;
        if (ball > engYaxshi) { engYaxshi = ball; tanlov = i; }
      });
    });
    if (tanlov !== null && toldirilgan[tanlov] > 0) { xarita[m.k] = tanlov; band.add(tanlov); }
    else xarita[m.k] = null;
  }
  return { xarita, toldirilgan };
}

/* ── Bitta qatorni bizning shaklga keltirish ── */
function qatorniTayyorla(r, xarita, sozlama) {
  const ol = k => (xarita[k] === null || xarita[k] === undefined) ? '' : r[xarita[k]];
  const ogoh = [];
  const m = {};
  m.nomi = toza(ol('nomi'));
  if (m.nomi.length > 150) { m.nomi = m.nomi.slice(0, 150); ogoh.push('nom qisqartirildi'); }
  m.telefon = telefonNormal(ol('telefon'));
  m.telefon2 = telefonNormal(ol('telefon2'));
  if (m.telefon && tel9(m.telefon).length < 9) ogoh.push("telefon raqami to'liq emas");
  else if (m.telefon && !telTogri(m.telefon)) ogoh.push(`telefon raqami noto'g'ri (${m.telefon.replace(/\D/g, '').length} raqam) — kartada tuzating`);
  m.eski_id = toza(ol('eski_id')).slice(0, 60);
  m.kontakt = toza(ol('kontakt')).slice(0, 100);
  m.tuman = toza(ol('tuman')).slice(0, 100);
  m.masul = toza(ol('masul'));
  m.hudud = toza(ol('hudud'));
  m.toifa = toza(ol('toifa'));
  const holat = norm(ol('holat'));
  m.faol = holat ? !/nofaol|blok|arxiv|inactive|o'chir|yo'q|false|^0$|неактив|архив/.test(holat) : true;
  const turi = norm(ol('turi'));
  m.yuridik = !!turi && /yurid|mchj|ooo|llc|юрид|xk|ooo/.test(turi);
  m.manzil = toza(ol('manzil'));
  // Tuman manzil boshiga qo'shiladi (manzilda allaqachon yozilmagan bo'lsa): "Urgut t, Mengtepa"
  if (m.tuman && !joyKalit(m.manzil).includes(joyKalit(m.tuman))) m.manzil = m.manzil ? `${m.tuman}, ${m.manzil}` : m.tuman;
  m.manzil = m.manzil.slice(0, 255);
  m.mo_ljal = toza(ol('mo_ljal')).slice(0, 255);
  m.yuridik_nomi = toza(ol('yuridik_nomi')).slice(0, 200);
  m.inn = toza(ol('inn')).slice(0, 20);
  m.bank = toza(ol('bank')).slice(0, 100);
  m.hisob_raqam = toza(ol('hisob_raqam')).slice(0, 30);
  m.mfo = toza(ol('mfo')).slice(0, 10);
  const nt = norm(ol('narx_turi'));
  m.narx_turi = nt ? (/opt|опт/.test(nt) ? 'optom' : 'chakana') : null;
  m.kredit_limit = sonParse(ol('kredit_limit'));
  const muddat = sonParse(ol('tolov_muddati_kun'));
  m.tolov_muddati_kun = muddat && muddat > 0 ? Math.round(muddat) : null;
  const kunlar = toza(ol('tashrif_kunlari'));
  if (kunlar) {
    // "Du," kabi oxirgi ajratgich bo'sh bo'lak beradi — bo'sh bo'laklar tashlanadi.
    // Raqam: 1 = Du … 7 = Ya ("1,3,5", "135"); rus qisqartmasi: Пн, Ср…; takror va tartib tuzatiladi
    const t = [];
    for (const x of kunlar.split(/[,;/ .]+/).filter(Boolean)) {
      if (/^[1-7]+$/.test(x)) { for (const c of x) t.push(KUNLAR[Number(c) - 1]); continue; }
      const q = x.slice(0, 2).toLowerCase();
      const k = KUN_SINONIM[q] || (q[0].toUpperCase() + q.slice(1));
      if (KUNLAR.includes(k)) t.push(k);
    }
    m.tashrif_kunlari = t.length ? KUNLAR.filter(k => t.includes(k)).join(', ') : null;
    if (!t.length) ogoh.push("tashrif kunlari tushunarsiz (Du, Se, Ch… yoki 1–7 kutiladi)");
  } else m.tashrif_kunlari = null;
  const sinf = toza(ol('sinf')).toUpperCase();
  m.sinf = ['A', 'B', 'C', 'D'].includes(sinf) ? sinf : null;
  const lat = sonParse(ol('lat')), lng = sonParse(ol('lng'));
  m.lat = lat !== null && Math.abs(lat) <= 90 ? lat : null;
  m.lng = lng !== null && Math.abs(lng) <= 180 ? lng : null;
  if ((lat !== null || lng !== null) && (m.lat === null || m.lng === null)) ogoh.push("koordinata noto'g'ri");
  const b = sonParse(ol('balans'));
  // Standart: manfiy = qarz (bizning balans bilan bir xil). 'musbat' — faylda qarz musbat yozilgan.
  m.balans = b === null ? null : (sozlama.balansIshora === 'musbat' ? -b : b);
  // Qarzdorlik: musbat = mijoz bizga qarz (manfiy — oldindan to'lagan). Bo'sh katak — ma'lumot yo'q
  m.qarz = sonParse(ol('qarz'));
  if (m.qarz !== null) {
    if (b !== null && Math.abs(-m.qarz - m.balans) > 0.5) ogoh.push('«Balans» ustuni olinmadi — «Qarzdorlik» yozildi');
    m.balans = -m.qarz;
  }
  m.izoh = toza(ol('izoh'));
  m.birinchi_savdo = sanaMatn(ol('birinchi_savdo'));
  m.oxirgi_savdo = sanaMatn(ol('oxirgi_savdo'));
  const xs = sonParse(ol('xaridlar_soni'));
  m.xaridlar_soni = xs === null ? null : Math.round(xs);
  if (!m.telefon) ogoh.push('telefon yo\'q');
  if (xarita.hudud !== null && xarita.hudud !== undefined && !m.hudud) ogoh.push('tuman ko\'rsatilmagan');
  return { m, ogoh };
}

/* Boshlang'ich qoldiq izohi: import yozgan (yoki scripts/mijozlar-qarz.js) — "Eski tizim…" bilan boshlanadi.
   Boshqa izohli boshlang'ich qoldiq kartada qo'lda kiritilgan — importda o'zgartirilmaydi */
const QARZ_BELGI = 'Eski tizimdan qarz';
/* Server vaqti bo'yicha YYYY-MM-DD (toISOString UTC — tungi 00:00–05:00 da oldingi kun chiqardi) */
const mahalliySana = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const importYozgan = izoh => !izoh || /^eski tizim/i.test(String(izoh).trim());

/* Mijoz izohidagi "Eski tizim ID: <id>" belgisi */
const eskiIdOl = izoh => { const x = /Eski tizim ID: ([^\s·,;]+)/.exec(String(izoh || '')); return x ? x[1] : null; };

/* Yangi mijoz izohi: fayl izohi + mijoz turi + eski tizim tarixi + ko'chirilgan qarz */
function izohTuz(m, sana) {
  const q = [];
  if (m.izoh) q.push(m.izoh);
  if (m.kontakt) q.push(`Kontakt: ${m.kontakt}`);
  // Qayta importda shu ID bo'yicha topiladi (scripts/mijozlar-import.js bilan bir xil belgi)
  if (m.eski_id) q.push(`Eski tizim ID: ${m.eski_id}`);
  if (m.yuridik) q.push('Yuridik shaxs');
  if (m.xaridlar_soni || m.birinchi_savdo || m.oxirgi_savdo) {
    const t = [];
    if (m.xaridlar_soni) t.push(`${m.xaridlar_soni} xarid`);
    if (m.birinchi_savdo || m.oxirgi_savdo) t.push([m.birinchi_savdo, m.oxirgi_savdo].filter(Boolean).join(' – '));
    q.push('Eski tizim: ' + t.join(', '));
  }
  if (m.balans !== null && Math.abs(m.balans) > 0.5) {
    q.push(m.balans < 0
      ? `Eski tizimdan qarz: ${Math.round(-m.balans).toLocaleString('ru-RU')} so'm (import ${sana})`
      : `Eski tizimdan oldindan to'lov: ${Math.round(m.balans).toLocaleString('ru-RU')} so'm (import ${sana})`);
  }
  return q.join(' · ') || null;
}

const MATN_MAYDONLAR = ['telefon', 'telefon2', 'manzil', 'mo_ljal', 'yuridik_nomi', 'inn', 'bank', 'hisob_raqam', 'mfo', 'tashrif_kunlari', 'sinf', 'narx_turi'];
const SON_MAYDONLAR = ['kredit_limit', 'tolov_muddati_kun', 'lat', 'lng'];

class MijozImportController {

  /* POST /mijozlar/import/oqish  (multipart: file) */
  oqish = async (req, res) => {
    if (!req.file) throw new HttpException(400, 'Fayl yuborilmadi');
    const { ustunlar, qatorlar, raqamlar, varaqlar } = await faylniOqi(req.file);
    const { xarita, toldirilgan } = avtoXarita(ustunlar, qatorlar);
    const agentlar = await AgentModel.findAll({ attributes: ['id', 'fullname', 'avtolavka'], where: { faol: true }, order: [['fullname', 'ASC']], raw: true });
    // Mas'ul shaxslar — nechta mijozi bor, qaysi agentga o'xshaydi
    const masullar = [];
    if (xarita.masul !== null) {
      const c = new Map();
      for (const r of qatorlar) { const v = toza(r[xarita.masul]); if (v) c.set(v, (c.get(v) || 0) + 1); }
      // Ko'p varaqli faylda varaq tartibida; aks holda mijoz soni bo'yicha
      const tartib = varaqlar.length && xarita.masul === 0 ? [...c.entries()] : [...c.entries()].sort((a, b) => b[1] - a[1]);
      for (const [nom, soni] of tartib) masullar.push({ nom, soni, taklif: agentTaklif(nom, agentlar) });
      // Varaq agent bo'lsa — fayldagi "Агент" ustuni ichida kimlar yozilgani (yordam uchun): "Dilmurod 120, Narpay2 99"
      if (varaqlar.length && xarita.masul === 0) {
        const ai = ustunlar.findIndex((u, i) => i > 0 && ['агент', 'agent', 'торговый агент', "mas'ul shaxs", 'ответственный'].includes(norm(u)));
        if (ai > 0) for (const ms of masullar) {
          const ic = new Map();
          for (const r of qatorlar) if (toza(r[0]) === ms.nom) { const v = toza(r[ai]); if (v) ic.set(v, (ic.get(v) || 0) + 1); }
          ms.fayldaAgent = [...ic.entries()].sort((a, b) => b[1] - a[1]).map(([nom, soni]) => ({ nom, soni }));
        }
      }
    }
    res.send({
      faylNomi: req.file.originalname,
      ustunlar: ustunlar.map((nom, i) => ({ i, nom, toldirilgan: toldirilgan[i], namuna: qatorlar.filter(r => !bosh(r[i])).slice(0, 3).map(r => String(r[i]).slice(0, 40)) })),
      qatorlar,
      maydonlar: MAYDONLAR.map(m => ({ k: m.k, nom: m.nom, majburiy: !!m.majburiy })),
      xarita, masullar, agentlar,
      varaqlar, raqamlar, varaqUstun: varaqlar.length ? 0 : null,
      jami: qatorlar.length, chegara: MAX_QATOR,
    });
  };

  /* POST /mijozlar/import  { qatorlar, xarita, agentXarita, sozlama, rejim } */
  import = async (req, res) => {
    const { qatorlar, xarita = {}, agentXarita = {}, sozlama = {}, rejim = 'tekshir', raqamlar = null, varaqUstun = null } = req.body || {};
    if (!Array.isArray(qatorlar) || !qatorlar.length) throw new HttpException(400, "Qatorlar yo'q");
    if (qatorlar.length > MAX_QATOR) throw new HttpException(400, `Bir safarda ko'pi bilan ${MAX_QATOR} qator`);
    if (xarita.nomi === null || xarita.nomi === undefined) throw new HttpException(400, "«Mijoz nomi» ustuni tanlanmagan");
    const yangilash = sozlama.yangilash !== false;
    const saqla = rejim === 'saqla';
    const bugun = new Date();
    const sanaMatni = `${String(bugun.getDate()).padStart(2, '0')}.${String(bugun.getMonth() + 1).padStart(2, '0')}.${bugun.getFullYear()}`;

    // Saqlash rejimida parallel importlar navbatma-navbat bajariladi: MySQL GET_LOCK sessiyaga
    // bog'langan, shuning uchun alohida ulanish (lockT) butun ish davomida band qilinadi. Qulf
    // olingandan keyin mavjud mijozlar QAYTA o'qiladi va moslanadi, saqlash tranzaksiyasi commit
    // bo'lgach qulf qo'yib yuboriladi — ikki import bir xil mijozni ikki marta yaratmaydi.
    const manba = { raqamlar: Array.isArray(raqamlar) && raqamlar.length === qatorlar.length ? raqamlar : null,
      varaqUstun: Number.isInteger(varaqUstun) && varaqUstun >= 0 ? varaqUstun : null };
    if (!saqla) return this.#bajar(req, res, { qatorlar, xarita, agentXarita, sozlama, rejim, yangilash, saqla, bugun, sanaMatni, manba });
    const lockT = await sequelize.transaction();
    try {
      const [q] = await sequelize.query("SELECT GET_LOCK('mijoz_import', 30) AS ok", { transaction: lockT, type: sequelize.QueryTypes.SELECT });
      if (Number(q && q.ok) !== 1) throw new HttpException(409, "Boshqa import hozir bajarilmoqda — birozdan so'ng qayta urinib ko'ring");
      try {
        await this.#bajar(req, res, { qatorlar, xarita, agentXarita, sozlama, rejim, yangilash, saqla, bugun, sanaMatni, manba });
      } finally {
        await sequelize.query("SELECT RELEASE_LOCK('mijoz_import')", { transaction: lockT }).catch(() => {});
      }
    } finally {
      // lockT hech narsa yozmaydi — faqat ulanishni ushlab turadi (ulanish uzilsa ham qulf MySQL'da bo'shaydi)
      await lockT.commit().catch(() => {});
    }
  };

  async #bajar(req, res, { qatorlar, xarita, agentXarita, sozlama, rejim, yangilash, saqla, bugun, sanaMatni, manba = {} }) {
    const [mavjud, hududlar, toifalar, agentlar] = await Promise.all([
      MijozModel.findAll({ attributes: ['id', 'nomi', 'telefon', 'telefon2', 'manzil', 'mo_ljal', 'territoriya_id', 'kategoriya_id', 'agent_id', 'sinf', 'narx_turi', 'balans', 'kredit_limit', 'tolov_muddati_kun', 'inn', 'hisob_raqam', 'bank', 'mfo', 'yuridik_nomi', 'tashrif_kunlari', 'lat', 'lng', 'faol', 'izoh', 'boshlangich_balans', 'boshlangich_izoh'], raw: true }),
      TerritoriyaModel.findAll({ raw: true }),
      MijozKategoriyaModel.findAll({ raw: true }),
      AgentModel.findAll({ attributes: ['id', 'fullname'], raw: true }),
    ]);
    const telIndeks = new Map(), nomIndeks = new Map(), eskiIndeks = new Map();
    for (const m of mavjud) {
      for (const t of [m.telefon, m.telefon2]) { const k = tel9(t); if (k && !telIndeks.has(k)) telIndeks.set(k, m); }
      const nk = norm(m.nomi); if (nk && !nomIndeks.has(nk)) nomIndeks.set(nk, m);
      const e = eskiIdOl(m.izoh); if (e) { if (!eskiIndeks.has(e)) eskiIndeks.set(e, []); eskiIndeks.get(e).push(m); }
    }
    // Faylda eski tizim ID ustuni tanlangan — mijozlar shu ID bilan farqlanadi (bir xil nom/telefon — boshqa do'kon bo'lishi mumkin)
    const eskiRejim = xarita.eski_id !== null && xarita.eski_id !== undefined;
    const hududMap = new Map(hududlar.map(h => [norm(h.nomi), h]));
    const toifaMap = new Map(toifalar.map(t => [norm(t.nomi), t]));
    const agentMap = new Map(agentlar.map(a => [a.id, a]));
    const yangiHududlar = new Map(), yangiToifalar = new Map(), yangiAgentlar = new Map();

    const agentTanla = (masul) => {
      if (!masul) return { id: null, nom: null };
      const v = agentXarita[masul];
      if (v === 'yangi') { if (!yangiAgentlar.has(masul)) yangiAgentlar.set(masul, { fullname: toza(masul).slice(0, 100).trim() || 'Agent' }); return { id: 'yangi:' + masul, nom: masul + ' (yangi)' }; }
      if (v === null || v === undefined || v === '' ) return { id: null, nom: null };
      const a = agentMap.get(Number(v));
      return a ? { id: a.id, nom: a.fullname } : { id: null, nom: null };
    };
    // Yangi hudud / toifa / agent nomi ustun hajmiga (100) qisqartiriladi — aks holda
    // uzun nom bazada xato beradi yoki keyingi importda mavjudi bilan mos kelmaydi
    const NOM_MAX = 100;
    const qisqa = nom => toza(nom).slice(0, NOM_MAX).trim();
    // Tizimdagi nom bilan moslash: aynan → kirill/lotin va "sh/t/viloyati" farqisiz → bitta yaqin nom
    // ("Самарканд" → "Samarqand", "Навои" → "Navoiy", "Samarqand sh" → "Samarqand")
    const yaqinTop = (nom, royxat) => {
      const jk = joyKalit(nom); if (!jk) return null;
      const aniq = royxat.find(x => joyKalit(x.nomi) === jk); if (aniq) return aniq;
      const c = royxat.filter(x => yaqin(joyKalit(x.nomi), jk));
      return c.length === 1 ? c[0] : null;
    };
    const hududTanla = (nom) => {
      if (!nom || !qisqa(nom)) return null;
      const k = norm(qisqa(nom));
      if (hududMap.has(k)) return hududMap.get(k).id;
      const y = yaqinTop(nom, hududlar); if (y) { hududMap.set(k, y); return y.id; }
      const jk = joyKalit(nom) || k;          // "Навои" va "Навои " — bitta yangi hudud
      if (!yangiHududlar.has(jk)) yangiHududlar.set(jk, { nomi: qisqa(nom) });
      return 'yangi:' + jk;
    };
    const toifaTanla = (nom) => {
      if (!nom || !qisqa(nom)) return null;
      const k = norm(qisqa(nom));
      if (toifaMap.has(k)) return toifaMap.get(k).id;
      for (const sin of TOIFA_SINONIM[k] || []) if (toifaMap.has(sin)) { toifaMap.set(k, toifaMap.get(sin)); return toifaMap.get(k).id; }
      const y = yaqinTop(nom, toifalar); if (y) { toifaMap.set(k, y); return y.id; }
      if (!yangiToifalar.has(k)) yangiToifalar.set(k, { nomi: qisqa(nom) });
      return 'yangi:' + k;
    };

    const natija = [];
    const fayldaTel = new Map(), fayldaNom = new Map(), fayldaEski = new Map();
    const yangiAgentHudud = new Map();      // yangi agent → mijozlari eng ko'p turgan hudud (agent kartasiga)
    const moslangan = new Map();            // tizimdagi mijoz id → unga moslangan fayl qatori
    const boshqaAgentlar = new Map();       // tegilmagan mijozlar: agent nomi → soni
    const agentKochir = sozlama.agentKochir === true;
    // qarzdorlar / qarzJami — boshlang'ich qarzi yoziladigan mijozlar (yangi + bor); qarzMavjud — shundan tizimda bor
    const xulosa = { jami: qatorlar.length, yangi: 0, yangilanadi: 0, ozgarishsiz: 0, xato: 0, qarzdorlar: 0, qarzJami: 0, qarzMavjud: 0, ogohlantirish: 0 };

    qatorlar.forEach((r, i) => {
      const row = Array.isArray(r) ? r : [];
      const n1 = Number(manba.raqamlar?.[i]) || i + 2;   // Excel'dagi qator raqami (1 — sarlavha)
      const varaq = manba.varaqUstun !== null && manba.varaqUstun !== undefined ? toza(row[manba.varaqUstun]) || null : null;
      const joy = varaq ? `«${varaq}» ${n1}` : String(n1);   // xabarlarda: qaysi varaq, qaysi qator
      const { m, ogoh } = qatorniTayyorla(row, xarita, sozlama);
      const agent = agentTanla(m.masul);
      const hududId = hududTanla(m.hudud);
      const toifaId = toifaTanla(m.toifa);
      const qator = { n: n1, varaq, nomi: m.nomi, telefon: m.telefon, hudud: m.hudud || null, agent: agent.nom, masul: m.masul || null,
        eski_id: m.eski_id || null, balans: m.balans, qarz: m.qarz, holat: 'yangi', sabab: null, ogoh, ozgarishlar: [] };
      if (!m.nomi) { qator.holat = 'xato'; qator.sabab = "Mijoz nomi bo'sh"; natija.push(qator); return; }
      // Faylning o'zida takror. Eski ID bor qatorlar ID bo'yicha farqlanadi: bir xil nom yoki telefon —
      // bir egasining ikki do'koni yoki "market" kabi umumiy nom, xato emas (ogohlantirish)
      const tk = tel9(m.telefon), nk = norm(m.nomi);
      const idBilan = eskiRejim && !!m.eski_id;
      if (idBilan) {
        if (fayldaEski.has(m.eski_id)) { qator.holat = 'xato'; qator.sabab = `Eski ID ${m.eski_id} ${fayldaEski.get(m.eski_id)}-qatorda ham bor`; natija.push(qator); return; }
        fayldaEski.set(m.eski_id, joy);
        if (tk && fayldaTel.has(tk)) qator.ogoh.push(`shu telefon ${fayldaTel.get(tk)}-qatorda ham bor`);
        if (fayldaNom.has(nk)) qator.ogoh.push(`shu nom ${fayldaNom.get(nk)}-qatorda ham bor`);
      } else {
        if (tk && fayldaTel.has(tk)) { qator.holat = 'xato'; qator.sabab = `Telefon ${fayldaTel.get(tk)}-qator bilan bir xil`; natija.push(qator); return; }
        if (fayldaNom.has(nk)) { qator.holat = 'xato'; qator.sabab = `Nom ${fayldaNom.get(nk)}-qator bilan bir xil`; natija.push(qator); return; }
      }
      if (tk && !fayldaTel.has(tk)) fayldaTel.set(tk, joy);
      if (!fayldaNom.has(nk)) fayldaNom.set(nk, joy);

      let bor = null;
      if (idBilan) {
        // 1) Eski ID — nomi yoki telefoni ham mos bo'lsa (boshqa tizimning shu raqamli ID si boshqa mijozni bosib ketmasin)
        const telMos = c => tk && (tel9(c.telefon) === tk || tel9(c.telefon2) === tk);
        bor = (eskiIndeks.get(m.eski_id) || []).find(c => norm(c.nomi) === nk || telMos(c)) || null;
        // 2) Telefon — faqat o'zi eski ID siz mijoz bo'lsa (ID si boshqa — bu boshqa do'kon)
        if (!bor && tk && telIndeks.has(tk)) {
          const c = telIndeks.get(tk);
          if (!eskiIdOl(c.izoh)) bor = c;
          else qator.ogoh.push(`shu telefon tizimdagi «${c.nomi}» mijozida ham bor`);
        }
        // Nom bo'yicha moslanmaydi: ID li faylda bir xil nomli do'konlar ko'p
      } else {
        // Nom bo'yicha moslash faqat qatorda telefon bo'lmasa yoki tizimdagi mijozda telefon bo'lmasa —
        // aks holda telefoni boshqa, nomi bir xil BOSHQA mijoz ustidan yozib yuborilardi
        const nomBor = nomIndeks.get(nk) || null;
        bor = (tk && telIndeks.get(tk))
          || (nomBor && (!tk || (!tel9(nomBor.telefon) && !tel9(nomBor.telefon2))) ? nomBor : null)
          || null;
      }
      // Boshqa agentning (dillerning) ishlayotgan mijozi — standart holatda tegilmaydi va takror yaratilmaydi
      const begona = c => c.agent_id && agent.id !== null && String(agent.id) !== String(c.agent_id) && !agentKochir;
      const tegilmadi = (c, sabab) => {
        const an = agentMap.get(c.agent_id)?.fullname || `#${c.agent_id}`;
        qator.holat = 'ozgarishsiz'; qator.boshqaAgent = an; qator.mavjudId = c.id;
        qator.sabab = sabab(an);
        boshqaAgentlar.set(an, (boshqaAgentlar.get(an) || 0) + 1);
        natija.push(qator);
      };
      // Tizimdagi bitta mijozga bitta qator: keyingisi (ID li faylda — boshqa do'kon) yangi bo'ladi
      if (bor && moslangan.has(bor.id)) {
        if (!idBilan) { qator.holat = 'xato'; qator.sabab = `Tizimdagi «${bor.nomi}» ${moslangan.get(bor.id)}-qatorga allaqachon moslangan`; natija.push(qator); return; }
        // Shu telefonli mijoz boshqa agentda — bu egasining do'konlari o'sha agent hududida, yaratilmaydi
        if (begona(bor)) return tegilmadi(bor, an => `Telefoni tizimdagi «${bor.nomi}» bilan bir xil — ${an} mijozi, yaratilmadi`);
        qator.ogoh.push(`telefoni tizimdagi «${bor.nomi}» bilan bir xil (u ${moslangan.get(bor.id)}-qatorga moslandi)`); bor = null;
      }
      if (bor) {
        qator.mavjudId = bor.id;
        moslangan.set(bor.id, joy);
        if (begona(bor)) return tegilmadi(bor, an => `Tizimda «${bor.nomi}» nomi bilan bor — ${an} mijozi, tegilmadi`);
        if (!yangilash) { qator.holat = 'ozgarishsiz'; qator.sabab = 'Tizimda bor (yangilash o\'chirilgan)'; natija.push(qator); return; }
        const oz = [];
        const qoy = (k, yangi, eski) => { if (yangi !== null && yangi !== undefined && yangi !== '' && String(yangi) !== String(eski ?? '')) oz.push({ maydon: k, eski: eski ?? null, yangi }); };
        if (norm(m.nomi) !== norm(bor.nomi) && tk) qoy('nomi', m.nomi, bor.nomi);
        for (const k of MATN_MAYDONLAR) if (m[k]) qoy(k, m[k], bor[k]);
        for (const k of SON_MAYDONLAR) if (m[k] !== null && m[k] !== undefined) { if (Math.abs(n(m[k]) - n(bor[k])) > 1e-6) oz.push({ maydon: k, eski: bor[k], yangi: m[k] }); }
        if (hududId !== null && String(hududId) !== String(bor.territoriya_id ?? '')) oz.push({ maydon: 'territoriya_id', eski: bor.territoriya_id, yangi: hududId });
        if (toifaId !== null && String(toifaId) !== String(bor.kategoriya_id ?? '')) oz.push({ maydon: 'kategoriya_id', eski: bor.kategoriya_id, yangi: toifaId });
        if (agent.id !== null && String(agent.id) !== String(bor.agent_id ?? '')) oz.push({ maydon: 'agent_id', eski: bor.agent_id, yangi: agent.id });
        if (xarita.holat !== null && xarita.holat !== undefined && m.faol !== !!bor.faol) oz.push({ maydon: 'faol', eski: !!bor.faol, yangi: m.faol });
        if (m.qarz !== null) {
          // Qarzdorlik → boshlang'ich qoldiq (kartadagi kabi): farq bo'lsa yoziladi, qayta yuklashda takrorlanmaydi
          const maqsad = +(-m.qarz).toFixed(2), eskiB = n(bor.boshlangich_balans);
          if (Math.abs(maqsad - eskiB) > 0.5) {
            if (!importYozgan(bor.boshlangich_izoh) && Math.abs(eskiB) > 0.5) {
              qator.ogoh.push(`qarz yozilmadi — kartada boshlang'ich qoldiq qo'lda kiritilgan (${Math.round(eskiB).toLocaleString('ru-RU')}, «${toza(bor.boshlangich_izoh).slice(0, 40)}»)`);
            } else {
              oz.push({ maydon: 'boshlangich_balans', eski: eskiB, yangi: maqsad });
              if (maqsad < -0.5) { xulosa.qarzdorlar++; xulosa.qarzJami += -maqsad; xulosa.qarzMavjud++; }
            }
          }
        } else if (m.balans !== null && Math.abs(m.balans - n(bor.balans)) > 0.5) qator.ogoh.push(`balans yangilanmaydi (tizimda ${Math.round(n(bor.balans)).toLocaleString('ru-RU')}, faylda ${Math.round(m.balans).toLocaleString('ru-RU')})`);
        qator.ozgarishlar = oz;
        qator.holat = oz.length ? 'yangilanadi' : 'ozgarishsiz';
        qator.sabab = oz.length ? `${oz.length} ta maydon o'zgaradi` : 'Tizimdagisi bilan bir xil';
      } else {
        qator.yozuv = {
          nomi: m.nomi, telefon: m.telefon || null, telefon2: m.telefon2 || null,
          manzil: m.manzil || null, mo_ljal: m.mo_ljal || null,
          territoriya_id: hududId, kategoriya_id: toifaId, agent_id: agent.id,
          sinf: m.sinf, narx_turi: m.narx_turi || 'chakana',
          balans: m.balans !== null ? +m.balans.toFixed(2) : 0,
          boshlangich_balans: m.balans !== null ? +m.balans.toFixed(2) : 0,
          boshlangich_sana: m.balans !== null && Math.abs(m.balans) > 0.5 ? mahalliySana(bugun) : null,
          boshlangich_izoh: m.balans !== null && Math.abs(m.balans) > 0.5 ? (m.qarz !== null ? `${QARZ_BELGI} (import ${sanaMatni})` : 'Eski tizimdan import') : null,
          kredit_limit: m.kredit_limit !== null ? m.kredit_limit : 0,
          tolov_muddati_kun: m.tolov_muddati_kun || 30,
          inn: m.inn || null, hisob_raqam: m.hisob_raqam || null, bank: m.bank || null, mfo: m.mfo || null,
          yuridik_nomi: m.yuridik_nomi || null,
          tashrif_kunlari: m.tashrif_kunlari, lat: m.lat, lng: m.lng,
          izoh: izohTuz(m, sanaMatni), faol: m.faol,
        };
        if (m.balans !== null && m.balans < -0.5) { xulosa.qarzdorlar++; xulosa.qarzJami += -m.balans; }
        if (typeof agent.id === 'string' && typeof hududId === 'number') {
          const c = yangiAgentHudud.get(agent.id) || new Map();
          c.set(hududId, (c.get(hududId) || 0) + 1); yangiAgentHudud.set(agent.id, c);
        }
      }
      natija.push(qator);
    });
    for (const q of natija) { xulosa[q.holat]++; if (q.ogoh.length) xulosa.ogohlantirish++; }
    xulosa.qarzJami = +xulosa.qarzJami.toFixed(2);

    const javob = {
      rejim, xulosa,
      yangiHududlar: [...yangiHududlar.values()].map(h => h.nomi),
      yangiToifalar: [...yangiToifalar.values()].map(t => t.nomi),
      yangiAgentlar: [...yangiAgentlar.values()].map(a => a.fullname),
      boshqaAgentlar: [...boshqaAgentlar.entries()].map(([nom, soni]) => ({ nom, soni })),
      qatorlar: natija.map(({ yozuv, ...q }) => q),
    };
    if (!saqla) return res.send(javob);

    /* ── Saqlash: bitta tranzaksiya ── */
    await sequelize.transaction(async (t) => {
      const hId = new Map(), tId = new Map(), aId = new Map();
      for (const [k, h] of yangiHududlar) { const r = await TerritoriyaModel.create({ nomi: h.nomi }, { transaction: t }); hId.set('yangi:' + k, r.id); }
      for (const [k, x] of yangiToifalar)  { const r = await MijozKategoriyaModel.create({ nomi: x.nomi }, { transaction: t }); tId.set('yangi:' + k, r.id); }
      for (const [k, a] of yangiAgentlar) {
        // Hudud — shu agentga tushgan mijozlarning eng ko'pi turgan (mavjud) hududi
        const c = [...(yangiAgentHudud.get('yangi:' + k) || new Map()).entries()].sort((x, y) => y[1] - x[1]);
        const r = await AgentModel.create({ fullname: a.fullname, faol: true, plan_summa: 0, territoriya_id: c.length ? c[0][0] : null }, { transaction: t });
        aId.set('yangi:' + k, r.id);
      }
      const haqiqiy = (v, map) => (typeof v === 'string' && v.startsWith('yangi:')) ? map.get(v) : v;
      for (const q of natija) {
        if (q.holat === 'yangi') {
          const y = { ...q.yozuv, territoriya_id: haqiqiy(q.yozuv.territoriya_id, hId), kategoriya_id: haqiqiy(q.yozuv.kategoriya_id, tId), agent_id: haqiqiy(q.yozuv.agent_id, aId) };
          const r = await MijozModel.create(y, { transaction: t });
          q.id = r.id;
        } else if (q.holat === 'yangilanadi') {
          const u = {};
          let qarzO = null;
          for (const o of q.ozgarishlar) {
            if (o.maydon === 'boshlangich_balans') { qarzO = o; continue; }
            u[o.maydon] = o.maydon === 'territoriya_id' ? haqiqiy(o.yangi, hId) : o.maydon === 'kategoriya_id' ? haqiqiy(o.yangi, tId) : o.maydon === 'agent_id' ? haqiqiy(o.yangi, aId) : o.yangi;
          }
          if (qarzO) {
            // Mijoz qatori qulflanib qayta o'qiladi — farq shu nusxadan (kartadagi PATCH bilan bir xil):
            // joriy balans faqat boshlang'ich qoldiq farqiga suriladi, savdo va to'lovlar o'z joyida qoladi
            const cur = await MijozModel.findByPk(q.mavjudId, { attributes: ['id', 'boshlangich_balans', 'boshlangich_izoh'], transaction: t, lock: t.LOCK.UPDATE });
            const eskiB = n(cur?.boshlangich_balans), maqsad = n(qarzO.yangi);
            const farq = +(maqsad - eskiB).toFixed(2);
            if (cur && Math.abs(farq) > 0.005 && (importYozgan(cur.boshlangich_izoh) || Math.abs(eskiB) <= 0.5)) {
              const bor0 = Math.abs(maqsad) > 0.5;
              Object.assign(u, {
                boshlangich_balans: maqsad,
                boshlangich_sana: bor0 ? mahalliySana(bugun) : null,
                boshlangich_izoh: bor0 ? `${QARZ_BELGI} (import ${sanaMatni})` : null,
              });
              await MijozModel.increment('balans', { by: farq, where: { id: q.mavjudId }, transaction: t });
            }
          }
          if (Object.keys(u).length) await MijozModel.update(u, { where: { id: q.mavjudId }, transaction: t });
          q.id = q.mavjudId;
        }
      }
    });
    console.log(`[IMPORT] mijozlar: ${xulosa.yangi} yangi, ${xulosa.yangilanadi} yangilandi, ${xulosa.xato} xato — ${req.currentUser?.username || req.currentUser?.name || 'user'}`);
    javob.saqlandi = true;
    javob.qatorlar = natija.map(({ yozuv, ...q }) => q);
    res.send(javob);
  }

  /* GET /mijozlar/import/shablon — bo'sh Excel namuna (bizning sarlavhalar + 2 ta misol) */
  shablon = async (req, res) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Mijozlar');
    const ust = [
      ['Mijoz nomi', 28], ['Telefon', 16], ["Qo'shimcha telefon", 16], ["Mas'ul shaxs", 22], ['Hudud (tuman)', 20], ['Toifa', 16],
      ['Holati', 10], ['Mijoz turi', 12], ['Manzil', 34], ["Mo'ljal", 20], ['Yuridik nomi', 22], ['STIR', 12], ['Bank', 18], ['Hisob raqami', 22], ['MFO', 8],
      ['Narx turi', 10], ['Kredit limiti', 14], ["To'lov muddati (kun)", 12], ['Tashrif kunlari', 16], ['Sinf', 6], ['Kenglik (lat)', 12], ['Uzunlik (lng)', 12],
      ['Qarzdorlik', 14], ['Izoh', 30],
    ];
    ws.columns = ust.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
    ws.addRow(["Anvar do'koni", '+998901234567', '', 'Johongir Saydullayev', 'Dangara tumani', '', 'Faol', 'Jismoniy', "Farg'ona sh., 41-uy", 'Maktab oldi', '', '', '', '', '', 'chakana', 5000000, 30, 'Du, Ch, Ju', 'B', 40.3842, 71.7843, 1250000, 'Qarzdorlik — mijozning bizga qarzi']);
    ws.addRow(['Baraka baza MChJ', '+998912345678', '+998712345678', 'Johongir Saydullayev', "Qo'qon shahar", '', 'Faol', 'Yuridik', "Qo'qon sh., Turkiston ko'chasi 5", '', 'BARAKA BAZA MChJ', '305123456', 'Kapitalbank', '20208000123456789001', '01088', 'optom', 20000000, 14, 'Se, Pa', 'A', '', '', 0, '']);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mijozlar-shablon.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  };
}

module.exports = new MijozImportController();
