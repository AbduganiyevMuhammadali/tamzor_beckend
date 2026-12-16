'use strict';

/* AGENT XARAJATI (2026-12-16) — agent qo'lidagi naqddan (topshiradigan pulidan) qilgan xarajati (yoqilg'i, ovqat ...).
   Mobil ilovada kiritiladi (toifa, summa, izoh majburiy, chek ixtiyoriy) → 'kutilmoqda'. Web (moliya 'approve') tasdiqlasa —
   kassa jurnaliga chiqim {agent_id, kassa_id NULL, 'naqt', manba_tur 'agent_xarajat'}: agent majburiyati kamayadi va
   xarajat Moliya → Xarajatlar ro'yxatiga tushadi. Rad — sabab bilan. Agent bekor qila olmaydi. (utils/agentXarajat.utils.js) */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const jadvallar = (await queryInterface.showAllTables()).map(t => (typeof t === 'object' ? t.tableName : t));
    if (jadvallar.includes('agent_xarajat')) return;
    await queryInterface.createTable('agent_xarajat', {
      id:               { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      mobil_id:         { type: DataTypes.STRING(64), allowNull: true, unique: true },
      agent_id:         { type: DataTypes.INTEGER, allowNull: false },
      agent_nomi:       { type: DataTypes.STRING(150), allowNull: true },
      kategoriya:       { type: DataTypes.STRING(50), allowNull: false },
      summa:            { type: DataTypes.DECIMAL(18, 2), allowNull: false },
      izoh:             { type: DataTypes.STRING(500), allowNull: false },
      chek_rasm:        { type: DataTypes.STRING(255), allowNull: true },
      sana:             { type: DataTypes.DATE, allowNull: false },
      holat:            { type: DataTypes.ENUM('kutilmoqda', 'tasdiqlangan', 'rad_etildi'), allowNull: false, defaultValue: 'kutilmoqda' },
      tasdiqlagan_id:   { type: DataTypes.INTEGER, allowNull: true },
      tasdiqlagan_nomi: { type: DataTypes.STRING(100), allowNull: true },
      tasdiq_vaqt:      { type: DataTypes.DATE, allowNull: true },
      tasdiq_izoh:      { type: DataTypes.STRING(500), allowNull: true },
      rad_sababi:       { type: DataTypes.STRING(500), allowNull: true },
      kassa_yozuv_id:   { type: DataTypes.INTEGER, allowNull: true },
      createdAt:        { type: DataTypes.DATE, allowNull: false },
      updatedAt:        { type: DataTypes.DATE, allowNull: false },
    });
    await queryInterface.addIndex('agent_xarajat', ['agent_id', 'holat'], { name: 'idx_agent_xarajat_agent' });
    await queryInterface.addIndex('agent_xarajat', ['holat', 'sana'], { name: 'idx_agent_xarajat_holat' });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('agent_xarajat').catch(() => {});
  },
};
