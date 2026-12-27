'use strict';

/* KPI OYLIK (2026-12-27) — agent va super agent (supervayzer) oyligi. Mantiq: utils/kpiOylik.utils.js,
   qarorlar: ../KPI-tahlil.md (5–7 bo'limlar).
   - agent_qarz_surat — har agentning mijozlari qarzi (kunlik surat; kun davomida oxirgi qiymat yoziladi).
     Oy oxiridagi qarz bonusi shu suratdan olinadi (balans tarixi saqlanmaydi).
   - oylik_hisob      — "oyni yopish": har agent / super agent natijasi qotiriladi (keyingi vozvrat o'zgartirmasin).
   - oylik_qoshimcha  — admin qo'lda qo'shgan summa (super agentning boshqa hudud gaz xarajati va h.k.).
   Sozlamalar (stavkalar, foizlar) — mavjud `sozlama` jadvalida 'kpi_*' kalitlari bilan. */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const jadvallar = (await queryInterface.showAllTables()).map(t => (typeof t === 'object' ? t.tableName : t));

    if (!jadvallar.includes('agent_qarz_surat')) {
      await queryInterface.createTable('agent_qarz_surat', {
        id:        { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        agent_id:  { type: DataTypes.INTEGER, allowNull: false },
        sana:      { type: DataTypes.DATEONLY, allowNull: false },
        qarz:      { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
        kredit_limit: { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
      });
      await queryInterface.addIndex('agent_qarz_surat', ['agent_id', 'sana'], { name: 'uq_agent_qarz_surat', unique: true });
    }

    if (!jadvallar.includes('oylik_hisob')) {
      await queryInterface.createTable('oylik_hisob', {
        id:          { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        oy:          { type: DataTypes.STRING(7), allowNull: false },
        agent_id:    { type: DataTypes.INTEGER, allowNull: false },
        rol:         { type: DataTypes.ENUM('agent', 'super'), allowNull: false },
        jami:        { type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
        tafsilot:    { type: DataTypes.TEXT('medium'), allowNull: false },
        yopgan_id:   { type: DataTypes.INTEGER, allowNull: true },
        yopgan_nomi: { type: DataTypes.STRING(100), allowNull: true },
        createdAt:   { type: DataTypes.DATE, allowNull: false },
        updatedAt:   { type: DataTypes.DATE, allowNull: false },
      });
      await queryInterface.addIndex('oylik_hisob', ['oy', 'agent_id'], { name: 'uq_oylik_hisob', unique: true });
    }

    if (!jadvallar.includes('oylik_qoshimcha')) {
      await queryInterface.createTable('oylik_qoshimcha', {
        id:            { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        oy:            { type: DataTypes.STRING(7), allowNull: false },
        agent_id:      { type: DataTypes.INTEGER, allowNull: false },
        summa:         { type: DataTypes.DECIMAL(18, 2), allowNull: false },
        izoh:          { type: DataTypes.STRING(500), allowNull: false },
        kiritgan_id:   { type: DataTypes.INTEGER, allowNull: true },
        kiritgan_nomi: { type: DataTypes.STRING(100), allowNull: true },
        createdAt:     { type: DataTypes.DATE, allowNull: false },
        updatedAt:     { type: DataTypes.DATE, allowNull: false },
      });
      await queryInterface.addIndex('oylik_qoshimcha', ['oy', 'agent_id'], { name: 'idx_oylik_qoshimcha' });
    }
  },
  async down(queryInterface) {
    await queryInterface.dropTable('oylik_qoshimcha').catch(() => {});
    await queryInterface.dropTable('oylik_hisob').catch(() => {});
    await queryInterface.dropTable('agent_qarz_surat').catch(() => {});
  },
};
