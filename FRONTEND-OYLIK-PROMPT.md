# Prompt: Tamzor web panel — "Oylik (KPI)" sahifasi: agent va supervayzer oyligi

> Bu faylni frontend loyihasidagi (`tamzor_front`, Vue 3) AI agentga yoki frontend dasturchiga to'liq bering.
> Backend tayyor va testdan o'tgan (2026-12-27). Biznes qoidalari: `../KPI-tahlil.md` (5–7 bo'limlar). Hisob kodi: `src/utils/kpiOylik.utils.js`.

---

## Vazifa

Web panelga **Moliya → Oylik (KPI)** sahifasini qo'sh. Unda har oy uchun:
1. **Agentlar** oyligi jadvali (har ko'rsatkich alohida ustun) va bitta agentning batafsil kartasi.
2. **Supervayzerlar** (tizimda "super agent") oyligi jadvali va batafsil kartasi.
3. **Qo'shimcha summa** qo'shish va o'chirish (masalan, supervayzer boshqa hududga borgandagi gaz xarajati).
4. **Oyni yopish va qayta ochish.**
5. **Excel**ga yuklab olish (backend fayl beradi).
6. **Sozlamalar**: stavkalar, foizlar va pog'onalar (faqat Admin o'zgartiradi).

Hisoblash backendda. Frontend summalarni **qayta hisoblamaydi**, faqat ko'rsatadi.

## Ish tartibi (majburiy)
1. Avval faqat o'qi: router (`src/router/index.ts`), `src/api/api.js`, `stores/auth.ts` (`hasPerm` / `canView`), Moliya sahifalari (`src/pages/moliyalar/*`) uslubi, jadval va modal komponentlari, summa formatlash (`fmtSum`).
2. Qaysi fayllar qo'shilishi yoki o'zgarishini qisqa reja qilib ko'rsat. **To'xta va tasdiq so'ra.**
3. Tasdiqdan keyin yoz. Mavjud uslub va komponentlardan foydalan, yangi kutubxona qo'shma.
4. Oxirida `npm run build` (yoki loyihadagi tekshiruv) xatosiz o'tsin. Qaysi holatlarni qo'lda tekshirganingni yoz.

## Ruxsatlar
| Amal | Kim |
|---|---|
| Sahifani ko'rish, Excel, qo'shimchalar ro'yxati | `hasPerm('moliya', 'view')` |
| Qo'shimcha qo'shish/o'chirish, oyni yopish/ochish | `hasPerm('moliya', 'approve')` |
| Sozlamani o'zgartirish | faqat `role === 'Admin'` |

Ruxsat bo'lmasa tugmalarni ko'rsatma. Backend baribir 403 qaytaradi.

Menyu: Moliya ichida yangi tab yoki sahifa (`moliya/oylik`, `meta: { module: 'moliya' }`).

---

## API (hammasi `Authorization: Bearer <token>`, prefiks `/api/v1`)

`oy` — `YYYY-MM` ko'rinishida. Berilmasa joriy oy olinadi. Noto'g'ri format → 400. Kelajakdagi oy → 400.

### 1. `GET /oylik?oy=YYYY-MM` — oyning to'liq hisobi
```jsonc
{
  "oy": "2026-10",
  "holat": "ochiq",            // "ochiq" | "yopilgan"
  "joriy": false,              // faqat ochiq oyda: true — hali tugamagan oy (raqamlar o'zgarib turadi)
  "yopgan_nomi": "Admin",      // faqat yopilgan oyda
  "yopilgan_vaqt": "2026-11-01T09:00:00.000Z",   // faqat yopilgan oyda
  "sozlama": { /* 6-bo'limdagi shakl; yopilgan oyda — yopilgan paytdagi sozlama */ },
  "agentlar": [ AgentNatija, ... ],
  "superlar": [ SuperNatija, ... ]
}
```

**AgentNatija** (oddiy agentlar; diller va supervayzerlar bu ro'yxatga kirmaydi):
```jsonc
{
  "agent_id": 12, "fullname": "Agent Bir", "rol": "agent", "faol": true,
  "super_agent_id": 5, "super_agent_nomi": "Super Adham",
  "savdo": { "summa": 100000000, "plan": 100000000, "plan_foiz": 100.0,   // plan 0 bo'lsa plan_foiz null
             "cheklar": 4, "kg": 5.5, "dona": 3 },                        // kg/dona — faqat ma'lumot
  "xarajat": { "ish_kunlari": 27, "yakshanbalar": 4, "hisoblangan_kunlar": 30, "kunlik": 115000, "summa": 3450000 },
  "doimiy":     { "foiz": 3, "summa": 3000000 },
  "plan_bonus": { "foiz": 1, "summa": 1000000 },                           // foiz 0 — chegaraga yetmagan
  "akb": { "soni": 3, "tashrif_reja": 10, "tashrif_bajarilgan": 8, "tashrif_foiz": 80.0, "shart_foiz": 80,
           "shart_bajarildi": true, "sabab": null, "birlik": 4000, "summa": 12000 },
  "qarz": { "qarz": 400000, "limit": 500000, "sana": "2026-10-31", "manba": "surat",
            "shart_bajarildi": true, "sabab": null, "summa": 500000 },
  "qoshimcha": { "summa": 0, "royxat": [ { "id": 1, "summa": 250000, "izoh": "...", "kiritgan_nomi": "Admin", "createdAt": "..." } ] },
  "jami": 7962000
}
```

**SuperNatija** (supervayzer):
```jsonc
{
  "agent_id": 5, "fullname": "Super Adham", "rol": "super", "faol": true,
  "jamoa": [ { "agent_id": 12, "fullname": "Agent Bir" }, ... ],
  "savdo": { "summa": 199950000, "ozi": 10000000, "jamoa": 189950000, "plan": 210000000, "plan_foiz": 95.2 },
  "fiksa": 3000000,
  "sotuv_bonus": { "foiz": 0.8, "summa": 1599600 },
  "yangi_dokon": { "soni": 1, "birlik": 10000, "summa": 10000 },
  "qarz": { "agentlar_soni": 2, "limitdan_oshmagan": 1, "birlik": 200000, "summa": 200000,
            "agentlar": [ { "agent_id": 12, "fullname": "Agent Bir", "qarz": 400000, "limit": 500000, "shart_bajarildi": true, "sabab": null }, ... ] },
  "qoshimcha": { "summa": 250000, "royxat": [ ... ] },
  "jami": 5059600
}
```

**`sabab` qiymatlari** (o'zbekcha matn bilan ko'rsat):
| Joy | Qiymat | Matn |
|---|---|---|
| akb | `marshrut_reja_yoq` | Marshrut rejasi yo'q |
| akb | `tashrif_kam` | Tashrif {tashrif_foiz}% (kerak {shart_foiz}%) |
| qarz | `limitdan_oshgan` | Qarz limitdan oshgan |
| qarz | `limit_belgilanmagan` | Agentga qarz limiti belgilanmagan |
| qarz | `qarz_malumoti_yoq` | Oy oxiridagi qarz ma'lumoti yo'q |

**`qarz.manba`**: `joriy` — hozirgi qarz (oy tugamagan); `surat` — oyning oxirgi kunidagi surat; `surat_oxirgi_emas` — oxirgi kun surati yo'q, oydagi eng oxirgi surat olingan (sanasini ko'rsat va ogohlantir); `yoq` — ma'lumot yo'q (`qarz` null).

### 2. `GET /oylik/agent/:id?oy=YYYY-MM` — bitta agent yoki supervayzer
`{ oy, holat, joriy, sozlama, natija: AgentNatija | SuperNatija }`. Topilmasa 404.

### 3. `GET /oylik/excel?oy=YYYY-MM` — Excel fayl
Javob — `.xlsx` (blob), nomi `oylik-YYYY-MM.xlsx`. Ikkita varaq: "Agentlar" va "Supervayzerlar". Token header bilan blob qilib yuklab ol.

### 4. Qo'shimcha summa
- `GET /oylik/qoshimcha?oy=YYYY-MM[&agent_id=]` → `[{ id, oy, agent_id, agent_nomi, summa, izoh, kiritgan_nomi, createdAt }]`
- `POST /oylik/qoshimcha` body `{ oy, agent_id, summa, izoh }` → 201 `{ id, oy, agent_id, summa, izoh }`
  - `summa` > 0, `izoh` majburiy (≤ 500 belgi). Aks holda 400.
  - Oy yopilgan → **409** "Oy yopilgan — avval oyni oching". Diller → 400. Agent topilmadi → 404.
- `DELETE /oylik/qoshimcha/:id` → `{ id, ochirildi: true }`. Oy yopilgan → 409.

Qo'shish yoki o'chirishdan keyin `GET /oylik` ni qayta yukla.

### 5. Oyni yopish / ochish
- `POST /oylik/yopish` body `{ oy }` → `{ oy, holat: 'yopilgan', soni, jami }`
  - Oy hali tugamagan → 400. Allaqachon yopilgan → 409.
  - Yopilgandan keyin natija qotadi: keyingi vozvrat, sozlama yoki plan o'zgarishlari bu oyga ta'sir qilmaydi.
- `DELETE /oylik/yopish?oy=YYYY-MM` → `{ oy, holat: 'ochiq' }`. Yopilmagan bo'lsa 404. Ochilgach oy hozirgi ma'lumot va sozlama bilan **qayta hisoblanadi**.

Ikkalasi ham tasdiq oynasi bilan bo'lsin. Ochishda ogohlantir: "Raqamlar hozirgi ma'lumot va sozlama bilan qayta hisoblanadi."

### 6. Sozlama
- `GET /oylik/sozlama`
- `PATCH /oylik/sozlama` (faqat Admin) — **faqat o'zgargan** maydonlarni yubor:
```jsonc
{
  "agent": {
    "kunlik_xarajat": 115000,   // so'm, ≥ 0
    "max_kun": 26,              // 1–31 butun son
    "yakshanba": true,          // yakshanba ishlasa +1 kunlik
    "doimiy_foiz": 3,           // 0–100
    "plan_pogona": [ { "dan": 90, "foiz": 0.5 }, { "dan": 100, "foiz": 1 } ],
    "akb_summa": 4000,
    "tashrif_foiz": 80,         // 0–100
    "qarz_bonus": 500000
  },
  "super": {
    "fiksa": 3000000,
    "yangi_dokon": 10000,
    "plan_pogona": [ { "dan": 80, "foiz": 0.5 }, { "dan": 90, "foiz": 0.8 }, { "dan": 100, "foiz": 1 } ],
    "qarz_bonus": 200000
  }
}
```
Pog'ona qoidalari: 1–6 qator, `dan` 0–1000 oralig'ida (plan bajarilishi %, 0 kiritilmaydi), `foiz` 0–100, `dan` takrorlanmasin. Noma'lum kalit → 400. Javob — yangilangan to'liq sozlama. Sozlama faqat **ochiq** oylarga ta'sir qiladi.

---

## UI talablari
1. **Yuqori panel:** oy tanlagich (standart joriy oy), holat belgisi, tugmalar: Excel, Oyni yopish yoki Oyni ochish, Sozlamalar.
   - Holat belgisi: "Ochiq", "Ochiq — oy tugamagan" (`joriy: true`), yoki "Yopilgan: {yopgan_nomi}, {sana}".
   - Joriy oyda "Yopish" tugmasi faol emas va tooltip chiqadi: "Oy tugagach yopiladi".
2. **Tablar:** Agentlar | Supervayzerlar.
3. **Agentlar jadvali** (Excel kartasidagi tartibda): Agent, Supervayzer, Xarajat (ish kunlari + yakshanba), Sotuv kg, Sotuv summasi, Plan %, Doimiy, Plan bonusi, AKB (soni va tashrif %), Qarz bonusi, Qo'shimcha, **Jami**.
   - Pastida jami qator bo'lsin.
   - Shart bajarilmagan bonus (summa 0 va `sabab` bor) kulrang ko'rinsin, tooltip'da sabab matni.
   - `faol: false` agentni belgila ("nofaol"). Jami 0 bo'lgan nofaol agentlarni yashirish uchun filtr qo'sh.
   - Qidiruv (ism bo'yicha) client tomonda bo'lsin, qo'shimcha so'rov yuborilmasin.
4. **Supervayzerlar jadvali:** Supervayzer, Agent soni, Oylik savdo (o'zi + jamoa), Plan %, Fiksa, Yangi do'kon (soni va summa), Sotuv bonusi (% va summa), Qarz bonusi (limitdan oshmagan agentlar / jami), Qo'shimcha, **Jami oylik**.
5. **Batafsil karta** (qatorni bosganda yon panel yoki modal): har bir qism formula ko'rinishida.
   - Agent uchun misol: "30 kun × 115 000 = 3 450 000", "100 000 000 × 3% = 3 000 000", "Plan 100% → 1% = 1 000 000", "AKB 3 × 4 000 (tashrif 80% ≥ 80%) = 12 000", "Qarz 400 000 ≤ limit 500 000 → 500 000".
   - Supervayzer uchun: jamoa ro'yxati, har agentning qarz holati.
   - Kartada qo'shimchalar ro'yxati (o'chirish tugmasi bilan) va "Qo'shimcha qo'shish" formasi (summa, izoh) bo'lsin. Oy yopilgan bo'lsa bu tugmalar yashirin.
6. **Sozlamalar modal:** ikki bo'lim (Agent, Supervayzer). Pog'onalarni qator qo'shib yoki o'chirib tahrirlash mumkin bo'lsin. Client validatsiyasi yuqoridagi qoidalar bilan **aynan bir xil**. Saqlagandan keyin hisobni qayta yukla. Admin bo'lmasa — faqat o'qish.
7. Summalar `fmtSum` bilan (butun so'm), foizlar bitta kasr xonasi bilan.
8. Xatolar: backend `message` ni toast'da ko'rsat (400/403/404/409).
9. Oy tez-tez almashtirilsa, eski so'rovni bekor qil (`signalBilan`): ekranda faqat oxirgi tanlangan oyning javobi qolsin.

## Qilinmaydi
- Summalarni frontendda qayta hisoblash.
- Agent formasiga yangi maydon qo'shish: plan (`plan_summa`) va qarz limiti (`kredit_limit`) agent tahririda (`pages/supervayzer/index.vue`) allaqachon bor. Oylik shu qiymatlarni oladi. Qarz limiti 0 bo'lsa "limit belgilanmagan" deb hisoblanadi va qarz bonusi berilmaydi. Shuning uchun formada `kredit_limit` yoniga izoh qo'sh: "Oylik qarz bonusi uchun kerak".

## Mobil ilova (ma'lumot uchun, web vazifasiga kirmaydi)
`GET /api/mobile/agentOylik?oy=YYYY-MM` (header `token`) → `{ error:false, data: { oy, holat, joriy, natija } }`. Agent yoki supervayzer faqat o'zinikini ko'radi. Kuzatuv rejimida (`x-kuzat-agent`) xato qaytadi.
