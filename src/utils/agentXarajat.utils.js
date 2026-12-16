'use strict';
/* AGENT XARAJATI (2026-12-16) — egasi qarorlari:
   - Agent (va super agent; diller emas) mobil ilovada o'z qo'lidagi naqddan qilgan xarajatini kiritadi:
     toifa (xarajat turi, faol), summa, izoh (majburiy), chek rasmi (ixtiyoriy). Faqat internet bilan.
   - Summa topshirsa bo'ladigan naqddan (qo'ldagi − kutilayotgan topshiruv − kutilayotgan xarajat) katta bo'lsa — 400.
   - Holat 'kutilmoqda'; agent bekor qila olmaydi.
   - Web: moliya 'approve' (Admin/Programmer — doim) tasdiqlaydi yoki sabab bilan rad etadi.
     Tasdiqda agent qo'lidagi naqd yetishi qayta tekshiriladi; kassa jurnaliga chiqim yoziladi
     {agent_id, kassa_id NULL, 'naqt', kategoriya = toifa, manba_tur 'agent_xarajat'} → majburiyat kamayadi va
     xarajat Moliya → Xarajatlar ro'yxati / foyda-zarar hisobotiga tushadi (o'chirib/tahrirlab bo'lmaydi).
   - Agent ilovada ro'yxatda holatni ko'radi (kutilmoqda / tasdiqlandi / rad — sababi bilan). */
const sequelize = require('../db/db-sequelize');
const HttpException = require('./HttpException.utils');
const { qulflabOl } = require('./qulf.utils');
const AgentModel = require('../models/agent.model');
const AgentXarajatModel = require('../models/agentXarajat.model');
const KassaModel = require('../models/kassa.model');
const { xarajatTurlari } = require('./xarajat.utils');
const P = require('./agentPul.utils');

const n = (v) => parseFloat(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;
const HOLAT_NOMI = { kutilmoqda: 'kutilmoqda', tasdiqlangan: 'tasdiqlangan', rad_etildi: 'rad etilgan' };

/** Agent tanlay oladigan toifalar (faol xarajat turlari) */
async function turlar() {
  const map = await xarajatTurlari();
  return [...map.values()].filter(t => t.faol && !t.alias).map(t => ({ kod: t.kod, nomi: t.nomi, ikon: t.ikon || 'boshqa' }));
}

function shakl(x, turMap = null) {
  const tur = turMap ? turMap.get(x.kategoriya) : null;
  return {
    id: x.id, agent_id: x.agent_id, agent_nomi: x.agent_nomi, kategoriya: x.kategoriya, kategoriya_nomi: tur ? tur.nomi : x.kategoriya,
    summa: n(x.summa), izoh: x.izoh, chek_rasm: x.chek_rasm || null, sana: x.sana, holat: x.holat,
    tasdiqlagan_nomi: x.tasdiqlagan_nomi || null, tasdiq_vaqt: x.tasdiq_vaqt || null, tasdiq_izoh: x.tasdiq_izoh || null,
    rad_sababi: x.rad_sababi || null, kassa_yozuv_id: x.kassa_yozuv_id || null, createdAt: x.createdAt,
  };
}

/** Mavjud (xarajat yoki topshirish uchun bo'sh) naqd */
const mavjudOl = (m) => r2(m.qolda - m.kutilmoqda_topshiruv - m.kutilmoqda_xarajat);

/** Mobil: yangi xarajat. { kategoriya, summa, izoh, chekRasm?, mobilId?, vaqt } */
async function yarat(agent, { kategoriya, summa, izoh, chekRasm = null, mobilId = null, vaqt = new Date() }) {
  if (agent.diller) throw new HttpException(403, 'Diller uchun agent xarajati yo\'q');
  const kod = String(kategoriya || '').trim();
  const tMap = await xarajatTurlari();
  const tur = tMap.get(kod);
  if (!kod || !tur || !tur.faol || tur.alias) throw new HttpException(400, 'Xarajat turini tanlang');
  const sum = r2(n(summa));
  if (!(sum > 0)) throw new HttpException(400, "Summa 0 dan katta bo'lishi kerak");
  const iz = String(izoh ?? '').trim();
  if (iz.length < 3) throw new HttpException(400, 'Izoh majburiy (kamida 3 ta belgi): nima uchun sarflandi');
  if (iz.length > 500) throw new HttpException(400, 'Izoh 500 belgidan oshmasin');
  const chek = P.chekRasmOl(chekRasm, { majburiy: false });
  return sequelize.transaction(async (t) => {
    await qulflabOl(AgentModel, agent.id, t);
    if (mobilId) {
      const bor = await AgentXarajatModel.findOne({ where: { mobil_id: mobilId }, transaction: t });
      if (bor) return { takror: bor };
    }
    const m = await P.majburiyat(agent.id, t);
    const mavjud = mavjudOl(m);
    if (sum > mavjud + 0.005) {
      throw new HttpException(400, mavjud > 0
        ? `Xarajat qo'lingizdagi naqddan katta bo'lmasin: mumkin ${mavjud} (qo'lingizda ${m.qolda}${m.kutilmoqda_topshiruv ? `, topshiruv kutilmoqda ${m.kutilmoqda_topshiruv}` : ''}${m.kutilmoqda_xarajat ? `, xarajat kutilmoqda ${m.kutilmoqda_xarajat}` : ''})`
        : "Qo'lingizda naqd yo'q — xarajat kiritib bo'lmaydi");
    }
    const row = await AgentXarajatModel.create({
      mobil_id: mobilId, agent_id: agent.id, agent_nomi: agent.fullname, kategoriya: kod, summa: sum, izoh: iz,
      chek_rasm: chek, sana: vaqt, holat: 'kutilmoqda',
    }, { transaction: t });
    await P.auditYoz({ obyekt: 'agent_xarajat', obyekt_id: row.id, amal: 'yaratildi', yangi: shakl(row), sabab: iz,
      user: { id: null, nomi: `Agent: ${agent.fullname}` } }, t);
    return { row };
  });
}

async function tasdiqla(id, user, { izoh = null } = {}) {
  const iz = izoh ? String(izoh).trim().slice(0, 500) || null : null;
  return sequelize.transaction(async (t) => {
    const bosh = await AgentXarajatModel.findByPk(id, { transaction: t });
    if (!bosh) throw new HttpException(404, 'Xarajat topilmadi');
    // QULF TARTIBI: agent → xarajat (yarat / topshiruv bilan bir xil)
    await qulflabOl(AgentModel, bosh.agent_id, t, { paranoid: false });
    const x = await qulflabOl(AgentXarajatModel, id, t);
    if (x.holat !== 'kutilmoqda') throw new HttpException(400, `Xarajat allaqachon ${HOLAT_NOMI[x.holat]}`);
    const m = await P.majburiyat(x.agent_id, t);
    if (n(x.summa) > m.qolda + 0.005) {
      throw new HttpException(400, `Agent qo'lidagi naqd (${m.qolda}) xarajat summasidan (${n(x.summa)}) kam — rad eting`);
    }
    const rec = await KassaModel.create({
      tur: 'chiqim', kategoriya: x.kategoriya, summa: n(x.summa), tolov_usul: 'naqt', manba_tur: 'agent_xarajat', manba_id: x.id,
      mijoz_id: null, mijoz_nomi: null, izoh: `${x.agent_nomi ? `${x.agent_nomi}: ` : ''}${x.izoh}`.slice(0, 255),
      sana: x.sana, user_id: null, chek_rasm: x.chek_rasm || null, kassa_id: null, agent_id: x.agent_id,
    }, { transaction: t });
    const eski = shakl(x);
    await x.update({ holat: 'tasdiqlangan', tasdiqlagan_id: user ? user.id : null, tasdiqlagan_nomi: P.userNomi(user),
      tasdiq_vaqt: new Date(), tasdiq_izoh: iz, kassa_yozuv_id: rec.id }, { transaction: t });
    await P.auditYoz({ obyekt: 'agent_xarajat', obyekt_id: x.id, amal: 'tasdiqlandi', eski, yangi: shakl(x), sabab: iz, user }, t);
    return x;
  });
}

async function rad(id, user, sababRaw) {
  const sabab = P.sababOl(sababRaw);
  return sequelize.transaction(async (t) => {
    const x = await qulflabOl(AgentXarajatModel, id, t);
    if (!x) throw new HttpException(404, 'Xarajat topilmadi');
    if (x.holat !== 'kutilmoqda') throw new HttpException(400, `Xarajat allaqachon ${HOLAT_NOMI[x.holat]}`);
    const eski = shakl(x);
    await x.update({ holat: 'rad_etildi', rad_sababi: sabab, tasdiqlagan_id: user ? user.id : null, tasdiqlagan_nomi: P.userNomi(user),
      tasdiq_vaqt: new Date() }, { transaction: t });
    await P.auditYoz({ obyekt: 'agent_xarajat', obyekt_id: x.id, amal: 'rad_etildi', eski, yangi: shakl(x), sabab, user }, t);
    return x;
  });
}

/** Web ro'yxat: ?holat&agent_id&kategoriya&dan&gacha (YYYY-MM-DD)&page (50 tadan) */
async function royxat(q = {}) {
  const where = [], R = {};
  if (['kutilmoqda', 'tasdiqlangan', 'rad_etildi'].includes(q.holat)) { where.push('x.holat = :holat'); R.holat = q.holat; }
  if (q.agent_id) { where.push('x.agent_id = :agent'); R.agent = Number(q.agent_id) || 0; }
  if (q.kategoriya) { where.push('x.kategoriya = :kat'); R.kat = String(q.kategoriya); }
  const sana = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  if (sana(q.dan)) { where.push('x.sana >= :dan'); R.dan = `${sana(q.dan)} 00:00:00`; }
  if (sana(q.gacha)) { where.push('x.sana <= :gacha'); R.gacha = `${sana(q.gacha)} 23:59:59`; }
  const W = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, parseInt(q.page, 10) || 1), limit = 50;
  const Q = (sql) => sequelize.query(sql, { replacements: { ...R, limit, offset: (page - 1) * limit }, type: sequelize.QueryTypes.SELECT });
  const [rows, [jami], holatlar, tMap] = await Promise.all([
    Q(`SELECT x.*, a.fullname AS agent_hozirgi, t.nomi AS territoriya FROM agent_xarajat x
       LEFT JOIN agent a ON a.id = x.agent_id LEFT JOIN territoriya t ON t.id = a.territoriya_id
       ${W} ORDER BY (x.holat = 'kutilmoqda') DESC, x.sana DESC, x.id DESC LIMIT :limit OFFSET :offset`),
    Q(`SELECT COUNT(*) AS soni, COALESCE(SUM(x.summa), 0) AS summa FROM agent_xarajat x ${W}`),
    sequelize.query(`SELECT holat, COUNT(*) AS soni, COALESCE(SUM(summa), 0) AS summa FROM agent_xarajat GROUP BY holat`, { type: sequelize.QueryTypes.SELECT }),
    xarajatTurlari(),
  ]);
  const ids = [...new Set(rows.map(r => Number(r.agent_id)))];
  const maj = await P.majburiyatlar(ids);
  return {
    rows: rows.map(r => ({ ...shakl(r, tMap), agent_nomi: r.agent_hozirgi || r.agent_nomi, territoriya: r.territoriya || null,
      agent_qolda: maj.get(Number(r.agent_id)) ? maj.get(Number(r.agent_id)).qolda : 0 })),
    jami: { soni: Number(jami.soni) || 0, summa: r2(n(jami.summa)) },
    holatlar: Object.fromEntries(['kutilmoqda', 'tasdiqlangan', 'rad_etildi'].map(h => {
      const x = holatlar.find(y => y.holat === h);
      return [h, { soni: x ? Number(x.soni) : 0, summa: x ? r2(n(x.summa)) : 0 }];
    })),
    turlar: await turlar(),
    page, pages: Math.max(1, Math.ceil((Number(jami.soni) || 0) / limit)),
  };
}

/** Mobil: agentning oxirgi xarajatlari (yangisi birinchi) */
async function agentRoyxat(agentId, limit = 50) {
  const [rows, tMap] = await Promise.all([
    AgentXarajatModel.findAll({ where: { agent_id: agentId }, order: [['sana', 'DESC'], ['id', 'DESC']], limit }),
    xarajatTurlari(),
  ]);
  return rows.map(x => shakl(x, tMap));
}

module.exports = { turlar, yarat, tasdiqla, rad, royxat, agentRoyxat, shakl, mavjudOl };
