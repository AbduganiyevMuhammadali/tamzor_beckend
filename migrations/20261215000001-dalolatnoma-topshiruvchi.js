'use strict';

/* DALOLATNOMA TOPSHIRUVCHISI (2026-12-15)
   Topshiruvchi — bitta umumiy shaxs (sozlama 'dalolatnoma_topshiruvchi', standart "Boltayev Xurshidbek";
   'dalolatnoma_topshiruvchi_imzo' — imzo rasmi yo'li, standart bo'sh). Admin web Sozlamalarda o'zgartiradi, o'chirib bo'lmaydi.
   avtolavka_hujjat.topshiruvchi_nomi / topshiruvchi_imzo — agent imzolagan paytdagi nusxa (keyin sozlama o'zgarsa ham
   imzolangan dalolatnomada eski ism va imzo qoladi). Avval imzolanganlarga standart ism yoziladi (imzosiz). */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { DataTypes } = Sequelize;
    const u = await queryInterface.describeTable('avtolavka_hujjat');
    if (!u.topshiruvchi_nomi) await queryInterface.addColumn('avtolavka_hujjat', 'topshiruvchi_nomi', { type: DataTypes.STRING(120), allowNull: true });
    if (!u.topshiruvchi_imzo) await queryInterface.addColumn('avtolavka_hujjat', 'topshiruvchi_imzo', { type: DataTypes.STRING(255), allowNull: true });
    await queryInterface.sequelize.query(
      "UPDATE avtolavka_hujjat SET topshiruvchi_nomi = 'Boltayev Xurshidbek' WHERE imzo_holat = 'imzolangan' AND topshiruvchi_nomi IS NULL");
  },
  async down(queryInterface) {
    const u = await queryInterface.describeTable('avtolavka_hujjat');
    for (const c of ['topshiruvchi_nomi', 'topshiruvchi_imzo']) if (u[c]) await queryInterface.removeColumn('avtolavka_hujjat', c);
  },
};
