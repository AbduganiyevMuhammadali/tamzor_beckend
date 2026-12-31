/**
 * Agent ish vaqtida 1 soatdan ko'p to'xtab qolishi — GPS nuqtalaridan (agent_location, rol='agent').
 *
 * Ikki holat aniqlanadi:
 *   toxtash — agent kamida CHEGARA_DAQ daqiqa TURISH_M radiusda turgan va u joy mijoz do'koni emas
 *             (yaqin DOKON_M ichida mijoz yo'q, shu oraliqda check-in qilingan tashrif ham yo'q);
 *   gps_yoq — CHEGARA_DAQ daqiqa ichida telefondan birorta nuqta kelmagan (telefon o'chgan, internet yo'q,
 *             ilova yopilgan yoki agent umuman qimirlamayapti — ilova nuqtani faqat 30 m siljiganda yozadi).
 *             Shu oraliqda agent check-in, sotuv yoki "sotilmadi" yozgan bo'lsa — ishlayapti, hisoblanmaydi.
 *
 * Faqat ish vaqtida (.env GPS_BOSH–GPS_OXIR, Toshkent vaqti) va agent kunni yopgunicha; kun birinchi
 * GPS nuqtasidan boshlanadi (ilovani umuman ochmagan agent bu yerga tushmaydi).
 * Boshqa telefondan kelgan (ish hududidan 150 km uzoq) va GPS "sakrash" nuqtalari tashlanadi — agentMasofa bilan bir xil.
 */
const { Op } = require('sequelize');
const sequelize = require('../db/db-sequelize');
const AgentModel = require('../models/agent.model');
const { AgentLocationModel } = require('../models/hisobot.model');
const { AvtolavkaKunModel } = require('../models/avtolavka.model');
const { kunKey } = require('./tahlil.utils');
const { masofaMetr } = require('./geo.utils');
const { kunHisobla, ishMarkazlari, ozNuqtasi } = require('./agentMasofa.utils');

const CHEGARA_DAQ = 60;
const CHEGARA_MS = CHEGARA_DAQ * 60 * 1000;
const TURISH_M = 150;    // shu radiusda qolsa — bir joyda turibdi (GPS titrashi ham shu ichida)
const DOKON_M = 100;     // mijoz koordinatasidan shu masofada — do'konda turibdi
const SELECT = { type: sequelize.QueryTypes.SELECT };

function soatEnv(kalit, standart) {
  const v = String(process.env[kalit] || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : standart;
}

/* Mijoz do'konlari koordinatalari — 5 daqiqa keshlanadi */
let mijozKesh = null;
function mijozlar() {
  if (mijozKesh && Date.now() - mijozKesh.vaqt < 5 * 60 * 1000) return mijozKesh.p;
  const yozuv = { vaqt: Date.now(), p: sequelize.query(`
    SELECT id, nomi, lat, lng FROM mijoz
    WHERE deletedAt IS NULL AND lat IS NOT NULL AND lng IS NOT NULL AND lat <> 0 AND lng <> 0`, SELECT) };
  mijozKesh = yozuv;
  yozuv.p.catch(() => { if (mijozKesh === yozuv) mijozKesh = null; });
  return yozuv.p;
}
function engYaqinDokon(royxat, lat, lng) {
  let eng = null;
  for (const m of royxat) {
    const d = masofaMetr(lat, lng, m.lat, m.lng);
    if (d != null && (!eng || d < eng.m)) eng = { id: m.id, nomi: m.nomi, m: d };
  }
  return eng;
}

/**
 * Bir kunlik to'xtashlar.
 * @param {{ kun?: string, agentId?: number|null, hozir?: Date }} o
 * @returns {Promise<Array<{ kalit, tur, agent_id, ism, boshlanish, tugash, daqiqa, davom_etmoqda, lat, lng, yaqin_dokon }>>}
 */
async function toxtashlar({ kun = kunKey(new Date()), agentId = null, hozir = new Date() } = {}) {
  const bosh = new Date(`${kun}T${soatEnv('GPS_BOSH', '08:00')}:00`);
  const oxir = new Date(`${kun}T${soatEnv('GPS_OXIR', '20:00')}:00`);
  const kunBosh = new Date(`${kun}T00:00:00`), kunOxir = new Date(`${kun}T23:59:59.999`);
  const chek = new Date(Math.min(hozir.getTime(), oxir.getTime()));
  if (chek <= bosh) return [];

  const agentlar = await AgentModel.findAll({
    where: { diller: false, ...(agentId ? { id: agentId } : { faol: true }) },
    attributes: ['id', 'fullname', 'territoriya_id'], raw: true,
  });
  if (!agentlar.length) return [];
  const ids = agentlar.map(a => a.id);

  const [nuqtalar, kunlar, faollik, markazlar, dokonlar] = await Promise.all([
    AgentLocationModel.findAll({
      where: { rol: 'agent', agent_id: { [Op.in]: ids }, sana: { [Op.between]: [kunBosh, kunOxir] } },
      attributes: ['agent_id', 'lat', 'lng', 'sana'], order: [['agent_id', 'ASC'], ['sana', 'ASC'], ['id', 'ASC']], raw: true,
    }),
    AvtolavkaKunModel.findAll({ where: { agent_id: { [Op.in]: ids }, sana: kun, yopish_vaqt: { [Op.ne]: null } }, attributes: ['agent_id', 'yopish_vaqt'], raw: true }),
    // Agent ishlayotganini ko'rsatadigan voqealar: check-in/out, sotuv, "sotilmadi"
    sequelize.query(`
      SELECT agent_id, checkin_vaqt bosh, COALESCE(checkout_vaqt, checkin_vaqt) oxir FROM tashrif WHERE agent_id IN (:ids) AND sana = :kun AND checkin_vaqt IS NOT NULL
      UNION ALL SELECT agent_id, createdAt, createdAt FROM ariza WHERE agent_id IN (:ids) AND createdAt BETWEEN :b AND :o AND deletedAt IS NULL
      UNION ALL SELECT agent_id, sana, sana FROM sotmaslik WHERE agent_id IN (:ids) AND sana BETWEEN :b AND :o`,
    { ...SELECT, replacements: { ids, kun, b: kunBosh, o: kunOxir } }),
    ishMarkazlari(agentlar),
    mijozlar(),
  ]);

  const yopildi = new Map(kunlar.map(k => [k.agent_id, new Date(k.yopish_vaqt).getTime()]));
  const ishlar = new Map();
  for (const f of faollik) {
    if (!ishlar.has(f.agent_id)) ishlar.set(f.agent_id, []);
    ishlar.get(f.agent_id).push([new Date(f.bosh).getTime(), new Date(f.oxir).getTime()]);
  }
  const guruh = new Map();
  for (const r of nuqtalar) {
    if (r.lat == null || r.lng == null || !r.sana) continue;
    if (!guruh.has(r.agent_id)) guruh.set(r.agent_id, []);
    guruh.get(r.agent_id).push({ lat: Number(r.lat), lng: Number(r.lng), t: new Date(r.sana).getTime() });
  }

  const natija = [];
  for (const a of agentlar) {
    const xom = guruh.get(a.id);
    if (!xom || !xom.length) continue;
    const markaz = markazlar.get(a.id);
    const p = kunHisobla(xom.filter(x => ozNuqtasi(markaz, x))).yaroqli;
    if (!p.length) continue;
    const B = bosh.getTime();
    const O = Math.min(chek.getTime(), yopildi.get(a.id) ?? Infinity);
    const ish = ishlar.get(a.id) || [];
    const ustma = (s, e) => ish.some(([x, y]) => x <= e && y >= s);   // shu oraliqda agent ishlagan
    const qosh = (tur, s, e, joy, davom) => {
      const s2 = Math.max(s, B), e2 = Math.min(e, O);
      if (e2 - s2 < CHEGARA_MS) return;
      const yaqin = engYaqinDokon(dokonlar, joy.lat, joy.lng);
      natija.push({
        kalit: `${tur}:${a.id}:${s}`, tur, agent_id: a.id, ism: a.fullname,
        boshlanish: new Date(s2), tugash: new Date(e2), daqiqa: Math.round((e2 - s2) / 60000),
        davom_etmoqda: davom && e2 >= O - 1000,
        lat: +joy.lat.toFixed(6), lng: +joy.lng.toFixed(6),
        yaqin_dokon: yaqin && yaqin.m <= 500 ? yaqin : null,
      });
    };

    // 1) Bir joyda turish: langar nuqtadan TURISH_M ichida qolgan ketma-ket nuqtalar
    let i = 0;
    while (i < p.length) {
      const langar = p[i];
      let j = i;
      while (j + 1 < p.length && (masofaMetr(langar.lat, langar.lng, p[j + 1].lat, p[j + 1].lng) || 0) <= TURISH_M) j++;
      const s = langar.t, e = p[j].t;
      if (e - s >= CHEGARA_MS) {
        const yaqin = engYaqinDokon(dokonlar, langar.lat, langar.lng);
        const dokonda = yaqin && yaqin.m <= DOKON_M;
        if (!dokonda && !ustma(s, e)) qosh('toxtash', s, e, langar, false);
      }
      // 2) Nuqta kelmagan oraliq: shu bo'lakning oxirgi nuqtasidan keyingisigacha (yoki hozirgacha)
      const keyingi = j + 1 < p.length ? p[j + 1].t : null;
      const gs = p[j].t, ge = keyingi ?? O;
      if (ge - gs >= CHEGARA_MS && !ustma(gs + 1, ge - 1)) qosh('gps_yoq', gs, ge, p[j], keyingi == null);
      i = j + 1;
    }
  }
  return natija.sort((x, y) => x.boshlanish - y.boshlanish);
}

/* ── Bildirishnoma uchun: bugungi to'xtashlar, 60 s keshlanadi; har biri birinchi aniqlangan vaqt bilan ── */
const birinchiKorildi = new Map();   // kalit → aniqlangan vaqt (bildirishnoma kursori shu bo'yicha)
let bugunKesh = null;
async function bugungiToxtashlar() {
  if (bugunKesh && Date.now() - bugunKesh.vaqt < 60 * 1000) return bugunKesh.p;
  const yozuv = { vaqt: Date.now(), p: toxtashlar().then(r => {
    const endi = new Date();
    for (const x of r) if (!birinchiKorildi.has(x.kalit)) birinchiKorildi.set(x.kalit, endi);
    if (birinchiKorildi.size > 5000) birinchiKorildi.clear();
    return r.map(x => ({ ...x, aniqlandi: birinchiKorildi.get(x.kalit) || endi }));
  }) };
  bugunKesh = yozuv;
  yozuv.p.catch(() => { if (bugunKesh === yozuv) bugunKesh = null; });
  return yozuv.p;
}

module.exports = { toxtashlar, bugungiToxtashlar, CHEGARA_DAQ, TURISH_M, DOKON_M };
