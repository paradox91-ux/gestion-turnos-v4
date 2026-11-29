/* Pruebas de compatibilidad: si fallan, la APK NO se publica.
   1) Los datos guardados por versiones anteriores se abren sin perder nada.
   2) Los códigos de licencia ya vendidos siguen funcionando. */
const {chromium}=require('playwright');
const path=require('path'), fs=require('fs');
const APP='file://'+path.resolve(__dirname,'../www/index.html');
const fx=n=>JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures',n),'utf8'));
const cod=fx('codigos.json');
const NOW=new Date('2026-11-20T11:00:00');
let fails=0;
const ok=(c,m)=>{console.log((c?'  OK   ':'  FALLA ')+m); if(!c) fails++;};

async function open(b,{data,trial,code,errs}){
  const ctx=await b.newContext({viewport:{width:390,height:844},locale:'es'});
  const p=await ctx.newPage();
  p.on('pageerror',e=>errs.push(e.message));
  await p.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
  await p.addInitScript(([data,trial,code])=>{try{
    if(data) localStorage.setItem('lacado-agenda-v1',JSON.stringify(data));
    localStorage.setItem('gissy-dev-v1','web-test');
    localStorage.setItem('gissy-trial-sync-v1','1');
    if(trial) localStorage.setItem('gissy-trial-v1',String(trial));
    if(code) localStorage.setItem('gissy-lic-v1',JSON.stringify([code]));
  }catch(e){}},[data,trial,code]);
  await p.clock.setFixedTime(NOW);
  await p.goto(APP); await p.waitForTimeout(700);
  return p;
}
const go=async(p,v)=>{await p.click(`[data-action="nav"][data-view="${v}"]`);await p.waitForTimeout(250);};

(async()=>{
  const b=await chromium.launch(); const errs=[];
  for(const [name,file] of [['datos de la versión actual','datos-actuales.json'],['datos de una versión muy antigua','datos-v1-antiguos.json']]){
    console.log('\n'+name);
    const d=fx(file), n=k=>(d[k]||[]).filter(Boolean).length;
    const p=await open(b,{data:d,errs});
    const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('lacado-agenda-v1')||'null'));
    ok(!!saved,'los datos siguen guardados');
    ok(saved&&saved.clients.filter(Boolean).length===n('clients'),'clientas: '+n('clients'));
    ok(saved&&saved.services.filter(Boolean).length===n('services'),'servicios: '+n('services'));
    ok(saved&&saved.appts.filter(Boolean).length===n('appts'),'citas: '+n('appts'));
    for(const v of ['calendario','clientas','ajustes','inicio']) await go(p,v);
    await p.click('[data-action="nav"][data-view="ajustes"]'); await p.click('[data-action="set-go"][data-sub="reportes"]'); await p.waitForTimeout(300);
    ok(await p.locator('.set-sub h1').innerText().then(t=>/reportes/i.test(t)),'Reportes abre sin errores');
    await p.context().close();
  }
  console.log('\nlicencias ya vendidas (prueba ya vencida)');
  const trial=new Date('2026-08-01T10:00:00').getTime();
  async function licInfo(code){
    const p=await open(b,{data:fx('datos-actuales.json'),trial,code,errs});
    await go(p,'ajustes'); await p.click('[data-action="set-go"][data-sub="licencia"]'); await p.waitForTimeout(300);
    const estado=await p.locator('.set-info').first().innerText();
    await p.click('[data-action="set-back"]'); await p.waitForTimeout(200);
    const locks=await p.locator('.set-lock').allInnerTexts();
    await p.context().close(); return {estado,locks};
  }
  let r=await licInfo(cod.premium_formato_anterior);
  ok(/Plan Premium activo/.test(r.estado),'un código del formato anterior sigue siendo Premium');
  ok(!r.locks.some(t=>/★/.test(t)),'Premium: sin funciones bloqueadas');
  r=await licInfo(cod.basico);
  ok(/Plan Básico activo/.test(r.estado),'un código Básico activa el plan Básico');
  ok(r.locks.filter(t=>/★ Premium/.test(t)).length===3,'Básico: Reportes, Recuperación y Reservas bloqueadas');
  {
    const p=await open(b,{data:fx('datos-actuales.json'),trial:new Date('2026-11-10T10:00:00').getTime(),code:null,errs});
    await go(p,'ajustes'); await p.click('[data-action="set-go"][data-sub="licencia"]'); await p.waitForTimeout(300);
    await p.locator('.plan').nth(1).locator('summary').click();
    await p.fill('#lic-code-full',cod.basico);
    await p.click('[data-action="lic-activate"][data-plan="full"]'); await p.waitForTimeout(500);
    const t=await p.locator('.set-sub').locator('xpath=..').innerText();
    ok(/código del plan Básico en la tarjeta Premium/.test(t),'código Básico en la tarjeta Premium: aviso claro');
    await p.context().close();
  }
  // pantalla de licencia según el estado de la clienta
  async function licPage(code){
    const p=await open(b,{data:fx('datos-actuales.json'),trial,code,errs});
    await go(p,'ajustes'); await p.click('[data-action="set-go"][data-sub="licencia"]'); await p.waitForTimeout(300);
    const t=await p.locator('.set-sub').locator('xpath=..').innerText(); const campos=await p.locator('textarea').count();
    await p.context().close(); return {t,campos};
  }
  r=await licPage(cod.premium_formato_anterior);
  ok(!/Pasa a Premium/.test(r.t)&&!/Solicitar licencia/.test(r.t),'Premium activo: sin tarjetas de venta');
  ok(/Renovar o extender/.test(r.t)&&r.campos===1,'Premium activo: renovación discreta y un solo campo de código');
  r=await licPage(cod.basico);
  ok(/Pasa a Premium/.test(r.t)&&!/Solicitar licencia/.test(r.t),'Básico activo: invitación a Premium');
  { // código Básico cargado mientras la prueba sigue: el estado debe decir que el plan está activado
    const p=await open(b,{data:fx('datos-actuales.json'),trial:new Date('2026-11-10T10:00:00').getTime(),code:cod.basico,errs});
    await go(p,'ajustes');
    ok(/Básico/.test(await p.locator('.set-row[data-sub="licencia"]').innerText()),'Ajustes: la fila Licencia muestra el plan Básico');
    await p.click('[data-action="set-go"][data-sub="licencia"]'); await p.waitForTimeout(300);
    const t=await p.locator('.set-sub').locator('xpath=..').innerText();
    ok(/Plan Básico activado/.test(t)&&!/Prueba gratuita\nPlan/.test(t),'Con la prueba en curso y código Básico: «Plan Básico activado»');
    await p.screenshot({path:'/tmp/lic-activado.png',fullPage:true});
    await p.context().close();
  }
  r=await licPage(cod.premium_por_vencer);
  ok(/Tu plan vence en 5 días/.test(r.t)&&/Renovar plan Premium/i.test(r.t),'Por vencer (5 días): aviso de renovación grande');
  r=await licPage(cod.basico_por_vencer);
  ok(/Tu plan vence en 5 días/.test(r.t)&&/Pasa a Premium/.test(r.t),'Básico por vencer: renovación grande e invitación a Premium');
  const pv=await open(b,{data:fx('datos-actuales.json'),trial,code:null,errs});
  ok(await pv.evaluate(()=>document.body.classList.contains('fading')),'sin código y con la prueba vencida: la app se va apagando');
  await pv.context().close();
  ok(errs.length===0,'sin errores de JavaScript'+(errs.length?': '+errs[0]:''));
  await b.close();
  console.log(fails?`\n${fails} FALLA(S)`:'\nTodo en orden');
  process.exit(fails?1:0);
})();
