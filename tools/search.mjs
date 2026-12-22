// The names people type find the right team, school or character.
import assert from 'node:assert/strict';
import {findTeams} from '../public/assets/search.js';
import {teams} from '../public/assets/teams.js';

const first = {
  湖人: 'lakers', 小牛: 'mavericks', 库里: 'warriors', 国米: 'inter', 皇马: 'realmadrid', 红魔: 'manutd', barca: 'barca', 'BARÇA': 'barca',
  'real madrid': 'realmadrid', mich: 'michigan', 北大: 'pku', tsinghua: 'tsinghua', '4中': 'sizhong', 首师大附中: 'cnuhs', 国安: 'guoan', 大连: 'dalian',
  哈利波特: 'harry-potter', 路飞: 'luffy', 悟空: 'goku', 小八: 'hachiware', 鲁班: 'luban7', '赫敏 Q版': 'hermione-kawaii',
};
for (const [typed, id] of Object.entries(first)) assert.equal((findTeams(typed)[0] || {}).id, id, `searching ${typed}`);
assert.deepEqual(findTeams('英超').map(team => team.id), ['manutd', 'liverpool']);
assert.equal(findTeams('神奇宝贝').length, teams.filter(team => team.group === 'pokemon').length);
assert.equal(findTeams('没有这个队').length, 0);
assert.equal(findTeams('   ').length, 0);
// Everyone can be found by the Chinese name on the card.
for (const team of teams) assert.ok(findTeams(team.cn, teams.length).some(found => found.id === team.id), `${team.id} is not found by ${team.cn}`);
console.log(`Search finds all ${teams.length} themes by name, and the common nicknames: OK`);
