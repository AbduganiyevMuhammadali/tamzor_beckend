/**
 * Ombor qoldig'ini nolga tushirish (inventarizatsiya) — kompaniya omborlari VA agentlar omborlari, dillerlarnikidan tashqari.
 *
 *   node scripts/ombor-nollash.js [--tekshir]           → hozirgi qoldiqlarni 0 ga tushiradi (--tekshir: faqat ko'rsatadi)
 *   node scripts/ombor-nollash.js --tozala <YYYYMMDD>   → o'sha kungi nollashni bekor qiladi (yozuvlari o'chadi, qoldiq qaytadi)
 *
 * Har (ombor, tovar) qoldig'iga teskari bitta `tovar_register` yozuvi: tur='inventarizatsiya', manba_tur='inventar',
 * manba_id = YYYYMMDD (nollash belgisi), qiymati joriy tannarxda (tannarxXaritasi). Tarix o'chirilmaydi — sotuvlar,
 * tannarx va hisobotlar o'z holicha qoladi; "inventar" xarid ham, sotuv ham emas (ombor hisobotida alohida ko'rinadi).
 * Manfiy qoldiq ham 0 ga keltiriladi. Diller omborlari ("Diller: <ism>", "(brak)" bilan) tegilmaydi.
 * Hammasi bitta tranzaksiyada. Serverda: BEK_DIR=<backend papka> node <skript>.
 */
process.env.TZ = process.env.TZ || 'Asia/Tashkent';
const path = require('path');
const ROOT = process.env.BEK_DIR || path.join(__dirname, '..');
const req = require('module').createRequire(path.join(ROOT, 'package.json'));
const argv = process.argv.slice(2);
process.chdir(ROOT);
req('dotenv').config();
const sequelize = req('./src/db/db-sequelize');
sequelize.options.logging = false;
const { QueryTypes } = req('sequelize');
const { tannarxXaritasi } = req('./src/utils/tahlil.utils');

const TEKSHIR = argv.includes('--tekshir');
const TOZALA = argv.includes('--tozala');
const bugunId = () => { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const n = v => Number(v) || 0;
const fmt = v => Math.round(v).toLocaleString('ru-RU');
const miq = v => (Math.round(v * 1000) / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 });

async function nolla() {
  const belgi = bugunId();
  const t = await sequelize.transaction();
  try {
    const qoldiq = await sequelize.query(`
      SELECT ombor, tovar_id, MAX(tovar_nomi) tovar_nomi, MAX(turkum) turkum, SUM(donada) dona
      FROM tovar_register
      WHERE ombor IS NOT NULL AND ombor NOT LIKE 'Diller: %'
      GROUP BY ombor, tovar_id
      HAVING ABS(SUM(donada)) > 0.0005
      ORDER BY ombor, tovar_id`, { type: QueryTypes.SELECT, transaction: t });
    const narx = await tannarxXaritasi(new Date());
    const sana = new Date();
    const yozuvlar = qoldiq.map(q => {
      const dona = Math.round(-n(q.dona) * 1000) / 1000, nx = n(narx[q.tovar_id]);
      return {
        tovar_id: q.tovar_id, tovar_nomi: q.tovar_nomi, turkum: q.turkum || null, ombor: q.ombor,
        tur: 'inventarizatsiya', manba_tur: 'inventar', manba_id: belgi,
        donada: dona, bloklarda: 0, qutilarda: 0, hajm: 0, kirim_narx: nx, summa: Math.round(dona * nx), sana,
        createdAt: sana, updatedAt: sana,
      };
    });
    console.log(`${TEKSHIR ? '[TEKSHIRUV] ' : ''}Nolga tushadigan qoldiqlar (belgi ${belgi}):`);
    for (const q of qoldiq) console.log(`  ${q.ombor.padEnd(24)} ${String(q.tovar_nomi).padEnd(16)} ${miq(n(q.dona)).padStart(10)} → 0   (tannarx ${fmt(n(narx[q.tovar_id]))})`);
    if (!qoldiq.length) console.log('  — nolga tushadigan qoldiq yo\'q');
    const diller = await sequelize.query(`
      SELECT ombor, MAX(tovar_nomi) tovar_nomi, SUM(donada) dona FROM tovar_register
      WHERE ombor LIKE 'Diller: %' GROUP BY ombor, tovar_id HAVING ABS(SUM(donada)) > 0.0005 ORDER BY ombor`,
    { type: QueryTypes.SELECT, transaction: t });
    console.log('Diller omborlari — o\'zgarmaydi:');
    for (const q of diller) console.log(`  ${q.ombor.padEnd(24)} ${String(q.tovar_nomi).padEnd(16)} ${miq(n(q.dona)).padStart(10)}`);

    if (TEKSHIR || !yozuvlar.length) { await t.rollback(); return; }
    const ustunlar = Object.keys(yozuvlar[0]);
    await sequelize.query(
      `INSERT INTO tovar_register (${ustunlar.join(', ')}) VALUES ${yozuvlar.map(() => `(${ustunlar.map(() => '?').join(', ')})`).join(', ')}`,
      { replacements: yozuvlar.flatMap(y => ustunlar.map(u => y[u])), transaction: t });
    const qoldi = await sequelize.query(`
      SELECT COUNT(*) soni FROM (SELECT 1 FROM tovar_register WHERE ombor IS NOT NULL AND ombor NOT LIKE 'Diller: %'
      GROUP BY ombor, tovar_id HAVING ABS(SUM(donada)) > 0.0005) x`, { type: QueryTypes.SELECT, transaction: t });
    if (n(qoldi[0].soni)) throw new Error(`Nollashdan keyin ham ${qoldi[0].soni} ta qoldiq qoldi — bekor qilindi`);
    await t.commit();
    console.log(`✔ ${yozuvlar.length} ta inventar yozuvi qo'shildi. Bekor qilish: node scripts/ombor-nollash.js --tozala ${belgi}`);
  } catch (e) { await t.rollback(); throw e; }
}

async function tozala() {
  const belgi = parseInt(argv[argv.indexOf('--tozala') + 1], 10);
  if (!/^\d{8}$/.test(String(belgi))) throw new Error('Belgi kerak: --tozala YYYYMMDD');
  const [, meta] = await sequelize.query(
    `DELETE FROM tovar_register WHERE manba_tur = 'inventar' AND tur = 'inventarizatsiya' AND manba_id = ? AND ombor NOT LIKE 'Diller: %'`,
    { replacements: [belgi] });
  console.log(`✔ ${meta?.affectedRows ?? meta} ta nollash yozuvi o'chirildi (belgi ${belgi}) — qoldiqlar qaytdi.`);
}

(TOZALA ? tozala() : nolla())
  .then(() => sequelize.close())
  .catch(async e => { console.error('XATO:', e.message); await sequelize.close().catch(() => {}); process.exit(1); });
