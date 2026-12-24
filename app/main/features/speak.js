'use strict';
// "반말|존댓말" 가운데 지금 말투를 고르고 {이름} 자리를 값으로 채운다.
const { isPolite } = require('../care/voices');
const choose = (config, pair, values = {}) => { const [casual, formal = casual] = pair.split('|'); return (isPolite(config) ? formal : casual).replace(/\{([\w가-힣]+)\}/g, (all, k) => (Object.hasOwn(values, k) ? String(values[k]) : all)); };
module.exports = { choose };
