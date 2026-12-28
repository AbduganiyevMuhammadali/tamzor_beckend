# Frontend uchun prompt — 2026-12-28 o'zgarishlari (web admin panel, `tamzor_front`)

Sen Ta'mzor web admin panelining (Vue 3 + TypeScript, `tamzor_front`) dasturchisisan. Backend tayyor. Quyida shu safargi
backend o'zgarishlari, ularning API'lari va javoblari bitta joyda. **Webda qilinadigan ish — faqat 1-bo'lim
(tasdiqlangan agent xarajatini tahrirlash va bekor qilish).** 2–5-bo'limlar — ma'lumot uchun (mobil va server
qoidalari), lekin webdagi xabar/ko'rinishlarga ta'sir qiladi.

Barcha web so'rovlar: `Authorization: Bearer <token>`, baza URL `/api/v1`. Xato javobi: HTTP 4xx, tanasi `{ message }`.

---

## 1. Tasdiqlangan agent xarajatini tahrirlash va bekor qilish (WEB — QILINADI)

Joy: **Moliya → Agent xarajatlari** sahifasi (mavjud: `GET /xarajatlar/agent`, `GET /xarajatlar/agent/:id`,
`POST /xarajatlar/agent/:id/tasdiqla`, `POST /xarajatlar/agent/:id/rad` — FRONTEND-UCHUN §43).

Qoidalar (biznes egasi qarori):
- Faqat **tasdiqlangan** xarajatni tahrirlash yoki bekor qilish mumkin. Kutilayotgani — eskicha tasdiq/rad.
- Ruxsat: **moliya `approve`** (Admin/Programmer — doim). Ruxsat yo'q bo'lsa tugmalar ko'rinmasin (server 403 beradi).
- **Sabab majburiy** (3–500 belgi) — tahrirda ham, bekor qilishda ham.
- **Bekor qilinsa** — kassa jurnalidagi chiqim yozuvi o'chadi, summa **agent qo'lidagi naqdga qaytadi**. Xarajat
  yo'qolmaydi: holati `bekor_qilindi` bo'lib qoladi (kim, qachon, nima sababdan — saqlanadi), Moliya → Xarajatlar
  ro'yxatidan chiqadi.
- **Tahrirda** summa kamaysa — farq agentga qaytadi; oshsa — agent qo'lida farq qadar naqd bo'lishi shart (aks holda 400).
- Har amal audit jurnaliga yoziladi (`audit` massivi).

### 1.1 `PATCH /xarajatlar/agent/:id` — tahrirlash
So'rov (kamida bitta maydon o'zgarishi kerak, `sabab` majburiy):
```json
{ "summa": 20000, "kategoriya": "aloqa", "izoh": "Telefon puli", "sabab": "Chekda 20000 ekan" }
```
- `summa` — ixtiyoriy, > 0
- `kategoriya` — ixtiyoriy, xarajat turi kodi (`GET /xarajatlar/agent` javobidagi `turlar[].kod`)
- `izoh` — ixtiyoriy, 3–500 belgi
- `sabab` — **majburiy**, 3–500 belgi

Javob 200 — yangilangan xarajat (1.4 dagi shakl). Xatolar (400, `message`):
- `Sababni yozing (kamida 3 ta belgi)`
- `Faqat tasdiqlangan xarajat tahrirlanadi (hozir: …)`
- `O'zgarish yo'q`
- `Agent qo'lidagi naqd (X) summa farqidan (Y) kam — summani bunchalik oshirib bo'lmaydi`
- `Xarajat turini tanlang`, `Izoh kamida 3 ta belgi`, `Summa 0 dan katta bo'lishi kerak`
- 403 — ruxsat yo'q, 404 — `Xarajat topilmadi`

### 1.2 `DELETE /xarajatlar/agent/:id` — bekor qilish (o'chirish)
So'rov tanasi (yoki `?sabab=` query):
```json
{ "sabab": "Agent xato kiritgan" }
```
Javob 200 — xarajat, `holat: "bekor_qilindi"`. Xatolar: `Sababni yozing…`, `Faqat tasdiqlangan xarajat bekor qilinadi (hozir: …)`, 403, 404.

### 1.3 `GET /xarajatlar/agent` — ro'yxat (o'zgargan joylari)
- `holat` filtri endi `bekor_qilindi` qiymatini ham qabul qiladi.
- `holatlar` obyektida yangi kalit:
```json
"holatlar": {
  "kutilmoqda":    { "soni": 1, "summa": 5000 },
  "tasdiqlangan":  { "soni": 4, "summa": 120000 },
  "rad_etildi":    { "soni": 0, "summa": 0 },
  "bekor_qilindi": { "soni": 1, "summa": 30000 }
}
```
- Har `rows[]` elementida yangi maydonlar (1.4).

### 1.4 Xarajat shakli (ro'yxat qatori, `GET /:id`, PATCH/DELETE javobi)
```json
{
  "id": 12, "agent_id": 5, "agent_nomi": "Agent Ikki", "kategoriya": "aloqa", "kategoriya_nomi": "Aloqa",
  "summa": 20000, "izoh": "Telefon puli", "chek_rasm": null, "sana": "2026-12-28T09:10:00.000Z",
  "holat": "tasdiqlangan",
  "tasdiqlagan_nomi": "Admin", "tasdiq_vaqt": "2026-12-28T09:15:00.000Z", "tasdiq_izoh": null,
  "rad_sababi": null, "kassa_yozuv_id": 341, "createdAt": "2026-12-28T09:10:00.000Z",

  "bekor_sababi": null, "bekor_qilgan_nomi": null, "bekor_vaqt": null,
  "tahrir_soni": 1,
  "amallar": { "tahrir": true, "bekor": true }
}
```
- `holat`: `kutilmoqda` | `tasdiqlangan` | `rad_etildi` | **`bekor_qilindi`** (yangi)
- `amallar.tahrir` / `amallar.bekor` — tugmalarni ko'rsatish uchun (faqat `tasdiqlangan`da true)
- `tahrir_soni` > 0 bo'lsa — "tahrirlangan (N)" belgisi
- Bekor qilinganida: `kassa_yozuv_id: null`, `bekor_sababi`, `bekor_qilgan_nomi`, `bekor_vaqt` to'la
- `GET /xarajatlar/agent/:id` qo'shimcha `audit` massivini beradi:
```json
"audit": [
  { "id": 1, "amal": "yaratildi",     "eski": null, "yangi": { }, "sabab": "Tushlik", "user_nomi": "Agent: Agent Ikki", "vaqt": "…" },
  { "id": 2, "amal": "tasdiqlandi",   "eski": { },  "yangi": { }, "sabab": null,      "user_nomi": "Admin", "vaqt": "…" },
  { "id": 3, "amal": "tahrirlandi",   "eski": { "summa": 30000 }, "yangi": { "summa": 20000 }, "sabab": "Chekda 20000 ekan", "user_nomi": "Admin", "vaqt": "…" },
  { "id": 4, "amal": "bekor_qilindi", "eski": { }, "yangi": { }, "sabab": "Agent xato kiritgan", "user_nomi": "Admin", "vaqt": "…" }
]
```
(`eski`/`yangi` — to'liq xarajat shakli; farqni o'zing ko'rsat.)

### 1.5 UI talablari
1. Ro'yxatda `bekor_qilindi` uchun filtr tugmasi/chip va kulrang "Bekor qilingan" nishoni (son — `holatlar.bekor_qilindi`).
2. Tasdiqlangan qatorda (yoki tafsilot oynasida) **"Tahrirlash"** va **"Bekor qilish"** tugmalari — `amallar` va moliya `approve` ruxsati bo'lsa.
3. **Tahrirlash oynasi:** summa, toifa (select — `turlar`), izoh — joriy qiymatlar bilan; **Sabab** (majburiy textarea).
   Ogohlantirish matni: "Summa kamaysa farq agent qo'lidagi naqdga qaytadi; oshsa — agent qo'lidan ayiriladi."
   Saqlash → `PATCH`; javobdagi qator bilan ro'yxatni yangila; 400 `message` ni oynada ko'rsat.
4. **Bekor qilish oynasi:** "X so'm agent qo'lidagi naqdga qaytadi. Davom etasizmi?" + **Sabab** (majburiy) → `DELETE`.
5. Tafsilot oynasida bekor qilingan bo'lsa: kim, qachon, sabab. Audit tarixi (yangi `tahrirlandi`, `bekor_qilindi` amallari bilan).
6. Agent kartasi / Kassalar sahifasidagi "agent qo'lida" summasi amaldan keyin serverdan qayta o'qilsin (o'zi hisoblanadi).

---

## 2. Agent qarzi bor mijozga sota olmaydi — endi SERVERDA ham (ma'lumot uchun)
- Mobil `POST /api/mobile/saveSell` (agent, diller emas): mijozning qarzi bo'lsa (`balans < -0.5`) — **400**:
  `"<mijoz nomi>" da qarz bor (24 000 so'm) — avval qarzni yoping, keyin sotish mumkin`.
  Naqd sotuv ham, qarzga sotuv ham bloklanadi (avval faqat ilova bloklardi; eski ilova versiyalari chetlab o'tardi).
- Istisno: oflayn qilingan sotuv (`oflayn: true` — tovar allaqachon berilgan) rad etilmaydi. Diller, web sotuvlari va almashtirish (`savdoAlmashtirish` — yangi sotuvi) bunga kirmaydi.
- **Web uchun:** web sotuv (Yangi ariza) o'zgarmadi. Agentdan rad etilgan oflayn emas sotuv bazaga tushmaydi — webda ko'rinmaydi.

## 3. Qarzni to'lash sanasi — ko'pi bilan 5 kun (ma'lumot uchun)
- Agent qarzga (yoki qisman) sotganda `ariza.tolov_sana` sotuv kunidan **ko'pi bilan 5 kun** keyin.
  Onlayn 6+ kun — 400 `Qarzni to'lash sanasi ko'pi bilan 5 kun keyin bo'lishi mumkin (DD.MM.YYYY gacha)`;
  oflayn — avtomatik 5 kunga qisqartiriladi; sana yuborilmasa — `sotuv kuni + min(mijoz.tolov_muddati_kun, 5)`.
- **Web uchun:** agent sotuvlarida `tolov_sana` endi doim to'ldiriladi (bo'sh emas). Qarzlar/muddati o'tgan hisobotlari
  shu sana bilan ishlaydi — webda o'zgartirish kerak emas. Diller sotuvi bunga kirmaydi.

## 4. Kunlik savdo — mobil endpoint (ma'lumot uchun; webda shart emas)
`GET /api/mobile/kunlikSavdo?sana=YYYY-MM-DD` (header `token`; super agent kuzatuvida `x-kuzat-agent`). Berilmasa — bugun.
```json
{
  "sana": "2026-12-28",
  "jami": { "soni": 3, "summa": 60000, "tolangan": 12000, "qarzga": 48000 },
  "data": [
    {
      "id": "57", "raqam": "AV-57", "vaqt": "2026-12-28T05:12:00.000Z",
      "mijoz": { "klientId": "812", "nomi": "M1", "tel": "+998901112233", "manzil": "" },
      "jami": 24000, "chegirma": 0, "tolovUsuli": "naqd",
      "tolangan": 0, "qarzga": 24000, "tolovTuri": "qarz", "tolovSana": "2026-12-30",
      "tolovHolat": null, "holat": "yetkazildi", "holatNomi": "Yetkazilgan", "oflayn": false, "izoh": "",
      "qatorlar": [ { "tovarId": "3", "tovar": "Sut", "dona": 2, "narx": 12000, "summa": 24000 } ]
    }
  ]
}
```
`tolovTuri`: `naqd` | `qisman` | `qarz`; `tolovUsuli`: `naqd` | `plastik`; plastikda `tolovHolat`: `kutilmoqda` | `tasdiqlangan` | `rad_etildi`.
Bekor qilingan sotuvlar kirmaydi. Agar webda ham "agent kunlik sotuvlari" kerak bo'lsa, shu shaklni qayta ishlatish mumkin — hozir talab yo'q.

## 5. Mobil ilova o'zgarishlari (ma'lumot uchun)
- Yangi mijoz qo'shilgach to'g'ridan-to'g'ri uning sahifasi ochiladi va sinxrondan keyin ham "Mijoz topilmadi" chiqmaydi.
- "Bugun" sahifasida **Kunlik savdo** bo'limi (4-bo'lim endpointi).
- Sotuvda to'lov sanasi tanlagichi 5 kun bilan cheklangan.
- Agent ilovasida bekor qilingan xarajat "Bekor qilindi" nishoni va sababi bilan ko'rinadi.

---

### Tekshiruv ro'yxati (frontend)
- [ ] Agent xarajatlari: `bekor_qilindi` filtri va soni
- [ ] Tasdiqlangan xarajatda "Tahrirlash" / "Bekor qilish" (ruxsat va `amallar` bo'yicha)
- [ ] Tahrir oynasi: summa / toifa / izoh + majburiy sabab; server xatosi ko'rinadi
- [ ] Bekor oynasi: qaytadigan summa matni + majburiy sabab
- [ ] Tafsilotda bekor ma'lumoti va audit (`tahrirlandi`, `bekor_qilindi`)
- [ ] Amaldan keyin agent qo'lidagi naqd summasi yangilanadi
