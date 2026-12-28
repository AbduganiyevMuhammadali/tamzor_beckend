const { DataTypes, Model } = require('sequelize');
const sequelize = require('../db/db-sequelize');

/* Agent xarajati (2026-12-16) — migrations/20261216000001, mantiq: utils/agentXarajat.utils.js */
class AgentXarajatModel extends Model {}
AgentXarajatModel.init({
  id:               { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  mobil_id:         { type: DataTypes.STRING(64), allowNull: true, unique: true },
  agent_id:         { type: DataTypes.INTEGER, allowNull: false },
  agent_nomi:       { type: DataTypes.STRING(150), allowNull: true },
  kategoriya:       { type: DataTypes.STRING(50), allowNull: false },
  summa:            { type: DataTypes.DECIMAL(18, 2), allowNull: false, get() { return parseFloat(this.getDataValue('summa') || 0); } },
  izoh:             { type: DataTypes.STRING(500), allowNull: false },
  chek_rasm:        { type: DataTypes.STRING(255), allowNull: true },
  sana:             { type: DataTypes.DATE, allowNull: false },
  holat:            { type: DataTypes.ENUM('kutilmoqda', 'tasdiqlangan', 'rad_etildi', 'bekor_qilindi'), allowNull: false, defaultValue: 'kutilmoqda' },
  tasdiqlagan_id:   { type: DataTypes.INTEGER, allowNull: true },
  tasdiqlagan_nomi: { type: DataTypes.STRING(100), allowNull: true },
  tasdiq_vaqt:      { type: DataTypes.DATE, allowNull: true },
  tasdiq_izoh:      { type: DataTypes.STRING(500), allowNull: true },
  rad_sababi:       { type: DataTypes.STRING(500), allowNull: true },
  kassa_yozuv_id:   { type: DataTypes.INTEGER, allowNull: true },
  // 2026-12-28: tasdiqlangan xarajatni bekor qilish / tahrirlash (migrations/20261228000002)
  bekor_sababi:      { type: DataTypes.STRING(500), allowNull: true },
  bekor_qilgan_id:   { type: DataTypes.INTEGER, allowNull: true },
  bekor_qilgan_nomi: { type: DataTypes.STRING(100), allowNull: true },
  bekor_vaqt:        { type: DataTypes.DATE, allowNull: true },
  tahrir_soni:       { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, { sequelize, modelName: 'AgentXarajatModel', tableName: 'agent_xarajat', timestamps: true });

module.exports = AgentXarajatModel;
