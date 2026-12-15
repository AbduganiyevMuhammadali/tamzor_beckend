'use strict';

/* AGENT NARXI (2026-12-15) — viloyat narxi ustidan agentning alohida (chakana) narxi.
   Sotuvda: mijoz toifasi ro'yxati → agent narxi → agent viloyatining umumiy narxi → sotilmaydi (utils/narx.utils).
   (tovar_id, agent_id) yagona. Narx bo'sh bo'lsa qator saqlanmaydi (viloyat narxi ishlaydi). Faqat agentlar (diller emas). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const jadvallar = await queryInterface.showAllTables();
    if (jadvallar.map(t => (typeof t === 'object' ? t.tableName : t)).includes('tovar_agent_narx')) return;
    await queryInterface.createTable('tovar_agent_narx', {
      id:        { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tovar_id:  { type: DataTypes.INTEGER, allowNull: false },
      agent_id:  { type: DataTypes.INTEGER, allowNull: false },
      narx:      { type: DataTypes.DECIMAL(18, 2), allowNull: false },
      user_id:   { type: DataTypes.INTEGER, allowNull: true },
      user_nomi: { type: DataTypes.STRING(100), allowNull: true },
      createdAt: { type: DataTypes.DATE, allowNull: false },
      updatedAt: { type: DataTypes.DATE, allowNull: false },
    });
    await queryInterface.addIndex('tovar_agent_narx', ['tovar_id', 'agent_id'], { unique: true, name: 'uq_tovar_agent_narx' });
    await queryInterface.addIndex('tovar_agent_narx', ['agent_id'], { name: 'idx_tovar_agent_narx_agent' });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('tovar_agent_narx').catch(() => {});
  },
};
