/**
 * Mijozlar — boshqa tizim eksportidan (tayyorlangan JSON) bir hudud va bir agentga kiritish.
 *
 *   node scripts/mijozlar-import.js <royxat.json> [--tekshir] [--tozala]
 *
 * JSON: { hudud, agent, mijozlar: [{ eski_id, nomi, yuridik_nomi, telefon, manzil, mo_ljal,
 *                                     toifa, narx_turi, tashrif_kunlari }] }
 *   hudud  — territoriya nomi; yo'q bo'lsa yaratiladi
 *   agent  — mavjud agentning aniq ismi (yaratilmaydi: topilmasa xato)
 *   toifa  — mijoz_kategoriya nomi; yo'q bo'lsa yaratiladi (narx ro'yxatisiz)
 *   tashrif_kunlari — "Du, Se, Ch" (marshrut rejasi shundan tuziladi)
 *
 * Har mijozning izohiga `Eski tizim ID: <eski_id>` yoziladi — qayta ishga tushirilsa shu
 * belgi bor mijoz ikkinchi marta yaratilmaydi; telefoni (oxirgi 9 raqam) tizimda bor bo'lsa ham
 * o'tkazib yuboriladi; belgili mijozning telefoni bo'sh bo'lsa, ro'yxatdagisi bilan to'ldiriladi. Balans 0 bilan ochiladi (qarz kiritilmaydi). Hammasi bitta tranzaksiyada.
 * `--tekshir` — hech narsa yozmasdan nima bo'lishini ko'rsatadi.
 * `--tozala`  — shu ro'yxatdagi belgili mijozlarni o'chiradi (arizasi bor mijoz qoldiriladi).
 *
 * Server papkasini o'zgartirmasdan ishga tushirish uchun: BEK_DIR=<backend papka> node <skript> <json>.
 */
const path = require('path');
const ROOT = process.env.BEK_DIR || path.join(__dirname, '..');
const req = require('module').createRequire(path.join(ROOT, 'package.json'));
const argv = process.argv.slice(2);
const fayl = argv.find(a => !a.startsWith('--'));
const faylYol = fayl && path.resolve(fayl);   // chdir'dan oldin — nisbiy yo'l chaqirilgan joyga nisbatan
process.chdir(ROOT);
req('dotenv').config();
const fs = require('fs');
const sequelize = req('./src/db/db-sequelize');
sequelize.options.logging = false;
const { MijozModel, TerritoriyaModel, MijozKategoriyaModel, AgentModel } = req('./src/models/index.js');

const TEKSHIR = argv.includes('--tekshir');
const belgi = id => `Eski tizim ID: ${id}`;
const tel9 = s => { const d = String(s ?? '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };
const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

function oqi() {
  const d = JSON.parse(fs.readFileSync(faylYol, 'utf8'));
  if (!d.hudud || !d.agent || !Array.isArray(d.mijozlar) || !d.mijozlar.length) throw new Error('JSON: hudud, agent va mijozlar kerak');
  const ids = d.mijozlar.map(m => m.eski_id);
  if (ids.some(x => !x)) throw new Error("eski_id bo'sh qator bor");
  const t = ids.filter((s, i, a) => a.indexOf(s) !== i);
  if (t.length) throw new Error(`eski_id takror: ${t.join(', ')}`);
  return d;
}

async function belgililar(transaction) {
  const rows = await MijozModel.findAll({ where: { izoh: { [req('sequelize').Op.like]: 'Eski tizim ID:%' } }, transaction });
  return new Map(rows.map(r => [r.izoh, r]));
}

async function tozala(d) {
  await sequelize.transaction(async (t) => {
    const bor = await belgililar(t);
    let ochdi = 0;
    for (const m of d.mijozlar) {
      const r = bor.get(belgi(m.eski_id));
      if (!r) continue;
      const [[{ n }]] = await sequelize.query('SELECT COUNT(*) n FROM ariza WHERE mijoz_id = ?', { replacements: [r.id], transaction: t });
      if (Number(n)) { console.log(`  ${r.nomi}: ${n} ta arizasi bor — qoldirildi`); continue; }
      await r.destroy({ transaction: t }); ochdi++;
    }
    console.log(`O'chirildi: ${ochdi}`);
  });
}

async function kiritish(d) {
  const t = await sequelize.transaction();
  try {
    const agent = await AgentModel.findOne({ where: { fullname: d.agent }, transaction: t });
    if (!agent) throw new Error(`Agent topilmadi: ${d.agent}`);

    const hududlar = await TerritoriyaModel.findAll({ transaction: t });
    let hudud = hududlar.find(h => norm(h.nomi) === norm(d.hudud));
    if (!hudud) { hudud = await TerritoriyaModel.create({ nomi: d.hudud }, { transaction: t }); console.log(`+ hudud: ${d.hudud} (id ${hudud.id})`); }

    const toifalar = new Map((await MijozKategoriyaModel.findAll({ transaction: t })).map(k => [norm(k.nomi), k]));
    for (const nom of [...new Set(d.mijozlar.map(m => m.toifa).filter(Boolean))]) {
      if (toifalar.has(norm(nom))) continue;
      const k = await MijozKategoriyaModel.create({ nomi: nom }, { transaction: t });
      toifalar.set(norm(nom), k); console.log(`+ toifa: ${nom} (id ${k.id})`);
    }

    const bor = await belgililar(t);
    const telIndeks = new Map();
    for (const m of await MijozModel.findAll({ attributes: ['id', 'nomi', 'telefon', 'telefon2'], transaction: t })) {
      for (const x of [m.telefon, m.telefon2]) { const k = tel9(x); if (k && !telIndeks.has(k)) telIndeks.set(k, m); }
    }

    let yangi = 0, otdi = 0, telToldi = 0;
    for (const m of d.mijozlar) {
      const eski = bor.get(belgi(m.eski_id));
      if (eski) {
        // Avval telefonsiz kiritilgan bo'lsa (masalan Excel raqamni buzgan edi) — bo'sh telefon to'ldiriladi, borini o'zgartirmaydi
        if (!eski.telefon && m.telefon) { await eski.update({ telefon: m.telefon }, { transaction: t }); telToldi++; }
        otdi++; continue;
      }
      const k = tel9(m.telefon);
      if (k && telIndeks.has(k)) { otdi++; console.log(`  ${m.nomi}: telefon tizimda bor (${telIndeks.get(k).nomi}, id ${telIndeks.get(k).id}) — o'tkazildi`); continue; }
      await MijozModel.create({
        nomi: m.nomi, yuridik_nomi: m.yuridik_nomi || null, telefon: m.telefon || null,
        manzil: m.manzil || null, mo_ljal: m.mo_ljal || null,
        territoriya_id: hudud.id, kategoriya_id: m.toifa ? toifalar.get(norm(m.toifa)).id : null, agent_id: agent.id,
        narx_turi: m.narx_turi === 'optom' ? 'optom' : 'chakana',
        tashrif_kunlari: m.tashrif_kunlari || null,
        balans: 0, boshlangich_balans: 0, faol: true,
        izoh: belgi(m.eski_id),
      }, { transaction: t });
      yangi++;
    }
    console.log(`Agent: ${agent.fullname} (id ${agent.id}) · hudud: ${hudud.nomi} (id ${hudud.id})`);
    console.log(`Yangi: ${yangi} · o'tkazildi (bor edi): ${otdi} · telefon to'ldirildi: ${telToldi} · telefoni bilan: ${d.mijozlar.filter(m => m.telefon).length}/${d.mijozlar.length}`);
    if (TEKSHIR) { await t.rollback(); console.log('--tekshir: hech narsa yozilmadi'); }
    else await t.commit();
  } catch (e) { await t.rollback(); throw e; }
}

(async () => {
  if (!fayl) throw new Error('Foydalanish: node scripts/mijozlar-import.js <royxat.json> [--tekshir] [--tozala]');
  const d = oqi();
  if (argv.includes('--tozala')) await tozala(d); else await kiritish(d);
  await sequelize.close();
})().catch(async (e) => { console.error('XATO:', e.message); try { await sequelize.close(); } catch {} process.exit(1); });
