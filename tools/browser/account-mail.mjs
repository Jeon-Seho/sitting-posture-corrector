import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { launchChrome } from './chrome.mjs'
import { until, delay } from './cdp.mjs'
// Synthetic responses only: this script never sends mail or connects an external identity.
// Start Vite with VITE_EMAIL_VERIFICATION_ENABLED=true and VITE_PASSWORD_RESET_ENABLED=true.
const [base,executable,artifactFolder]=process.argv.slice(2)
if(!artifactFolder)throw Error('Usage: node tools/browser/account-mail.mjs <Vite URL> <Chrome path> <artifacts folder>')
const artifacts=resolve(artifactFolder)
await mkdir(artifacts,{recursive:true})
const profile=await mkdtemp(artifacts+sep+'profile-')
const browser=await launchChrome({executable,port:19458,profile,artifactFolder:artifacts})
const c=browser.cdp
let registerCount=0,verified=false,linked=false,linkVerified=false,resetDone=false,resetChecked=false,passwordSet=true
const calls=[]
const view={user_id:'89',email:'synthetic@example.test',profile:{name:'합성 계정',age:30,occupation:'합성 시험'},today:'2026-11-16',access_token:'synthetic-access-token',token_type:'Bearer',expires_in:1800}
c.on('Fetch.requestPaused',async({requestId,request})=>{
 try{
 const path=new URL(request.url).pathname
 const body=request.postData ? JSON.parse(request.postData) : null
 calls.push({path,method:request.method,body})
 let code=200,value={}
 if(path.endsWith('/refresh')){code=401;value={code:'UNAUTHENTICATED',message:'authentication required'}}
 else if(path.endsWith('/email-verification/requests'))code=202
 else if(path.endsWith('/email-verification/confirm')){code=body.token==='N6P8AY'?204:410;verified=code===204}
 else if(path.endsWith('/password-reset/requests'))code=202
 // Codes only since 11/30 (plan 0101): a link token in the body is a contract error.
 else if(path.endsWith('/password-reset/validate')){code='token' in body?400:body.email===view.email&&body.code==='K7M4QX'?204:410;resetChecked=code===204}
 else if(path.endsWith('/password-reset/confirm')){assert.equal(resetChecked,true);assert.deepEqual([body.email,body.code],[view.email,'K7M4QX']);code=body.new_password==='synthetic-old-password'?400:204;value={code:'PASSWORD_REUSED'};resetDone=code===204}
 else if(path.endsWith('/register')){assert.equal(verified,true);registerCount++;value=view}
 else if(path.endsWith('/pending-link/verify')){linkVerified=true;code=204}
 else if(path.endsWith('/pending-link/confirm')){assert.equal(linkVerified,true);linked=true;value=view}
 else if(path.endsWith('/pending-link'))value={provider:'discord',email:view.email,verified:linkVerified}
 else if(path.endsWith('/auth/login'))value=view
 else if(path.endsWith('/auth/social'))value={password_set:passwordSet,providers:[{provider:'discord',available:true,linked:true}]}
 else if(path.endsWith('/workspace'))value={profile:view.profile,rules:{holdSeconds:3,recoverSeconds:3,realertSeconds:60,threshold:0.7},preferences:{alerts_on:true},consents:{optional_profile:true}}
 else if(path.endsWith('/records'))value={today:view.today,records:[]}
 else if(path.endsWith('/me'))value=view
 else if(path.endsWith('/baselines/current')){code=404;value={code:'NOT_FOUND'}}
 else if(path.endsWith('/logout'))code=204
 else throw Error('Unexpected API '+path)
 await c.call('Fetch.fulfillRequest',{requestId,responseCode:code,responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Cache-Control',value:'no-store'}],body:Buffer.from(code===204?'':JSON.stringify(value)).toString('base64')}).catch(error=>{if(!error.message.includes('Invalid InterceptionId'))throw error})
 }catch(error){browser.errors.push(error.message);await c.call('Fetch.failRequest',{requestId,errorReason:'Aborted'}).catch(()=>{})}
})
await c.call('Fetch.enable',{patterns:[{urlPattern:'*/api/*',requestStage:'Request'}]})
await c.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
const text=()=>c.evaluate('document.body.innerText')
const click=label=>c.invoke(`function(label){const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label||b.getAttribute('aria-label')===label);if(!b)throw Error('Missing button: '+label);b.click()}`,label)
const fill=(name,value)=>c.invoke(`function(name,value){const i=document.querySelector('input[name="'+name+'"]');if(!i)throw Error('Missing input: '+name);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,value);i.dispatchEvent(new Event('input',{bubbles:true}))}`,name,value)
const passwordState=name=>c.invoke(`function(name){const i=document.querySelector('input[name="'+name+'"]');return [i.type,i.value]}`,name)
const toggle=(label,action)=>c.invoke(`function(label,action){const b=[...document.querySelectorAll('button[aria-controls]')].find(b=>b.getAttribute('aria-label')===label+' '+action);if(!b)throw Error('Missing password toggle: '+label);b.click()}`,label,action)
const checkPasswordToggle=async(name,label,value)=>{
 assert.deepEqual(await passwordState(name),['password',value])
 await toggle(label,'보기')
 assert.deepEqual(await passwordState(name),['text',value])
 await toggle(label,'숨기기')
 assert.deepEqual(await passwordState(name),['password',value])
}
const newPasswordLogins=()=>calls.filter(({path,body})=>path.endsWith('/auth/login')&&body?.password==='synthetic-new-password').length
const wait=s=>until(async()=>(await text()).includes(s),s)
const settleSettingsThumb=()=>c.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
 const thumb=document.querySelector('.settings-section-thumb')
 Promise.allSettled(thumb.getAnimations().map(animation=>animation.finished)).then(()=>resolve(thumb.style.transform))
})))`)
const submit=()=>c.evaluate('document.querySelector("button[type=submit]").click()')
const navigate=async hash=>{
 await c.call('Page.navigate',{url:'about:blank'})
 await until(async()=>await c.evaluate('location.href')==='about:blank','previous page unloaded')
 await c.call('Page.navigate',{url:new URL(hash||'.',base).href})
}
try{
 await navigate('')
 await wait('비밀번호 찾기')
 await fill('password','synthetic-password')
 await checkPasswordToggle('password','비밀번호','synthetic-password')
 await browser.screenshot('login-password-toggle')
 await click('회원가입');await click('전체 동의');await submit();await wait('계정 정보')
 assert.equal(await c.evaluate('document.querySelector("input[name=age]").value'),'')
 await fill('email',view.email);await fill('password','synthetic-new-password');await checkPasswordToggle('password','비밀번호','synthetic-new-password')
 await fill('name',view.profile.name);await fill('age','30');await fill('occupation','합성 시험');await submit()
 await wait('회원가입 · 이메일 인증');assert.equal(registerCount,0)
 await browser.screenshot('signup-email-request')
 await click('코드 받기');await wait('메일의 6자리 코드');await fill('mail-code','222222');await submit();await wait('남은 횟수 4번')
 assert.match(await c.evaluate('document.querySelector("[role=timer]").textContent'),/^(5:00|4:5[0-9])$/)
 await fill('mail-code','n6p-8ay');await submit();await wait('카메라를 켜 주세요');assert.equal(registerCount,1)
 console.log('PASS browser: signup starts with an empty age and completes immediately after email verification')
 // An old mail link opens nothing and only loses its token (plan 0101, 11/30).
 await navigate('#password-reset?token=synthetic-link-code');await wait('비밀번호 찾기')
 assert.equal(await c.evaluate('location.hash'),'')
 assert.equal(await c.evaluate('!!document.querySelector("input[name=mail-code], input[name=new-password]")'),false)
 await click('비밀번호 찾기');await wait('코드 받기');await fill('email',view.email);await click('코드 받기');await wait('메일의 6자리 코드')
 await fill('mail-code','k7m-4qx')
 assert.equal(await c.evaluate('[...document.querySelectorAll(".code-box")].map(b=>b.textContent).join("")'),'K7M4QX')
 await browser.screenshot('password-find-code')
 await submit();await wait('확인됨');await wait('기존 비밀번호와 다른')
 await fill('new-password','synthetic-new-password');await checkPasswordToggle('new-password','새 비밀번호','synthetic-new-password')
 await fill('password-again','mismatched-password');await checkPasswordToggle('password-again','새 비밀번호 확인','mismatched-password')
 await browser.screenshot('reset-password-toggles')
 await submit();await wait('서로 달라요');assert.equal(resetDone,false)
 await fill('new-password','synthetic-old-password');await fill('password-again','synthetic-old-password');await submit();await wait('기존 비밀번호와 다른 새 비밀번호를 입력해')
 await fill('new-password','synthetic-new-password');await fill('password-again','synthetic-new-password');await submit();await wait('비밀번호를 바꾸고 로그인했어요');assert.equal(resetDone,true)
 assert.equal(newPasswordLogins(),1)
 console.log('PASS browser: old link ignored, email + 6-character code in boxes on one screen, password mismatch and reuse rejection, signed in with the new password')
 await navigate('#social-link');await wait('이미 가입된 계정이 있어요');await browser.screenshot('discord-account-collision');await submit();await wait('기존 계정으로 본인 확인');await fill('link-password','synthetic-password');await checkPasswordToggle('link-password','기존 계정 비밀번호','synthetic-password');await submit();await wait('Discord 계정을 연결할까요?');assert.equal(linked,false)
 await browser.screenshot('discord-link-confirmation');await submit();await wait('합성 계정');assert.equal(linked,true)
 console.log('PASS browser: Discord collision requires password and explicit approval before sign-in')
 console.log('PASS browser: login, signup, reset and Discord password fields mask by default and toggle without losing the value')
 await navigate('');await wait('비밀번호 찾기');await click('비밀번호 찾기');await wait('코드 받기');await fill('email',view.email);await click('코드 받기');await wait('메일의 6자리 코드')
 for(const [width,theme] of [[390,'light'],[690,'dark'],[1360,'light']]){
  await c.call('Emulation.setDeviceMetricsOverride',{width,height:860,deviceScaleFactor:1,mobile:false})
  await c.invoke(`function(theme){document.documentElement.dataset.theme=theme}`,theme)
  await delay(100)
  assert.equal(await c.evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
  await browser.screenshot('password-find-'+width+'-'+theme)
 }
 assert.equal(await c.evaluate(`Object.values(localStorage).some(v=>v.includes('synthetic-new-password')||v.includes('K7M4QX'))`),false)
 await c.call('Emulation.setDeviceMetricsOverride',{width:1360,height:860,deviceScaleFactor:1,mobile:false})
 const signIn=async()=>{
  await c.call('Emulation.setDeviceMetricsOverride',{width:1360,height:860,deviceScaleFactor:1,mobile:false})
  await wait('비밀번호 찾기');await fill('email',view.email);await fill('password','synthetic-new-password');await submit()
  await wait('합성 계정')
  await c.evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="설정").focus()')
  await click('설정');await wait('화면 꾸미기')
  assert.equal(await c.evaluate('document.querySelector(".settings-dialog")?.open'),true)
  assert.equal(await c.evaluate(`(()=>{const dialog=document.querySelector('.settings-dialog').getBoundingClientRect();const rail=document.querySelector('.settings-rail').getBoundingClientRect();const header=document.querySelector('.settings-dialog-header').getBoundingClientRect();return rail.top===dialog.top&&header.left===rail.right})()`),true)
  assert.equal(await c.evaluate('!!document.querySelector(".service-main video, .capture-source")'),true)
  const appearancePosition=await settleSettingsThumb()
  assert.equal(await c.evaluate('parseFloat(getComputedStyle(document.querySelector(".settings-section-thumb")).transitionDuration)>=0.2'),true)
  await browser.screenshot('settings-appearance')
  await click('알림');await wait('자세 알림 기준')
  assert.equal((await text()).includes('화면 꾸미기'),false)
  assert.notEqual(await settleSettingsThumb(),appearancePosition)
  assert.equal(await c.evaluate('getComputedStyle(document.querySelector(".settings-section-nav [aria-current]")).boxShadow'),'none')
  await browser.screenshot('settings-alerts')
  await click('카메라');await wait('기준 자세 관리')
  assert.equal((await text()).includes('자세 알림 기준'),false)
  await settleSettingsThumb()
  await browser.screenshot('settings-camera')
  await c.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await c.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await until(async()=>await c.evaluate('!document.querySelector(".settings-dialog")'),'settings closed with Escape')
  assert.equal(await c.evaluate('document.activeElement?.textContent.trim()'),'설정')
  await c.evaluate('document.querySelector(".me-profile").click()')
  await click('프로필 설정');await wait('회원 탈퇴')
  assert.equal(await c.evaluate('document.querySelector(".settings-section-nav [aria-current]")?.textContent.trim()'),'계정')
 }
 await navigate('');await signIn();await wait('비밀번호 변경')
 assert.equal(await c.evaluate('!!document.querySelector("input[type=password]")'),false)
 assert.equal(await c.evaluate('!!document.querySelector(".account-password-action img")'),true)
 assert.equal(await c.evaluate(`(()=>{const modal=getComputedStyle(document.querySelector('.settings-dialog'));const summary=getComputedStyle(document.querySelector('.settings-account-summary'));return summary.borderTopWidth==='0px'&&modal.backgroundColor!==summary.backgroundColor})()`),true)
 assert.equal(await c.evaluate(`parseFloat(getComputedStyle(document.querySelector('.account-settings .card-title')).fontSize)>parseFloat(getComputedStyle(document.querySelector('.account-password-label .fine')).fontSize)`),true)
 await c.evaluate('document.documentElement.dataset.theme="light"')
 await delay(200)
 await browser.screenshot('profile-settings-light')
 await c.evaluate('document.documentElement.dataset.theme="dark"')
 await delay(200)
 await browser.screenshot('profile-settings-dark')
 await c.call('Emulation.setDeviceMetricsOverride',{width:390,height:860,deviceScaleFactor:1,mobile:false})
 await settleSettingsThumb()
 assert.equal(await c.evaluate(`(()=>{const nav=document.querySelector('.settings-section-nav');const thumb=nav.querySelector('.settings-section-thumb').getBoundingClientRect();const active=nav.querySelector('[aria-current]').getBoundingClientRect();return Math.abs(thumb.x-active.x)<1&&Math.abs(thumb.y-active.y)<1})()`),true)
 assert.equal(await c.evaluate(`(()=>{const nav=document.querySelector('.settings-section-nav');const heading=document.querySelector('.settings-panel-heading');return nav.getBoundingClientRect().bottom<heading.getBoundingClientRect().top&&nav.scrollHeight===nav.clientHeight&&getComputedStyle(document.documentElement).overflowY==='hidden'})()`),true)
 assert.equal(await c.evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
 await browser.screenshot('profile-settings-mobile')
 await c.call('Emulation.clearDeviceMetricsOverride')
 await click('비밀번호 변경');await wait('가입한 이메일로 받은 6자리 코드')
 assert.deepEqual(await c.evaluate('(()=>{const i=document.querySelector("input[name=email]");return [i.value,i.readOnly]})()'),[view.email,true])
 await click('돌아가기');await wait('변경 저장');await wait('비밀번호 변경');await click('비밀번호 변경')
 await click('코드 받기');await wait('메일의 6자리 코드');await fill('mail-code','k7m-4qx');await submit();await wait('저장하고 로그인')
 await fill('new-password','synthetic-old-password');await fill('password-again','synthetic-old-password');await submit();await wait('기존 비밀번호와 다른 새 비밀번호를 입력해')
 const loginsBefore=newPasswordLogins()
 await fill('new-password','synthetic-new-password');await fill('password-again','synthetic-new-password');await submit()
 await wait('비밀번호를 바꾸고 로그인했어요.');assert.equal(newPasswordLogins(),loginsBefore+1)
 await navigate('')
 assert.equal(calls.some(({path})=>path.endsWith('/auth/password')),false)
 passwordSet=false
 await signIn();await wait('이 계정은 Discord로 로그인해요.')
 assert.equal(await c.evaluate('!!document.querySelector("button.account-password-action")'),false)
 console.log('PASS browser: profile uses the shared reset flow, fixes the account email, supports cancel, signs in again with the new password, and hides reset for Discord-only accounts')
 assert.equal(browser.errors.length,0,browser.errors.join('\n'))
 console.log('PASS browser: light/dark, 390/690/1360 widths, no secret persistence or unexpected console errors')
}finally{
 await browser.stop()
 assert.ok(profile.startsWith(artifacts+sep+'profile-'))
 await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
