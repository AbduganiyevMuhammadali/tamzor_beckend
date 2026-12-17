'use strict';
/* MIQDOR VA O'LCHOV BIRLIGI (2026-12-17) — miqdor bazada doim "dona" (qop/paket). kg tovarda og'irligi ham ko'rsatiladi:
   "166 dona (498 kg)" = dona × tovar.ogirlik. Boshqa tovarlar: "166 dona". Chek, Telegram xabar va hisobotlarda bir xil. */
const { Op } = require('sequelize');
const TovarModel = require('../models/tovar.model');

const n = (v) => Number(v) || 0;
const son = (v) => { const x = Math.round(n(v) * 1000) / 1000; return String(x).replace('.', ','); };

/** dona + tovar ({ olchov_birligi, ogirlik }) → "166 dona (498 kg)" | "166 dona" */
function birlikMatn(dona, t) {
  const d = `${son(dona)} dona`;
  if (!t) return d;
  const kg = String(t.olchov_birligi || '').trim().toLowerCase() === 'kg';
  const og = n(t.ogirlik);
  return kg && og > 0 ? `${d} (${son(n(dona) * og)} kg)` : d;
}

/** Qatorlarning tovarlari (tovar_id | tovarId) → Map(id → { olchov_birligi, ogirlik }) */
async function birlikXarita(qatorlar, t = null) {
  const ids = [...new Set((qatorlar || []).map(q => Number(q && (q.tovar_id ?? q.tovarId))).filter(x => x > 0))];
  if (!ids.length) return new Map();
  const rows = await TovarModel.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'olchov_birligi', 'ogirlik'], raw: true, paranoid: false, ...(t ? { transaction: t } : {}) });
  return new Map(rows.map(r => [Number(r.id), r]));
}

const qatorTovari = (B, q) => B.get(Number(q && (q.tovar_id ?? q.tovarId)));

module.exports = { birlikMatn, birlikXarita, qatorTovari, son };
