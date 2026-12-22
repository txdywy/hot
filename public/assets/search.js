// Finds teams, schools and characters by any name people call them: the Chinese and
// English names, nicknames, city, league, series, and the everyday words below.
import {groups, teams} from './teams.js?v=h964fcc729912bcf6f915800f';

// What fans type that is not already in the team's own names.
const alsoCalled = {
  lakers: '洛杉矶湖人 紫金军团 科比 詹姆斯 东契奇', celtics: '波士顿凯尔特人 绿军 塔图姆', warriors: '金州勇士 旧金山 库里 gsw',
  bulls: '芝加哥公牛 乔丹', heat: '迈阿密热火 韦德', knicks: '纽约尼克斯 布伦森 nyk', mavericks: '达拉斯独行侠 小牛 诺维茨基',
  spurs: '圣安东尼奥马刺 邓肯 文班亚马 文班', shougang: '北京队 首钢男篮 shougang beijing', guangdong: '广东队 华南虎 guangdong tigers',
  duke: '杜克蓝魔', unc: '北卡罗来纳 教堂山 柏油脚 unc', kentucky: '肯塔基野猫 uk', kansas: '堪萨斯松鸦鹰 ku', villanova: '维拉诺瓦野猫',
  indiana: '印第安纳 iu', iastate: '爱荷华州立旋风 isu', stanford: '史丹佛', harvard: '常春藤 ivy', yale: '常春藤 ivy',
  cal: '伯克利 加州伯克利 加大 ucb uc berkeley', gatech: '佐治亚理工黄蜂 乔治亚理工 gt', dartmouth: '常春藤 ivy', columbia: '哥大 常春藤 ivy', rpi: '伦斯勒理工学院',
  tsinghua: 'tsinghua thu', pku: 'peking university pku', bjut: 'bjut', bit: 'bit', cnu: 'cnu', ruc: 'ruc renmin', neu: 'neu northeastern',
  sizhong: '4中 bhsf', rdfz: 'rdfz', bj8: '8中', cnuhs: '首都师大附中',
  michigan: '密歇根狼獾 密西根 安娜堡', ohiostate: '俄亥俄州立七叶树 osu', alabama: '阿拉巴马红潮 bama', texas: '德克萨斯 得州 德州长角牛 奥斯汀 ut',
  vtech: '弗吉尼亚理工火鸡 vt', oklahoma: '俄克拉荷马捷足者 ou', kstate: '堪萨斯州立野猫 ksu',
  milan: '米兰 红黑军团 意甲', manutd: '曼彻斯特联 红魔 英超 mu', realmadrid: '皇家马德里 银河战舰 西甲', psg: '巴黎圣日耳曼 巴黎 法甲',
  barca: '巴塞罗那 梅西 红蓝军团 西甲', bayern: '拜仁慕尼黑 慕尼黑 德甲', liverpool: '红军 英超 安菲尔德', juventus: '尤文 祖文 斑马军团 意甲', inter: '国米 蓝黑军团 米兰 意甲',
  guoan: '国安 guoan 北京', dalian: '大连 yingbo 英博',
  sakuragi: '樱木', rukawa: '流川', mitsui: '三井', luffy: '路飞 草帽', zoro: '索隆', ace: '艾斯', chopper: '乔巴', robin: '罗宾',
  goku: '悟空 卡卡罗特', vegeta: '贝吉塔', chiikawa: '吉伊卡哇', hachiware: '小八猫', usagi: '乌萨奇 兔子', rakko: '海獭', kurimanju: '栗子馒头',
  'harry-potter': '哈利波特', 'severus-snape': '斯内普 教授', eevee: '伊布', pikachu: '比卡丘',
  libai: 'li bai', luban7: '鲁班', sunwukong: '猴子 孙悟空',
};
const groupAlso = {
  hoops: '美职篮', cba: '男篮', college: 'ncaa 大学', campus: '美国大学 藤校', cnu: '大学', hs: '中学 高中', gridiron: 'ncaa 橄榄球 大学',
  football: '足球 五大联赛 欧冠', csl: '足球 中超联赛', ultraman: '咸蛋超人', pokemon: '神奇宝贝 口袋妖怪 精灵宝可梦', slamdunk: '灌篮 篮球飞人 湘北',
  tsubasa: '足球小将 大空翼 足球', hogwarts: '霍格沃茨 哈利波特 魔法', yugioh: '游戏王 决斗', dragonball: '七龙珠 龙珠', onepiece: '航海王 海贼王 草帽团',
  naruto: '火影', demonslayer: '鬼灭', jujutsu: '咒术', hok: '王者 农药', genshin: '原神', chiikawa: '吉伊卡哇 奇卡哇', gta6: 'gta 侠盗飞车 六代',
};

// Letters without accents or case, and without the dots and hyphens in names, so
// barca finds BARÇA and 哈利波特 finds 哈利·波特.
export function plain(text) {
  let s = String(text).toLowerCase();
  if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return s.replace(/[·・.'’‘"“”\-_、，,!！()（）]/g, '');
}

let index = null;
function build() {
  const series = new Map(groups.map(([id, label, note]) => [id, `${label} ${note} ${groupAlso[id] || ''}`]));
  return teams.map((team, order) => {
    const names = [team.cn, team.short, team.name, team.nick, team.variant, alsoCalled[team.id]].concat(team.nicknames || []);
    return {
      team, order,
      // Names first: a hit there ranks over one in the city or the series.
      names: names.filter(Boolean).map(name => plain(name).replace(/\s+/g, ' ')),
      rest: plain([team.city, team.home, team.homeNick, team.mascot, series.get(team.group)].filter(Boolean).join(' ')),
    };
  });
}

// The best matches first. Every word typed must be found somewhere in one entry.
export function findTeams(query, limit = 60) {
  const typed = plain(query).trim();
  if (!typed) return [];
  if (!index) index = build();
  const words = typed.split(/\s+/);
  const joined = words.join('');
  const found = [];
  for (const entry of index) {
    let score = 0;
    for (const word of words) {
      let best = 0;
      for (const name of entry.names) {
        const tight = name.replace(/ /g, '');
        if (name === word || tight === joined) best = Math.max(best, 8);
        else if (name.indexOf(word) === 0) best = Math.max(best, 6);
        else if (name.indexOf(' ' + word) >= 0) best = Math.max(best, 5);
        // Two or three Latin letters inside a longer word are chance (ku in haruko).
        else if ((word.length > 2 || /[^\x00-\x7f]/.test(word)) && tight.indexOf(word) >= 0) best = Math.max(best, 4);
      }
      if (!best && (' ' + entry.rest).indexOf(' ' + word) >= 0) best = 2;
      else if (!best && /[^\x00-\x7f]/.test(word) && entry.rest.indexOf(word) >= 0) best = 1;
      if (!best) {
        score = 0;
        break;
      }
      score += best;
    }
    if (score) found.push([score, entry]);
  }
  found.sort((a, b) => b[0] - a[0] || a[1].order - b[1].order);
  return found.slice(0, limit).map(item => item[1].team);
}
