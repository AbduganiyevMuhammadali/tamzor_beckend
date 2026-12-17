/* 2026-12-17: AGENT VOZVRATI / ALMASHTIRISHI — ADMIN TASDIG'I (FRONTEND-UCHUN §44)
   - Mobil: agent (diller emas) savdoQaytarish / savdoAlmashtirish — savdo_qaytarish 'kutilmoqda' bo'lib saqlanadi
     (yaroqli/yaroqsiz, tolov usuli — ilovadagidek). Almashtirishda yangi sotuv darhol (to'liq qarzga).
   - Web: avtolavka 'approve' (Admin/Programmer — doim):
       tasdiqla — qaytarish shu paytdagi sotuv holati bo'yicha QAYTA hisoblanib bajariladi: ombor (yaroqli → agent,
                  yaroqsiz → brak), sotuv summasi, mijoz balansi yoki naqd (kassa chiqimi agent nomidan), KPI, Telegram.
                  Almashtirishda — farq: naqd (farq>0 — mijoz agentga to'laydi: kassa kirimi, sotuvga to'lov;
                  farq<0 — agent mijozga naqd qaytaradi: kassa chiqimi) yoki balans (o'zi qoladi).
       rad      — sabab bilan; hech narsa o'zgarmaydi (almashtirishdagi yangi sotuv oddiy sotuv bo'lib qoladi). */
const sequelize = require('../db/db-sequelize');
const HttpException = require('./HttpException.utils');
const { qulflabOl } = require('./qulf.utils');
const { SavdoQaytarishModel, SavdoQaytarishQatorModel } = require('../models/savdoQaytarish.model');
const SavdoAlmashtirishModel = require('../models/almashtirish.model');
const AgentModel = require('../models/agent.model');
const { MijozModel } = require('../models/mijoz.model');
const { ArizaModel, ArizaQatorModel } = require('../models/ariza.model');
const KassaModel = require('../models/kassa.model');
const P = require('./agentPul.utils');

const n = (v) => parseFloat(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;
const HOLAT_NOMI = { kutilmoqda: 'kutilmoqda', tasdiqlangan: 'tasdiqlangan', rad_etildi: 'rad etilgan' };

const userOl = (user) => ({ id: user ? user.id : null, nomi: P.userNomi(user) });

/** Kutilayotgan yozuvdan qaytarishYoz so'rovi (tovar + yaroqli + sabab bo'yicha birlashtiriladi) */
function sorovTikla(q, qatorlar) {
  const map = new Map();
  for (const x of qatorlar) {
    const k = `${x.tovar_id}|${x.yaroqli ? 1 : 0}|${x.sabab || ''}`;
    const v = map.get(k) || { tovarId: Number(x.tovar_id), dona: 0, yaroqli: !!x.yaroqli, sabab: x.sabab || null };
    v.dona = Math.round((v.dona + n(x.dona)) * 1000) / 1000;
    map.set(k, v);
  }
  return { savdoId: Number(q.ariza_id), tolov: q.tolov, qatorlar: [...map.values()].filter(v => v.dona > 0.0005), izoh: q.izoh };
}

/** POST /avtolavka/qaytarishlar/:id/tasdiqla — oddiy vozvrat yoki almashtirish (qaytarish_id orqali) */
async function tasdiqla(id, user) {
  const { qaytarishYoz } = require('../controllers/mobile/avtolavka.controller');
  const u = userOl(user);
  const vaqt = new Date();
  const natija = await sequelize.transaction(async (t) => {
    const bosh = await SavdoQaytarishModel.findByPk(id, { transaction: t });
    if (!bosh) throw new HttpException(404, 'Vozvrat topilmadi');
    // QULF TARTIBI: qaytarish → (qaytarishYoz) ariza → qatorlar → tovar → mijoz
    const q = await qulflabOl(SavdoQaytarishModel, id, t);
    if (q.holat !== 'kutilmoqda') throw new HttpException(400, `Vozvrat allaqachon ${HOLAT_NOMI[q.holat] || q.holat}`);
    const agent = await AgentModel.findByPk(q.agent_id, { transaction: t, paranoid: false });
    if (!agent) throw new HttpException(400, 'Vozvrat agenti topilmadi');
    const alm = await SavdoAlmashtirishModel.findOne({ where: { qaytarish_id: q.id }, transaction: t, lock: t.LOCK.UPDATE });
    const qatorlar = await SavdoQaytarishQatorModel.findAll({ where: { qaytarish_id: q.id }, transaction: t });
    const sorov = sorovTikla(q, qatorlar);
    if (!sorov.qatorlar.length) throw new HttpException(400, "Vozvratda qator yo'q — rad eting");

    const r = await qaytarishYoz({ agent, sorov, mobilId: null, vaqt, t, telegram: !alm, mavjud: q, tasdiq: u });
    if (!alm) return { q, alm: null };

    // ── ALMASHTIRISH FARQI ──
    if (!r.mijoz) throw new HttpException(400, "Mijozsiz sotuvda almashtirish yo'q");
    const qaytgan = r.kamaydi;
    const yangiAriza = await ArizaModel.findByPk(alm.ariza_id, { transaction: t, lock: t.LOCK.UPDATE });
    const yangiSumma = yangiAriza ? n(yangiAriza.jami_summa) : n(alm.yangi_summa);
    const farq = r2(yangiSumma - qaytgan);
    let kassaId = null;
    if (alm.farq_usul === 'naqd' && farq > 0.005 && yangiAriza) {
      // Mijoz farqni agentga naqd to'laydi — yangi sotuvga to'lov (agent qo'lida, majburiyat)
      const tolov = r2(Math.min(farq, Math.max(0, n(yangiAriza.jami_summa) - n(yangiAriza.tolangan_summa))));
      if (tolov > 0.005) {
        const k = await KassaModel.create({
          tur: 'kirim', kategoriya: 'sotuv', summa: tolov, tolov_usul: 'naqt', manba_tur: 'avtolavka', manba_id: yangiAriza.id,
          mijoz_id: r.mijoz.id, mijoz_nomi: r.mijoz.nomi,
          izoh: `${alm.raqam} — almashtirish farqi mijozdan naqd olindi`.slice(0, 255),
          sana: vaqt, user_id: agent.id, agent_id: agent.id,
        }, { transaction: t });
        await yangiAriza.update({ tolangan_summa: r2(n(yangiAriza.tolangan_summa) + tolov) }, { transaction: t });
        await MijozModel.increment('balans', { by: tolov, where: { id: r.mijoz.id }, transaction: t });
        kassaId = k.id;
      }
    } else if (alm.farq_usul === 'naqd' && farq < -0.005) {
      // Agent farqni mijozga o'z qo'lidagi naqddan qaytaradi; balans qaytarishdagi oshishni qoplaydi
      const m = await P.majburiyat(agent.id, t);
      if (n(m.qolda) + 0.5 < -farq) {
        throw new HttpException(400, `Agent qo'lidagi naqd (${Math.round(n(m.qolda))}) farqni (${Math.round(-farq)}) qaytarishga yetmaydi — rad eting yoki agent pul topshirgach qayta urinib ko'ring`);
      }
      const k = await KassaModel.create({
        tur: 'chiqim', kategoriya: 'sotuv_qaytarish', summa: -farq, tolov_usul: 'naqt',
        manba_tur: 'savdo_almashtirish', manba_id: q.id, mijoz_id: r.mijoz.id, mijoz_nomi: r.mijoz.nomi,
        izoh: `${alm.raqam} — almashtirish farqi mijozga naqd qaytarildi`.slice(0, 255),
        sana: vaqt, user_id: agent.id, agent_id: agent.id,
      }, { transaction: t });
      await MijozModel.decrement('balans', { by: -farq, where: { id: r.mijoz.id }, transaction: t });
      kassaId = k.id;
    }
    await alm.update({
      qaytgan_summa: qaytgan, yangi_summa: yangiSumma, farq, kassa_id: kassaId,
      holat: 'tasdiqlangan', tasdiqlagan_id: u.id, tasdiqlagan_nomi: u.nomi, tasdiq_vaqt: vaqt,
    }, { transaction: t });

    // Telegram — bitta almashtirish xabari (yoqilgan bo'lsa yetmasa tasdiq saqlanmaydi)
    const TG = require('./telegram.utils');
    await TG.xabar(r.mijoz.id, 'almashtirish', async () => {
      const mb = await MijozModel.findByPk(r.mijoz.id, { attributes: ['balans'], transaction: t });
      const yq = await ArizaQatorModel.findAll({ where: { ariza_id: alm.ariza_id }, raw: true, transaction: t });
      return TG.almashtirishMatni({
        raqam: alm.raqam, aslRaqam: r.ariza.raqam, xodim: agent.fullname, sana: vaqt, balans: mb ? mb.balans : 0,
        qaytgan: await TG.nomlarniToldir(r.bolaklar.map(x => ({ tovar_id: x.qator.tovar_id, tovar_nomi: x.qator.tovar_nomi, narx: x.qator.narx, dona: x.dona, yaroqli: x.yaroqli })), t),
        yangi: await TG.nomlarniToldir(yq, t), qaytganSumma: qaytgan, yangiSumma, farq, usul: alm.farq_usul,
      });
    }, { t, mijozNomi: r.mijoz.nomi, kim: `Agent: ${agent.fullname}` });
    return { q, alm };
  });
  await P.auditYoz({ obyekt: 'savdo_qaytarish', obyekt_id: natija.q.id, amal: 'tasdiqlandi', yangi: { holat: 'tasdiqlangan', summa: n(natija.q.summa) }, user }).catch(() => {});
  return natija;
}

/** POST /avtolavka/qaytarishlar/:id/rad { sabab } */
async function rad(id, user, sabab) {
  const sb = String(sabab ?? '').trim();
  if (sb.length < 3) throw new HttpException(400, 'Rad etish sababi majburiy (kamida 3 ta belgi)');
  if (sb.length > 500) throw new HttpException(400, 'Sabab 500 belgidan oshmasin');
  const u = userOl(user);
  const vaqt = new Date();
  const natija = await sequelize.transaction(async (t) => {
    const bosh = await SavdoQaytarishModel.findByPk(id, { transaction: t });
    if (!bosh) throw new HttpException(404, 'Vozvrat topilmadi');
    const q = await qulflabOl(SavdoQaytarishModel, id, t);
    if (q.holat !== 'kutilmoqda') throw new HttpException(400, `Vozvrat allaqachon ${HOLAT_NOMI[q.holat] || q.holat}`);
    const ozgar = { holat: 'rad_etildi', tasdiqlagan_id: u.id, tasdiqlagan_nomi: u.nomi, tasdiq_vaqt: vaqt, rad_sababi: sb };
    await q.update(ozgar, { transaction: t });
    const alm = await SavdoAlmashtirishModel.findOne({ where: { qaytarish_id: q.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (alm) await alm.update({ ...ozgar, qaytgan_summa: 0, farq: n(alm.yangi_summa) }, { transaction: t });
    return { q, alm };
  });
  await P.auditYoz({ obyekt: 'savdo_qaytarish', obyekt_id: natija.q.id, amal: 'rad_etildi', yangi: { holat: 'rad_etildi' }, sabab: sb, user }).catch(() => {});
  return natija;
}

/** Almashtirish id → uning qaytarishi orqali */
async function almQaytarishId(almId) {
  const a = await SavdoAlmashtirishModel.findByPk(almId, { attributes: ['id', 'qaytarish_id'] });
  if (!a) throw new HttpException(404, 'Almashtirish topilmadi');
  return a.qaytarish_id;
}

module.exports = { tasdiqla, rad, almQaytarishId, HOLAT_NOMI };
