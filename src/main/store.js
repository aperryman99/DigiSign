const Store = require('electron-store');
const { CONFIG_NAME, schema } = require('./storeSchema');

const store = new Store({ schema, name: CONFIG_NAME });

module.exports = store;
