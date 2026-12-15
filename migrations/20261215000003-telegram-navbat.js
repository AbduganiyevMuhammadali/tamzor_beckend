'use strict';

/* TELEGRAM XABAR NAVBATI (2026-12-15) — amal (sotuv, to'lov ...) avval saqlanadi, xabar/chek keyin yuboriladi.
   telegram_xabar: holat 'kutilmoqda' (navbatda), urinish soni, keyingi urinish vaqti, chek PDF (yuborilgach tozalanadi).
   Yetmasa — har 1 daqiqada, jami 10 marta (utils/telegram.utils.js → navbatIshla). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const ust = await queryInterface.describeTable('telegram_xabar');
    await queryInterface.changeColumn('telegram_xabar', 'holat', { type: DataTypes.ENUM('kutilmoqda', 'yuborildi', 'xato'), allowNull: false });
    if (!ust.urinish) await queryInterface.addColumn('telegram_xabar', 'urinish', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 });
    if (!ust.keyingi) await queryInterface.addColumn('telegram_xabar', 'keyingi', { type: DataTypes.DATE, allowNull: true });
    if (!ust.fayl) await queryInterface.addColumn('telegram_xabar', 'fayl', { type: DataTypes.BLOB('medium'), allowNull: true });
    if (!ust.fayl_nomi) await queryInterface.addColumn('telegram_xabar', 'fayl_nomi', { type: DataTypes.STRING(120), allowNull: true });
    if (!ust.yuborildi_vaqt) await queryInterface.addColumn('telegram_xabar', 'yuborildi_vaqt', { type: DataTypes.DATE, allowNull: true });
    const idx = await queryInterface.showIndex('telegram_xabar');
    if (!idx.some(i => i.name === 'idx_telegram_xabar_navbat')) await queryInterface.addIndex('telegram_xabar', ['holat', 'keyingi'], { name: 'idx_telegram_xabar_navbat' });
  },
  async down(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    await queryInterface.removeIndex('telegram_xabar', 'idx_telegram_xabar_navbat').catch(() => {});
    for (const c of ['urinish', 'keyingi', 'fayl', 'fayl_nomi', 'yuborildi_vaqt']) await queryInterface.removeColumn('telegram_xabar', c).catch(() => {});
    await queryInterface.sequelize.query("UPDATE telegram_xabar SET holat = 'xato' WHERE holat = 'kutilmoqda'");
    await queryInterface.changeColumn('telegram_xabar', 'holat', { type: DataTypes.ENUM('yuborildi', 'xato'), allowNull: false });
  },
};
