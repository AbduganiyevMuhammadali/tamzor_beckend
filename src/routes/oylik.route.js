const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth.middleware');
const h       = require('../middleware/awaitHandlerFactory.middleware');
const ruxsat  = require('../middleware/ruxsat.middleware');
const K       = require('../utils/kpiOylik.utils');

/* KPI OYLIK (2026-12-27) — agent va super agent (supervayzer) oyligi. Mantiq: utils/kpiOylik.utils.js.
   Ko'rish — moliya 'view'; qo'shimcha, oyni yopish/ochish — moliya 'approve'; sozlamani o'zgartirish — faqat Admin. */
const VIEW = ruxsat('moliya', 'view'), APPROVE = ruxsat('moliya', 'approve');

router.get('/sozlama',   auth(), VIEW, h(async (req, res) => res.send(await K.sozlamaOl())));
router.patch('/sozlama', auth('Admin'), h(async (req, res) => res.send(await K.sozlamaYoz(req.body))));

router.get('/excel', auth(), VIEW, h(async (req, res) => {
  const { oy, buffer } = await K.excel(req.query.oy);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="oylik-${oy}.xlsx"`);
  res.send(Buffer.from(buffer));
}));

router.get('/qoshimcha',        auth(), VIEW, h(async (req, res) => res.send(await K.qoshimchaRoyxat(req.query.oy, req.query.agent_id))));
router.post('/qoshimcha',       auth(), APPROVE, h(async (req, res) => res.status(201).send(await K.qoshimchaQosh(req.body, req.currentUser))));
router.delete('/qoshimcha/:id', auth(), APPROVE, h(async (req, res) => res.send(await K.qoshimchaOchir(req.params.id))));

router.post('/yopish',   auth(), APPROVE, h(async (req, res) => res.send(await K.oyniYop((req.body || {}).oy, req.currentUser))));
router.delete('/yopish', auth(), APPROVE, h(async (req, res) => res.send(await K.oyniOch(req.query.oy))));

router.get('/',          auth(), VIEW, h(async (req, res) => res.send(await K.hisobla(req.query.oy))));
router.get('/agent/:id', auth(), VIEW, h(async (req, res) => {
  const r = await K.hisobla(req.query.oy, { agentId: Number(req.params.id) || -1 });
  const bitta = r.agentlar[0] || r.superlar[0];
  if (!bitta) return res.status(404).send({ message: "Bu oyda shu agent uchun hisob yo'q" });
  res.send({ oy: r.oy, holat: r.holat, joriy: r.joriy, sozlama: r.sozlama, natija: bitta });
}));

module.exports = router;
