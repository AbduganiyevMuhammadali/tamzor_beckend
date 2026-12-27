/**
 * Mijozlarning eski tizimdagi qarzi — boshlang'ich qoldiq sifatida kiritish.
 *
 *   node scripts/mijozlar-qarz.js <qarzlar.json> [--sana 2026-12-21] [--tekshir] [--tozala]
 *
 * JSON: { qarzlar: [{ eski_id, nomi, telefon, qarz, muddat }] }
 *   qarz   — mijozning bizga qarzi (so'm, musbat)
 *   muddat — eski tizimdagi to'lov muddati (YYYY-MM-DD), faqat izohga yoziladi
 *
 * Mijoz `Eski tizim ID: <eski_id>` izohi bo'yicha (scripts/mijozlar-import.js qo'ygan), bo'lmasa
 * telefon (oxirgi 9 raqam, yagona moslik) yoki aynan nom bo'yicha topiladi; topilmasa yaratilmaydi.
 *
 * Yozuv mijoz kartasidagi "Boshlang'ich qoldiq" bilan bir xil (PATCH /mijozlar/:id):
 * boshlangich_balans = −qarz, balans shu farqqa suriladi (savdo/to'lovlar o'z joyida qoladi),
 * boshlangich_sana / boshlangich_izoh to'ldiriladi. Akt-sverkada "BOSHL." qatori bo'lib chiqadi;
 * utils/qarz.utils.js uni sanasi noma'lum boshlang'ich qism deb ko'radi — hisobotda muddati o'tgan,
 * lekin kredit tekshiruvi (kreditLimit.utils.js) uni bloklamaydi.
 * Qayta ishga tushirish xavfsiz: qiymat allaqachon shu bo'lsa o'zgarmaydi.
 * `--tozala` — shu belgili boshlang'ich qarzlarni olib tashlaydi (balans qaytadi).
 * Serverda: BEK_DIR=<backend papka> node <skript> <json>.
 */
const path = require('path');
const ROOT = process.env.BEK_DIR || path.join(__dirname, '..');
const req = require('module').createRequire(path.join(ROOT, 'package.json'));
const argv = process.argv.slice(2);
const fayl = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--sana');
const faylYol = fayl && path.resolve(fayl);
process.chdir(ROOT);
req('dotenv').config();
const fs = require('fs');
const sequelize = req('./src/db/db-sequelize');
sequelize.options.logging = false;
const { Op } = req('sequelize');
const { MijozModel } = req('./src/models/index.js');

const BELGI = 'Eski tizimdan qarz';
const TEKSHIR = argv.includes('--tekshir');
const sanaArg = argv[argv.indexOf('--sana') + 1];
const bugun = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const sana = argv.includes('--sana') && /^\d{4}-\d{2}-\d{2}$/.test(sanaArg || '') ? sanaArg : bugun();
const tel9 = s => { const d = String(s ?? '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };
const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const fmt = v => Math.round(v).toLocaleString('ru-RU');
const n = v => Number(v) || 0;
const uzSana = s => s ? s.split('-').reverse().join('.') : null;

async function tozala(t) {
  const rows = await MijozModel.findAll({ where: { boshlangich_izoh: { [Op.like]: `${BELGI}%` } }, transaction: t });
  for (const m of rows) {
    const b = n(m.boshlangich_balans);
    await MijozModel.increment('balans', { by: -b, where: { id: m.id }, transaction: t });
    await m.update({ boshlangich_balans: 0, boshlangich_sana: null, boshlangich_izoh: null }, { transaction: t });
    console.log(`  ${m.nomi.padEnd(34)} boshlang'ich ${fmt(b)} olib tashlandi`);
  }
  console.log(`Tozalandi: ${rows.length}`);
}

async function kiritish(t, list) {
  const hamma = await MijozModel.findAll({ attributes: ['id', 'nomi', 'telefon', 'telefon2', 'izoh', 'balans', 'boshlangich_balans'], transaction: t });
  const izohMap = new Map(), telMap = new Map(), nomMap = new Map();
  for (const m of hamma) {
    if (m.izoh) izohMap.set(m.izoh.trim(), m);
    for (const x of [m.telefon, m.telefon2]) { const k = tel9(x); if (k) telMap.set(k, [...(telMap.get(k) || []), m]); }
    nomMap.set(norm(m.nomi), [...(nomMap.get(norm(m.nomi)) || []), m]);
  }
  let yozildi = 0, bor = 0, jami = 0;
  const topilmadi = [];
  for (const q of list) {
    const qarz = n(q.qarz);
    if (qarz <= 0) throw new Error(`${q.eski_id}: qarz musbat bo'lishi kerak`);
    const telda = telMap.get(tel9(q.telefon)) || [], nomda = nomMap.get(norm(q.nomi)) || [];
    const m = izohMap.get(`Eski tizim ID: ${q.eski_id}`) || (telda.length === 1 ? telda[0] : null) || (nomda.length === 1 ? nomda[0] : null);
    if (!m) { topilmadi.push(`${q.eski_id} ${q.nomi}`); continue; }
    const maqsad = -qarz, farq = +(maqsad - n(m.boshlangich_balans)).toFixed(2);
    if (Math.abs(farq) < 0.5) { bor++; continue; }
    await MijozModel.increment('balans', { by: farq, where: { id: m.id }, transaction: t });
    await MijozModel.update({
      boshlangich_balans: maqsad, boshlangich_sana: sana,
      boshlangich_izoh: [BELGI, q.muddat ? `to'lov muddati ${uzSana(q.muddat)}` : null].filter(Boolean).join(' · '),
    }, { where: { id: m.id }, transaction: t });
    yozildi++; jami += qarz;
    console.log(`  ${m.nomi.padEnd(34)} qarz ${fmt(qarz).padStart(11)}  balans ${fmt(n(m.balans))} → ${fmt(n(m.balans) + farq)}`);
  }
  console.log(`Yozildi: ${yozildi} (jami ${fmt(jami)} so'm) · allaqachon bor: ${bor} · topilmadi: ${topilmadi.length}${topilmadi.length ? ' — ' + topilmadi.join(', ') : ''}`);
}

(async () => {
  if (!fayl) throw new Error('Foydalanish: node scripts/mijozlar-qarz.js <qarzlar.json> [--sana YYYY-MM-DD] [--tekshir] [--tozala]');
  const list = JSON.parse(fs.readFileSync(faylYol, 'utf8')).qarzlar;
  if (!Array.isArray(list) || !list.length) throw new Error("qarzlar ro'yxati bo'sh");
  const t = await sequelize.transaction();
  try {
    if (argv.includes('--tozala')) await tozala(t); else await kiritish(t, list);
    if (TEKSHIR) { await t.rollback(); console.log('--tekshir: hech narsa yozilmadi'); } else await t.commit();
  } catch (e) { await t.rollback(); throw e; }
  await sequelize.close();
})().catch(async (e) => { console.error('XATO:', e.message); try { await sequelize.close(); } catch {} process.exit(1); });
