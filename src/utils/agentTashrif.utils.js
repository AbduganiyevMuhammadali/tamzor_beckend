/**
 * Agent tashriflari — har kuni nechta do'konga borgani va har birida savdo bo'ldimi.
 *
 * "Borgan do'kon" = shu kuni agent shu mijozda quyidagilardan kamida bittasini qilgan:
 *   • tashrif (check-in) — `tashrif` jadvali;
 *   • sotuv — `ariza` (turi='sotish', bekor emas, agent shu);
 *   • "sotilmadi" sababi — `sotmaslik` jadvali.
 * Ilova ko'p sotuvni check-in'siz yozadi (tashrif.ariza_id ham bo'sh qoladi), shuning uchun faqat
 * tashrif jadvalini sanash kam ko'rsatardi — uchala manba mijoz bo'yicha birlashtiriladi.
 *
 * Bir do'kon bir kunda bitta hisoblanadi. Natija:
 *   savdo     — shu kuni shu mijozga sotuv bor (summa qo'shiladi);
 *   sotmaslik — sotuv yo'q, sabab yozilgan (yoki tashrif natijasi "sotmaslik");
 *   natijasiz — bordi (check-in), lekin na sotuv, na sabab.
 *
 * GET /tahlil/agent-tashrif?dan&gacha[&agent_id][&territoriya_id]     — agent × kun jadvali
 * GET /tahlil/agent-tashrif?dan=K&gacha=K&agent_id=A&tafsil=1          — o'sha kungi do'konlar ro'yxati
 */
const { Op } = require('sequelize');
const sequelize = require('../db/db-sequelize');
const AgentModel = require('../models/agent.model');
const HttpException = require('./HttpException.utils');
const { davr, kunKey } = require('./tahlil.utils');

const MAKS_KUN = 92;
const SELECT = { type: sequelize.QueryTypes.SELECT };
const n = (v) => Number(v) || 0;

/** Davrdagi uchala manbadan xom yozuvlar: [{ agent_id, mijoz_id, kun, ... }] */
async function manbalar(from, to, ids) {
  const R = { from, to, ids };
  const [tashrif, sotuv, sabab] = await Promise.all([
    sequelize.query(`
      SELECT t.id, t.agent_id, t.mijoz_id, t.mijoz_nomi, t.sana kun, t.checkin_vaqt, t.checkout_vaqt, t.davomiylik_sek,
             t.natija, t.checkin_lat, t.checkin_lng
      FROM tashrif t
      WHERE t.agent_id IN (:ids) AND t.sana BETWEEN DATE(:from) AND DATE(:to)`,
    { ...SELECT, replacements: { ...R, from: kunKey(from), to: kunKey(to) } }),
    sequelize.query(`
      SELECT a.id, a.raqam, a.agent_id, a.mijoz_id, a.mijoz_nomi, a.createdAt vaqt, a.jami_summa, a.lat, a.lng
      FROM ariza a
      WHERE a.agent_id IN (:ids) AND a.turi = 'sotish' AND a.holat <> 'bekor' AND a.deletedAt IS NULL
        AND a.createdAt BETWEEN :from AND :to`,
    { ...SELECT, replacements: R }),
    sequelize.query(`
      SELECT s.agent_id, s.mijoz_id, s.mijoz_nomi, s.sana vaqt, s.sabab_nomi
      FROM sotmaslik s
      WHERE s.agent_id IN (:ids) AND s.sana BETWEEN :from AND :to`,
    { ...SELECT, replacements: R }),
  ]);
  return { tashrif, sotuv, sabab };
}

const kunOf = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : kunKey(new Date(v)));

/** Xom yozuvlar → Map("agent|kun|mijoz" → do'kon yozuvi) */
function birlashtir({ tashrif, sotuv, sabab }) {
  const m = new Map();
  const ol = (agent_id, kun, mijoz_id, nomi) => {
    const k = `${agent_id}|${kun}|${mijoz_id}`;
    if (!m.has(k)) {
      m.set(k, {
        agent_id, kun, mijoz_id, mijoz_nomi: nomi || null,
        vaqt: null, checkin: null, checkout: null, davomiylik_sek: 0, tashrif_soni: 0, tashrif_natija: null,
        sotuv_soni: 0, summa: 0, cheklar: [], sabab: null, lat: null, lng: null,
      });
    }
    const d = m.get(k);
    if (!d.mijoz_nomi && nomi) d.mijoz_nomi = nomi;
    return d;
  };
  const birinchi = (d, t) => { if (t && (!d.vaqt || new Date(t) < new Date(d.vaqt))) d.vaqt = t; };

  for (const t of tashrif) {
    if (!t.mijoz_id) continue;
    const d = ol(t.agent_id, kunOf(t.kun), t.mijoz_id, t.mijoz_nomi);
    d.tashrif_soni++;
    d.davomiylik_sek += n(t.davomiylik_sek);
    if (t.checkin_vaqt && (!d.checkin || new Date(t.checkin_vaqt) < new Date(d.checkin))) d.checkin = t.checkin_vaqt;
    if (t.checkout_vaqt && (!d.checkout || new Date(t.checkout_vaqt) > new Date(d.checkout))) d.checkout = t.checkout_vaqt;
    if (t.natija === 'savdo' || (t.natija === 'sotmaslik' && d.tashrif_natija !== 'savdo')) d.tashrif_natija = t.natija;
    birinchi(d, t.checkin_vaqt);
    if (d.lat == null && t.checkin_lat != null) { d.lat = n(t.checkin_lat); d.lng = n(t.checkin_lng); }
  }
  for (const a of sotuv) {
    if (!a.mijoz_id) continue;
    const d = ol(a.agent_id, kunKey(new Date(a.vaqt)), a.mijoz_id, a.mijoz_nomi);
    d.sotuv_soni++;
    d.summa += n(a.jami_summa);
    d.cheklar.push(a.raqam);
    birinchi(d, a.vaqt);
    if (a.lat != null && n(a.lat)) { d.lat = n(a.lat); d.lng = n(a.lng); }
  }
  for (const s of sabab) {
    if (!s.mijoz_id) continue;
    const d = ol(s.agent_id, kunKey(new Date(s.vaqt)), s.mijoz_id, s.mijoz_nomi);
    if (!d.sabab && s.sabab_nomi) d.sabab = s.sabab_nomi;
    birinchi(d, s.vaqt);
  }
  for (const d of m.values()) {
    d.natija = d.sotuv_soni > 0 ? 'savdo' : (d.sabab || d.tashrif_natija === 'sotmaslik') ? 'sotmaslik' : 'natijasiz';
    d.summa = Math.round(d.summa);
  }
  return m;
}

function agentlarOl(q) {
  const agentId = parseInt(q.agent_id, 10) || null;
  const territoriyaId = parseInt(q.territoriya_id, 10) || null;
  return AgentModel.findAll({
    where: { diller: false, ...(agentId ? { id: agentId } : {}), ...(territoriyaId ? { territoriya_id: territoriyaId } : {}) },
    attributes: ['id', 'fullname', 'faol', 'territoriya_id'], order: [['fullname', 'ASC']], raw: true,
  });
}

/** Bitta agentning bitta kunidagi do'konlar (vaqt bo'yicha) — xarita va jadval oynasi uchun */
async function kunDokonlari(agentId, kun) {
  const from = new Date(`${kun}T00:00:00`), to = new Date(`${kun}T23:59:59.999`);
  const m = birlashtir(await manbalar(from, to, [agentId]));
  const royxat = [...m.values()];
  // Koordinata: mijoz kartasidagi joy (do'kon turgan joy), bo'lmasa check-in / sotuv joyi
  const mijozIds = royxat.map(d => d.mijoz_id);
  const mijozlar = mijozIds.length ? await sequelize.query(
    'SELECT id, nomi, lat, lng, manzil FROM mijoz WHERE id IN (:ids)', { ...SELECT, replacements: { ids: mijozIds } }) : [];
  const mj = new Map(mijozlar.map(x => [x.id, x]));
  return royxat.map(d => {
    const x = mj.get(d.mijoz_id) || {};
    const bor = x.lat != null && n(x.lat) && n(x.lng);
    return {
      mijoz_id: d.mijoz_id, mijoz_nomi: x.nomi || d.mijoz_nomi || `#${d.mijoz_id}`, manzil: x.manzil || null,
      vaqt: d.vaqt, checkin: d.checkin, checkout: d.checkout, davomiylik_sek: d.davomiylik_sek || null,
      tashrif: d.tashrif_soni > 0, natija: d.natija, summa: d.summa, cheklar: d.cheklar, sabab: d.sabab,
      lat: bor ? +n(x.lat).toFixed(6) : d.lat, lng: bor ? +n(x.lng).toFixed(6) : d.lng,
    };
  }).sort((a, b) => new Date(a.vaqt || 0) - new Date(b.vaqt || 0));
}

async function agentTashrif(q = {}) {
  const D = davr(q, 7);
  if (D.kunlar > MAKS_KUN) throw new HttpException(400, `Davr ko'pi bilan ${MAKS_KUN} kun bo'lsin`);
  const agentlar = await agentlarOl(q);

  if (q.tafsil === '1') {
    if (agentlar.length !== 1 || D.dan !== D.gacha) throw new HttpException(400, 'Tafsilot uchun bitta agent va bitta kun kerak');
    return { agent: { id: agentlar[0].id, ism: agentlar[0].fullname }, kun: D.dan, dokonlar: await kunDokonlari(agentlar[0].id, D.dan) };
  }

  const ids = agentlar.map(a => a.id);
  const m = ids.length ? birlashtir(await manbalar(D.from, D.to, ids)) : new Map();

  const bosh = () => ({ borgan: 0, savdo: 0, sotmaslik: 0, natijasiz: 0, summa: 0 });
  const qosh = (x, d) => { x.borgan++; x[d.natija]++; x.summa += d.summa; };
  const byAgent = new Map();
  for (const d of m.values()) {
    if (!byAgent.has(d.agent_id)) byAgent.set(d.agent_id, { kunlar: {}, jami: bosh(), mijozlar: new Set() });
    const a = byAgent.get(d.agent_id);
    if (!a.kunlar[d.kun]) a.kunlar[d.kun] = bosh();
    qosh(a.kunlar[d.kun], d); qosh(a.jami, d); a.mijozlar.add(d.mijoz_id);
  }

  const kunJami = {};
  const jami = { ...bosh(), ish_kuni: 0, agent: 0 };
  const natija = agentlar
    .filter(a => a.faol || byAgent.has(a.id))
    .map(a => {
      const x = byAgent.get(a.id) || { kunlar: {}, jami: bosh(), mijozlar: new Set() };
      const ishKuni = Object.keys(x.kunlar).length;
      for (const [k, v] of Object.entries(x.kunlar)) {
        if (!kunJami[k]) kunJami[k] = bosh();
        for (const f of Object.keys(v)) kunJami[k][f] += v[f];
      }
      for (const f of Object.keys(x.jami)) jami[f] += x.jami[f];
      jami.ish_kuni += ishKuni;
      if (ishKuni) jami.agent++;
      return {
        id: a.id, ism: a.fullname, faol: !!a.faol, territoriya_id: a.territoriya_id,
        kunlar: x.kunlar, jami: x.jami, ish_kuni: ishKuni, turli_mijoz: x.mijozlar.size,
        ortacha: ishKuni ? Math.round(x.jami.borgan / ishKuni * 10) / 10 : 0,
        konversiya: x.jami.borgan ? Math.round(x.jami.savdo / x.jami.borgan * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.jami.borgan - a.jami.borgan || a.ism.localeCompare(b.ism));

  return {
    dan: D.dan, gacha: D.gacha, agentlar: natija, kun_jami: kunJami,
    jami: {
      ...jami,
      ortacha: jami.ish_kuni ? Math.round(jami.borgan / jami.ish_kuni * 10) / 10 : 0,
      konversiya: jami.borgan ? Math.round(jami.savdo / jami.borgan * 1000) / 10 : 0,
    },
  };
}

module.exports = { agentTashrif, kunDokonlari, birlashtir };
