/**
 * Joylashuv yordamchilari (mobil tashrif va sotuv uchun).
 */

/* Sotuv mijoz nuqtasidan shuncha metrdan uzoqda bo'lsa — "uzoqdan sotuv".
   2026-12-17: agent (diller emas) sotuvi, zakazi, vozvrati va almashtirishi shu radiusdan tashqarida
   BLOKLANADI (sotuvJoyTekshir). Dostavchik yetkazishi faqat belgilanadi. */
const SOTUV_RADIUS_M = parseInt(process.env.SOTUV_RADIUS_M, 10) || 250;

/** Ikki koordinata orasidagi masofa (metrlarda) — Haversine formulasi */
function masofaMetr(lat1, lng1, lat2, lng2) {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
  const [a1, o1, a2, o2] = [lat1, lng1, lat2, lng2].map(Number);
  if ([a1, o1, a2, o2].some(v => !Number.isFinite(v))) return null;
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(a2 - a1);
  const dLng = toRad(o2 - o1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

/** Mobil so'rovdan koordinata o'qiydi: { lat, long } yoki { lat, lng } / { latitude, longitude } */
function koordinata(body = {}) {
  const lat = body.lat ?? body.latitude;
  const lng = body.long ?? body.lng ?? body.lon ?? body.longitude;
  const a = parseFloat(lat), o = parseFloat(lng);
  if (!Number.isFinite(a) || !Number.isFinite(o) || (a === 0 && o === 0)) return null;
  if (Math.abs(a) > 90 || Math.abs(o) > 180) return null;
  return { lat: a, lng: o };
}

/** 2026-12-17: agent amali faqat mijoz yonida (SOTUV_RADIUS_M ichida). Diller va web — tekshirilmaydi (chaqiruvchi hal qiladi).
    mijoz — { lat, lng }; body — mobil so'rov (lat/long); amal — xabar uchun ('Sotuv', 'Vozvrat' ...).
    Qaytaradi: { nuqta, masofa }; mos kelmasa 400. */
function sotuvJoyTekshir(mijoz, body, amal = 'Sotuv') {
  const HttpException = require('./HttpException.utils');
  // Faqat avtotestlar uchun (backend-testlar/j-run.sh): SOTUV_JOY_TEKSHIR=0 — o'chiq. Prod/demo .env da qo'yilmaydi.
  if (process.env.SOTUV_JOY_TEKSHIR === '0') {
    const nuqta = koordinata(body);
    return { nuqta, masofa: nuqta && mijoz ? masofaMetr(mijoz.lat, mijoz.lng, nuqta.lat, nuqta.lng) : null };
  }
  if (!mijoz || mijoz.lat == null || mijoz.lng == null) {
    throw new HttpException(400, `Mijozning lokatsiyasi belgilanmagan — avval mijoz kartasida lokatsiyani qo'ying. ${amal} faqat mijoz yonida qilinadi`);
  }
  const nuqta = koordinata(body);
  if (!nuqta) throw new HttpException(400, `Joylashuvingiz aniqlanmadi — GPS ni yoqing. ${amal} faqat mijozdan ${SOTUV_RADIUS_M} m ichida qilinadi`);
  const masofa = masofaMetr(mijoz.lat, mijoz.lng, nuqta.lat, nuqta.lng);
  if (masofa == null || masofa > SOTUV_RADIUS_M) {
    throw new HttpException(400, `Siz mijozdan ${masofa == null ? '?' : masofa} m uzoqdasiz — ${amal.toLowerCase()} faqat ${SOTUV_RADIUS_M} m ichida qilinadi`);
  }
  return { nuqta, masofa };
}

module.exports = { SOTUV_RADIUS_M, masofaMetr, koordinata, sotuvJoyTekshir };
