import assert from 'node:assert/strict';
import {byId} from '../public/assets/teams.js';
import {cardInfo, CARD_RULESET} from '../public/assets/render.js';

const luffy = byId.get('luffy');
assert.equal(cardInfo(luffy, 2, 1).design, 'select');
assert.equal(cardInfo(luffy, 16, 1).design, 'archive');
assert.equal(cardInfo(byId.get('harry-potter'), 12, 1).design, 'archive');

const secret = cardInfo(byId.get('neji'), 82, CARD_RULESET);
assert.equal(secret.design, 'tcg');
assert.equal(secret.catalogNo, '301/300');
assert.equal(secret.cardNo, 301);
const signed = cardInfo(byId.get('pikachu'), 42, CARD_RULESET);
assert.equal(signed.catalogNo, '183/300');
assert.equal(signed.serial, '08/75');
assert.equal(signed.back, 'certificate');
assert.ok(signed.details.some(label => label.includes('模拟')));
console.log('Versioned card draws and catalogue numbering: OK');
