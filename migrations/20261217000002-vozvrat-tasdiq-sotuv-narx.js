'use strict';

/* 2026-12-17:
   1) VOZVRAT / ALMASHTIRISH — ADMIN TASDIG'I. Agent (diller emas) mobil vozvrati va almashtirishi 'kutilmoqda'
      bo'lib saqlanadi; ombor, mijoz balansi, kassa, KPI va Telegram faqat admin tasdiqlaganda.
      Eski yozuvlar — 'tasdiqlangan' (standart).
   2) TOVAR SOTUV NARXI — tovar formasidagi narx; kirimda tannarx va sotuv narx ustunlariga avtomatik qo'yiladi. */
const TASDIQ = (DataTypes) => ({
  holat:            { type: DataTypes.ENUM('kutilmoqda', 'tasdiqlangan', 'rad_etildi'), allowNull: false, defaultValue: 'tasdiqlangan' },
  tasdiqlagan_id:   { type: DataTypes.INTEGER, allowNull: true },
  tasdiqlagan_nomi: { type: DataTypes.STRING(120), allowNull: true },
  tasdiq_vaqt:      { type: DataTypes.DATE, allowNull: true },
  rad_sababi:       { type: DataTypes.STRING(500), allowNull: true },
});

module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    for (const jadval of ['savdo_qaytarish', 'savdo_almashtirish']) {
      const ust = await queryInterface.describeTable(jadval);
      for (const [nom, tur] of Object.entries(TASDIQ(DataTypes))) {
        if (!ust[nom]) await queryInterface.addColumn(jadval, nom, tur);
      }
      try { await queryInterface.addIndex(jadval, ['holat'], { name: `${jadval}_holat_idx` }); } catch (e) { /* bor */ }
    }
    const tv = await queryInterface.describeTable('tovar');
    if (!tv.sotuv_narx) await queryInterface.addColumn('tovar', 'sotuv_narx', { type: DataTypes.DECIMAL(18, 2), allowNull: true });
  },
  async down(queryInterface) {
    for (const jadval of ['savdo_qaytarish', 'savdo_almashtirish']) {
      try { await queryInterface.removeIndex(jadval, `${jadval}_holat_idx`); } catch (e) { /* yo'q */ }
      const ust = await queryInterface.describeTable(jadval);
      for (const nom of ['holat', 'tasdiqlagan_id', 'tasdiqlagan_nomi', 'tasdiq_vaqt', 'rad_sababi']) {
        if (ust[nom]) await queryInterface.removeColumn(jadval, nom);
      }
    }
    const tv = await queryInterface.describeTable('tovar');
    if (tv.sotuv_narx) await queryInterface.removeColumn('tovar', 'sotuv_narx');
  },
};
