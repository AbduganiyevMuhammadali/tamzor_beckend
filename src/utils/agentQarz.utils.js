/**
 * AGENTLAR HISOB-KITOBI — "Do'kon qarzdorligi (filiallar va agentlar bo'yicha)", 2026-12-23.
 * Egasi yuritgan Excel jadvalining dasturdagi nusxasi: har agent (diller emas) hozir kompaniyaga
 * nimani hisob beradi — viloyat (filial) bo'yicha guruhlab.
 *
 *   dokon_qarz — agent mijozlarining qarzi: Σ(−balans) mijoz.agent_id = agent, balans < 0
 *                (Hisobot → Mijozlar qarzi bilan bir xil; boshlang'ich qoldiq ham shu balansda).
 *   astatka    — agent omboridagi (agentOmbori) qoldiq × agent narxi. Narx agentNarxXaritasi bilan,
 *                mijozsiz: agent narxi → viloyat narxi; narxi yo'q tovar 0 bilan baholanadi va
 *                `narxsiz` ro'yxatida qaytadi (sahifa uni ogohlantirish qilib ko'rsatadi).
 *   qolda      — agent qo'lidagi naqd: agentPul.majburiyatlar().qolda
 *                (naqd kirim − naqd chiqim − tasdiqlangan topshiruv).
 *   umumiy     — dokon_qarz + astatka + qolda: agent javob beradigan jami summa.
 * Tasdiq kutayotgan topshiruv / plastik / xarajat `kutilmoqda` da alohida (ular hali yuqoridagilarda turibdi).
 * Brak omboridagi tovar summaga kirmaydi — faqat miqdori `brak` da.
 */
const sequelize = require('../db/db-sequelize');
const { majburiyatlar } = require('./agentPul.utils');
const { agentNarxXaritasi } = require('./narx.utils');
const { agentOmbori, agentBrakOmbori } = require('./ombor.utils');

const Q = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const n = v => Number(v) || 0;
const pul = v => Math.round(n(v));
const miq = v => Math.round(n(v) * 1000) / 1000;
const EPS = 0.0005;

async function agentHisoblari({ territoriya_id = null } = {}) {
  const agentlar = await Q(`
    SELECT a.id, a.fullname, a.telefon, a.territoriya_id, a.super_agent, a.super_agent_id, a.faol, a.diller, t.nomi AS viloyat
    FROM agent a LEFT JOIN territoriya t ON t.id = a.territoriya_id
    WHERE a.deletedAt IS NULL AND a.diller = 0 ${territoriya_id ? 'AND a.territoriya_id = :territoriya_id' : ''}
    ORDER BY a.fullname`, { territoriya_id });
  const tovarlar = await Q(`SELECT id, nomi, olchov_birligi FROM tovar WHERE deletedAt IS NULL AND turi = 'tovar' AND faol = 1 ORDER BY id`);
  if (!agentlar.length) return { tovarlar: tovarlar.map(t => ({ id: t.id, nomi: t.nomi, birlik: t.olchov_birligi || '' })), viloyatlar: [], jami: bosh() };

  const ids = agentlar.map(a => a.id);
  const omborMap = new Map();     // ombor nomi → { agentId, brak }
  for (const a of agentlar) {
    omborMap.set(agentOmbori(a.fullname), { id: a.id, brak: false });
    omborMap.set(agentBrakOmbori(a.fullname), { id: a.id, brak: true });
  }
  const [qarzlar, qoldiqlar, pullar] = await Promise.all([
    Q(`SELECT agent_id, SUM(-balans) q, COUNT(*) soni FROM mijoz
       WHERE deletedAt IS NULL AND balans < 0 AND agent_id IN (:ids) GROUP BY agent_id`, { ids }),
    Q(`SELECT r.ombor, r.tovar_id, MAX(r.tovar_nomi) tovar_nomi, MAX(t.olchov_birligi) birlik, SUM(r.donada) q
       FROM tovar_register r LEFT JOIN tovar t ON t.id = r.tovar_id
       WHERE r.ombor IN (:omborlar) GROUP BY r.ombor, r.tovar_id`, { omborlar: [...omborMap.keys()] }),
    majburiyatlar(ids),
  ]);
  const qarzMap = new Map(qarzlar.map(r => [Number(r.agent_id), { q: n(r.q), soni: n(r.soni) }]));
  const stok = new Map(ids.map(id => [id, { sotuv: [], brak: [] }]));
  for (const r of qoldiqlar) {
    const o = omborMap.get(r.ombor);
    if (!o || Math.abs(n(r.q)) < EPS) continue;
    stok.get(o.id)[o.brak ? 'brak' : 'sotuv'].push({ tovar_id: Number(r.tovar_id), nomi: r.tovar_nomi, birlik: r.birlik || '', qoldiq: miq(r.q) });
  }

  const tovarIds = tovarlar.map(t => t.id);
  const qatorlar = [];
  for (const a of agentlar) {            // ketma-ket: har agentga bir nechta kichik so'rov, pool to'lmasin
    const s = stok.get(a.id);
    const kerak = [...new Set([...tovarIds, ...s.sotuv.map(x => x.tovar_id)])];
    const { narxlar } = await agentNarxXaritasi({ agent: a, tovarIds: kerak, skidkasiz: true });
    const narx = Object.fromEntries(narxlar.map(x => [x.tovar_id, n(x.narx)]));
    const astatkaQ = s.sotuv.map(x => ({ ...x, narx: narx[x.tovar_id] || 0, summa: pul(x.qoldiq * (narx[x.tovar_id] || 0)) }));
    const p = pullar.get(a.id) || {};
    const q = qarzMap.get(a.id) || { q: 0, soni: 0 };
    const dokon_qarz = pul(q.q), astatka = astatkaQ.reduce((t, x) => t + x.summa, 0), qolda = pul(p.qolda);
    const kutilmoqda = { topshiruv: pul(p.kutilmoqda_topshiruv), plastik: pul(p.kutilmoqda_plastik), xarajat: pul(p.kutilmoqda_xarajat) };
    const bor = dokon_qarz || astatka || qolda || s.sotuv.length || s.brak.length || kutilmoqda.topshiruv || kutilmoqda.plastik || kutilmoqda.xarajat;
    if (!a.faol && !bor) continue;       // ishdan ketgan, hisobi yopiq agent ko'rsatilmaydi
    qatorlar.push({
      id: a.id, ism: a.fullname, telefon: a.telefon || '', faol: !!a.faol, super_agent: !!a.super_agent,
      viloyat_id: a.territoriya_id || null, viloyat: a.viloyat || null,
      narxlar: Object.fromEntries(tovarIds.map(id => [id, narx[id] || 0])),
      dokon_qarz, qarzdor_soni: q.soni, astatka, astatka_qatorlar: astatkaQ,
      narxsiz: astatkaQ.filter(x => !x.narx).map(({ tovar_id, nomi, birlik, qoldiq }) => ({ tovar_id, nomi, birlik, qoldiq })),
      brak: s.brak, qolda, kutilmoqda,
      umumiy: dokon_qarz + astatka + qolda,
    });
  }

  // Viloyat (filial) guruhlari: super agent birinchi, keyin ism bo'yicha; viloyatsizlar oxirida
  const guruh = new Map();
  for (const r of qatorlar) {
    const k = r.viloyat_id || 0;
    if (!guruh.has(k)) guruh.set(k, { id: r.viloyat_id, nomi: r.viloyat || 'Viloyatsiz', agentlar: [], jami: bosh() });
    const g = guruh.get(k); g.agentlar.push(r); qosh(g.jami, r);
  }
  const viloyatlar = [...guruh.values()].sort((a, b) => Number(!a.id) - Number(!b.id) || a.nomi.localeCompare(b.nomi));
  viloyatlar.forEach(g => g.agentlar.sort((a, b) => Number(b.super_agent) - Number(a.super_agent) || a.ism.localeCompare(b.ism)));
  const jami = bosh(); qatorlar.forEach(r => qosh(jami, r));
  return { tovarlar: tovarlar.map(t => ({ id: t.id, nomi: t.nomi, birlik: t.olchov_birligi || '' })), viloyatlar, jami };
}

function bosh() { return { dokon_qarz: 0, astatka: 0, umumiy: 0, qolda: 0, agentlar: 0 }; }
function qosh(j, r) { j.dokon_qarz += r.dokon_qarz; j.astatka += r.astatka; j.umumiy += r.umumiy; j.qolda += r.qolda; j.agentlar++; }

module.exports = { agentHisoblari };
