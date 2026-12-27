'use strict';

/* PUL TOPSHIRISH: AGENT → SUPER AGENT → FIRMA (2026-12-28, PUL-SUPERAGENT-reja.md).
   pul_topshiruv ga:
     qabul_turi       — 'firma' (kassaga, web tasdiqlaydi; eski qatorlar ham) | 'super_agent' (agent naqdini super agentga)
     super_agent_id   — qabul qiluvchi super agent (agent.id), super_agent_nomi — yaratilgan paytdagi ism
     tasdiq_manba     — super agentga topshiruvni kim tasdiqladi/rad etdi: 'super_agent' (ilovada) | 'web' (favqulodda)
   Tasdiqlangan 'super_agent' topshiruvi: yuboruvchi agent qo'lidagi naqd −summa, super agent zimmasi +summa
   (utils/agentPul.utils.js majburiyatlar). Kassa balansiga ta'sir qilmaydi (kassa_id NULL). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const ustunlar = await queryInterface.describeTable('pul_topshiruv');
    if (!ustunlar.qabul_turi) {
      await queryInterface.addColumn('pul_topshiruv', 'qabul_turi', {
        type: DataTypes.ENUM('firma', 'super_agent'), allowNull: false, defaultValue: 'firma',
      });
    }
    if (!ustunlar.super_agent_id) {
      await queryInterface.addColumn('pul_topshiruv', 'super_agent_id', { type: DataTypes.INTEGER, allowNull: true });
    }
    if (!ustunlar.super_agent_nomi) {
      await queryInterface.addColumn('pul_topshiruv', 'super_agent_nomi', { type: DataTypes.STRING(100), allowNull: true });
    }
    if (!ustunlar.tasdiq_manba) {
      await queryInterface.addColumn('pul_topshiruv', 'tasdiq_manba', { type: DataTypes.ENUM('super_agent', 'web'), allowNull: true });
    }
    const indekslar = (await queryInterface.showIndex('pul_topshiruv')).map(i => i.name);
    if (!indekslar.includes('idx_pul_topshiruv_sa')) {
      await queryInterface.addIndex('pul_topshiruv', ['super_agent_id', 'holat'], { name: 'idx_pul_topshiruv_sa' });
    }
    if (!indekslar.includes('idx_pul_topshiruv_qabul')) {
      await queryInterface.addIndex('pul_topshiruv', ['qabul_turi', 'holat'], { name: 'idx_pul_topshiruv_qabul' });
    }
  },
  async down(queryInterface) {
    const [[r]] = await queryInterface.sequelize.query("SELECT COUNT(*) c FROM pul_topshiruv WHERE qabul_turi = 'super_agent'");
    if (Number(r.c) > 0) throw new Error(`pul_topshiruv: ${r.c} ta super agentga topshiruv bor — down to'xtatildi (pul hisobi buziladi)`);
    await queryInterface.removeIndex('pul_topshiruv', 'idx_pul_topshiruv_sa').catch(() => {});
    await queryInterface.removeIndex('pul_topshiruv', 'idx_pul_topshiruv_qabul').catch(() => {});
    for (const u of ['tasdiq_manba', 'super_agent_nomi', 'super_agent_id', 'qabul_turi']) {
      await queryInterface.removeColumn('pul_topshiruv', u).catch(() => {});
    }
  },
};
