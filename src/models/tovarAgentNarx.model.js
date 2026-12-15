const { DataTypes, Model } = require('sequelize');
const sequelize = require('../db/db-sequelize');

/* Agentning alohida (chakana) narxi — migrations/20261215000002. (tovar_id, agent_id) yagona.
   Viloyat narxidan ustun (utils/narx.utils agentNarxXaritasi). Narx bo'sh bo'lsa qator o'chiriladi. */
class TovarAgentNarxModel extends Model {}
TovarAgentNarxModel.init({
  id:        { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tovar_id:  { type: DataTypes.INTEGER, allowNull: false },
  agent_id:  { type: DataTypes.INTEGER, allowNull: false },
  narx: {
    type: DataTypes.DECIMAL(18, 2), allowNull: false,
    get() { const v = this.getDataValue('narx'); return v == null ? null : parseFloat(v); },
  },
  user_id:   { type: DataTypes.INTEGER, allowNull: true },
  user_nomi: { type: DataTypes.STRING(100), allowNull: true },
}, { sequelize, modelName: 'TovarAgentNarxModel', tableName: 'tovar_agent_narx', timestamps: true });

module.exports = TovarAgentNarxModel;
