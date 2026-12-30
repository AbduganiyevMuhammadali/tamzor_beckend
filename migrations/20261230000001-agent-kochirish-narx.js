'use strict';

/* 2026-12-30: agentdan agentga ko'chirish — qator qiymati AGENTNING O'Z SOTUV NARXIDA (yuk berish bilan bir xil,
   75ff921). agent_kochirish_qator.narx — qabul qiluvchi agentning sotuv narxi (hujjat yozilgan paytdagi),
   summa = dona × narx. tannarx ustuni qoladi: tovar_register harakati (ombor qiymati) tannarxda yoziladi.
   Eski qatorlar: narx = tannarx (summa shu bilan yozilgan edi — o'zgarmaydi). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const ust = await queryInterface.describeTable('agent_kochirish_qator');
    if (!ust.narx) {
      await queryInterface.addColumn('agent_kochirish_qator', 'narx', {
        type: DataTypes.DECIMAL(18, 2), allowNull: false, defaultValue: 0, after: 'tannarx',
      });
      await queryInterface.sequelize.query('UPDATE agent_kochirish_qator SET narx = tannarx');
    }
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('agent_kochirish_qator', 'narx').catch(() => {});
  },
};
