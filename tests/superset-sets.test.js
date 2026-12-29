// Headless regression test: node tests/superset-sets.test.js
// Requires Playwright (npm install playwright) and a Chromium browser.
const fs = require('fs'), http = require('http'), path = require('path'), assert = require('assert');
function loadPlaywright() {
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright',
    '/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright',
    '/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core'].filter(Boolean);
  for (const t of tries) { try { return require(t); } catch (e) {} }
  throw new Error('Playwright not found. Install playwright or set PLAYWRIGHT_MODULE.');
}
const { chromium } = loadPlaywright();
const root = path.resolve(process.env.WORKGYM_ROOT || path.join(__dirname, '..'));
const appFile = process.env.APP ? path.resolve(process.env.APP) : path.join(root, 'index.html');
const planName = 'gym-2026-12-17-5week-v5.json';
const plan = JSON.parse(fs.readFileSync(path.join(root, 'plans', planName), 'utf8'));
let checks = 0;
function eq(actual, expected, label) { assert.deepStrictEqual(actual, expected, label); checks++; }
function ok(actual, label) { assert.ok(actual, label); checks++; }

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  let f = u.pathname === '/' ? appFile : path.join(root, decodeURIComponent(u.pathname));
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
  let data = fs.readFileSync(f);
  if (f === appFile) data = Buffer.from(data.toString().replace(/\nwgBoot\(\);/, '\nwgBoot();\nwindow.__ev=s=>eval(s);'));
  const types = { '.html':'text/html', '.json':'application/json', '.js':'text/javascript', '.png':'image/png' };
  res.writeHead(200, {'Content-Type': types[path.extname(f)] || 'application/octet-stream'});
  res.end(data);
});

let browser;
async function session(opts, fn) {
  const ctx = await browser.newContext({serviceWorkers:'block', timezoneId:'America/Anchorage', viewport:{width:412,height:900}});
  const errors = [];
  try {
    await ctx.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'));
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    const ev = s => page.evaluate(code => window.__ev(code), s);
    await ev("wgEnterProfile({id:'adam',name:'Adam',builtin:true}); $('welcomeView').classList.remove('active')");
    await page.evaluate(({p,o}) => {
      window.__plan = o.custom || p;
      window.__ev('applyImportedPlan(window.__plan)');
      if (o.checkin) window.__ev('writeHistory(' + JSON.stringify([{date:new Date().toISOString(),day:'W2-4',sets:[],checkin:{next:o.checkin}}]) + ')');
      if (o.deload) window.__ev('startDeload(7)');
      document.querySelector('.day-btn[data-key="' + (o.day || 'W2-5') + '"]').click();
    }, {p:plan,o:opts});
    const preview = () => page.evaluate(() => Array.from(document.querySelectorAll('#exerciseList .ex-card[data-index]')).map(c => {
      const n = c.querySelector('.preview-adj-note');
      return {sets:Number(c.querySelector('[data-set-preview], .ex-meta').textContent.split('×')[0]),
        note:n ? n.textContent : '', red:c.classList.contains('ss-red')};
    }));
    const state = () => ev("({i:currentExIndex,set:currentSet,total:Number(($('setInfo').textContent.match(/of\\s+(\\d+)/)||[])[1]),label:$('setInfo').textContent,note:$('adjNote').textContent,noteVisible:$('adjNote').style.display!=='none',active:$('workoutView').classList.contains('active'),rest:restRemaining,restActive:$('restOverlay').classList.contains('active'),restNext:$('restNext').textContent})");
    const start = async () => {
      await ev("$('startWorkout').click()");
      if (opts.light) await ev("$('readyLight').click()");
      else await ev("$('readySkip').click()");
    };
    await fn({page,ev,preview,state,start});
    eq(errors, [], 'no browser errors');
  } finally { await ctx.close(); }
}

async function full(name, opts, expected) {
  await session(opts, async ({page,ev,preview,state,start}) => {
    const day = plan.days.find(d => d.key === (opts.day || 'W2-5'));
    if (opts.checkin && !opts.deload) {
      await page.locator('#applyCheckin').click();
      eq(await page.locator('#applyCheckin').textContent(), 'Applied ✓', name + ': check-in applied');
      eq(await ev('pendingAdj.checkin'), opts.checkin, name + ': preview preserves pending check-in');
    }
    const previewExpected=opts.light ? [3,2,3,3,2,2,4] : expected;
    const pre = await preview();
    eq(pre.map(x => x.sets), previewExpected, name + ': day preview');
    day.exercises.forEach((e,i) => {
      if (e.superset) ok(pre[i].red, name + ': red superset preview ' + e.name);
      if (previewExpected[i] !== e.sets && !opts.deload) ok(pre[i].note.includes(previewExpected[i] + ' sets today (plan ' + e.sets + ')'), name + ': preview note ' + e.name + ': ' + pre[i].note);
      if (!e.superset && previewExpected[i] === e.sets) eq(pre[i].note, '', name + ': unchanged preview ' + e.name);
    });
    await start();
    const performed = day.exercises.map(() => 0);
    for (let k=0; k<100; k++) {
      const st = await state();
      if (!st.active) break;
      const i=st.i, e=day.exercises[i];
      performed[i]++;
      eq(st.total, expected[i], name + ': ' + e.name + ' set ' + st.set + ' display');
      eq(st.set, performed[i], name + ': ' + e.name + ' sequence');
      if (expected[i] !== e.sets && !opts.deload) {
        ok(st.noteVisible && (st.note.includes(expected[i] + ' sets today (plan ' + e.sets + ')')) || (opts.light && st.noteVisible && st.note.includes('Light day: ' + expected[i] + ' of ' + e.sets + ' sets')), name + ': initial/ongoing note ' + e.name + ': ' + st.note);
      }
      if (k < 100) await ev("$('doneSet').click()");
      const next=await state();
      if (!next.active) break;
      if (e.superset) {
        const partner = day.exercises.findIndex((x,j)=>j>i && x.superset===e.superset);
        if (partner>=0) {
          eq(next.i, partner, name + ': switch to superset partner');
          eq(next.rest, 15, name + ': 15 second switch');
        } else {
          const group=day.exercises.map((x,j)=>x.superset===e.superset?j:-1).filter(j=>j>=0);
          const remaining=group.find(j=>performed[j]<expected[j]);
          if (remaining!==undefined) {
            eq(next.i,remaining,name+': return for next superset round');
            eq(next.rest,Math.max(...group.map(j=>day.exercises[j].rest)),name+': rest after pair');
          } else {
            group.forEach(j=>eq(performed[j],expected[j],name+': pair completes together'));
            eq(next.i,group[group.length-1]+1,name+': next exercise after pair');
          }
        }
      }
    }
    eq(performed,expected,name+': completed sets');
    eq(await ev("$('summary').classList.contains('active')"),true,name+': workout finished');
    eq(await ev('currentPlan.days'),plan.days,name+': plan data unchanged');
    console.log('PASS ' + name + ': ' + expected.join(', '));
  });
}

(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try {
   const executablePath=process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome')?'/usr/bin/google-chrome':undefined);
   browser=await chromium.launch({executablePath,args:['--no-sandbox']});
   await full('(a, d) no check-in',{},[3,2,3,3,2,2,4]);
   await full('(b, d) arms +1',{checkin:{arms:1}},[3,2,3,3,3,3,4]);
   await full('(c) deload',{deload:true},[2,1,2,2,1,1,2]);
   // Deload rounds 2*0.6=1 and 3*0.6=2; 4*0.6=2.
   const w5=plan.days.find(d=>d.key==='W5-5');
   await full('(c) planned deload day',{day:'W5-5'},(function(){
     return w5.exercises.map(e=>e.superset?Math.max(...w5.exercises.filter(x=>x.superset===e.superset).map(x=>x.sets)):e.sets);
   })());
   await full('light day',{light:true},[2,1,2,2,1,1,3]);
   await full('chest +1 reaches first chest exercise only',{checkin:{chest:1}},[4,2,3,3,2,2,4]);
   await full('shoulders +1 raises partner',{checkin:{shoulders:1}},[3,2,4,4,2,2,4]);
   await full('shoulders -1 matched upward',{checkin:{shoulders:-1}},[3,2,2,2,2,2,4]);

   await session({checkin:{arms:1}},async({ev,state,preview,start,page})=>{
     await page.locator('#applyCheckin').click();
     await start();
     await ev("currentExIndex=2; currentSet=1; endRest(); updateWorkoutUI()");
     // First screen is checked directly after starting below as well.
     await ev("addSetToday()");
     eq(await ev('[exAt(2).sets,exAt(3).sets]'),[4,4],'extra set raises both superset partners');
     ok((await state()).noteVisible,'extra-set note visible');
     await ev("currentExIndex=0; updateWorkoutUI(); addSetToday()");
     eq(await ev('[exAt(0).sets,exAt(1).sets]'),[4,2],'non-superset extra set stays individual');
     eq(await ev('[checkinDeltaFor(4),checkinDeltaFor(5)]'),[1,0],'check-in delta still targets only first muscle exercise');
     await ev("swaps[2]={name:'Cable Chest Fly'}; updateWorkoutUI()");
     eq(await ev('[exAt(2).sets,exAt(3).sets]'),[4,4],'swapped exercise remains matched');
     await ev("saveState(); $('workoutView').classList.remove('active'); sessionAdj={}; checkResume()");
     eq(await ev('[exAt(2).sets,exAt(3).sets,exAt(4).sets,exAt(5).sets]'),[4,4,3,3],'resumed workout keeps matched counts');
   });
   await session({checkin:{arms:1}},async({ev,state,page})=>{
     await page.locator('#applyCheckin').click();
     await page.locator('#exerciseList .ex-card[data-index="5"]').click();
     const st=await state();
     eq(st.label.replace(/\s+/g,' ').trim().replace(/^Set\s*/,'Set '), 'Set 1 of 3','direct start shows adjusted first set');
     ok(st.noteVisible && st.note==='3 sets today (plan 2)','direct start shows partner note');
     ok(await page.locator('#currentExName').evaluate(e=>e.classList.contains('ss-red')),'red workout superset highlight');
   });
   await session({},async({ev,preview})=>{
     await ev('startDeload(7)');
     eq((await preview()).map(x=>x.sets),[2,1,2,2,1,1,2],'starting deload refreshes preview');
     await ev('endDeload()');
     eq((await preview()).map(x=>x.sets),[3,2,3,3,2,2,4],'ending deload refreshes preview');
   });

   // Short sessions: cap first, then match retained partners; removed exercises do not increase work.
   const custom={name:'Future plan',mode:'gym',days:[{key:'W2-5',name:'Future',exercises:[
     {name:'Incline Dumbbell Press',sets:1,reps:'8-10',rest:60,superset:'A',main:true},
     {name:'Seated Cable Row',sets:4,reps:'8-10',rest:60,superset:'A',main:true},
     {name:'Leg Press',sets:2,reps:'8-10',rest:60,superset:'A',main:true},
     {name:'Squat',sets:2,reps:'8-10',rest:60,main:true},
     {name:'Bench Press',sets:1,reps:'8-10',rest:60,superset:'B',main:true},
     {name:'Deadlift',sets:4,reps:'8-10',rest:60,superset:'B'},
     {name:'Biceps Curl',sets:1,reps:'8-10',rest:60,superset:'C'}
   ]}]};
   await session({custom},async({ev})=>{
     eq(await ev('getCurrentDay().exercises.map((e,i)=>previewExercise(i).sets)'),[4,4,4,2,4,4,1],'future plan and three-exercise superset');
     await ev("startShortSession()");
     const a=await ev('sessionAdj');
     ok(a.short,'short session active');
     eq(await ev('[0,1,2,3,4,6].map(i=>exAt(i).sets)'),[a.shortSets,a.shortSets,a.shortSets,2,1,1],'short-session cap precedes matching');
     eq(await ev('supersetGroup(0)'),null,'short sessions retain straight-set flow');
   });


   await session({},async({ev,page})=>{
     const files=fs.readdirSync(path.join(root,'plans')).filter(f=>f.endsWith('.json'));
     let days=0;
     for(const f of files){
       const p=JSON.parse(fs.readFileSync(path.join(root,'plans',f),'utf8'));
       if(!Array.isArray(p.days))continue;
       const bad=await page.evaluate(p=>{
         window.__future=p;
         return window.__ev("(function(){currentPlan=window.__future; const bad=[]; for(const d of currentPlan.days){currentDayKey=d.key; for(const adj of [{},{deload:true},{light:true},{checkin:{arms:1,chest:-1,shoulders:1}},{short:true,shortSets:2,keep:d.exercises.map((e,i)=>i)},{extra:{0:2}}]){sessionAdj=adj; const before=JSON.stringify(currentPlan); const base=d.exercises.map((e,i)=>+applyAdj(exAtBase(i),i).sets); d.exercises.forEach((e,i)=>{let want=base[i]; if(e.superset)d.exercises.forEach((x,j)=>{if(x.superset===e.superset)want=Math.max(want,base[j]);}); if(+exAt(i).sets!==want)bad.push([d.key,i,adj,exAt(i).sets,want]);}); if(before!==JSON.stringify(currentPlan))bad.push('mutated');}} return bad;})()");
       },p);
       eq(bad,[],f+': all days and adjustment combinations');
       days+=p.days.length;
     }
     console.log('PASS all bundled plans: ' + files.length + ' files, ' + days + ' days, 6 adjustment modes');
     await ev("currentPlan=JSON.parse(JSON.stringify(homePlan));");
     eq(await ev("builtinPlan('home').mode || 'home'"),'home','home mode');
     await ev("setMode('home')");
     eq(await ev('currentMode'),'home',"internal home mode key");
     ok((await page.locator('#btnModeHome').textContent()).includes('Bands & Bodyweight'),'Bands & Bodyweight label');
   });
   console.log('ALL ' + checks + ' CHECKS PASSED');
 } finally {
   if(browser)await browser.close();
   await new Promise(r=>server.close(r));
 }
})().catch(e=>{console.error(e);server.close();process.exit(1);});
