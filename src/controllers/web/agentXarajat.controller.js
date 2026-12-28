/* 2026-12-16: Agent xarajatlari (agent o'z qo'lidagi naqddan) — web ro'yxat, tasdiq, rad (FRONTEND-UCHUN §43) */
const HttpException = require('../../utils/HttpException.utils');
const AX = require('../../utils/agentXarajat.utils');
const AgentXarajatModel = require('../../models/agentXarajat.model');
const P = require('../../utils/agentPul.utils');

const idOl = (v) => {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw new HttpException(400, "id noto'g'ri");
  return id;
};
const bitta = async (id) => {
  const x = await AgentXarajatModel.findByPk(id);
  if (!x) throw new HttpException(404, 'Xarajat topilmadi');
  const tMap = await require('../../utils/xarajat.utils').xarajatTurlari();
  return { ...AX.shakl(x, tMap), audit: await P.auditRoyxat('agent_xarajat', id) };
};

class AgentXarajatController {
  // GET /xarajatlar/agent?holat=&agent_id=&kategoriya=&dan=&gacha=&page=
  royxat = async (req, res) => res.send(await AX.royxat(req.query || {}));
  bitta = async (req, res) => res.send(await bitta(idOl(req.params.id)));
  // POST /xarajatlar/agent/:id/tasdiqla { izoh? }
  tasdiqla = async (req, res) => {
    const id = idOl(req.params.id);
    await AX.tasdiqla(id, req.currentUser, { izoh: req.body && req.body.izoh });
    res.send(await bitta(id));
  };
  // POST /xarajatlar/agent/:id/rad { sabab } — sabab majburiy (3..500)
  rad = async (req, res) => {
    const id = idOl(req.params.id);
    await AX.rad(id, req.currentUser, req.body && req.body.sabab);
    res.send(await bitta(id));
  };
  // 2026-12-28: PATCH /xarajatlar/agent/:id { summa?, kategoriya?, izoh?, sabab } — faqat tasdiqlangan
  tahrirla = async (req, res) => {
    const id = idOl(req.params.id);
    await AX.tahrirla(id, req.currentUser, req.body || {});
    res.send(await bitta(id));
  };
  // 2026-12-28: DELETE /xarajatlar/agent/:id { sabab } — tasdiqlanganni bekor qilish, summa agentga qaytadi
  bekor = async (req, res) => {
    const id = idOl(req.params.id);
    await AX.bekorQil(id, req.currentUser, (req.body && req.body.sabab) || (req.query && req.query.sabab));
    res.send(await bitta(id));
  };
}
module.exports = new AgentXarajatController();
