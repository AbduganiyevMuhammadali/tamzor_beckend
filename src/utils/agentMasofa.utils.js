/**
 * Agent kuniga qancha yo'l yurgani — mobil ilova yuborgan GPS nuqtalaridan (agent_location, rol='agent').
 * GET /tahlil/agent-masofa?dan&gacha[&agent_id][&territoriya_id] — agent × kun jadvali (km);
 * dan = gacha va agent_id bilan &iz=1 — o'sha kungi yo'l nuqtalari (xaritada chizish uchun).
 *
 * Ilova nuqtani faqat ochiq paytda yuboradi (siljiganda yoki daqiqasiga bir marta), shuning uchun:
 *  • turgan joyda GPS "titrashi" yig'ilib ketmasin — masofa oxirgi hisobga olingan nuqtadan
 *    LANGAR_M dan uzoqlashgandagina qo'shiladi;
 *  • oldingi nuqtadan tezligi MAX_TEZLIK dan oshgan nuqta GPS xatosi deb tashlanadi;
 *  • ilova yopiq turgan oraliq (UZILISH_SEK dan uzoq nuqtasiz) to'g'ri chiziq bilan qo'shiladi va
 *    alohida `uzilish_km` da ko'rsatiladi — haqiqiy yo'l undan uzunroq bo'lishi mumkin.
 * Har kun alohida hisoblanadi (Toshkent vaqti, server TZ) — bir kunning yo'li keyingisiga qo'shilmaydi.
 */
const { Op } = require('sequelize');
const AgentModel = require('../models/agent.model');
const { AgentLocationModel } = require('../models/hisobot.model');
const HttpException = require('./HttpException.utils');
const { davr, kunKey } = require('./tahlil.utils');
const { masofaMetr } = require('./geo.utils');

const LANGAR_M = 30;          // turgan joydagi GPS titrashi shu radiusda qoladi
const MAX_TEZLIK = 42;        // m/s ≈ 150 km/soat — undan tez "sakrash" GPS xatosi
const XATO_MIN_M = 300;       // kichik siljish hech qachon xato deb tashlanmaydi
const UZILISH_SEK = 15 * 60;  // 15 daqiqa nuqta kelmagan bo'lsa — ilova yopiq turgan
const MAKS_KUN = 92;
const NUQTA_LIMIT = 300000;
const IZ_MAX = 2000;          // xaritaga ko'pi bilan shuncha nuqta

const km = (m) => Math.round(m / 100) / 10;   // metr → km, 0,1 aniqlikda

/** Bir agentning bir kunlik nuqtalari (vaqt bo'yicha tartiblangan) → masofa */
function kunHisobla(nuqtalar) {
  let jami = 0, uzilish = 0, uzilishSoni = 0, tashlandi = 0;
  let langar = null, oldingi = null;
  const yaroqli = [];
  for (const p of nuqtalar) {
    if (!oldingi) { langar = oldingi = p; yaroqli.push(p); continue; }
    const dt = (p.t - oldingi.t) / 1000;
    const dXom = masofaMetr(oldingi.lat, oldingi.lng, p.lat, p.lng) || 0;
    if (dXom > XATO_MIN_M && (dt <= 0 || dXom / dt > MAX_TEZLIK)) { tashlandi++; continue; }
    oldingi = p; yaroqli.push(p);
    const d = masofaMetr(langar.lat, langar.lng, p.lat, p.lng) || 0;
    if (d < LANGAR_M) continue;
    if (dt > UZILISH_SEK) { uzilish += d; uzilishSoni++; }
    jami += d; langar = p;
  }
  return {
    km: km(jami), uzilish_km: km(uzilish), uzilish_soni: uzilishSoni,
    nuqtalar: yaroqli.length, tashlandi,
    boshlanish: yaroqli.length ? new Date(yaroqli[0].t) : null,
    tugash: yaroqli.length ? new Date(yaroqli[yaroqli.length - 1].t) : null,
    yaroqli,
  };
}

async function agentMasofa(q = {}) {
  const D = davr(q, 7);
  if (D.kunlar > MAKS_KUN) throw new HttpException(400, `Davr ko'pi bilan ${MAKS_KUN} kun bo'lsin`);
  const agentId = parseInt(q.agent_id, 10) || null;
  const territoriyaId = parseInt(q.territoriya_id, 10) || null;
  const izKerak = q.iz === '1' && agentId && D.dan === D.gacha;

  const agentlar = await AgentModel.findAll({
    where: { diller: false, ...(agentId ? { id: agentId } : {}), ...(territoriyaId ? { territoriya_id: territoriyaId } : {}) },
    attributes: ['id', 'fullname', 'faol', 'territoriya_id'], order: [['fullname', 'ASC']], raw: true,
  });
  const ids = agentlar.map(a => a.id);
  const rows = ids.length ? await AgentLocationModel.findAll({
    where: { rol: 'agent', agent_id: { [Op.in]: ids }, sana: { [Op.between]: [D.from, D.to] } },
    attributes: ['agent_id', 'lat', 'lng', 'sana'],
    order: [['agent_id', 'ASC'], ['sana', 'ASC'], ['id', 'ASC']], raw: true, limit: NUQTA_LIMIT,
  }) : [];

  // agent → kun → nuqtalar
  const guruh = new Map();
  for (const r of rows) {
    if (r.lat == null || r.lng == null || !r.sana) continue;
    const t = new Date(r.sana), k = kunKey(t);
    if (!guruh.has(r.agent_id)) guruh.set(r.agent_id, new Map());
    const g = guruh.get(r.agent_id);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push({ lat: Number(r.lat), lng: Number(r.lng), t: t.getTime() });
  }

  let iz = null;
  const natija = agentlar
    .filter(a => a.faol || guruh.has(a.id))
    .map(a => {
      const kunlar = {};
      let jami = 0, kunSoni = 0, uzilishJami = 0;
      for (const [k, nuqtalar] of (guruh.get(a.id) || new Map())) {
        const h = kunHisobla(nuqtalar);
        if (izKerak) {
          const qadam = Math.ceil(h.yaroqli.length / IZ_MAX);
          iz = h.yaroqli.filter((_, i) => i % qadam === 0 || i === h.yaroqli.length - 1)
            .map(p => [+p.lat.toFixed(6), +p.lng.toFixed(6), new Date(p.t)]);
        }
        delete h.yaroqli;
        kunlar[k] = h;
        jami += h.km; uzilishJami += h.uzilish_km;
        if (h.km > 0) kunSoni++;
      }
      jami = Math.round(jami * 10) / 10;
      return {
        id: a.id, ism: a.fullname, faol: !!a.faol, territoriya_id: a.territoriya_id,
        kunlar, jami_km: jami, uzilish_km: Math.round(uzilishJami * 10) / 10,
        yurgan_kun: kunSoni, ortacha_km: kunSoni ? Math.round(jami / kunSoni * 10) / 10 : 0,
      };
    })
    .sort((a, b) => b.jami_km - a.jami_km || a.ism.localeCompare(b.ism));

  let engKop = null;
  for (const a of natija) for (const [k, h] of Object.entries(a.kunlar)) {
    if (h.km > 0 && (!engKop || h.km > engKop.km)) engKop = { agent_id: a.id, ism: a.ism, kun: k, km: h.km };
  }
  const jamiKm = Math.round(natija.reduce((s, a) => s + a.jami_km, 0) * 10) / 10;
  const yurganKun = natija.reduce((s, a) => s + a.yurgan_kun, 0);
  return {
    dan: D.dan, gacha: D.gacha,
    ...(rows.length >= NUQTA_LIMIT ? { kesildi: true } : {}),
    agentlar: natija,
    jami: {
      km: jamiKm, uzilish_km: Math.round(natija.reduce((s, a) => s + a.uzilish_km, 0) * 10) / 10,
      yurgan_kun: yurganKun, ortacha_km: yurganKun ? Math.round(jamiKm / yurganKun * 10) / 10 : 0,
      yurgan_agent: natija.filter(a => a.jami_km > 0).length, eng_kop: engKop,
    },
    qoida: { langar_m: LANGAR_M, max_tezlik_kmh: Math.round(MAX_TEZLIK * 3.6), uzilish_daq: UZILISH_SEK / 60 },
    ...(izKerak ? { iz: iz || [] } : {}),
  };
}

module.exports = { agentMasofa, kunHisobla };
