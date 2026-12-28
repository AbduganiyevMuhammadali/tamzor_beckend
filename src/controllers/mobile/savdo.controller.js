const sequelize = require('../../db/db-sequelize');
const { ArizaModel, ArizaQatorModel } = require('../../models/ariza.model');
const { MijozModel } = require('../../models/mijoz.model');
const KassaModel = require('../../models/kassa.model');
const HttpException = require('../../utils/HttpException.utils');
const { generateRaqam } = require('../../utils/arizaRaqam.utils');
const { kreditTekshir } = require('../../utils/kreditLimit.utils');
const { ok, requireRole, mobilVaqt, mobilKalit, takrorXato, summaOl, mijozRuxsat, sotuvMijozRuxsat } = require('./shared');
const { qulflabOl, tovarlarniQulfla } = require('../../utils/qulf.utils');
const TovarRegisterModel = require('../../models/tovar_register.model');
const { agentOmbori, ASOSIY_OMBOR } = require('../../utils/ombor.utils');
const { zaxiraTekshir } = require('../../utils/zaxira.utils');
const { arizaYetkazildiEffektlari } = require('../../utils/arizaYetkazildi.utils');
const { turkumToldir } = require('../../utils/turkum.utils');
const { reytingYoz } = require('../../utils/reyting.utils');
const { TashrifModel } = require('../../models/marshrut.model');
const { masofaMetr, koordinata, SOTUV_RADIUS_M, sotuvJoyTekshir } = require('../../utils/geo.utils');
const { kunKey } = require('../../utils/tahlil.utils');
/** 2026-12-28: agent qarzga sotuvida to'lov sanasi — ko'pi bilan shuncha kun */
const QARZ_MAX_KUN = 5;   // lokal (server/biznes) kun — UTC emas
const { PlastikTolovModel } = require('../../models/kassalar.model');
const { kassaTekshir, auditYoz, chekRasmOl, tolovQarzTekshir } = require('../../utils/agentPul.utils');
const AgentModel = require('../../models/agent.model');
const Diller = require('../../utils/diller.utils');

/* 2026-11-29: diller faqat O'Z mijozi bilan ishlaydi (mijoz.agent_id = diller); boshqa agent diller mijozi bilan ishlamaydi */
async function dillerMijozTekshir(req, mijoz) {
  const a = req.currentAgent;
  if (a && a.diller) {
    if (Number(mijoz.agent_id) !== Number(a.id)) throw new HttpException(403, 'Bu mijoz sizga biriktirilmagan');
    return;
  }
  if (mijoz.agent_id && Number(mijoz.agent_id) !== Number(a && a.id)
      && await AgentModel.count({ where: { id: mijoz.agent_id, diller: true } })) {
    throw new HttpException(403, 'Bu mijoz diller mijozi — u bilan ishlab bo\'lmaydi');
  }
}

/* Avtolavka: agent omboridagi qoldiq, tovar bo'yicha */
async function agentOmborQoldiq(ombor, transaction) {
  const [rows] = await sequelize.query(
    'SELECT tovar_id, SUM(donada) q FROM tovar_register WHERE ombor = ? GROUP BY tovar_id',
    { replacements: [ombor], transaction });
  const map = {};
  rows.forEach(r => { map[r.tovar_id] = parseFloat(r.q) || 0; });
  return map;
}

/* Mobil ilova sanani "24.07.2026" (DD.MM.YYYY) ko'rinishida yuboradi,
   Sequelize DATEONLY esa ISO kutadi. Aks holda moment js Date() ga
   qaytib, "not in a recognized RFC2822 or ISO format" ogohlantirishi
   chiqadi va sana noto'g'ri saqlanadi. */
function sanaNormalla(v) {
  if (!v) return null;
  if (v instanceof Date) return isNaN(+v) ? null : kunKey(v);   // lokal kun (UTC 00:00–05:00 siljimasin)
  const s = String(v).trim();
  if (!s) return null;
  // 24.07.2026 yoki 24/07/2026
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m) {
    const [, d, oy, yil] = m;
    return `${yil}-${oy.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  // Allaqachon ISO (2026-07-24 yoki to'liq timestamp)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Mobil kontrakt formati 2026.10.19 (yoki 2026/10/19) — `new Date` ga bermaymiz:
  // u mahalliy yarim tunga aylantirib, UTC'da bir kun orqaga surardi (deliveryDate ertaga → bugun)
  const y = s.match(/^(\d{4})[./](\d{1,2})[./](\d{1,2})$/);
  if (y) return `${y[1]}-${y[2].padStart(2, '0')}-${y[3].padStart(2, '0')}`;
  const dt = new Date(s);
  if (isNaN(+dt)) return null;
  // Vaqtli qiymat (timestamp) — mahalliy kun bo'yicha
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

const son = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
const r2 = (v) => Math.round(v * 100) / 100;

// Mobil mahsulot obyektini ariza qatoriga moslash.
// Miqdor (kolbo = umumiy dona) > 0 va narx >= 0 bo'lishi shart. Qator summasi SERVERDA
// narx × miqdor bo'yicha hisoblanadi; ilova yuborgan summa faqat 1 so'mgacha yaxlitlash
// farqi bo'lsa qabul qilinadi (APK ko'rsatgan raqam bilan mos qolishi uchun).
const MAX_QATOR = 500;   // bitta hujjatdagi tovar qatorlari chegarasi
function qatorlarniTekshir(list) {
  if (list.length > MAX_QATOR) throw new HttpException(400, `Bitta hujjatda ${MAX_QATOR} tadan ortiq tovar qatori bo'lishi mumkin emas`);
  return list;
}
const mapQator = (p) => {
  if (!p || typeof p !== 'object') throw new HttpException(400, "Tovar qatori noto'g'ri");
  const nomi = p.productName || p.tovar || '';
  const kim = nomi || (p.tovarId ? `#${p.tovarId}` : 'tovar');
  // tovarId — musbat butun son bo'lishi shart (aks holda qoldiq tekshiruvi va ombor
  // harakati shu qatorni jim o'tkazib yuborardi)
  const tovarId = son(p.tovarId);
  if (!Number.isInteger(tovarId) || tovarId <= 0) throw new HttpException(400, `"${kim}" — tovarId noto'g'ri`);
  const miqdor = son(p.kolbo ?? p.sht);
  if (!Number.isFinite(miqdor) || miqdor <= 0) throw new HttpException(400, `"${kim}" miqdori noto'g'ri (0 dan katta bo'lishi kerak)`);
  const narx = son(p.yangiNarx ?? p.eskiNarx ?? 0);
  if (!Number.isFinite(narx) || narx < 0) throw new HttpException(400, `"${kim}" narxi noto'g'ri`);
  const blok = son(p.pachka ?? 0);
  const hisob = r2(narx * miqdor);
  const ilova = son(p.yangisumma ?? p.eskisumma);
  const summa = Number.isFinite(ilova) && Math.abs(ilova - hisob) <= 1 ? r2(ilova) : hisob;
  return {
    tovar_id: tovarId,
    tovar_nomi: nomi,
    shtrix_kod: p.shtrix_kod || null,
    narx,
    blok: Number.isFinite(blok) && blok > 0 ? blok : 0,
    dona: miqdor,
    jami_dona: miqdor,
    summa,
  };
};

/* Qatorlar jami − chegirma. Chegirma manfiy yoki qatorlar jamidan katta bo'lmaydi;
   agentda max_chegirma (%) belgilangan bo'lsa, undan oshmaydi. */
function jamiHisobla(qatorlar, chegirmaRaw, agent) {
  const qatorJami = r2(qatorlar.reduce((s, q) => s + (Number(q.summa) || 0), 0));
  const chegirma = chegirmaRaw === undefined || chegirmaRaw === null || chegirmaRaw === '' ? 0 : son(chegirmaRaw);
  if (!Number.isFinite(chegirma) || chegirma < 0) throw new HttpException(400, "Chegirma summasi noto'g'ri");
  if (chegirma > qatorJami + 0.005) throw new HttpException(400, 'Chegirma hujjat summasidan katta bo\'lishi mumkin emas');
  const maxFoiz = agent ? parseFloat(agent.max_chegirma) || 0 : 0;
  if (maxFoiz > 0 && qatorJami > 0 && (chegirma / qatorJami) * 100 > maxFoiz + 0.01) {
    throw new HttpException(400, `Chegirma ${maxFoiz}% dan oshmasligi kerak`);
  }
  return { qatorJami, chegirma: r2(chegirma), jami: r2(Math.max(0, qatorJami - chegirma)) };
}

// Ariza (savdo yoki qaytarish) yaratish — umumiy yordamchi.
// Web'dan Won Sell sotuvi ham shu yerdan o'tadi (manba='web', webUser — kim kiritgani),
// shuning uchun mobil va web sotuv mantiqi (qoldiq, kredit, kassa, qarz, bonus) har doim bir xil.
// agent = null → SKLAD sotuvi (Won Sell → Sotuv qilish, xodimsiz): admin asosiy skladdan sotadi —
// tovar asosiy skladdan chiqadi (boshqa zakazlarga band qilingani tekshiriladi), hujjat darhol
// "yetkazildi", naqd to'g'ridan-to'g'ri kassaga (manba_tur='sklad', user_id = web foydalanuvchi —
// inkassatsiya uni agent puli deb sanamaydi), qarz mijoz balansiga. Agent bonusi yo'q.
// tx — tashqi tranzaksiya (savdoAlmashtirish), telegramsiz — xarid xabari chaqiruvchida (2026-11-28)
async function createAriza({ body, agent, turi, manba = 'mobil', webUser = null, webUserId = null, keyin = null, tx = null, telegramsiz = false, qarzBlokSiz = false }) {
  const sklad = !agent;
  // 2026-11-29: diller sotuvi bu yo'ldan o'tmaydi (Diller.mobilSotuv); diller mijoziga kompaniya sotuvi yo'q
  if (agent && agent.diller) throw new HttpException(400, `${agent.fullname} — diller: uning sotuvi faqat mobil ilovadan (kompaniya nomidan sotuv qilinmaydi)`);
  if (sklad && turi !== 'sotish') throw new HttpException(400, 'Skladdan faqat sotuv qilinadi');
  const products = Array.isArray(body.products) ? body.products : [];
  if (!body.klientId || !products.length) {
    throw new HttpException(400, 'klientId va products majburiy');
  }

  const mijozOldin = await MijozModel.findByPk(body.klientId);
  if (!mijozOldin) throw new HttpException(404, 'Mijoz topilmadi');
  if (mijozOldin.agent_id && await AgentModel.count({ where: { id: mijozOldin.agent_id, diller: true } })) {
    throw new HttpException(400, `"${mijozOldin.nomi}" — diller mijozi: unga kompaniya nomidan sotuv qilinmaydi`);
  }

  /* MOBIL OFLAYN: haqiqiy vaqt (internet yo'q paytda qilingan sotuv keyin keladi),
     takrorlanmas kalit va "oflayn" belgisi. */
  const vaqt = mobilVaqt(body.vaqt);
  const mobilId = mobilKalit(body.mobilId);
  const oflayn = body.oflayn === true || body.oflayn === 'true';
  const avtolavka = turi === 'sotish' && !!(agent && agent.avtolavka);
  const darhol = avtolavka || sklad;   // tovar shu zahoti topshiriladi — tasdiq/yig'ish/dostavchik yo'q

  // Qatorlar va jami SERVERDA hisoblanadi (ilova yuborgan itogSummaSumYangi ishlatilmaydi):
  // qator summasi = narx × miqdor, jami = qatorlar − chegirma (web "Yangi ariza" bilan bir xil).
  const tayyorQatorlar = qatorlarniTekshir(products).map(mapQator);
  const { chegirma, jami: itog } = jamiHisobla(tayyorQatorlar, body.skidkaSum, agent);

  // Avtolavkada joyida olingan naqd (qisman to'lov). Berilmasa — currency bo'yicha.
  const tolangan = darhol && body.tolanganSumma !== undefined && body.tolanganSumma !== null && body.tolanganSumma !== ''
    ? Math.max(0, Math.min(itog, parseFloat(body.tolanganSumma) || 0)) : null;
  const naqdMi = body.currency === 'naqt' || body.currency === 'naqd';

  /* TO'LOV USULI (2026-11-22): 'naqd' (standart) yoki 'plastik' — bitta sotuvda bitta usul.
     Plastik: to'langan qism (tolanganSumma, berilmasa — to'liq summa) plastik_tolov 'kutilmoqda' bo'lib
     yoziladi; tasdiqlanguncha sotuv to'liq qarz (tolangan_summa 0, balans −jami). kassaId majburiy. */
  const usulRaw = body.tolovUsuli === undefined || body.tolovUsuli === null || body.tolovUsuli === '' ? 'naqd' : String(body.tolovUsuli);
  if (!['naqd', 'plastik'].includes(usulRaw)) throw new HttpException(400, "tolovUsuli faqat 'naqd' yoki 'plastik' bo'lishi mumkin");
  if (usulRaw === 'plastik' && !(darhol && agent)) throw new HttpException(400, "Plastik to'lov faqat agent sotuvida qabul qilinadi");
  const plastikSumma = usulRaw === 'plastik' ? +(tolangan !== null ? tolangan : itog).toFixed(2) : 0;
  const plastikMi = plastikSumma > 0.005;
  /* 2026-11-24: SKLADDAN (xodimsiz) sotuv — naqd qism tanlangan NAQD kassaga yoziladi (kassa_id).
     Berilmasa eski xatti-harakat (taqsimlanmagan); web sotuvCreate naqd > 0 da majburiy qiladi. */
  const skladKassa = sklad && body.skladKassaId !== undefined && body.skladKassaId !== null && body.skladKassaId !== ''
    ? await kassaTekshir(body.skladKassaId, { tur: 'naqd' }) : null;
  const plastikKassa = plastikMi ? await kassaTekshir(body.kassaId, { tur: 'plastik', agent, xabar: body.kassaId ? null : "Plastik to'lov uchun kassaId majburiy" }) : null;
  // 2026-11-23: plastik to'lov cheki (chekYuklash/ qaytargan yo'l) majburiy, chekIzoh ixtiyoriy
  const plastikChek = plastikMi ? chekRasmOl(body.chekRasm, { majburiy: true, xabar: "Plastik to'lov uchun chek rasmi majburiy (chekRasm)" }) : null;
  const plastikIzoh = plastikMi && body.chekIzoh !== undefined && body.chekIzoh !== null
    ? (String(body.chekIzoh).trim().slice(0, 255) || null) : null;
  // Kredit tekshiruvi uchun plastik qismi to'langan deb olinadi (karta hozir to'lanmoqda);
  // mijoz balansi esa tasdiqgacha to'liq summaga kamayadi.
  const qarzQism = plastikMi ? itog - plastikSumma : (tolangan !== null ? itog - tolangan : (naqdMi ? 0 : itog));

  /* QARZ TO'LOV SANASI: qarzga (yoki qisman) sotuvda agent kalendardan belgilaydi.
     Faqat qarz qismi bo'lsa saqlanadi; sotuv kunidan oldingi sana qabul qilinmaydi. */
  let tolovSana = null;
  if (turi === 'sotish' && qarzQism > 0.005 && body.tolovSana) {
    const s = sanaNormalla(body.tolovSana);
    if (s && s >= kunKey(vaqt)) tolovSana = s;
  }
  /* 2026-12-28: AGENT qarzga sotuvida to'lov sanasi sotuv kunidan ko'pi bilan QARZ_MAX_KUN (5) kun.
     Onlayn — undan keyingi sana rad etiladi (400); oflayn (tovar allaqachon berilgan) — 5 kunga qisqartiriladi.
     Sana berilmasa — sotuv kuni + min(mijoz muddati, 5). Diller sotuvi bunga kirmaydi. */
  if (turi === 'sotish' && qarzQism > 0.005 && agent && !agent.diller) {
    const chegara = new Date(vaqt); chegara.setDate(chegara.getDate() + QARZ_MAX_KUN);
    const chegaraKun = kunKey(chegara);
    if (tolovSana && tolovSana > chegaraKun) {
      if (!oflayn) throw new HttpException(400, `Qarzni to'lash sanasi ko'pi bilan ${QARZ_MAX_KUN} kun keyin bo'lishi mumkin (${chegaraKun.split('-').reverse().join('.')} gacha)`);
      tolovSana = chegaraKun;
    }
    if (!tolovSana) {
      const muddat = Math.min(parseInt(mijozOldin.tolov_muddati_kun, 10) || QARZ_MAX_KUN, QARZ_MAX_KUN);
      const d = new Date(vaqt); d.setDate(d.getDate() + muddat);
      tolovSana = kunKey(d);
    }
  }

  // Kredit limit / muddati o'tgan qarz tekshiruvi — faqat sotishda va faqat qarzga
  // ketadigan qism uchun (naqd sotuv qarz hosil qilmaydi; web bilan bir xil).
  // Tekshiruv tranzaksiya ichida, mijoz qatori qulflangan holda bajariladi (pastda).
  // Yagona istisno: AVTOLAVKA oflayn sotuvi — tovar mijozga allaqachon jismonan
  // topshirilgan, rad etish haqiqiy qarzni yo'qotib qo'yadi; ilova sotuv paytida
  // keshlangan ma'lumot bilan tekshirgan. Oddiy zakaz (tovar hali omborda) oflayn
  // bo'lsa ham to'liq tekshiriladi. Qoldiq tekshiruvi esa HECH QACHON o'tkazib yuborilmaydi.
  const kreditTekshirilsin = turi === 'sotish' && qarzQism > 0.005 && !(oflayn && avtolavka);

  /* JOYLASHUV: sotuv qayerda qilingani va mijoz nuqtasigacha masofa.
     Bloklanmaydi (GPS adashadi, offline yuborilgan bo'lishi mumkin) — web'da
     "uzoqdan sotuv" sifatida belgilanadi. Sotuv ochiq tashrif (check-in)
     ichida bo'lsa, shu tashrifga bog'lanadi. */
  const nuqta = koordinata(body);
  const masofa = nuqta ? masofaMetr(mijozOldin.lat, mijozOldin.lng, nuqta.lat, nuqta.lng) : null;
  // 2026-12-17: agent (diller emas) mobil sotuvi / zakazi faqat mijozdan SOTUV_RADIUS_M (250 m) ichida
  if (agent && !agent.diller && manba === 'mobil') sotuvJoyTekshir(mijozOldin, body, turi === 'qaytarish' ? 'Vozvrat' : 'Sotuv');
  const bugunSana = kunKey(vaqt);   // tashrif.sana ham lokal kun bilan yoziladi
  let tashrif = null;
  if (agent && body.tashrifId) {
    tashrif = await TashrifModel.findOne({ where: { id: body.tashrifId, agent_id: agent.id } });
  }
  if (agent && !tashrif && turi === 'sotish') {
    tashrif = await TashrifModel.findOne({
      where: { agent_id: agent.id, mijoz_id: body.klientId, sana: bugunSana, checkout_vaqt: null },
      order: [['id', 'DESC']],
    });
  }

  /* AVTOLAVKA: tovar mashinada, mijozga shu zahoti topshiriladi. Tasdiqlash /
     yig'ish / yo'lda bosqichlari yo'q — hujjat darhol "yetkazildi" bo'ladi,
     chiqim agentning o'z omboridan tushadi, qarz/kassa/bonus effektlari
     web changeHolat bilan bir xil (arizaYetkazildi.utils). */
  const ombor = avtolavka ? agentOmbori(agent.fullname) : (sklad ? ASOSIY_OMBOR : undefined);

  const ish = async (t) => {
    // QULF TARTIBI (yangi hujjat): tovar qatorlari tranzaksiyaning ENG BIRINCHI so'rovi —
    // REPEATABLE READ'da qoldiq o'qishlari (zaxiraTekshir / mashina qoldig'i) shu qulfdan
    // keyingi holatni ko'radi; parallel sotuvlar shu tovarlar bo'yicha navbatma-navbat o'tadi.
    if (turi === 'sotish') await tovarlarniQulfla(tayyorQatorlar.map(q => q.tovar_id), t);

    // Mijoz qatori qulflanadi: shu mijozga parallel sotuv/to'lov navbatma-navbat o'tadi,
    // kredit limiti eskirgan balans bilan tekshirilmaydi.
    const mijoz = await qulflabOl(MijozModel, body.klientId, t);
    if (!mijoz) throw new HttpException(404, 'Mijoz topilmadi');
    /* 2026-12-28: AGENT qarzi bor mijozga sota olmaydi (ilovadagi qarzBlok bilan bir xil; eski ilova
       versiyalari ham shu yerda to'xtaydi). Oflayn sotuv (tovar allaqachon berilgan) rad etilmaydi —
       ilova o'sha paytdagi qarz bilan tekshirgan. Diller, web sotuvlari va almashtirishning yangi sotuvi
       (qarzBlokSiz — almashtirish qarzdor mijozga ham ochiq) bunga kirmaydi. */
    // Faqat avtotestlar uchun (backend-testlar/j-run.sh): QARZ_BLOK_TEKSHIR=0 — o'chiq. Prod/demo .env da qo'yilmaydi.
    if (turi === 'sotish' && agent && !agent.diller && manba === 'mobil' && !oflayn && !qarzBlokSiz && process.env.QARZ_BLOK_TEKSHIR !== '0' && (parseFloat(mijoz.balans) || 0) < -0.5) {
      throw new HttpException(400, `"${mijoz.nomi}" da qarz bor (${Math.round(-parseFloat(mijoz.balans)).toLocaleString('ru-RU')} so'm) — avval qarzni yoping, keyin sotish mumkin`);
    }
    if (kreditTekshirilsin) {
      const kredit = await kreditTekshir(mijoz, qarzQism, t);
      if (kredit.bloklangan) {
        const err = new HttpException(402, kredit.xabar);
        err.status = 402;
        throw err;
      }
    }

    const qatorlar = await turkumToldir(tayyorQatorlar, t);   // qatorga tovar turkumi (chek, yig'ma ro'yxat, hisobot)

    // ZAKAZ (oddiy agent): faqat skladda mavjud tovar — boshqa ochiq buyurtmalarga
    // band qilingani ayiriladi. Oflayn zakaz ham tekshiriladi (aks holda bir tovar
    // ikki marta band qilinib, qoldiq minusga ketadi). zaxiraTekshir tovar qatorlarini
    // tranzaksiya ichida o'zi qulflaydi.
    if (turi === 'sotish' && !avtolavka) {
      await zaxiraTekshir(qatorlar, { ombor: ASOSIY_OMBOR, transaction: t });
    }

    if (avtolavka) {
      // Mashina qoldig'i — tovarlar tranzaksiya boshida qulflangan
      // Bir tovar bir necha qatorda kelishi mumkin — tovar bo'yicha YIG'INDI tekshiriladi
      // (zaxiraTekshir bilan bir xil), aks holda har qator alohida sig'ib, jami qoldiqdan oshardi.
      const qoldiq = await agentOmborQoldiq(ombor, t);
      const kerakMap = new Map();
      for (const q of qatorlar) {
        if (!q.tovar_id) continue;
        const id = Number(q.tovar_id);
        const x = kerakMap.get(id) || { nomi: q.tovar_nomi || `#${id}`, dona: 0 };
        x.dona += parseFloat(q.jami_dona) || 0;
        kerakMap.set(id, x);
      }
      for (const [id, x] of kerakMap) {
        const kerak = +x.dona.toFixed(3);
        const bor = qoldiq[id] || 0;
        if (kerak > bor + 0.001) {
          throw new HttpException(400,
            `"${x.nomi}" mashinada yetarli emas. Kerak: ${kerak}, bor: ${bor}`);
        }
      }
    }

    // Hujjat raqami hisoblagichi shu tranzaksiya bilan birga commit/rollback bo'ladi
    const raqam = await generateRaqam(t);

    const ariza = await ArizaModel.create({
      turi,
      raqam,
      manba,
      kanal: sklad ? 'sklad' : (agent.avtolavka ? 'avtolavka' : 'distributsiya'),
      holat: darhol ? 'yetkazildi' : 'yangi',
      ombor: ombor,
      yetkazilgan_sana: darhol ? vaqt : null,
      mijoz_id: body.klientId,
      mijoz_nomi: mijoz ? mijoz.nomi : null,
      agent_id: agent ? agent.id : null,
      agent_nomi: agent ? agent.fullname : null,
      jami_summa: itog,
      chegirma_summa: chegirma,
      tolov_turi: plastikMi ? 'plastik' : (body.currency || null),
      tolov_sana: tolovSana,
      izoh: [body.komment, webUser ? `Web orqali kiritdi: ${webUser}` : null].filter(Boolean).join(' · ').slice(0, 2000) || null,
      jonatish_sana: darhol ? sanaNormalla(vaqt) : sanaNormalla(body.deliveryDate),
      mobil_id: mobilId,
      oflayn,
      // Avtolavka: joyida olingan naqd (to'liq, qisman yoki 0) — kun hisobi va hisobotlar shundan
      // Plastik — tasdiqgacha 0 (agentPul.utils plastikTasdiqla oshiradi)
      tolangan_summa: darhol && !plastikMi ? (tolangan !== null ? tolangan : (naqdMi ? itog : 0)) : 0,
      lat: nuqta ? nuqta.lat : null,
      lng: nuqta ? nuqta.lng : null,
      masofa_m: masofa,
      tashrif_id: tashrif ? tashrif.id : null,
    }, { transaction: t });

    if (tashrif && turi === 'sotish') {
      await tashrif.update({ natija: 'savdo', ariza_id: tashrif.ariza_id || ariza.id }, { transaction: t });
    }
    // Mijoz nuqtasi hali belgilanmagan bo'lsa — agent haqiqatda do'konda turgan
    // holatda (avtolavka yoki tashrif ichida) sotuv nuqtasi mijoz manzili bo'ladi
    if (mijoz && nuqta && (mijoz.lat == null || mijoz.lng == null) && (avtolavka || tashrif)) {
      await MijozModel.update({ lat: nuqta.lat, lng: nuqta.lng }, { where: { id: mijoz.id }, transaction: t });
    }

    await ArizaQatorModel.bulkCreate(
      qatorlar.map(q => ({ ...q, ariza_id: ariza.id })),
      { transaction: t },
    );

    // Mijoz reytingi: zakaz berdi / sotib oldi (+ball, kuniga bir marta; bekor qilinsa qaytadi)
    if (turi === 'sotish' && mijoz) {
      await reytingYoz(mijoz.id, {
        tur: 'buyurtma', sabab: avtolavka ? 'Won Sell sotuvi' : (sklad ? 'Skladdan sotuv' : 'Zakaz berdi'),
        summa: parseFloat(ariza.jami_summa) || 0, manba_tur: 'ariza', manba_id: ariza.id,
        xodim: agent ? { rol: 'agent', id: agent.id, nomi: agent.fullname } : (webUser ? { rol: 'web', id: null, nomi: webUser } : null),
        sana: vaqt,
      }, t);
    }

    if (darhol) {
      const sana = vaqt;
      await TovarRegisterModel.bulkCreate(
        qatorlar.filter(q => q.tovar_id).map(q => ({
          tovar_id: q.tovar_id, tovar_nomi: q.tovar_nomi, turkum: q.turkum || null,
          ombor, tur: 'chiqim', manba_tur: 'sotuv', manba_id: ariza.id,
          donada: -Math.abs(parseFloat(q.jami_dona) || 0),
          bloklarda: -Math.abs(parseFloat(q.blok) || 0),
          qutilarda: 0, hajm: 0, kirim_narx: 0,
          sotuv_narx: parseFloat(q.narx) || 0,
          summa: -Math.abs(parseFloat(q.summa) || 0),
          sana,
        })), { transaction: t });
      // Naqd bo'lsa pul agentning qo'lida — kassa yozuvi 'avtolavka' manbasi va
      // user_id = agent bilan: inkassatsiya hisoboti uni agent yig'gan pul deb sanaydi
      // Sklad: pul kassada (manba 'sklad', user_id = admin) — inkassatsiyaga kirmaydi
      await arizaYetkazildiEffektlari(ariza, {
        transaction: t, userId: sklad ? webUserId : agent.id, kassaManbaTur: sklad ? 'sklad' : 'avtolavka',
        tolangan: plastikMi ? 0 : tolangan, sana: vaqt,
        agentId: sklad ? null : agent.id,   // naqd agent qo'lida — majburiyat (agentPul.utils)
        kassaId: skladKassa ? skladKassa.id : null,
      });
      if (plastikMi) {
        const pt = await PlastikTolovModel.create({
          tur: 'sotuv', agent_id: agent.id, agent_nomi: agent.fullname, territoriya_id: agent.territoriya_id || null,
          mijoz_id: ariza.mijoz_id, mijoz_nomi: ariza.mijoz_nomi, ariza_id: ariza.id, ariza_raqam: ariza.raqam,
          kassa_id: plastikKassa.id, summa: plastikSumma, holat: 'kutilmoqda', sana: vaqt,
          chek_rasm: plastikChek, izoh: plastikIzoh,
        }, { transaction: t });
        await auditYoz({ obyekt: 'plastik_tolov', obyekt_id: pt.id, amal: 'yaratildi',
          yangi: { holat: 'kutilmoqda', summa: plastikSumma, kassa_id: plastikKassa.id },
          user: webUser ? { id: webUserId, nomi: webUser } : { id: null, nomi: `Agent: ${agent.fullname}` } }, t);
      }
    }

    // Chaqiruvchining qo'shimcha qadamlari (masalan saveVozvrat ombor kirimi) — shu tranzaksiyada
    if (keyin) await keyin(ariza, qatorlar, t);

    // 2026-11-28: TELEGRAM — mijozga xarid xabari (yoqilgan bo'lsa: botga ulanmagan/bloklagan → sotuv saqlanmaydi)
    if (turi === 'sotish' && darhol && !telegramsiz) {
      const TG = require('../../utils/telegram.utils');
      await TG.xabar(mijoz.id, 'sotuv', async () => {
        const mb = await MijozModel.findByPk(mijoz.id, { attributes: ['balans'], transaction: t });
        return TG.sotuvMatni({
          ariza, qatorlar: await TG.nomlarniToldir(qatorlar, t), balans: mb ? mb.balans : 0, xodim: agent ? agent.fullname : null,
          naqd: parseFloat(ariza.tolangan_summa) || 0, plastik: plastikMi ? plastikSumma : 0,
        });
      }, { t, mijozNomi: mijoz.nomi, kim: agent ? `Agent: ${agent.fullname}` : (webUser || null) });
    } else if (!telegramsiz && mijoz) {
      // 2026-12-15: xabarsiz hujjatlar (zakaz, eski vozvrat) — "ulash majburiy" bo'lsa ulanmagan mijozga ham saqlanmaydi
      await require('../../utils/telegram.utils').ulanishTekshir(mijoz.id, { t, mijozNomi: mijoz.nomi });
    }

    return ariza;
  };
  return tx ? ish(tx) : sequelize.transaction(ish);
}

/* saveSell mijoz ruxsati — shared.sotuvMijozRuxsat (buyumHarakat ham shu qoidadan foydalanadi) */

// Tahrirlanadigan (ombordan hali chiqmagan) zakaz holatlari — zaxira.utils OCHIQ_HOLAT bilan bir xil
const TAHRIR_HOLAT = ['yangi', 'tasdiqlangan', 'yigilmoqda'];

/* ── Orders & Sales ────────────────────────────────────────────────────── */
class MobileSavdoController {
  // 6.1 saveSell/ → data: { androidId, docId, docNumber }  (offline kontrakt)
  // Faqat agent — dostavchik sotuv yarata olmasligi kerak, aks holda
  // ariza.agent_id ustuniga dostavchining ID'si yozilib, `agent` jadvali
  // bilan mos kelmay qolar edi.
  saveSell = async (req, res, next) => {
    if (!requireRole(req, res, 'agent')) return;
    const javob = (ariza, takror = false) => ({
      androidId: req.body.androidId ?? 0,
      docId: String(ariza.id),
      docNumber: ariza.raqam || String(ariza.id),
      // Mijoz nuqtasigacha masofa (metr) — null: GPS yoki mijoz koordinatasi yo'q
      masofa: ariza.masofa_m,
      uzoqda: ariza.masofa_m != null && ariza.masofa_m > SOTUV_RADIUS_M,
      // Plastik sotuv: to'lov web tasdig'ini kutadi
      tolovHolat: ariza.tolov_turi === 'plastik' && ariza.turi !== 'diller_sotuv' ? 'kutilmoqda' : null,
      takror,
    });
    // Oflayn navbat bir xil sotuvni qayta yuborsa — borini qaytaramiz (ikki marta yozilmaydi)
    const mobilId = mobilKalit(req.body.mobilId);
    const borini = async () => mobilId
      ? ArizaModel.findOne({ where: { mobil_id: mobilId, agent_id: req.currentAgent.id } }) : null;
    const bor = await borini();
    if (bor) return ok(res, javob(bor, true), 'Sotuv allaqachon saqlangan');
    // 2026-11-24: MIJOZ EGALIGI — agent faqat o'z / o'ziga biriktirilgan mijozga sotadi (shared.mijozRuxsat:
    // mijoz.agent_id, marshrut rejasi, shu agentning avvalgi hujjati). Super agent — o'ziga biriktirilgan
    // agentlarning mijoziga ham. Takror (yuqorida) tekshiruvdan oldin qaytadi — oflayn navbat buzilmaydi.
    // savePayment'ga QO'YILMAGAN (AUDIT-VA-REJA §5g).
    const mijozTek = req.body && req.body.klientId ? await MijozModel.findByPk(req.body.klientId, { attributes: ['id', 'agent_id'] }) : null;
    if (mijozTek) await dillerMijozTekshir(req, mijozTek);
    if (mijozTek && !await sotuvMijozRuxsat(req, mijozTek)) throw new HttpException(403, 'Bu mijoz sizga biriktirilmagan');
    // 2026-11-27: yuk dalolatnomasi imzolanmaguncha sotuv yo'q (sozlama yuk_imzo_majburiy; takror yuqorida qaytgan)
    await require('../../utils/yukImzo.utils').sotuvBlokTekshir(req.currentAgent);
    let ariza;
    try {
      ariza = req.currentAgent.diller
        // 2026-11-29: DILLER — erkin narx, o'z omboridan, kassa/agent_register/plastik navbati yo'q
        ? await Diller.mobilSotuv({ body: req.body, diller: req.currentAgent, mapQator: (p) => mapQator(p), jamiHisobla, mobilVaqt, mobilKalit, sanaNormalla, kunKey, chekRasmOl })
        : await createAriza({ body: req.body, agent: req.currentAgent, turi: 'sotish' });
    } catch (e) {
      if (e && e.name === 'SequelizeUniqueConstraintError') {
        const b = await borini();
        if (b) return ok(res, javob(b, true), 'Sotuv allaqachon saqlangan');
      }
      throw e;
    }
    ok(res, javob(ariza), 'Sotuv saqlandi');
  };

  // 6.2 saveVozvrat/ → data: { date (lokal id), docId }  (offline kontrakt)
  saveVozvrat = async (req, res, next) => {
    if (!requireRole(req, res, 'agent')) return;
    if (req.currentAgent.diller) throw new HttpException(403, 'Diller uchun — savdoQaytarish ishlatiladi');
    const agent = req.currentAgent;
    const javob = (ariza, takror = false) => ({ date: req.body.date ?? 0, docId: String(ariza.id), ...(takror ? { takror: true } : {}) });

    // Oflayn navbat bir xil vozvratni qayta yuborsa — borini qaytaramiz (ombor kirimi ikki marta yozilmaydi)
    const mobilId = mobilKalit(req.body.mobilId);
    const borini = async () => mobilId
      ? ArizaModel.findOne({ where: { mobil_id: mobilId, agent_id: agent.id, turi: 'qaytarish' } }) : null;
    const bor = await borini();
    if (bor) return ok(res, javob(bor, true), 'Vozvrat allaqachon saqlangan');

    /* Qaytarilgan tovar AGENT omboriga kiradi, asosiyga emas.
       Skladchi web'da tekshirib qabul qilgach asosiy omborga o'tadi
       (ariza.controller.js → qaytarishQabul). Shu sababli ariza
       "qabul_kutilmoqda" holatida qoladi. Hujjat, qatorlar, ombor kirimi va
       holat — hammasi BITTA tranzaksiyada (yarim yozilgan vozvrat qolmaydi). */
    const ombor = agentOmbori(agent?.fullname);
    let ariza;
    try {
      ariza = await createAriza({
        body: req.body, agent, turi: 'qaytarish',
        keyin: async (a, qatorlar, t) => {
          await TovarRegisterModel.bulkCreate(
            qatorlar.filter(q => q.tovar_id).map(q => ({
              tovar_id:   q.tovar_id,
              tovar_nomi: q.tovar_nomi,
              turkum:     q.turkum || null,
              ombor,
              tur:        'qaytarma_kirim',
              manba_tur:  'qaytarma',
              manba_id:   a.id,
              donada:     Math.abs(parseFloat(q.jami_dona || 0)),
              bloklarda:  Math.abs(parseFloat(q.blok || 0)),
              qutilarda:  0,
              hajm:       0,
              kirim_narx: 0,
              sotuv_narx: parseFloat(q.narx || 0),
              summa:      Math.abs(parseFloat(q.summa || 0)),
              sana:       new Date(),
            })), { transaction: t });
          await a.update({ holat: 'qabul_kutilmoqda', ombor }, { transaction: t });
        },
      });
    } catch (e) {
      if (takrorXato(e)) {
        const b = await borini();
        if (b) return ok(res, javob(b, true), 'Vozvrat allaqachon saqlangan');
      }
      throw e;
    }

    // hujjat: data.date = yuborilgan zakazning lokal androidId (int) qiymati
    ok(res, javob(ariza), 'Vozvrat saqlandi');
  };

  // 6.4 editSell/ → data: { androidId }
  // Faqat zakaz egasi (agent_id) va faqat ombordan hali chiqmagan (ochiq) zakaz.
  // Qatorlar va jami serverda qayta hisoblanadi (mavjud chegirma saqlanadi).
  editSell = async (req, res, next) => {
    if (!requireRole(req, res, 'agent')) return;
    if (req.currentAgent.diller) throw new HttpException(403, 'Diller hujjatlari tahrirlanmaydi');
    const { docId, products } = req.body;
    const list = Array.isArray(products) ? products : [];
    if (!list.length) throw new HttpException(400, 'products majburiy');
    const yangiQatorlar = qatorlarniTekshir(list).map(mapQator);   // miqdor/narx validatsiyasi tranzaksiyadan oldin

    await sequelize.transaction(async (t) => {
      const ariza = await qulflabOl(ArizaModel, docId, t);
      if (!ariza) throw new HttpException(404, req.mf('Not found'));
      if (Number(ariza.agent_id) !== Number(req.currentAgent.id)) throw new HttpException(403, 'Bu hujjat sizga tegishli emas');
      if (ariza.turi !== 'sotish' || !TAHRIR_HOLAT.includes(ariza.holat)) {
        throw new HttpException(400, `"${ariza.holat}" holatidagi hujjatni tahrirlab bo'lmaydi`);
      }
      // QULF TARTIBI (mavjud hujjat, web changeHolat bilan bir xil): ariza → tovar → o'qishlar
      await tovarlarniQulfla(yangiQatorlar.map(q => q.tovar_id), t);
      const qatorlar = await turkumToldir(yangiQatorlar, t);
      // Ochiq zakaz tahriri ham faqat skladdagi mavjud tovardan (o'zining bandi hisobga olinmaydi)
      await zaxiraTekshir(qatorlar, { ombor: ariza.ombor || ASOSIY_OMBOR, istisnoArizaId: ariza.id, transaction: t });
      const { jami } = jamiHisobla(qatorlar, ariza.chegirma_summa, null);

      await ArizaQatorModel.destroy({ where: { ariza_id: ariza.id }, transaction: t });
      await ArizaQatorModel.bulkCreate(
        qatorlar.map(q => ({ ...q, ariza_id: ariza.id })),
        { transaction: t },
      );
      await ariza.update({ jami_summa: jami }, { transaction: t });
    });
    ok(res, { androidId: req.body.androidId ?? 0 }, 'Yangilandi');
  };

  // POST chekYuklash/ (multipart, maydon `chek`, 1 fayl ≤10MB: rasm yoki pdf/doc/docx/xls/xlsx — 2026-11-24) → data: { chekRasm: '/uploads/kassa/<nom>' }
  // 2026-11-23: plastik to'lov (savePayment / saveSell) va karta topshiruvi (pulTopshirish) chekini
  // oldindan yuklash — qaytgan yo'l keyingi so'rovda chekRasm sifatida yuboriladi.
  chekYuklash = async (req, res) => {
    if (!req.file) throw new HttpException(400, "Chek fayli yuborilmadi yoki turi ruxsat etilmagan (rasm: jpg, png, webp, gif, heic; hujjat: pdf, doc, docx, xls, xlsx)");
    ok(res, { chekRasm: `/uploads/kassa/${req.file.filename}` }, 'Chek yuklandi');
  };

  // 6.3 savePayment/ → data: { date, holat }  (offline kontrakt)
  // paymentSum = [{ paymentTypeId, summa, kassaId?, chekRasm?, izoh? }]
  //   '2' qismida chekRasm majburiy (chekYuklash/ yo'li; multipart `chek` fayli ham hisoblanadi), izoh ixtiyoriy
  //   (berilmasa — to'lov komment). Bitta to'lovda bitta plastik kassa va bitta chek.
  //   '1' (va boshqa har qanday tur) — NAQD: darhol mijoz qarzi kamayadi, pul agent qo'lida (majburiyat)
  //   '2' — PLASTIK: kassaId majburiy (agent viloyatidagi faol plastik kassa). plastik_tolov 'kutilmoqda'
  //         bo'lib yoziladi — mijoz qarzi faqat web'da tasdiqlangandan keyin kamayadi (agentPul.utils).
  // Faqat agent — dostavchik to'lov qabul qilsa kassa.user_id dostavchiga ishora qilardi.
  savePayment = async (req, res, next) => {
    if (!requireRole(req, res, 'agent')) return;
    const { klientId, paymentSum = [], komment, data: sana } = req.body;
    const agent = req.currentAgent;
    // Har qism chekli, manfiy emas va ≤ 1e12 (Infinity/NaN/"1e400" — 400)
    const royxat = Array.isArray(paymentSum) ? paymentSum : [];
    if (royxat.length > 50) throw new HttpException(400, "To'lov qismlari juda ko'p");
    // Multipart `chek` fayli (eski usul) — plastik qismlar uchun chekRasm o'rnida
    const yuklanganChek = req.file ? `/uploads/kassa/${req.file.filename}` : null;
    let naqd = 0, plastik = 0, plastikKassa = null, plastikChek = null, plastikIzoh = null;
    for (const p of royxat) {
      const obj = p && typeof p === 'object' ? p : { summa: p };
      const x = summaOl(obj.summa, { bosh: 0, xabar: "To'lov summasi noto'g'ri" });
      if (String(obj.paymentTypeId ?? '') === '2' && agent.diller) {
        // 2026-11-29: diller plastigi — dillerning o'z hisobi (kassa va chek talab qilinmaydi)
        if (x > 0) { plastik += x; if (!plastikChek && obj.chekRasm) plastikChek = chekRasmOl(obj.chekRasm); }
        continue;
      }
      if (String(obj.paymentTypeId ?? '') === '2') {
        if (!(x > 0)) continue;
        const k = obj.kassaId;
        if (k === undefined || k === null || k === '') throw new HttpException(400, "Plastik to'lov uchun kassaId majburiy");
        if (plastikKassa !== null && String(plastikKassa) !== String(k)) throw new HttpException(400, "Bitta to'lovda faqat bitta plastik kassa bo'lishi mumkin");
        plastikKassa = k;
        const ch = obj.chekRasm !== undefined && obj.chekRasm !== null && String(obj.chekRasm).trim() !== ''
          ? chekRasmOl(obj.chekRasm) : yuklanganChek;
        if (!ch) throw new HttpException(400, "Plastik to'lov uchun chek rasmi majburiy (chekRasm)");
        if (plastikChek !== null && plastikChek !== ch) throw new HttpException(400, "Bitta to'lovda faqat bitta chek rasmi bo'lishi mumkin");
        plastikChek = ch;
        if (obj.izoh !== undefined && obj.izoh !== null && String(obj.izoh).trim()) plastikIzoh = String(obj.izoh).trim().slice(0, 255);
        plastik += x;
      } else {
        naqd += x;
      }
    }
    naqd = Math.round(naqd * 100) / 100;
    plastik = Math.round(plastik * 100) / 100;
    const jami = Math.round((naqd + plastik) * 100) / 100;
    if (!(jami > 0) || jami > 1e12) throw new HttpException(400, "To'lov summasi noto'g'ri");

    if (!klientId) throw new HttpException(400, 'klientId majburiy');
    const mijozOldin = await MijozModel.findByPk(klientId, { attributes: ['id', 'agent_id'] });
    if (!mijozOldin) throw new HttpException(404, 'Mijoz topilmadi');
    await dillerMijozTekshir(req, mijozOldin);
    if (agent.diller) {
      // 2026-11-29: diller mijozining to'lovi — dillerning puli (diller_pul), kompaniya kassasiga tushmaydi
      const r = await Diller.mobilTolov({ diller: agent, klientId, naqd, plastik, komment, mobilId: mobilKalit(req.body.mobilId),
        vaqt: mobilVaqt(req.body.vaqt), chekRasm: plastikChek || yuklanganChek });
      return ok(res, { date: sana || '', holat: 'tasdiqlangan', ...(r.takror ? { takror: true } : {}) }, r.takror ? "To'lov allaqachon qabul qilingan" : "To'lov qabul qilindi");
    }
    // Plastik kassa: faol, plastik va agent viloyatini qamraydi (aks holda 400)
    const kassa = plastik > 0 ? await kassaTekshir(plastikKassa, { tur: 'plastik', agent }) : null;
    const holat = plastik > 0 ? 'kutilmoqda' : 'tasdiqlangan';

    // Oflayn navbat: bir xil to'lov qayta kelsa — ikkinchi marta yozilmaydi.
    // Tez tekshiruv shu yerda, yakuniy himoya — kassa.mobil_id / plastik_tolov.mobil_id UNIQUE.
    const mobilId = mobilKalit(req.body.mobilId);
    const takrorMi = async (t) => {
      if (!mobilId) return null;
      const o = t ? { transaction: t } : {};
      const p = await PlastikTolovModel.findOne({ where: { mobil_id: mobilId }, attributes: ['id', 'holat'], ...o });
      if (p) return { holat: p.holat };
      const k = await KassaModel.findOne({ where: { mobil_id: mobilId }, attributes: ['id'], ...o });
      return k ? { holat: 'tasdiqlangan' } : null;
    };
    const takrorJavob = (tk) => ok(res, { date: sana || '', holat: tk.holat, takror: true }, "To'lov allaqachon qabul qilingan");
    const oldin = await takrorMi();
    if (oldin) return takrorJavob(oldin);

    const chekRasm = yuklanganChek;
    const vaqt = mobilVaqt(req.body.vaqt);

    try {
      await sequelize.transaction(async (t) => {
        if (await takrorMi(t)) {
          const e = new Error('takror'); e.name = 'SequelizeUniqueConstraintError'; throw e;
        }
        // Mijoz qatori qulflab o'qiladi — balans parallel to'lov/sotuvda yo'qolmaydi
        const mijoz = await qulflabOl(MijozModel, klientId, t);
        if (!mijoz) throw new HttpException(404, 'Mijoz topilmadi');
        const eskiBalans = parseFloat(mijoz.balans) || 0;
        // 2026-11-24: to'lov mijoz qarzidan oshmaydi (qarz − tasdiq kutayotgan plastik), mijoz qulfi ostida
        await tolovQarzTekshir(mijoz, jami, t);

        if (naqd > 0) {
          const yozuv = await KassaModel.create({
            tur: 'kirim',
            kategoriya: 'mijoz_tolov',
            summa: naqd,
            tolov_usul: 'naqt',
            manba_tur: 'mijoz',
            manba_id: mijoz.id,
            mijoz_id: mijoz.id,
            mijoz_nomi: mijoz.nomi,
            izoh: komment || null,
            sana: vaqt,
            user_id: agent ? agent.id : null,  // eski hisobotlar uchun: kim yig'gani
            agent_id: agent ? agent.id : null, // pul agent qo'lida — majburiyat
            chek_rasm: chekRasm,
            mobil_id: mobilId,
          }, { transaction: t });

          // To'lov qarzni kamaytiradi → balans OSHADI (manfiy balans = qarz). Nisbiy yozuv (increment).
          await MijozModel.increment('balans', { by: naqd, where: { id: mijoz.id }, transaction: t });

          if (eskiBalans < -0.5) {   // reyting: faqat qarzdor mijoz to'lovi
            await reytingYoz(mijoz.id, {
              tur: 'tolov_qabul', sabab: "Qarz to'lovi qabul qilindi", summa: naqd, manba_tur: 'kassa', manba_id: yozuv.id,
              qarzYopildi: eskiBalans + naqd >= -0.5,
              xodim: agent ? { rol: 'agent', id: agent.id, nomi: agent.fullname } : null,
              sana: vaqt,
            }, t);
          }
        }
        if (plastik > 0) {
          // Kutilmoqda: mijoz balansi ham, kassa jurnali ham tasdiqgacha o'zgarmaydi
          const p = await PlastikTolovModel.create({
            mobil_id: mobilId, tur: 'qarz_tolov', agent_id: agent.id, agent_nomi: agent.fullname,
            territoriya_id: agent.territoriya_id || null, mijoz_id: mijoz.id, mijoz_nomi: mijoz.nomi,
            kassa_id: kassa.id, summa: plastik, holat: 'kutilmoqda',
            izoh: plastikIzoh || (komment ? String(komment).slice(0, 255) : null),
            chek_rasm: plastikChek, sana: vaqt,
          }, { transaction: t });
          await auditYoz({ obyekt: 'plastik_tolov', obyekt_id: p.id, amal: 'yaratildi',
            yangi: { holat: 'kutilmoqda', summa: plastik, kassa_id: kassa.id }, user: { id: null, nomi: `Agent: ${agent.fullname}` } }, t);
        }
        // 2026-11-28: TELEGRAM — to'lov xabari (yoqilgan bo'lsa yetmasa to'lov saqlanmaydi)
        const TG = require('../../utils/telegram.utils');
        await TG.xabar(mijoz.id, 'tolov', async () => {
          const mb = await MijozModel.findByPk(mijoz.id, { attributes: ['balans'], transaction: t });
          return TG.tolovMatni({ naqd, plastik, balans: mb ? mb.balans : 0, xodim: agent ? agent.fullname : null, sana: vaqt });
        }, { t, mijozNomi: mijoz.nomi, kim: agent ? `Agent: ${agent.fullname}` : null });
      });
    } catch (e) {
      if (takrorXato(e)) { const tk = await takrorMi(); if (tk) return takrorJavob(tk); }
      throw e;
    }
    ok(res, { date: sana || '', holat }, plastik > 0 ? "To'lov qabul qilindi — plastik tasdiqlanishi kutilmoqda" : "To'lov qabul qilindi");
  };
}

module.exports = new MobileSavdoController();
module.exports.createAriza = createAriza;   // web: Won Sell → Sotuv qilish (xodim nomidan)
module.exports.mapQator = mapQator;           // 2026-11-28: almashtirish — yangi tovarlar summasi
module.exports.jamiHisobla = jamiHisobla;
module.exports.dillerMijozTekshir = dillerMijozTekshir;
