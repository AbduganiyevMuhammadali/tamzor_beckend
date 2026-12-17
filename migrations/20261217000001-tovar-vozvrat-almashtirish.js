'use strict';

/* TOVAR: VOZVRAT VA ALMASHTIRISH RUXSATI (2026-12-17) — admin paneldagi tovar formasida ikki belgi.
   vozvrat_mumkin       — mobil ilovada sotuvdan shu tovarni vozvrat qilish mumkinmi (savdoQaytarish)
   almashtirish_mumkin  — shu tovarni qaytarib o'rniga boshqa tovar berish mumkinmi (savdoAlmashtirish; o'rniga istalgan tovar)
   Ikkalasi standart YONIQ (eski holat saqlanadi). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const ust = await queryInterface.describeTable('tovar');
    if (!ust.vozvrat_mumkin) await queryInterface.addColumn('tovar', 'vozvrat_mumkin', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true });
    if (!ust.almashtirish_mumkin) await queryInterface.addColumn('tovar', 'almashtirish_mumkin', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true });
  },
  async down(queryInterface) {
    const ust = await queryInterface.describeTable('tovar');
    if (ust.vozvrat_mumkin) await queryInterface.removeColumn('tovar', 'vozvrat_mumkin');
    if (ust.almashtirish_mumkin) await queryInterface.removeColumn('tovar', 'almashtirish_mumkin');
  },
};
