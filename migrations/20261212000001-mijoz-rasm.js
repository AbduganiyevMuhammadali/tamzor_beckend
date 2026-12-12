'use strict';

/* MIJOZ (DO'KON) RASMI (2026-12-12) — agent yangi mijoz qo'shganda do'kon rasmini kamera bilan oladi.
   mijoz.rasm — '/uploads/kassa/<nom>' (mobil chekYuklash/ qaytargan yo'l). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const ustunlar = await queryInterface.describeTable('mijoz');
    if (!ustunlar.rasm) {
      await queryInterface.addColumn('mijoz', 'rasm', { type: Sequelize.DataTypes.STRING(255), allowNull: true });
    }
  },
  async down(queryInterface) {
    const ustunlar = await queryInterface.describeTable('mijoz');
    if (ustunlar.rasm) await queryInterface.removeColumn('mijoz', 'rasm');
  },
};
