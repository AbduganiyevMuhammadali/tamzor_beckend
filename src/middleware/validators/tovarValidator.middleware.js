const Joi = require('joi');

exports.tovarSchemas = {
  create: Joi.object({
    nomi:               Joi.string().required().min(1).max(120).trim(),
    turkum:             Joi.string().max(80).allow('', null).optional(),
    turkum_id:          Joi.number().integer().allow(null).optional(),
    podkategoriya:      Joi.string().max(80).allow('', null).optional(),
    savdo_yonalishi:    Joi.string().max(80).allow('', null).optional(),
    shtrix_kod:         Joi.string().max(30).allow('', null).optional(),
    hajm:               Joi.number().min(0).allow(null).optional(),
    ogirlik:            Joi.number().min(0).allow(null).optional(),
    blokdagi_soni:      Joi.number().integer().min(1).allow(null).optional(),
    qutidagi_bloklar:   Joi.number().integer().min(1).allow(null).optional(),
    olchov_birligi:     Joi.string().max(20).allow('', null).optional(),
    brend:              Joi.string().max(80).allow('', null).optional(),
    ishlab_chiqaruvchi: Joi.string().max(100).allow('', null).optional(),
    segment:            Joi.string().max(40).allow('', null).optional(),
    guruh:              Joi.string().max(40).allow('', null).optional(),
    tavsif:             Joi.string().max(2000).allow('', null).optional(),
    faol:               Joi.boolean().optional(),
    turi:               Joi.string().valid('tovar', 'xom_ashyo').optional(),
    // 2026-11-29: dillerga sotish narxi; null / '' / 0 — belgilanmagan
    diller_narx:        Joi.number().min(0).max(1e12).allow(null, '').optional(),
    sotuv_narx:         Joi.number().min(0).max(1e12).allow(null, '').optional(),
    // 2026-12-17: mobil ilovada vozvrat / almashtirish mumkinmi
    vozvrat_mumkin:      Joi.boolean().optional(),
    almashtirish_mumkin: Joi.boolean().optional(),
  }),

  update: Joi.object({
    nomi:               Joi.string().required().min(1).max(120).trim(),
    turkum:             Joi.string().max(80).allow('', null).optional(),
    turkum_id:          Joi.number().integer().allow(null).optional(),
    podkategoriya:      Joi.string().max(80).allow('', null).optional(),
    savdo_yonalishi:    Joi.string().max(80).allow('', null).optional(),
    shtrix_kod:         Joi.string().max(30).allow('', null).optional(),
    hajm:               Joi.number().min(0).allow(null).optional(),
    ogirlik:            Joi.number().min(0).allow(null).optional(),
    blokdagi_soni:      Joi.number().integer().min(1).allow(null).optional(),
    qutidagi_bloklar:   Joi.number().integer().min(1).allow(null).optional(),
    olchov_birligi:     Joi.string().max(20).allow('', null).optional(),
    brend:              Joi.string().max(80).allow('', null).optional(),
    ishlab_chiqaruvchi: Joi.string().max(100).allow('', null).optional(),
    segment:            Joi.string().max(40).allow('', null).optional(),
    guruh:              Joi.string().max(40).allow('', null).optional(),
    tavsif:             Joi.string().max(2000).allow('', null).optional(),
    faol:               Joi.boolean().optional(),
    turi:               Joi.string().valid('tovar', 'xom_ashyo').optional(),
    // 2026-11-29: dillerga sotish narxi; null / '' / 0 — belgilanmagan
    diller_narx:        Joi.number().min(0).max(1e12).allow(null, '').optional(),
    sotuv_narx:         Joi.number().min(0).max(1e12).allow(null, '').optional(),
    // 2026-12-17: mobil ilovada vozvrat / almashtirish mumkinmi
    vozvrat_mumkin:      Joi.boolean().optional(),
    almashtirish_mumkin: Joi.boolean().optional(),
  }),
};
