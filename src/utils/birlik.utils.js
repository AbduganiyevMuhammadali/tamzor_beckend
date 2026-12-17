'use strict';
/* MIQDOR VA O'LCHOV BIRLIGI (2026-12-17) — miqdor bazada tovarning O'Z birligida saqlanadi: kg tovarda son kg ning o'zi.
   Ko'rinish: kg tovar "479 kg", dona tovar "479 dona", litr — "5 litr" (birlik bo'sh bo'lsa "dona").
   Og'irlikka ko'paytirilmaydi (foydalanuvchi aniqlashtirdi). Chek va Telegram xabarida bir xil. */
const { Op } = require('sequelize');
const TovarModel = require('../models/tovar.model');

const n = (v) => Number(v) || 0;
const son = (v) => { const x = Math.round(n(v) * 1000) / 1000; return String(x).replace('.', ','); };

/** miqdor + tovar ({ olchov_birligi }) → "479 kg" | "479 dona" */
function birlikMatn(dona, t) {
  const b = String((t && t.olchov_birligi) || '').trim() || 'dona';
  return `${son(dona)} ${b}`;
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
