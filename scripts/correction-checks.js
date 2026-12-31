'use strict';
// Synthetic transitions across multiple polls. These use the project page and in-memory worker.
const assert = require('node:assert/strict');
const { logger, withLibs } = require('./harness');
const F = require('./fixtures/sfkc');
module.exports = async function corrections({ check, build, open, openFold, byClass, text, tick }) {
  async function desk(a, opts) {
    const p = open(a, opts);
    await p.go('#g=nfl:' + F.ID);
    return p;
  }
  async function send(p, a, at) {
    p.S.A = a;
    p.now = at * 1000;
    a.desk.asOf = new Date(p.now).toISOString();
    await tick(p, 10000);
  }
  await check('Wallet: a partial buy waits for confirmation and alerts exactly once across retries', async () => {
    const s = await logger('recovered-book', { env: { EVERY: '1' } });
    try {
      const scan = async (alerts, ok) => {
        s.app['/api/alerts'] = { asOf: new Date(s.clock).toISOString(), minutes: 180, wallets: 1, ok, alerts };
        for (let k = 0; k < 6; k++) await s.run();
      };
      await s.post('/subscribe', { endpoint: 'https://web.push.apple.com/test' });
      await scan([], ['synthetic']);
      const buy = { id: 'add1', w: 'synthetic', last: s.now() - 15, title: 'Away at home', cat: 'NFL',
        whale: 'Example', added: 65000, stake: 130000, paid: .45, cur: .46, outcome: 'Home', cond: 'home', lean: 'for' };
      const counts = () => ['sent', 'alerts', "notes WHERE kind='whale'", "signals WHERE setup='whale_add'"]
        .map(table => s.all('SELECT COUNT(*) n FROM ' + table)[0].n);
      await scan([{ ...buy, bookPartial: true }], []);
      assert.deepEqual(counts(), [0, 0, 0, 0]);
      await scan([buy], ['synthetic']);
      await scan([buy], ['synthetic']);
      assert.deepEqual(counts(), [1, 1, 1, 1]);
    } finally { s.done(); }
  });
  async function injury(kind) {
    const s = await logger('change' + kind, { env: { EVERY: '1' } });
    try {
      const t = s.now() - 90, start = t + 4000, event = F.EV;
      const poll = async (tag, date) => {
        s.app['/api/sports'] = { t: s.now(), games: [], feeds: { nfl: true }, teams: ['nfl|SF'], covered: ['nfl|SF'],
          inj: [{ id: 'nfl|SF|one', name: 'One', team: 'SF', lg: 'nfl', event, start, tag, t: date, hi: 5, lo: 2, mid: .56 }] };
        await s.run();
      };
      const legacy = kind === 'legacy';
      await poll(legacy ? 'Out' : 'Questionable', t);
      if (legacy) s.db.exec('UPDATE inj SET et = NULL');
      for (let i = 0; i < 2; i++) await poll(legacy ? 'Active' : 'Out', legacy ? t - 3600 : kind === 'tie' ? t : undefined);
      assert.equal(s.all('SELECT tag FROM inj')[0].tag, 'Out');
      assert.equal(s.all('SELECT * FROM injlog').length, legacy ? 0 : 1);
      assert.equal(s.all("SELECT * FROM notes WHERE kind='injury'").length, legacy || kind === 'undated' ? 0 : 1);
      if (!legacy) {
        await poll('Active', t);
        assert.equal(s.all('SELECT tag FROM inj')[0].tag, 'Out');
        await poll('Active', s.now());
        assert.equal(s.all('SELECT tag FROM inj')[0].tag, 'Active');
      }
    } finally { s.done(); }
  }
  for (const mode of ['tie', 'undated', 'legacy']) await check('Injury chronology: ' + mode, () => injury(mode));
  await check('A newer authoritative overtime scoreboard can correct a premature final', async () => {
    const end = await build('final', { score: { a: 17, b: 17 }, period: 4 });
    const p = await desk(end);
    const ot = await build('live', { score: { a: 17, b: 20 }, period: 5 });
    const t = end.at + 60;
    Object.assign(ot.desk.times, { score: t, summary: t, quote: t });
    await send(p, ot, t);
    assert.doesNotMatch(text(p.els.gDesk, 'sb-top'), /Final/);
    assert.match(text(p.els.gDesk, 'sb-rows'), /20/);
    await send(p, end, t + 20);
    assert.doesNotMatch(text(p.els.gDesk, 'sb-top'), /Final/);
  });
  await check('Score, summary and quote have independent clocks', async () => {
    const a = await build('live'), p = await desk(a), end = await build('final');
    const t = a.at + 10;
    Object.assign(end.desk.times, { score: t, summary: a.at - 30, quote: a.at - 20 });
    await send(p, end, t);
    assert.match(text(p.els.gDesk, 'sb-top'), /Final/);
    assert.match(text(p.els.gDesk, 'sb-rows'), /20/);
    assert.doesNotMatch((await openFold(p, 'mkt')).textContent, /Buy now/);
  });
  await check('A slow local clock still ages server observations and rejects actual future quotes', async () => {
    const a = await build('live'), p = await desk(a, { now: (a.at - 30) * 1000 });
    const m = await openFold(p, 'mkt');
    assert.match(m.textContent, /Sell now all/);
    assert.equal(byClass(await openFold(p, 'scn'), 'scn-acts').length, 1);
    p.now += 50000;
    await tick(p, 10000);
    assert.doesNotMatch(m.textContent, /Sell now all/);
    const b = await build('live');
    b.desk.times.quote += 15;
    const q = await desk(b);
    assert.doesNotMatch((await openFold(q, 'mkt')).textContent, /Sell now all/);
  });
  await check('An ordinary play preserves a hypothetical score, a period change clears it', async () => {
    const a = await build('live'), p = await desk(a), box = await openFold(p, 'scn');
    const row = byClass(box, 'scn-acts')[0].all.find(e => e.attrs && e.attrs['aria-label'] === 'Add a score for SF');
    p.tap(row, 'Touchdown'); await p.drain();
    const b = structuredClone(a);
    b.desk.plays.list.push({ ...b.desk.plays.list.at(-1), id: 'next', text: 'Pass incomplete', key: null });
    await send(p, b, a.at + 10);
    assert.match(text(box, 'scn-score'), /What if SF 12/);
    b.desk.period++;
    await send(p, b, a.at + 20);
    assert.doesNotMatch(text(box, 'scn-score'), /What if/);
  });
  await check('Alert management survives delays and unusable quotes without enabling execution', async () => {
    for (const mode of ['delay', 'empty', 'old']) {
      const a = await build('live', mode === 'delay' ? { status: 'STATUS_DELAYED' } : {});
      const side = a.desk.market.a;
      if (mode === 'empty') side.bid = side.ask = null;
      if (mode === 'old') a.desk.times.quote -= 65;
      const mem = { 'ce-rules': JSON.stringify([{ id: 'watch', event: F.EV, ticker: side.ticker, side: 'a', name: 'SF',
        title: 'SF', op: 'bid<=', price: .25, created: a.at - 50, fired: null, remote: false, rev: 1 }]) };
      const p = await desk(a, { mem }), m = await openFold(p, 'mkt');
      assert.match(m.textContent, /Your alert/);
      assert.ok(m.all.some(e => e.tagName === 'A' && e.href === '#m=' + F.EV));
      assert.doesNotMatch(m.textContent, /Sell now all|Buy now all|straight back/);
    }
  });
  await check('Eight replay slots count games, while keeping both contract histories', async () => {
    const a = await build('live'), old = {};
    for (let i = 1; i <= 7; i++) old['nfl:' + i] = { mk: 'prev', p: [], at: a.at - i * 120 };
    const mem = { 'ce-obs-v1': JSON.stringify(old) };
    await desk(a, { mem });
    const records = JSON.parse(mem['ce-obs-v1']);
    assert.equal(Object.keys(records).length, 8);
    assert.ok(Object.keys(old).every(k => records[k]));
    for (const side of ['a', 'b']) assert.ok(mem['ce-obs-v1'].includes(a.desk.market[side].ticker));
  });
  await check('Drive detail remains scoped to observed plays while the scoreboard leads', async () => {
    const a = (await build('live', { score: { a: 12, b: 10 } })).desk;
    assert.equal(a.drives.list[0].points, 3);
    assert.equal(a.stats.a.rz.points, 3);
    assert.ok(a.drives.lagging);
  });
  await check('A correction within a drive credits the final field goal only', async () => withLibs({}, async lib => {
    const t = lib('desk')._test;
    const plays = [0, 6, 0, 3].map((n, id) => ({ id: String(id + 1), awayScore: n, homeScore: 0, start: { down: 1, yardsToEndzone: 9 } }));
    const s = { drives: { previous: [{ id: 'one', team: { id: '1' }, plays, result: 'FG' }] } };
    const r = t.readDrives(s, { a: { id: '1', score: 3 }, b: { id: '2', score: 0 } });
    assert.equal(r.list[0].points, 3);
    assert.equal(t.redZone(r, 'a').points, 3);
    assert.equal(t.redZone(r, 'a').td, 0);
  }));
  await check('Withdrawal and duplicate bout rows preserve the UFC result and live state', async () => {
    const event = 'KXUFCFIGHT-26DEC29REDGRN', date = '2026-12-29T19:00:00Z';
    const markets = ['RED','GRN'].map(n => ({ ticker: event + '-' + n, event_ticker: event, yes_sub_title: n, occurrence_datetime: date, status: 'active' }));
    const run = (state, description, ids) => withLibs({ kget: async () => ({ markets }), getJson: async () => ({ events: [{ date,
      competitions: ids.map(id => ({ id, competitors: ['GRN','RED'].map(displayName => ({ athlete: { displayName } })), status: { type: { state, description } } })) }] }) },
    async lib => (await lib('ufc').board()).games[0]);
    assert.match((await run('post', 'Fighter withdrawal', [1])).text, /withdraw/i);
    assert.equal((await run('in', null, [1, 1])).state, 'live');
    assert.equal((await run('in', null, [1, 2])).state, 'upcoming');
  });
  await check('Contradictory simultaneous reports are visible and order independent', async () => {
    const g = require('../assets/game');
    const row = status => ({ status, id: '9', name: 'A', team: 'a', reported: 100 });
    for (const pair of [['Active', 'Out'], ['Questionable', 'Out'], ['Out', 'Active'], ['Out', 'Questionable']]) {
      const [r] = g.availability(pair.map(row)).list;
      assert.match(r.label, /conflict/i);
      assert.match(r.label, /Out/);
      assert.ok(!g.isOut(r));
    }
  });
  await check('Unknown series terms never imply a standard fee or a priced opportunity', async () => {
    const api = F.net({ phase: 'live' });
    const real = global.fetch; global.fetch = F.fetchStub();
    try {
      await withLibs({ ...api, now: () => ATlive(), kget: async (route, q) => route.startsWith('/series/') ? {} : api.kget(route, q) },
        async lib => {
          const sports = lib('sports');
          const f = await sports.seriesFee('KXNFLGAME');
          assert.equal(f.mult, null);
          const d = await sports.detail('nfl', F.EV);
          assert.equal(d.feeMult, null);
          assert.equal(d.read.side, null);
          assert.match(d.read.title, /fee schedule unavailable/i);
          assert.equal(d.makerFee, null);
          assert.equal(d.fees, null);
        });
    } finally { global.fetch = real; }
    function ATlive() { return (F.KICK + 57 * 60) * 1000; }
  });
  await check('Two consecutive stale books cannot erase the previous quote time', async () => {
    const a = await build('live'), p = await desk(a);
    const box = await openFold(p, 'mkt');
    assert.match(box.textContent, /Sell now all/);
    for (const dt of [5, 10, 15]) {
      const b = structuredClone(a);
      b.desk.times.quote = b.desk.market.at = a.at + dt - 12;
      await send(p, b, a.at + dt);
      assert.equal(/Sell now all/.test(box.textContent), dt === 15);
    }
  });
  await check('Unverified and nonstandard fees on the calculator and journal', async () => {
    for (const rate of [null, 2]) {
      const a = await build('live');
      a.detail.feeMult = rate;
      const p = open(a); await p.go('#m=' + F.EV);
      assert.equal(/fee schedule unavailable/i.test(p.els.calcOut.textContent), rate === null);
      p.els.actTrade.click();
      const inputs = p.inputs(p.els.sheetIn);
      p.type(inputs[0], 50); p.type(inputs[1], 100);
      p.tap(p.els.sheetIn, 'Save position');
      const saved = p.read('journal') || [];
      if (rate === null) {
        assert.equal(saved.length, 1);
        assert.equal(saved[0].feeUnknown, true); assert.equal(saved[0].fee,null); assert.equal(saved[0].cost,null);
        await p.go('#positions');
        assert.match(p.els.jSum.textContent,/excluded from the totals/);
        assert.doesNotMatch(p.els.jSum.textContent,/NaN/);
      }
      else { assert.equal(saved.length, 1); assert.equal(saved[0].fee, 3.50); }
    }
  });
  await check('Only a supported schedule with a positive numeric rate verifies', async () => {
    for (const [type, raw, expected] of [['quadratic', true, null], ['flat', 1, null], ['quadratic', 0, null],
        ['quadratic_with_maker_fees', '1.25', 1.25], ['quadratic', 1, 1]]) {
      await withLibs({ kget: async () => ({ series: { fee_type: type, fee_multiplier: raw } }) }, async lib => {
        const f = await lib('sports').seriesFee('test');
        assert.equal(f.mult, expected);
        assert.equal(f.maker, expected === null ? null : expected === 1.25);
        assert.equal(f.verified, expected !== null);
      });
    }
  });
  await check('An uncertain related leg cannot consume a buy before the next complete scan', async () => {
    const s = await logger('legRetry', { env: { EVERY: '1' } });
    try {
      const buy = { id: 'leg', w: 'w', last: s.now(), title: 'Fixture', cat: 'NFL', whale: 'Test', added: 65000,
        stake: 130000, paid: .45, cur: .46, outcome: 'Home', cond: 'home', lean: 'for' };
      const scan = async alerts => {
        s.app['/api/alerts'] = { asOf: new Date(s.clock).toISOString(), minutes: 180, wallets: 1, ok: ['w'], alerts };
        for (let i = 0; i < 6; i++) await s.run();
      };
      await scan([]); buy.last = s.now() - 164*60;
      await scan([{ ...buy, seriesUnsure: true }]);
      assert.equal(s.all('SELECT * FROM sent').length, 0);
      await scan([buy]); await scan([buy]);
      assert.equal(s.all('SELECT * FROM alerts').length, 1);
      assert.match(JSON.parse(s.one("SELECT body FROM notes WHERE kind='whale'").body).body,/Bought 170 min ago/);
      assert.equal(s.all("SELECT * FROM signals WHERE setup='whale_add'").length, 1);
    } finally { s.done(); }
  });
  await check('A cancelled UFC bout cannot trigger the next favourite', async () => {
    const s = await logger('cancelCard', { env: { EVERY: '1' } });
    try {
      const first = { lg:'ufc', card:'26DEC28', event:'KXUFCFIGHT-26DEC28AAABBB', state:'upcoming',
        start:s.now()+7200, at:'A', bt:'B', an:'AAA', bn:'BBB', ab:.60, aa:.62, bb:.38, ba:.40, aq:50, bq:50 };
      const next = { ...first, event:'KXUFCFIGHT-26DEC28CCCDDD', start:first.start+1800, at:'C', bt:'D', an:'CCC', bn:'DDD' };
      for (const step of [first, { ...first, state:'closing', h:'canceled' }]) {
        s.app['/api/sports'] = { t:s.now(), games:[step, next], inj:[] };
        await s.run();
      }
      assert.equal(s.all("SELECT * FROM signals WHERE setup='ufc_fav'").length, 0);
    } finally { s.done(); }
  });
  await check('A later observation from one source can worsen a tied designation without inventing a conflict', async () => {
    const a = await build('live'), p = await desk(a);
    const box = await openFold(p, 'match');
    for (const [i, key] of ['questionable', 'out', 'questionable'].entries()) {
      const b = structuredClone(a);
      b.desk.people.a = [{id:'one',name:'Q Test',pos:'QB',source:'ESPN injury report', key,
        label:key === 'out' ? 'Out' : 'Questionable',kind:1,reported:a.at-60,observed:a.at+10*i}];
      await send(p,b,a.at+10*i);
      if (i) { assert.match(box.textContent,/Q Test.{0,20}Out/); assert.doesNotMatch(box.textContent,/Conflicting reports/); }
    }
  });
  await check('An offline exchange alone does not change the hypothetical score', async () => {
    const a=await build('live'), p=await desk(a), box=await openFold(p,'scn');
    p.tap(byClass(box,'scn-acts')[0].all.find(e => e.attrs && e.attrs['aria-label']==='Add a score for SF'),'Touchdown');
    await p.drain();
    const b=await build('live',{market:false});
    await send(p,b,a.at+10);
    assert.match(text(box,'scn-score'),/What if SF 12/);
  });
  await check('A plays-first update preserves completed drive detail with a warning', async () => {
    const a=await build('live',{score:{a:6,b:3}});
    assert.deepEqual(a.desk.drives.list.slice(0,3).map(r=>r.points),[3,7,3]);
    assert.equal(a.desk.drives.playsAhead,true);
  });
  await check('A failed fee refresh preserves a labelled reference only and bounds retries', async () => {
    let time = F.KICK * 1000, calls = 0, rate = 1.75;
    await withLibs({now: () => time, kget: async () => {
      calls++; if (rate === null) throw new Error('mock outage');
      return {series:{fee_type:'quadratic', fee_multiplier:rate}};
    }}, async lib => {
      const read = () => lib('sports').seriesFee('KXNFLGAME');
      const verified = await read();
      assert.equal(verified.mult, 1.75);
      time += 21601000; rate = null;
      for (let i=0; i<10; i++) {
        const f = await read();
        assert.equal(f.verified,false);
        assert.equal(f.mult,null);
        assert.equal(f.previous.mult,1.75);
        assert.equal(f.previous.checked,verified.checked);
      }
      assert.equal(calls,2);
      time += 16000; rate = 2;
      assert.equal((await read()).mult,2);
    });
  });
  await check('Migration learns the two-day-old report date, then records a same-date Out once', async () => {
    const s = await logger('migration-date', {env:{EVERY:'1'}});
    try {
      const t = s.now()-172800, start = s.now()+4*3600;
      const feed = async tag => {
        s.app['/api/sports']={t:s.now(),games:[],feeds:{nfl:true},inj:[{t,id:'nfl|SF|qb',lg:'nfl',event:F.EV,
          name:'A Player',team:'SF',teamName:'SF',vs:'KC',tag,hi:7,lo:3,start}]};
        await s.run();
      };
      await feed('Questionable');
      s.db.exec('UPDATE inj SET et=NULL');
      for (let i=0;i<30;i++) await feed('Questionable');
      assert.equal(s.one('SELECT et FROM inj').et,t);
      await feed('Out'); await feed('Out'); await feed('Active');
      assert.equal(s.one('SELECT tag FROM inj').tag,'Out');
      assert.equal(s.one("SELECT COUNT(*) n FROM notes WHERE kind='injury'").n,1);
      assert.equal(s.one("SELECT COUNT(*) n FROM signals WHERE setup='injury_news'").n,0);
    } finally { s.done(); }
  });
  const ufcBoard = (state, description, periods, status='active') => {
    const event = 'KXUFCFIGHT-26DEC29REDGRN', date = '2026-12-29T19:00:00Z';
    const markets = ['RED','GRN'].map(n=>({ticker:event+'-'+n,event_ticker:event,yes_sub_title:n,occurrence_datetime:date,status}));
    return withLibs({kget:async()=>({markets}),getJson:async()=>({events:[{date,competitions:periods.map(period=>({
      id:11,competitors:['GRN','RED'].map(displayName=>({athlete:{displayName}})), status:{period,type:{state,description}}}))}]})},
      async lib=>(await lib('ufc').board()).games[0]);
  };
  await check('UFC post status is insufficient for postponed or suspended bouts, and a closed book alone proves nothing', async () => {
    for (const reason of ['Postponed','Suspended','Delayed']) {
      const row = await ufcBoard('post',reason,[1]);
      assert.ok(row.halt); assert.match(row.text,new RegExp(reason,'i'));
    }
    assert.ok((await ufcBoard('post',null,[],'closed')).halt);
    assert.equal((await ufcBoard('post','Final',[3])).state,'closing');
  });
  await check('UFC duplicate live rounds retain live state without inventing a round',async()=>{
    const g=await ufcBoard('in','In Progress',[2,3]);
    assert.equal(g.state,'live'); assert.equal(g.period,null); assert.equal(g.text,'Under way');
  });
  await check('Two sources must actually converge to clear a tied conflict on an open desk',async()=>{
    const a=await build('live'), p=await desk(a), box=await openFold(p,'match'), G=require('../assets/game');
    const cases=[['Questionable','Questionable'],['Questionable','Out'],['Out'],['Out','Out']];
    for (const [i,statuses] of cases.entries()) {
      const b=structuredClone(a);
      b.desk.people.a=G.availability(statuses.map((status,j)=>({id:'76',name:'Two Sources',team:'a',status,
        source:['ESPN game summary','ESPN injury report'][j],event:j?null:F.ID,reported:a.at-100,observed:a.at+i*10}))).list;
      await send(p,b,a.at+i*10);
      if (i===1 || i===2) assert.match(box.textContent,/Conflicting reports/);
      if (i===3) { assert.doesNotMatch(box.textContent,/Conflicting reports/); assert.match(box.textContent,/Two Sources.{0,20}Out/); }
    }
  });
  await check('What-if score survives the first listing for the same game',async()=>{
    const a=await build('live',{market:false}),p=await desk(a),box=await openFold(p,'scn');
    p.tap(byClass(box,'scn-acts')[0].all.find(e=>e.attrs && e.attrs['aria-label']==='Add a score for SF'),'Touchdown');
    await p.drain(); await send(p,await build('live'),a.at+10);
    assert.match(text(box,'scn-score'),/What if SF 12/);
  });
  await check('Opposite leg without a price never falls back to a new ungrouped wallet identity',async()=>withLibs({},async lib=>{
    const A=lib('alerts'), ev='nfl-den-kc-2026-12-28', w={w:'synthetic',name:'Test'};
    const row={status:'OPEN',condition_id:'c1',outcome_index:0,outcome:'Denver',opposite_outcome:'Kansas City',
      current_size:120000,avg_price:.5,current_price:.55,event_slug:ev,slug:ev,title:'Denver vs. Kansas City'};
    const opposite={...row,outcome_index:1,outcome:'Kansas City',opposite_outcome:'Denver',current_size:500};
    const buy={id:'synthetic|c1|0',main:true,ev,cat:'NFL',outcome:'Denver',added:60000,shares:120000,paid:.5,last:42};
    const ids=new Set();
    for (const price of [null,.45,.45]) {
      const held=[];
      const group=A.group(w,[{...buy}],[{...opposite,current_price:price},row],held);
      for(const a of group) ids.add(a.id);
      assert.ok(group.length || held.length);
    }
    assert.deepEqual([...ids],['synthetic|'+ev]);
  }));
  await check('Injuries are opt-in per phone, scoped, grouped and independent from wallet and research alerts',async()=>{
    const s=await logger('selective',{env:{EVERY:'1'}});
    try {
      const game=F.EV, second='KXNBAGAME-26DEC27HOUATL', start=s.now()+10800;
      const feed=async rows=>{
        s.app['/api/sports']={t:s.now(),games:[],teams:['nfl|SF'],covered:['nfl|SF'],feeds:{nfl:true,nba:true},
          roster:{'nfl|SF':rows.map(i=>i.name)},inj:rows};
        const r=await s.run(); assert.ok(!r.fanoutError && !r.sharedError && !r.brainError,JSON.stringify(r));
      };
      const row=(name,tag,extra)=>({t:s.now(),id:'nfl|SF|'+name,lg:'nfl',name,team:'SF',teamName:'SF',
        event:game,vs:'KC',start,tag,hi:6,lo:4,...extra});
      await feed([]);
      const ep=i=>'https://web.push.apple.com/Phone'+i;
      const settings=[];
      for(let i=0;i<3;i++) {
        const endpoint=ep(i);
        const {body}=await s.post('/subscribe',{endpoint,research:i===0});
        assert.equal(body.injuries,false);
        settings.push({endpoint,gen:body.gen,injuryRev:0,injuries:true,games:i===2?[second]:[game]});
        if(i) assert.equal((await s.post('/prefs',settings[i])).status,200);
      }
      const latest=async i=>(await s.post('/latest',{endpoint:ep(i),v:2})).body.notes;
      await feed([row('A','Questionable'),row('B','Doubtful'),row('Early','Out',{start:s.now()+98*3600}),
        row('Late','Out',{start:s.now()-1}),row('Minor','Out',{hi:2}),row('Halted','Out',{h:'postponed'})]);
      assert.equal(s.all("SELECT id FROM notes WHERE kind='injury'").length,0);
      await feed([row('A','Out'),row('B','Out')]);
      assert.deepEqual(s.all("SELECT endpoint FROM jobs WHERE id LIKE 'w:%'").map(x=>x.endpoint),[ep(1)]);
      const notes=await latest(1);
      assert.equal(notes.length,1); assert.match(notes[0].body,/A Out, B Out/); assert.doesNotMatch(notes[0].body,/price/i);
      assert.deepEqual(await latest(0),[]); assert.deepEqual(await latest(2),[]);
      assert.deepEqual((await s.get('/latest')).notes,[]);
      assert.equal((await s.post('/prefs',settings[1])).status,409);
      assert.equal((await s.post('/prefs',{...settings[1],injuries:false,injuryRev:1})).status,200);
      assert.deepEqual(await latest(1),[]);
      await feed([row('A','Out'),row('B','Out')]);
      assert.deepEqual(s.all("SELECT id FROM jobs WHERE done IS NULL AND endpoint=?",ep(1)),[]);
      assert.equal((await s.post('/prefs',{...settings[1],injuryRev:1})).status,409);
      assert.equal((await s.post('/prefs',{...settings[1],injuryRev:2,gen:'expired'})).status,409);
      await feed([]); await feed([]);
      assert.equal(s.one("SELECT COUNT(*) n FROM injlog WHERE now='Off the report'").n,6);
      assert.equal(s.one("SELECT COUNT(*) n FROM notes WHERE kind='injury'").n,1);
      const wallet={id:'wallet-note',kind:'whale',title:'An independent wallet alert',t:s.now()};
      s.db.prepare('INSERT INTO notes(id,t,kind,body) VALUES (?,?,?,?)').run(wallet.id,wallet.t,wallet.kind,JSON.stringify(wallet));
      for (const i of [0,1,2]) assert.deepEqual((await latest(i)).map(n=>n.id),[wallet.id]);
    } finally {s.done();}
  });
  await check('Only opted-in watch and open journal game IDs sync. Reload, closing, and opt-out preserve research',async()=>{
    const s=await logger('pref-page');
    try {
      await s.run();
      const endpoint='https://web.push.apple.com/GameSettings';
      await s.post('/subscribe',{endpoint,research:true});
      const mem={'ce-sub':endpoint,'ce-watch':JSON.stringify({[F.EV]:{title:'Private'},KXATP:{}}),
        'ce-journal':JSON.stringify([{event:'KXNBAGAME-26DEC27HOUATL',status:'open',qty:99},
          {event:'KXNBAGAME-26DEC27NYKCHI',status:'won'}])};
      const create=async()=>{const p=require('./harness').page({mem,endpoint,log:s,hash:'#alerts'});await p.drain();return p;};
      const prefs=async()=>(await s.post('/rules/list',{endpoint})).body;
      let p=await create();
      assert.deepEqual((await prefs()).games,[]);
      p.tap(p.els.pBox,'Injury alerts: off');await p.drain();
      assert.deepEqual((await prefs()).games,['KXNBAGAME-26DEC27HOUATL',F.EV]);
      assert.equal((await prefs()).research,true);
      p=await create(); assert.match(p.els.pBox.textContent,/Injury alerts: on/);
      mem['ce-journal']='[]'; p.view.fire('storage',{key:'ce-journal'}); await p.drain();
      assert.deepEqual((await prefs()).games,[F.EV]);
      p.tap(p.els.pBox,'Injury alerts: on'); await p.drain();
      const after=await prefs(); assert.deepEqual(after.games,[]); assert.equal(after.injuries,false); assert.equal(after.research,true);
    } finally {s.done();}
  });
  await check('Cancellation between an actual finish and the next bout is skipped, a suspension blocks',async()=>{
    for (const h of ['canceled','suspended']) {
      const s=await logger('middle-'+h,{env:{EVERY:'1'}});
      try {
        const card='26DEC28',t=s.now();
        const games=['AAABBB','CCCDDD','EEEFFF'].map((id,i)=>({card,lg:'ufc',event:'KXUFCFIGHT-'+card+id,
          state:'upcoming',start:t+1800*i,at:id+'A',bt:id+'B',an:id+'A',bn:id+'B',ab:.60,aa:.62,bb:.38,ba:.40,aq:50,bq:50}));
        const tick=async()=>{s.app['/api/sports']={t:s.now(),games,inj:[]};await s.run();};
        await tick(); games[1].state='closing'; games[1].h=h; await tick();
        assert.equal(s.one('SELECT COUNT(*) n FROM signals').n,0);
        games[0].state='closing';await tick();await tick();
        assert.deepEqual(s.all("SELECT event FROM signals WHERE setup='ufc_fav'").map(r=>r.event),h==='canceled'?[games[2].event]:[]);
      } finally {s.done();}
    }
  });
  await check('Fee outage before expiry keeps terms temporarily, blocks later paper checks and records the gap',async()=>{
    let at=F.KICK*1000,calls=0;
    await withLibs({now:()=>at,kget:async()=>{if (++calls>1) throw Error('offline');return {series:{fee_type:'quadratic',fee_multiplier:1.25}};}},
      async lib=>{
        const read=()=>lib('sports').seriesFee('KXNFLGAME');
        const first=await read(); at+=18001000;assert.equal((await read()).checked,first.checked);assert.equal(calls,2);
        at+=3600000;assert.equal((await read()).mult,null);
      });
    const s=await logger('skipped-fees',{env:{EVERY:'1'}});
    try{
      s.app['/api/sports']={t:s.now(),games:[{lg:'nfl',event:F.EV,start:s.now()+1800,state:'upcoming',
        fm:null,at:'A',bt:'B',aa:.4,ab:.38,f10:[30000,0]}],inj:[]};
      const note=await s.run();
      assert.equal(note.signals.skippedFees,2);assert.equal((await s.get('/status')).skippedFees,2);
      assert.equal(s.one('SELECT COUNT(*) n FROM signals').n,0);
    }finally{s.done();}
  });
};
