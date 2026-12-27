'use strict';
/* KPI OYLIK (2026-12-27) — agent va super agent (supervayzer) oyligi. Egasi qarorlari: ../KPI-tahlil.md (5-bo'lim).

   AGENT (diller va super agent emas):
     xarajat   = (dushanba–shanba ishlagan kunlar, maks. max_kun) × kunlik + (ishlagan yakshanbalar) × kunlik.
                 Ishlagan kun — shu kuni kamida 1 tashrif (tashrif.sana) yoki agent yaratgan sotuv (ariza.createdAt).
     doimiy    = S × doimiy_foiz;  S — sof savdo: agent_register tur='savdo' (skidka va vozvrat ayirilgan, mavjud KPI bilan bir xil).
     plan      = S × pog'ona(S / plan_summa)  (standart 90% → 0.5%, 100% → 1%; plan_summa 0 — bonus yo'q).
     akb       = marshrut bajarilishi ≥ tashrif_foiz bo'lsa: AKB × akb_summa; AKB — oyda shu agentdan ≥1 xarid
                 (yetkazilgan sotish) qilgan noyob do'konlar. Reja yo'q — shart bajarilmagan.
     qarz      = oy oxiridagi mijozlar qarzi ≤ agent.kredit_limit → qarz_bonus. Limit 0 (belgilanmagan) — bonus yo'q.
   SUPER AGENT (agent.super_agent = 1):
     fiksa + yangi do'kon (shu oyda qo'shilgan VA shu oyda ≥1 yetkazilgan xarid; mijoz.agent_id jamoa yoki o'zi) × summa
     + ST × pog'ona(ST / PT) (standart 80% → 0.5%, 90% → 0.8%, 100% → 1%); ST/PT — jamoa + o'zi savdosi / planlari
     + limitdan oshmagan har jamoa agenti × qarz_bonus. Agent bonuslari (3%, xarajat ...) super agentga berilmaydi.
   Ikkalasiga: + oylik_qoshimcha (admin qo'lda).

   Qarz tarixi: mijoz.balans faqat joriy qiymat. agent_qarz_surat — fon jarayon (suratIshchisi) har agent qarzini
   kunlik yozib boradi; o'tgan oy uchun oyning oxirgi suratidan olinadi, joriy oy — hozirgi qarz.
   Jamoa a'zoligi, plan_summa va kredit_limit — hozirgi qiymat (tarixi yo'q); "oyni yopish" natijani qotiradi. */
const sequelize = require('../db/db-sequelize');
const HttpException = require('./HttpException.utils');
const SozlamaModel = require('../models/sozlama.model');
const { oyOl } = require('./agentKpi.utils');

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const so = (v) => Math.round(n(v));          // so'm — butun
const Q = (sql, R = {}, t) => sequelize.query(sql, { replacements: R, type: sequelize.QueryTypes.SELECT, transaction: t });
const kunKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const oxirgiKun = (O) => kunKey(new Date(O.gacha.getFullYear(), O.gacha.getMonth(), 0));   // oyning oxirgi kuni

/* ─────────────────────────── SOZLAMA ─────────────────────────── */
const STANDART = {
  agent: {
    kunlik_xarajat: 115000, max_kun: 26, yakshanba: true, doimiy_foiz: 3,
    plan_pogona: [{ dan: 90, foiz: 0.5 }, { dan: 100, foiz: 1 }],
    akb_summa: 4000, tashrif_foiz: 80, qarz_bonus: 500000,
  },
  super: {
    fiksa: 3000000, yangi_dokon: 10000,
    plan_pogona: [{ dan: 80, foiz: 0.5 }, { dan: 90, foiz: 0.8 }, { dan: 100, foiz: 1 }],
    qarz_bonus: 200000,
  },
};
const KALIT = (bolim, k) => `kpi_${bolim}_${k}`;   // sozlama.kalit, masalan kpi_agent_kunlik_xarajat
const POGONA_KALIT = new Set(['plan_pogona']);

async function sozlamaOl() {
  const rows = await SozlamaModel.findAll({ where: { kalit: Object.entries(STANDART).flatMap(([b, o]) => Object.keys(o).map(k => KALIT(b, k))) }, raw: true });
  const map = new Map(rows.map(r => [r.kalit, r.qiymat]));
  const s = JSON.parse(JSON.stringify(STANDART));
  for (const [b, o] of Object.entries(s)) {
    for (const k of Object.keys(o)) {
      const v = map.get(KALIT(b, k));
      if (v === undefined || v === null) continue;
      if (POGONA_KALIT.has(k)) { try { o[k] = JSON.parse(v); } catch (e) { /* standart qoladi */ } }
      else if (typeof o[k] === 'boolean') o[k] = v === '1' || v === 'true';
      else o[k] = n(v);
    }
  }
  return s;
}

function pogonaTekshir(p, nom) {
  if (!Array.isArray(p) || !p.length || p.length > 6) throw new HttpException(400, `${nom}: 1–6 ta pog'ona bo'lsin`);
  const toza = p.map(x => ({ dan: Number(x && x.dan), foiz: Number(x && x.foiz) }));
  for (const x of toza) {
    if (!(x.dan > 0 && x.dan <= 1000)) throw new HttpException(400, `${nom}: 'dan' 0 dan katta, 1000 gacha bo'lsin`);
    if (!(x.foiz >= 0 && x.foiz <= 100)) throw new HttpException(400, `${nom}: 'foiz' 0–100 oralig'ida bo'lsin`);
  }
  toza.sort((a, b) => a.dan - b.dan);
  if (new Set(toza.map(x => x.dan)).size !== toza.length) throw new HttpException(400, `${nom}: 'dan' qiymatlari takrorlanmasin`);
  return toza;
}

/** PATCH: faqat berilgan maydonlar o'zgaradi. Body: { agent: {...}, super: {...} } */
async function sozlamaYoz(body) {
  const b = body || {};
  const yozuv = [];
  for (const bolim of Object.keys(STANDART)) {
    const kirdi = b[bolim];
    if (kirdi === undefined) continue;
    if (!kirdi || typeof kirdi !== 'object') throw new HttpException(400, `${bolim} obyekt bo'lsin`);
    for (const [k, v] of Object.entries(kirdi)) {
      if (!(k in STANDART[bolim])) throw new HttpException(400, `Noma'lum sozlama: ${bolim}.${k}`);
      let qiymat;
      if (POGONA_KALIT.has(k)) qiymat = JSON.stringify(pogonaTekshir(v, `${bolim}.${k}`));
      else if (typeof STANDART[bolim][k] === 'boolean') {
        if (typeof v !== 'boolean') throw new HttpException(400, `${bolim}.${k} true/false bo'lsin`);
        qiymat = v ? '1' : '0';
      } else {
        const x = Number(v);
        if (!Number.isFinite(x) || x < 0) throw new HttpException(400, `${bolim}.${k} manfiy bo'lmagan son bo'lsin`);
        if (/foiz$/.test(k) && x > 100) throw new HttpException(400, `${bolim}.${k} 100 dan oshmasin`);
        if (k === 'max_kun' && (x < 1 || x > 31 || !Number.isInteger(x))) throw new HttpException(400, `${bolim}.max_kun 1–31 butun son bo'lsin`);
        qiymat = String(x);
      }
      yozuv.push({ kalit: KALIT(bolim, k), qiymat, izoh: `KPI oylik: ${bolim}.${k}` });
    }
  }
  for (const y of yozuv) await SozlamaModel.upsert(y);
  return sozlamaOl();
}

/** Pog'ona: bajarilish foizi (aniq, yaxlitlanmagan) → eng katta mos pog'onaning foizi (yo'q — 0) */
function pogonaFoiz(pogona, bajarilish) {
  if (bajarilish === null) return 0;
  let f = 0;
  for (const p of [...pogona].sort((a, b) => a.dan - b.dan)) if (bajarilish >= p.dan - 1e-9) f = p.foiz;
  return f;
}

/* ─────────────────────────── QARZ SURATI ─────────────────────────── */
/** Har agentning hozirgi qarzi: mijozlari (mijoz.agent_id) manfiy balanslari yig'indisi */
async function joriyQarzlar(agentIds = null, t) {
  const rows = await Q(`SELECT agent_id, COALESCE(SUM(CASE WHEN balans < 0 THEN -balans ELSE 0 END), 0) qarz
    FROM mijoz WHERE deletedAt IS NULL AND agent_id IS NOT NULL ${agentIds ? 'AND agent_id IN (:ids)' : ''} GROUP BY agent_id`,
  agentIds ? { ids: agentIds.length ? agentIds : [0] } : {}, t);
  return new Map(rows.map(r => [Number(r.agent_id), r2(r.qarz)]));
}

/** Bugungi surat (har agent uchun bitta qator, kun davomida yangilanadi). Diller kirmaydi. */
async function qarzSuratiniYoz() {
  const agentlar = await Q(`SELECT id, kredit_limit FROM agent WHERE deletedAt IS NULL AND diller = 0`);
  if (!agentlar.length) return 0;
  const qarz = await joriyQarzlar(agentlar.map(a => a.id));
  const sana = kunKey(new Date());
  const qiymatlar = agentlar.map(a => [a.id, sana, qarz.get(Number(a.id)) || 0, r2(a.kredit_limit)]);
  await sequelize.query(`INSERT INTO agent_qarz_surat (agent_id, sana, qarz, kredit_limit, createdAt, updatedAt) VALUES ${qiymatlar.map(() => '(?, ?, ?, ?, NOW(), NOW())').join(', ')}
    ON DUPLICATE KEY UPDATE qarz = VALUES(qarz), kredit_limit = VALUES(kredit_limit), updatedAt = NOW()`, { replacements: qiymatlar.flat() });
  return qiymatlar.length;
}

let suratTimer = null;
/** Fon ishchi: server ishga tushganda va har N daqiqada (standart 10) bugungi suratni yangilaydi */
function suratIshchisi() {
  if (suratTimer || process.env.NODE_ENV === 'test') return;
  const daq = Math.max(1, Math.min(120, Number(process.env.KPI_QARZ_SURAT_DAQ) || 10));
  const ish = () => qarzSuratiniYoz().catch(e => console.error('[kpi] qarz surati', e.message));
  ish();
  suratTimer = setInterval(ish, daq * 60 * 1000);
  suratTimer.unref();
}

/* ─────────────────────────── HISOB ─────────────────────────── */
const qarzHolati = (bonus, q) => {
  // q: { qarz, limit, sana, manba }
  if (q.manba === 'yoq') return { ...q, shart_bajarildi: false, sabab: 'qarz_malumoti_yoq', summa: 0 };
  if (!(q.limit > 0)) return { ...q, shart_bajarildi: false, sabab: 'limit_belgilanmagan', summa: 0 };
  const ok = q.qarz <= q.limit + 0.005;
  return { ...q, shart_bajarildi: ok, sabab: ok ? null : 'limitdan_oshgan', summa: ok ? so(bonus) : 0 };
};

async function hisobla(oyParam, { agentId = null } = {}) {
  const O = oyOl(oyParam);
  if (O.kelajak) throw new HttpException(400, "Kelajakdagi oy uchun hisob yo'q");
  const yopilgan = await Q(`SELECT agent_id, rol, tafsilot FROM oylik_hisob WHERE oy = :oy ${agentId ? 'AND agent_id = :ag' : ''} ORDER BY id`, { oy: O.oy, ag: agentId });
  const yopiqmi = (await Q(`SELECT COUNT(*) c FROM oylik_hisob WHERE oy = :oy`, { oy: O.oy }))[0].c > 0;
  if (yopiqmi) {
    const qatorlar = yopilgan.map(r => JSON.parse(r.tafsilot));
    const bir = (await Q(`SELECT yopgan_nomi, updatedAt, tafsilot FROM oylik_hisob WHERE oy = :oy ORDER BY id LIMIT 1`, { oy: O.oy }))[0];
    const sozlama = JSON.parse(bir.tafsilot)._sozlama || null;
    qatorlar.forEach(q => { delete q._sozlama; });
    return {
      oy: O.oy, holat: 'yopilgan', yopgan_nomi: bir.yopgan_nomi, yopilgan_vaqt: bir.updatedAt, sozlama,
      agentlar: qatorlar.filter(q => q.rol === 'agent'), superlar: qatorlar.filter(q => q.rol === 'super'),
    };
  }
  const natija = await hisoblaOchiq(O);
  if (agentId) {
    natija.agentlar = natija.agentlar.filter(a => a.agent_id === Number(agentId));
    natija.superlar = natija.superlar.filter(a => a.agent_id === Number(agentId));
  }
  return natija;
}

async function hisoblaOchiq(O, t) {
  const S = await sozlamaOl();
  const bugun = kunKey(new Date());
  const joriyOy = bugun >= O.danKun && bugun <= oxirgiKun(O);
  const R = { dan: O.dan, gacha: O.gacha, danKun: O.danKun, gachaKun: O.gachaKun };

  // Shu oyda ro'yxatda bo'lgan agentlar (o'chirilgan bo'lsa ham — oy boshidan keyin o'chirilgan)
  const agentlar = await Q(`SELECT id, fullname, faol, super_agent, super_agent_id, plan_summa, kredit_limit FROM agent
    WHERE diller = 0 AND createdAt < :gacha AND (deletedAt IS NULL OR deletedAt >= :dan) ORDER BY fullname, id`, R, t);
  const ids = agentlar.map(a => a.id);
  if (!ids.length) return { oy: O.oy, holat: 'ochiq', joriy: joriyOy, sozlama: S, agentlar: [], superlar: [] };
  const RI = { ...R, ids };

  const [savdoR, chekR, kgR, marshR, kunR, mijozR, qoshR] = await Promise.all([
    Q(`SELECT agent_id, COALESCE(SUM(summa), 0) s FROM agent_register WHERE tur = 'savdo' AND sana >= :dan AND sana < :gacha AND agent_id IN (:ids) GROUP BY agent_id`, RI, t),
    // AKB va cheklar — yetkazilgan sotishlar (vozvrat alohida hujjat emas, savdoni kamaytiradi)
    Q(`SELECT agent_id, COUNT(*) cheklar, COUNT(DISTINCT mijoz_id) akb FROM ariza WHERE turi = 'sotish' AND holat = 'yetkazildi' AND deletedAt IS NULL
         AND mijoz_id IS NOT NULL AND yetkazilgan_sana >= :dan AND yetkazilgan_sana < :gacha AND agent_id IN (:ids) GROUP BY agent_id`, RI, t),
    // Sotuv kg (faqat ma'lumot) — o'lchov birligi 'kg' bo'lgan tovarlar miqdori; dona — qolganlari
    Q(`SELECT a.agent_id, COALESCE(SUM(CASE WHEN LOWER(TRIM(tv.olchov_birligi)) = 'kg' THEN q.jami_dona ELSE 0 END), 0) kg,
              COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(tv.olchov_birligi, ''))) <> 'kg' THEN q.jami_dona ELSE 0 END), 0) dona
       FROM ariza_qator q JOIN ariza a ON a.id = q.ariza_id LEFT JOIN tovar tv ON tv.id = q.tovar_id
       WHERE a.turi = 'sotish' AND a.holat = 'yetkazildi' AND a.deletedAt IS NULL AND a.yetkazilgan_sana >= :dan AND a.yetkazilgan_sana < :gacha
         AND a.agent_id IN (:ids) GROUP BY a.agent_id`, RI, t),
    Q(`SELECT r.agent_id, COUNT(*) reja, COALESCE(SUM(EXISTS (SELECT 1 FROM tashrif t WHERE t.agent_id = r.agent_id AND t.mijoz_id = r.mijoz_id AND t.sana = r.sana)), 0) bajarilgan
       FROM marshrut_reja r WHERE r.sana >= :danKun AND r.sana <= :gachaKun AND r.agent_id IN (:ids) GROUP BY r.agent_id`, RI, t),
    // Ishlagan kunlar: tashrif yoki agent yaratgan sotuv bo'lgan kunlar; DAYOFWEEK = 1 — yakshanba
    Q(`SELECT agent_id, SUM(DAYOFWEEK(kun) <> 1) ish, SUM(DAYOFWEEK(kun) = 1) yaksh FROM (
         SELECT agent_id, sana kun FROM tashrif WHERE sana >= :danKun AND sana <= :gachaKun AND agent_id IN (:ids)
         UNION
         SELECT agent_id, DATE(createdAt) kun FROM ariza WHERE turi = 'sotish' AND deletedAt IS NULL AND createdAt >= :dan AND createdAt < :gacha AND agent_id IN (:ids)
       ) k GROUP BY agent_id`, RI, t),
    // Yangi do'konlar: shu oyda qo'shilgan va shu oyda ≥1 yetkazilgan xarid
    Q(`SELECT m.agent_id, COUNT(*) soni FROM mijoz m WHERE m.deletedAt IS NULL AND m.createdAt >= :dan AND m.createdAt < :gacha AND m.agent_id IN (:ids)
         AND EXISTS (SELECT 1 FROM ariza a WHERE a.mijoz_id = m.id AND a.turi = 'sotish' AND a.holat = 'yetkazildi' AND a.deletedAt IS NULL
                     AND a.yetkazilgan_sana >= :dan AND a.yetkazilgan_sana < :gacha) GROUP BY m.agent_id`, RI, t),
    Q(`SELECT id, agent_id, summa, izoh, kiritgan_nomi, createdAt FROM oylik_qoshimcha WHERE oy = :oy AND agent_id IN (:ids) ORDER BY id`, { ...RI, oy: O.oy }, t),
  ]);
  const by = (rows) => new Map(rows.map(r => [Number(r.agent_id), r]));
  const SV = by(savdoR), CH = by(chekR), KG = by(kgR), MR = by(marshR), KN = by(kunR), YM = by(mijozR);
  const QO = new Map();
  qoshR.forEach(r => { const k = Number(r.agent_id); if (!QO.has(k)) QO.set(k, []); QO.get(k).push({ id: r.id, summa: r2(r.summa), izoh: r.izoh, kiritgan_nomi: r.kiritgan_nomi, createdAt: r.createdAt }); });

  // Oy oxiri qarzi: joriy oy — hozirgi; o'tgan oy — oyning oxirgi surati
  const qarzMap = new Map();
  if (joriyOy) {
    const jq = await joriyQarzlar(ids, t);
    agentlar.forEach(a => qarzMap.set(Number(a.id), { qarz: jq.get(Number(a.id)) || 0, limit: r2(a.kredit_limit), sana: kunKey(new Date()), manba: 'joriy' }));
  } else {
    const sur = await Q(`SELECT s.agent_id, s.qarz, s.kredit_limit, DATE_FORMAT(s.sana, '%Y-%m-%d') sana FROM agent_qarz_surat s
      JOIN (SELECT agent_id, MAX(sana) sana FROM agent_qarz_surat WHERE sana >= :danKun AND sana <= :gachaKun AND agent_id IN (:ids) GROUP BY agent_id) m
        ON m.agent_id = s.agent_id AND m.sana = s.sana`, RI, t);
    const SM = by(sur);
    agentlar.forEach(a => {
      const s = SM.get(Number(a.id));
      qarzMap.set(Number(a.id), s ? { qarz: r2(s.qarz), limit: r2(s.kredit_limit), sana: s.sana, manba: s.sana === O.gachaKun ? 'surat' : 'surat_oxirgi_emas' }
        : { qarz: null, limit: r2(a.kredit_limit), sana: null, manba: 'yoq' });
    });
  }

  const qoshimcha = (id) => { const l = QO.get(id) || []; return { summa: r2(l.reduce((x, y) => x + y.summa, 0)), royxat: l }; };
  const A = S.agent, SU = S.super;
  const agentNatija = [], superNatija = [];
  const nomi = new Map(agentlar.map(a => [Number(a.id), a.fullname]));

  for (const a of agentlar) {
    if (a.super_agent) continue;
    const id = Number(a.id);
    const savdo = r2(SV.get(id)?.s), plan = r2(a.plan_summa);
    const bajarilish = plan > 0 ? (savdo / plan) * 100 : null;
    const ish = n(KN.get(id)?.ish), yaksh = n(KN.get(id)?.yaksh);
    const hisobKun = Math.min(ish, A.max_kun) + (A.yakshanba ? yaksh : 0);
    const reja = n(MR.get(id)?.reja), baj = n(MR.get(id)?.bajarilgan);
    const tashrifFoiz = reja > 0 ? (baj / reja) * 100 : null;
    const akbShart = tashrifFoiz !== null && tashrifFoiz >= A.tashrif_foiz - 1e-9;
    const akb = n(CH.get(id)?.akb);
    const pf = pogonaFoiz(A.plan_pogona, bajarilish);
    const xarajat = { ish_kunlari: ish, yakshanbalar: yaksh, hisoblangan_kunlar: hisobKun, kunlik: A.kunlik_xarajat, summa: so(hisobKun * A.kunlik_xarajat) };
    const doimiy = { foiz: A.doimiy_foiz, summa: so(savdo * A.doimiy_foiz / 100) };
    const planB = { foiz: pf, summa: so(savdo * pf / 100) };
    const akbB = { soni: akb, tashrif_reja: reja, tashrif_bajarilgan: baj, tashrif_foiz: tashrifFoiz === null ? null : Math.round(tashrifFoiz * 10) / 10,
      shart_foiz: A.tashrif_foiz, shart_bajarildi: akbShart, sabab: reja === 0 ? 'marshrut_reja_yoq' : (akbShart ? null : 'tashrif_kam'),
      birlik: A.akb_summa, summa: akbShart ? so(akb * A.akb_summa) : 0 };
    const qarz = qarzHolati(A.qarz_bonus, qarzMap.get(id));
    const qo = qoshimcha(id);
    agentNatija.push({
      agent_id: id, fullname: a.fullname, rol: 'agent', faol: !!a.faol,
      super_agent_id: a.super_agent_id ? Number(a.super_agent_id) : null, super_agent_nomi: a.super_agent_id ? (nomi.get(Number(a.super_agent_id)) || null) : null,
      savdo: { summa: savdo, plan, plan_foiz: bajarilish === null ? null : Math.round(bajarilish * 10) / 10,
        cheklar: n(CH.get(id)?.cheklar), kg: Math.round(n(KG.get(id)?.kg) * 1000) / 1000, dona: Math.round(n(KG.get(id)?.dona) * 1000) / 1000 },
      xarajat, doimiy, plan_bonus: planB, akb: akbB, qarz, qoshimcha: qo,
      jami: so(xarajat.summa + doimiy.summa + planB.summa + akbB.summa + qarz.summa + qo.summa),
    });
  }

  const agentById = new Map(agentNatija.map(x => [x.agent_id, x]));
  for (const s of agentlar.filter(a => a.super_agent)) {
    const id = Number(s.id);
    const jamoa = agentlar.filter(a => !a.super_agent && Number(a.super_agent_id) === id);
    const ozi = r2(SV.get(id)?.s), jamoaSavdo = r2(jamoa.reduce((x, a) => x + n(SV.get(Number(a.id))?.s), 0));
    const ST = r2(ozi + jamoaSavdo), PT = r2(n(s.plan_summa) + jamoa.reduce((x, a) => x + n(a.plan_summa), 0));
    const bajarilish = PT > 0 ? (ST / PT) * 100 : null;
    const pf = pogonaFoiz(SU.plan_pogona, bajarilish);
    const yangi = n(YM.get(id)?.soni) + jamoa.reduce((x, a) => x + n(YM.get(Number(a.id))?.soni), 0);
    const qarzT = jamoa.map(a => { const q = agentById.get(Number(a.id)).qarz; return { agent_id: Number(a.id), fullname: a.fullname, qarz: q.qarz, limit: q.limit, shart_bajarildi: q.shart_bajarildi, sabab: q.sabab }; });
    const okSoni = qarzT.filter(x => x.shart_bajarildi).length;
    const qo = qoshimcha(id);
    const fiksa = so(SU.fiksa);
    const sotuvB = { foiz: pf, summa: so(ST * pf / 100) };
    const yangiB = { soni: yangi, birlik: SU.yangi_dokon, summa: so(yangi * SU.yangi_dokon) };
    const qarzB = { agentlar_soni: jamoa.length, limitdan_oshmagan: okSoni, birlik: SU.qarz_bonus, summa: so(okSoni * SU.qarz_bonus), agentlar: qarzT };
    superNatija.push({
      agent_id: id, fullname: s.fullname, rol: 'super', faol: !!s.faol,
      jamoa: jamoa.map(a => ({ agent_id: Number(a.id), fullname: a.fullname })),
      savdo: { summa: ST, ozi, jamoa: jamoaSavdo, plan: PT, plan_foiz: bajarilish === null ? null : Math.round(bajarilish * 10) / 10 },
      fiksa, sotuv_bonus: sotuvB, yangi_dokon: yangiB, qarz: qarzB, qoshimcha: qo,
      jami: so(fiksa + sotuvB.summa + yangiB.summa + qarzB.summa + qo.summa),
    });
  }
  return { oy: O.oy, holat: 'ochiq', joriy: joriyOy, sozlama: S, agentlar: agentNatija, superlar: superNatija };
}

/* ─────────────────────────── OYNI YOPISH / OCHISH ─────────────────────────── */
async function oyniYop(oyParam, user) {
  const O = oyOl(oyParam);
  const bugun = kunKey(new Date());
  if (bugun <= oxirgiKun(O)) throw new HttpException(400, 'Oy hali tugamagan — yopib bo\'lmaydi');
  return sequelize.transaction(async (t) => {
    const bor = await Q(`SELECT COUNT(*) c FROM oylik_hisob WHERE oy = :oy FOR UPDATE`, { oy: O.oy }, t);
    if (n(bor[0].c) > 0) throw new HttpException(409, 'Bu oy allaqachon yopilgan');
    const h = await hisoblaOchiq(O, t);
    const qatorlar = [...h.agentlar, ...h.superlar];
    if (!qatorlar.length) throw new HttpException(400, "Bu oyda agentlar yo'q");
    const now = new Date();
    const qiymat = qatorlar.map((x, i) => [O.oy, x.agent_id, x.rol, x.jami, JSON.stringify(i === 0 ? { ...x, _sozlama: h.sozlama } : x), user ? user.id : null, user ? (user.fullname || user.username || null) : null, now, now]);
    await sequelize.query(`INSERT INTO oylik_hisob (oy, agent_id, rol, jami, tafsilot, yopgan_id, yopgan_nomi, createdAt, updatedAt) VALUES ${qiymat.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      { replacements: qiymat.flat(), transaction: t });
    return { oy: O.oy, holat: 'yopilgan', soni: qatorlar.length, jami: so(qatorlar.reduce((x, y) => x + y.jami, 0)) };
  });
}

async function oyniOch(oyParam) {
  const O = oyOl(oyParam);
  const [, meta] = await sequelize.query(`DELETE FROM oylik_hisob WHERE oy = :oy`, { replacements: { oy: O.oy } });
  const ochirildi = meta && typeof meta.affectedRows === 'number' ? meta.affectedRows : 0;
  if (!ochirildi) throw new HttpException(404, 'Bu oy yopilmagan');
  return { oy: O.oy, holat: 'ochiq' };
}

/* ─────────────────────────── QO'SHIMCHA (qo'lda) ─────────────────────────── */
async function yopiqmi(oy) { return n((await Q(`SELECT COUNT(*) c FROM oylik_hisob WHERE oy = :oy`, { oy }))[0].c) > 0; }

async function qoshimchaQosh(body, user) {
  const b = body || {};
  const O = oyOl(b.oy);
  if (O.kelajak) throw new HttpException(400, "Kelajakdagi oyga qo'shib bo'lmaydi");
  const agentId = Number(b.agent_id), summa = Number(b.summa), izoh = String(b.izoh || '').trim();
  if (!Number.isInteger(agentId) || agentId <= 0) throw new HttpException(400, 'agent_id kerak');
  if (!Number.isFinite(summa) || summa <= 0) throw new HttpException(400, "summa 0 dan katta bo'lsin");
  if (!izoh || izoh.length > 500) throw new HttpException(400, 'izoh majburiy (500 belgigacha)');
  const ag = (await Q(`SELECT id, diller FROM agent WHERE id = :id`, { id: agentId }))[0];
  if (!ag) throw new HttpException(404, 'Agent topilmadi');
  if (ag.diller) throw new HttpException(400, 'Dillerga oylik hisoblanmaydi');
  if (await yopiqmi(O.oy)) throw new HttpException(409, "Oy yopilgan — avval oyni oching");
  const now = new Date();
  const [id] = await sequelize.query(`INSERT INTO oylik_qoshimcha (oy, agent_id, summa, izoh, kiritgan_id, kiritgan_nomi, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    { replacements: [O.oy, agentId, r2(summa), izoh, user ? user.id : null, user ? (user.fullname || user.username || null) : null, now, now] });
  return { id, oy: O.oy, agent_id: agentId, summa: r2(summa), izoh };
}

async function qoshimchaRoyxat(oyParam, agentId) {
  const O = oyOl(oyParam);
  return Q(`SELECT q.id, q.oy, q.agent_id, a.fullname agent_nomi, q.summa, q.izoh, q.kiritgan_nomi, q.createdAt FROM oylik_qoshimcha q
    LEFT JOIN agent a ON a.id = q.agent_id WHERE q.oy = :oy ${agentId ? 'AND q.agent_id = :ag' : ''} ORDER BY q.id`, { oy: O.oy, ag: Number(agentId) || 0 })
    .then(rows => rows.map(r => ({ ...r, summa: r2(r.summa) })));
}

async function qoshimchaOchir(id) {
  const r = (await Q(`SELECT id, oy FROM oylik_qoshimcha WHERE id = :id`, { id: Number(id) || 0 }))[0];
  if (!r) throw new HttpException(404, 'Topilmadi');
  if (await yopiqmi(r.oy)) throw new HttpException(409, "Oy yopilgan — avval oyni oching");
  await sequelize.query(`DELETE FROM oylik_qoshimcha WHERE id = ?`, { replacements: [r.id] });
  return { id: r.id, ochirildi: true };
}

/* ─────────────────────────── EXCEL ─────────────────────────── */
async function excel(oyParam) {
  const ExcelJS = require('exceljs');
  const h = await hisobla(oyParam);
  const wb = new ExcelJS.Workbook();
  const pul = '#,##0';
  const varaq = (nom, ustunlar, qatorlar) => {
    const ws = wb.addWorksheet(nom);
    ws.columns = ustunlar.map(([header, key, width, fmt]) => ({ header, key, width: width || 14, style: fmt ? { numFmt: fmt } : {} }));
    ws.getRow(1).font = { bold: true };
    qatorlar.forEach(q => ws.addRow(q));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };
  varaq('Agentlar', [
    ['Agent', 'nom', 24], ['Supervayzer', 'sup', 20], ['Ishlagan kun', 'kun', 10], ['Yakshanba', 'yak', 10], ['Xarajat', 'xar', 14, pul],
    ['Sotuv kg', 'kg', 10], ['Sotuv summasi', 'savdo', 16, pul], ['Plan', 'plan', 16, pul], ['Plan %', 'pf', 8],
    ['Doimiy %', 'df', 8], ['Doimiy', 'd', 14, pul], ['Plan bonus %', 'pbf', 10], ['Plan bonus', 'pb', 14, pul],
    ['AKB', 'akb', 8], ['Tashrif %', 'tf', 9], ['AKB bonus', 'akbs', 14, pul],
    ['Qarz', 'qarz', 14, pul], ['Limit', 'lim', 14, pul], ['Qarz bonus', 'qb', 14, pul], ["Qo'shimcha", 'qo', 14, pul], ['Jami', 'jami', 16, pul],
  ], h.agentlar.map(a => ({
    nom: a.fullname, sup: a.super_agent_nomi || '', kun: a.xarajat.ish_kunlari, yak: a.xarajat.yakshanbalar, xar: a.xarajat.summa,
    kg: a.savdo.kg, savdo: a.savdo.summa, plan: a.savdo.plan, pf: a.savdo.plan_foiz, df: a.doimiy.foiz, d: a.doimiy.summa,
    pbf: a.plan_bonus.foiz, pb: a.plan_bonus.summa, akb: a.akb.soni, tf: a.akb.tashrif_foiz, akbs: a.akb.summa,
    qarz: a.qarz.qarz, lim: a.qarz.limit, qb: a.qarz.summa, qo: a.qoshimcha.summa, jami: a.jami,
  })));
  varaq('Supervayzerlar', [
    ['Supervayzer', 'nom', 24], ['Agent soni', 'soni', 10], ['Oylik savdo', 'savdo', 16, pul], ['Plan', 'plan', 16, pul], ['Plan %', 'pf', 8],
    ['Fiksa', 'fiksa', 14, pul], ["Yangi do'kon", 'yd', 10], ['AKB bonus', 'ydb', 14, pul], ['Sotuv bonus %', 'sbf', 10], ['Sotuv bonus', 'sb', 14, pul],
    ['Limitdan oshmagan agent', 'qok', 12], ['Qarz bonus', 'qb', 14, pul], ["Qo'shimcha", 'qo', 14, pul], ['Jami oylik', 'jami', 16, pul],
  ], h.superlar.map(s => ({
    nom: s.fullname, soni: s.jamoa.length, savdo: s.savdo.summa, plan: s.savdo.plan, pf: s.savdo.plan_foiz, fiksa: s.fiksa,
    yd: s.yangi_dokon.soni, ydb: s.yangi_dokon.summa, sbf: s.sotuv_bonus.foiz, sb: s.sotuv_bonus.summa,
    qok: s.qarz.limitdan_oshmagan, qb: s.qarz.summa, qo: s.qoshimcha.summa, jami: s.jami,
  })));
  return { oy: h.oy, buffer: await wb.xlsx.writeBuffer() };
}

module.exports = {
  STANDART, sozlamaOl, sozlamaYoz, pogonaFoiz, hisobla, oyniYop, oyniOch,
  qoshimchaQosh, qoshimchaRoyxat, qoshimchaOchir, excel, qarzSuratiniYoz, suratIshchisi,
};
