'use strict';

const isPackId = (value) => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,30}$/.test(value);
const isPackList = (value) => Array.isArray(value) && [...value].every(isPackId);

module.exports = { isPackId, isPackList };
