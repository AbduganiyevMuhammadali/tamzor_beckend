'use strict';

/* 2026-12-28: TASDIQLANGAN agent xarajatini web'da (moliya 'approve') tahrirlash va bekor qilish (o'chirish).
   Bekor qilinganda holat 'bekor_qilindi', kassa jurnalidagi chiqim yozuvi o'chiriladi → summa agent qo'lidagi
   naqdga (majburiyatiga) qaytadi. Kim, qachon, nima sababdan — shu ustunlarda va audit jurnalida. */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const ust = await queryInterface.describeTable('agent_xarajat');
    await queryInterface.changeColumn('agent_xarajat', 'holat', {
      type: DataTypes.ENUM('kutilmoqda', 'tasdiqlangan', 'rad_etildi', 'bekor_qilindi'), allowNull: false, defaultValue: 'kutilmoqda',
    });
    const qosh = async (nom, def) => { if (!ust[nom]) await queryInterface.addColumn('agent_xarajat', nom, def); };
    await qosh('bekor_sababi', { type: DataTypes.STRING(500), allowNull: true });
    await qosh('bekor_qilgan_id', { type: DataTypes.INTEGER, allowNull: true });
    await qosh('bekor_qilgan_nomi', { type: DataTypes.STRING(100), allowNull: true });
    await qosh('bekor_vaqt', { type: DataTypes.DATE, allowNull: true });
    await qosh('tahrir_soni', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 });
  },
  async down(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    for (const c of ['bekor_sababi', 'bekor_qilgan_id', 'bekor_qilgan_nomi', 'bekor_vaqt', 'tahrir_soni']) {
      await queryInterface.removeColumn('agent_xarajat', c).catch(() => {});
    }
    await queryInterface.sequelize.query("UPDATE agent_xarajat SET holat = 'rad_etildi' WHERE holat = 'bekor_qilindi'");
    await queryInterface.changeColumn('agent_xarajat', 'holat', {
      type: DataTypes.ENUM('kutilmoqda', 'tasdiqlangan', 'rad_etildi'), allowNull: false, defaultValue: 'kutilmoqda',
    });
  },
};
