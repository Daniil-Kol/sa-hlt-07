import {icon} from './assets/desk-ui.js'
import {revealPage,openDialogMotion,closeDialogMotion} from './assets/desk-motion.js'

const demo=document.documentElement.dataset.demo==='true'
const header=document.querySelector('#header'),page=document.querySelector('#page')
const modal=document.querySelector('#modal'),errorBox=document.querySelector('#error')
const button=(id,label,variant='outline',extra='')=>`<button type="button" data-slot="button" data-variant="${variant}" data-action="${id}" ${extra}>${label}</button>`
const link=(anchor,label,active=false)=>`<a data-slot="button" data-variant="${active?'default':'ghost'}" href="#${anchor}" ${active?'aria-current="page"':''}>${label}</a>`
const badge=(label,status='active')=>`<span data-slot="badge" data-status="${status}">${label}</span>`
const title=(text,hint='')=>`<div class="page-head"><h1 tabindex="-1">${text}</h1>${hint?`<p>${hint}</p>`:''}</div>`
const panel=(html,cls='')=>`<section class="panel ${cls}" data-slot="card">${html}</section>`
const accent=(label,headline,sub)=>`<div data-slot="card" data-variant="accent" class="stat"><span class="inline">${icon('icon-time')} ${label}</span><strong>${headline}</strong><p>${sub}</p></div>`
const row=(ico,label,sub)=>`<div class="row"><div class="inline">${icon(ico)}<div><b>${label}</b><p>${sub}</p></div></div></div>`
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const price='2 500 рублей'
const date=t=>new Date(typeof t==='number'?t*1000:t)
const format=(t,options)=>date(t).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',...options})
const time=(t,sec=false)=>format(t,{hour:'2-digit',minute:'2-digit',...(sec?{second:'2-digit'}:{})})
const day=t=>format(t,{day:'numeric',month:'long'})
const stamp=t=>`${day(t)}, ${time(t)}`
const roles={'P-01':'Пациент 1','P-02':'Пациент 2','SUP-01':'Поддержка',guest:'Войти'}
const codes={SLOT_TAKEN:'Это время уже занято. Выберите другое.',MIS_TIMEOUT:'Не удалось проверить бронь. Повторите проверку с тем же номером запроса.',NOT_FOUND:'Запись не найдена',KEY_REUSED:'Эта попытка относится к другому времени.',PAYMENT_LOCKED:'Способ оплаты больше нельзя изменить.',RESET:'Стенд сброшен. Выберите время заново.',FORBIDDEN:'Недостаточно прав',LOGIN:'Войдите в приложение',INVALID_TIME:'Можно переводить часы только вперед в пределах двух недель.'}
let auth=JSON.parse(sessionStorage.getItem('clinicLogin')||'null')
let revision=0, busy=false, current=null, previousFocus=null
const warn=msg=>{errorBox.hidden=!msg;errorBox.textContent=msg||'';if(msg)errorBox.scrollIntoView({block:'nearest'})}
function show(html,animate=true){
  if(page.innerHTML===html)return
  page.innerHTML=html
  if(animate){revealPage(page); page.querySelector('h1')?.focus({preventScroll:true});window.scrollTo(0,0)}
}
function openDialog(label,html){
  previousFocus=document.activeElement
  modal.innerHTML=`<div class="dialog-head"><h2 id="modal-title">${label}</h2>${button('close','Закрыть','ghost','data-size="sm"')}</div><div class="dialog-body stack">${html}</div>`
  modal.showModal();openDialogMotion(modal)
}
const close=()=>new Promise(resolve=>{
  if(!modal.open)return resolve()
  closeDialogMotion(modal,()=>{modal.close();previousFocus?.focus();resolve()})
})
modal.addEventListener('cancel',e=>{e.preventDefault();close()})
async function api(url,data=null,key=null){
  const headers={'Content-Type':'application/json'}
  if(auth?.token&&!demo)headers.Authorization='Bearer '+auth.token
  if(key)headers['Idempotency-Key']=key
  const resp=await fetch(url,{headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined})
  const value=await resp.json()
  if(!resp.ok)throw Object.assign(new Error(codes[value.error]||'Действие не выполнено. Обновите страницу.'),{data:value,status:resp.status})
  return value
}
function report(err){
  if(err.status===401&&!demo){
    auth={role:'guest'};sessionStorage.setItem('clinicLogin',JSON.stringify(auth));renderHeader();loginPage()
  }
  warn(err.status?err.message:'Нет связи с локальным сервером. Проверьте запуск и обновите страницу.')
}
async function login(role){
  auth=await api('/session',{role})
  sessionStorage.setItem('clinicLogin',JSON.stringify(auth))
  selected='S-17';selectedDay=22
}
function renderHeader(){
  const brand=`<div class="brand">${icon('clients')}<h3>Клиника № 1</h3></div>`
  if(demo){
    document.title='Управление показом · HLT-07'
    header.innerHTML=`${brand}${badge('Демостенд','review')}<a class="right" data-slot="button" data-variant="outline" href="http://127.0.0.1:${Number(location.port)-1}/" target="_blank" rel="noopener">Кабинет пациента</a>`
    return
  }
  const route=location.hash.slice(1)
  const nav=auth?.role?.startsWith('P-')?`<nav class="actions">${link('book','Запись к врачу',!route||route==='book')}${link('visits','Мои записи',route==='visits'||route.startsWith('B-'))}</nav>`:''
  header.innerHTML=`${brand}${nav}<div class="right">${button('profile',icon('team')+roles[auth.role],'outline','aria-label="Сменить профиль, '+roles[auth.role]+'"')}</div>`
}
const options=()=>Object.entries(roles).filter(([id])=>id!==auth.role).map(([id,name])=>
  button('login',id==='guest'?'Выйти':name,id==='guest'?'ghost':'outline',`data-id="${id}"`)).join('')
function loginPage(){show(title('Войдите в приложение','Выберите демонстрационный профиль.')+panel(options(),'stack'))}

let slots=[],selected='S-17',selectedDay=22,generation
const pendingKey=()=>`pending-${auth.role}`
const pending=()=>JSON.parse(sessionStorage.getItem(pendingKey())||'null')
const dateNum=s=>Number(format(s.start,{day:'numeric'}))
const free=s=>s.available&&dateNum(s)===selectedDay
const weekday=['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
async function loadSlots(){
  const data=await api('/slots?doctorId=D-07&serviceId=SV-01')
  slots=data.slots;generation=data.generation
  const prior=pending()
  if(prior?.generation===generation){
    selected=prior.slotId;selectedDay=dateNum(slots.find(s=>s.id===selected))
  }else{
    sessionStorage.removeItem(pendingKey())
    if(!slots.some(s=>free(s)&&s.id===selected)){
      const choice=slots.find(free)||slots.find(s=>s.available)
      selected=choice?.id
      if(choice)selectedDay=dateNum(choice)
    }
  }
}
function drawBook(animate=true){
  const today=slots.filter(s=>dateNum(s)===selectedDay), item=slots.find(s=>s.id===selected)
  const retry=!!pending()
  const dates=weekday.map((w,i)=>{
    const day=i+21,active=selectedDay===day
    const available=slots.some(s=>s.available&&dateNum(s)===day)
    return button('day',`<small>${w}</small>${day}`,'outline',
      `class="calendar-cell ${active?'selected':''}" aria-label="${day} декабря" aria-pressed="${active}" data-id="${day}" ${!available||retry?'disabled':''}`)
  }).join('')
  const group=(name,list)=>`<div><h3>${name}</h3><div class="slots">${list.map(s=>button('time',time(s.start),s.id===selected?'default':'outline',
    `aria-pressed="${s.id===selected}" data-id="${s.id}" ${!s.available||retry?'disabled':''}`)).join('')}</div></div>`
  const left=panel(`<div class="spread"><h2>Декабрь 2026</h2><span class="hint inline">${icon('icon-time')} Время московское</span></div>
    <div class="calendar-days" role="group" aria-label="День приема">${dates}</div>
    <div class="rule">${group('Первая половина дня',today.slice(0,6))}</div>${group('Вторая половина дня',today.slice(6))}
    <details class="rule"><summary class="hint">Как работает запись по ДМС?</summary><p class="hint">Клиника сразу закрепит время за вами. Страховая отдельно проверит покрытие. При отказе вы сможете выбрать оплату в клинике и сохранить запись.</p></details>`,'stack')
  const right=item?`<aside class="stack">${accent('Ваш прием',stamp(item.start),'До '+time(item.start+1800)+' · 30 минут')}
  ${panel(`<div>${row('clients','Клиника № 1','Терапевт № 7')}${row('documents','Полис ДМС · '+(auth.role==='P-01'?'POL-01':'POL-02'),'Требуется подтверждение ДМС')}</div>
    <div class="spread rule"><span class="muted">Стоимость без ДМС</span><h3>${price}</h3></div>
    ${retry?'<p class="notice">Не удалось проверить бронь. Повторите проверку, чтобы найти исходную запись.</p>':''}
    ${button('book',retry?'Повторить проверку':'Записаться по ДМС','default','class="full"')}
    <p class="hint">Оплата в клинике только с вашего согласия.</p>`,'stack')}</aside>`:panel('<h2>Свободного времени нет</h2><p class="hint">Проверьте свои записи или обновите расписание.</p>'+button('reload','Обновить'),'stack')
  show(title('Запись к врачу','Первичный прием терапевта')+`<div class="grid">${left}${right}</div>`,animate)
}
async function reserve(){
  const attempt=pending()||{key:crypto.randomUUID(),slotId:selected,generation}
  sessionStorage.setItem(pendingKey(),JSON.stringify(attempt))
  const b=page.querySelector('[data-action=book]')
  b.disabled=true;b.textContent='Проверяем бронь…'
  try{
    const reply=await api('/appointments',{slotId:attempt.slotId,policyId:auth.role==='P-01'?'POL-01':'POL-02',serviceId:'SV-01',generation},attempt.key)
    sessionStorage.removeItem(pendingKey())
    go(reply.bookingId)
  }catch(e){
    if(e.status && e.status<500){
      sessionStorage.removeItem(pendingKey())
      await loadSlots();drawBook(false)
    }else{
      drawBook(false)
      if(e.status===504){page.querySelector('[data-action=book]')?.focus();return}
    }
    throw e
  }
}
const statuses={PENDING:'ДМС на проверке',PAUSED:'Проверка ДМС приостановлена',DENIED:'ДМС не согласовано',APPROVED:'Согласовано по ДМС',EXPIRED:'Срок проверки ДМС истек',CLOSED:'Проверка закрыта'}
const resultText=c=>c.status!=='CONFIRMED'?'Запись отменена':c.paymentMode==='SELF_PAY'?'Оплата в клинике · '+price:statuses[c.dmsStatus]
const stateBadge=c=>c.status==='CONFIRMED'?`<h2 class="inline success">${icon('icon-check')} Запись подтверждена</h2>`:'<h2>Запись отменена</h2>'
function visits(data){
  const list=data.items.map(c=>`<div class="row"><div><h3>${stamp(c.startsAt)} · ${c.doctor}</h3><p>${resultText(c)}</p></div>${link(c.bookingId,c.bookingId+' · Открыть',true)}</div>`).join('')
  show(title('Мои записи')+panel(list||`<div class="stack"><h2>Записей пока нет</h2><div>${link('book','Выбрать время',true)}</div></div>`))
}
function card(c,animate=true){
  current=c
  const paid=c.paymentMode==='SELF_PAY',approved=c.dmsStatus==='APPROVED',active=c.status==='CONFIRMED'
  const due=stamp(c.decisionDueAt)+' МСК',canPay=active&&!paid&&['PAUSED','DENIED','EXPIRED'].includes(c.dmsStatus)&&date(c.startsAt)>date(c.now)
  const help={
    APPROVED:'Страховая подтвердила покрытие. Клиника получила отметку о гарантийном письме.',
    PENDING:'Время уже закреплено за вами. Результат появится здесь автоматически.',
    PAUSED:'Запись сохранена. Можно дождаться ответа до '+due+' или выбрать оплату в клинике.',
    DENIED:'Услуга не входит в программу. Запись сохранена.',
    EXPIRED:'Запись сохранена. Позднее решение страховой не изменит способ оплаты.'
  }
  const status=active&&!paid&&c.dmsStatus==='PENDING'?resultText(c)+' до '+due:resultText(c)
  const message=!active?'Время освобождено. Можно записаться заново.':paid?'Вы выбрали оплату на месте. Поздний ответ страховой не изменит ваш выбор.':help[c.dmsStatus]
  const right=panel(`<div class="spread"><h3 class="inline">${icon('documents')} Оплата приема</h3>${badge(paid?'В клинике':'ДМС',approved?'approved':paid||!active?'disabled':'review')}</div>
    <h2 class="${approved&&active?'success':''}">${status}</h2><p class="muted">${message}</p>
    ${canPay?`<div class="spread rule"><span>Стоимость без ДМС</span><b>${price}</b></div>${button('pay','Перейти на платный прием','default')}`:''}
    ${!canPay&&active&&!approved&&!paid&&date(c.startsAt)<=date(c.now)?'<p class="hint">Прием уже начался. Изменить способ оплаты нельзя.</p>':''}
    <div class="rule">${link('visits','Все мои записи')}</div>`,'stack')
  const html=title('Запись № '+c.bookingId)+`<div class="grid"><div class="stack">${accent(active?'Время приема':'Отмененный прием',stamp(c.startsAt),'До '+time(c.endsAt)+' · 30 минут · МСК')}
    ${panel(`${stateBadge(c)}<div>${row('clients',c.clinic,c.doctor)}${row('tasks',c.service,'Очный прием · 30 минут')}</div>`,'stack')}</div>${right}</div>`
  if(animate||page.dataset.content!==html){
    show(html,animate);page.dataset.content=html
  }
}
async function refresh(animate=true){
  const rev=++revision
  if(animate)warn()
  if(demo)return controller(animate)
  if(animate)renderHeader()
  if(!auth.token)return loginPage()
  if(auth.role==='SUP-01'){
    const j=await api('/journal')
    if(rev===revision)show(title('Журнал поддержки')+journal(j),animate)
    return
  }
  const route=location.hash.slice(1)
  if(route==='visits'){
    const data=await api('/appointments')
    if(rev===revision)visits(data)
  }else if(/^B-\d+$/.test(route)){
    try{
      const data=await api('/appointments/'+route)
      if(rev===revision)card(data,animate)
    }catch(e){
      if(e.status!==404)throw e
      if(rev===revision){current=null;show(title('Запись не найдена')+link('visits','Мои записи',true),animate)}
    }
  }else{
    await loadSlots()
    if(rev===revision)drawBook(animate)
  }
}
function go(hash){
  if(location.hash==='#'+hash)return refresh().catch(report)
  location.hash=hash
}
async function patientAction(id,target){
  const value=target.dataset.id
  if(id==='profile')openDialog('Сменить профиль',`<p class="hint">Сейчас выбран профиль «${roles[auth.role]}».</p>${options()}`)
  if(id==='login'){
    await close();await login(value)
    current=null
    if(location.hash==='#book')await refresh()
    else location.hash='book'
  }
  if(id==='day'||id==='time'){
    if(id==='day'){
      selectedDay=Number(value)
      selected=slots.find(s=>free(s)&&time(s.start)==='14:30')?.id||slots.find(free)?.id
    }else selected=value
    drawBook(false)
    page.querySelector(`[data-action="${id}"][data-id="${value}"]`)?.focus({preventScroll:true})
  }
  if(id==='book')await reserve()
  if(id==='reload')await refresh()
  if(id==='pay')openDialog('Оплата в клинике',`<p>Запись ${current.bookingId} на ${stamp(current.startsAt)} сохранится. После подтверждения изменить способ оплаты уже нельзя.</p>
    ${button('confirmPay','Оплачу '+price+' в клинике','default',`data-id="${current.bookingId}"`)}${button('close','Оставить как есть','ghost')}`)
  if(id==='confirmPay'){
    await close()
    try{await api('/appointments/'+value+'/self-pay',{})}
    catch(e){
      if(e.status!==409)throw e
      await refresh()
      warn(e.data.dmsStatus==='APPROVED'?'Услуга уже согласована по ДМС.':e.message)
      return
    }
    await refresh()
  }
}
function journal(data){
  const events=data.events.map(e=>`<tr><td>${time(e.at,true)}</td><td>${esc(e.req)}</td><td>${e.kind}</td><td>${e.attempt||'–'}</td><td>${e.result}</td><td>${e.duration} мс</td><td>${e.next_at?time(e.next_at,true):'–'}</td></tr>`).join('')
  return panel(`<div class="spread"><h2>События</h2>${badge('Ошибок за 5 минут · '+data.failures,data.alert?'review':'active')}</div>
    ${data.alert?'<div role="alert" class="notice"><b>Страховая недоступна</b><br>Три и более ошибки отправки за пять минут.</div>':''}
    ${events?`<div class="table-wrap" tabindex="0"><table data-slot="table"><thead><tr><th>Время МСК</th><th>Запрос</th><th>Тип</th><th>Попытка</th><th>Результат</th><th>Длительность</th><th>Далее</th></tr></thead><tbody>${events}</tbody></table></div>`:'<p class="hint">Пока нет событий. Они появятся после записи к врачу.</p>'}`,'stack')
}
const modes={
  auto:'Согласование через 10 секунд',manual:'Ожидание решения ведущего',deny:'Отказ через 10 секунд',
  saved:'503 после приема заявки',missing:'503 до приема заявки',timeout:'Таймаут страховой',invalid:'Ошибка в запросе · 422'
}
const misModes={ok:'Бронь подтверждается',lost:'Ответ потерян после брони',busy:'Время заняли перед бронью'}
const descriptions={
  auto:'Страховая примет заявку сразу и пришлет одобрение через 10 секунд.',
  manual:'Заявка будет ждать вашего решения. Можно отправить одобрение после срока.',
  deny:'Страховая сообщит, что услуга не входит в программу. Можно выбрать платный прием.',
  saved:'Заявка сохранена у страховой. Первая отправка и три повтора получат 503 от шлюза. Через 15 минут после паузы опрос вернет одобрение.',
  missing:'Все четыре отправки прервутся до приема заявки. При опросе страховая ответит 404. Бронь останется у пациента.',
  timeout:'Каждая попытка длится 3 секунды. После четвертой ошибки проверка встанет на паузу.',
  invalid:'Ошибка 422 сразу приостанавливает отправку. Проверка статуса продолжится до срока.'
}
function select(label,id,list,value){
  return `<label>${label}<select data-slot="select" id="${id}">${Object.entries(list).map(([k,v])=>`<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('')}</select></label>`
}
let overview
const controlData=()=>({mode:document.querySelector('#mode').value,mis:document.querySelector('#mis').value})
const jump=(target,label)=>button('jump',label,'outline',`data-to="${target}" data-size="sm"`)
function controls(data){
  overview=data
  const c=data.config
  const scenario=panel(`<h2>Сценарий показа</h2>
      ${select('Страховая','mode',modes,c.mode)}${select('Клиника','mis',misModes,c.mis)}
      <p class="hint" id="description">${descriptions[c.mode]}</p>
      <div class="actions">${button('apply','Применить','default')}${button('reset','Начать заново','outline')}</div>
      <span class="hint">Применение влияет на следующие запросы. Для чистого прогона можно сбросить записи и часы.</span>`,'stack')
  const clock=`<div class="stack">${accent('Время стенда · МСК',time(data.now,true),`${day(data.now)} · ${c.running?(c.wall?'Часы идут':'Старт при первой брони'):'Часы остановлены'}`)}
    ${panel(`<div class="spread"><h3>Перевести часы</h3>${button('pause',c.running?'Пауза':'Продолжить','outline','data-size="sm"')}</div>
    <div class="actions">${[[5,'+5 с'],[15,'+15 с'],[30,'+30 с'],[60,'+1 мин'],[300,'+5 мин'],[900,'+15 мин']].map(([n,label])=>jump(data.now+n,label)).join('')}</div>
    <p class="hint">После перемотки часы остановятся. События до выбранного времени выполнятся по порядку.</p>`,'stack')}</div>`
  const requests=data.requests.map(r=>{
    const due=date(r.decision_due_at).valueOf()/1000
    const next=r.next_at?date(r.next_at).valueOf()/1000:null
    const state=r.visit==='CANCELLED'?'Запись отменена':r.payment_mode==='SELF_PAY'?'Оплата в клинике':statuses[r.status]
    const open=['PENDING','PAUSED'].includes(r.status)
    return `<section class="stack"><div class="spread"><h3>${r.appointment_id} · ${r.id}</h3>${badge(state,open?'review':r.status==='APPROVED'?'done':'active')}</div>
      <p class="hint">Отправок – ${r.post_count} из 4. ${r.received?'Заявка у страховой.':'У страховой нет заявки.'}
      ${next?'Следующий '+r.next_action+' в '+time(next,true)+'.':''} Срок до ${time(due,true)} МСК.</p>
      <div class="actions">${['APPROVED','DENIED','cancel'].map((a,i)=>button(a,['Согласовать','Отказать','Отменить в МИС'][i],i===0?'default':i===1?'outline':'destructive',`data-id="${r.id}" ${i===2&&r.visit==='CANCELLED'?'disabled':''}`)).join('')}</div>
      ${open?`<div class="actions">${next>data.now?jump(next,'К следующему запросу'):''}${due-1>data.now?jump(due-1,'За 1 с до срока'):''}${due>data.now?jump(due,'К сроку'):''}</div>`:''}</section>`
  }).join('<div class="rule"></div>')
  const info=panel(`<div class="spread"><h2>Заявки ДМС</h2><span class="hint">Писем – ${data.letters} · Уведомлений – ${data.notifications}</span></div>
    ${requests||'<div class="hint">Создайте запись во вкладке пациента. Здесь можно будет передать решение страховой и проверить повторы.</div>'}`,'stack')
  return title('Управление показом','HLT-07 · Локальные имитации клиники и страховой')+`<div class="stack"><div class="grid">${scenario}${clock}</div>${info}${journal(data)}</div>`
}
async function controller(animate=true){
  if(animate)renderHeader()
  const data=await api('/control')
  if(!animate&&(modal.open||busy||document.activeElement?.matches('select')||document.querySelector('#mode')?.value!==overview?.config.mode||document.querySelector('#mis')?.value!==overview?.config.mis))return
  const focused=document.activeElement,kind=focused?.dataset.action,id=focused?.dataset.id
  const html=controls(data)
  if(page.dataset.content!==html){
    show(html,animate);page.dataset.content=html
    if(!animate&&kind)Array.from(page.querySelectorAll('button')).find(b=>b.dataset.action===kind&&b.dataset.id===id&&b.textContent===focused.textContent)?.focus({preventScroll:true})
  }
}
async function demoAction(id,target){
  let data
  if(id==='reset'){
    openDialog('Начать заново?',`<p>Записи и журнал этого стенда будут очищены. Сценарий – «${modes[controlData().mode]}». Старт 17 декабря в 10:00.</p>
      ${button('resetRun','Запустить с первой брони','default')}${button('resetPause','Запустить на паузе')}${button('close','Назад','ghost')}`)
    return
  }
  if(id==='resetRun'||id==='resetPause'){
    data={action:'reset',run:id==='resetRun',...controlData()}
    await close()
  }
  if(id==='apply')data={action:'config',...controlData()}
  if(id==='pause')data={action:'clock',run:!overview.config.running}
  if(id==='jump')data={action:'clock',to:Number(target.dataset.to),run:false}
  if(['APPROVED','DENIED','cancel'].includes(id))data={action:id,requestId:target.dataset.id}
  if(!data)return
  const state=await api('/control',data)
  const html=controls(state)
  page.dataset.content=html;show(html,false)
  if(id==='apply'||id==='resetRun'||id==='resetPause'){
    const status=document.querySelector('#description')
    status.textContent=(id==='apply'?'Применено. ':'Стенд сброшен. ')+status.textContent
    status.setAttribute('role','status')
  }
}
document.addEventListener('change',e=>{
  if(e.target.id==='mode')document.querySelector('#description').textContent=descriptions[e.target.value]
})
document.addEventListener('click',async e=>{
  const target=e.target.closest('button[data-action]')
  if(!target||target.disabled||busy)return
  const id=target.dataset.action
  busy=true;warn()
  try{
    if(id==='close')await close()
    else if(demo)await demoAction(id,target)
    else await patientAction(id,target)
  }catch(e){report(e)}finally{busy=false}
})
window.addEventListener('hashchange',()=>refresh().catch(report))
window.addEventListener('focus',async()=>{
  if(demo||busy||modal.open||!auth?.role?.startsWith('P-')||generation===undefined)return
  try{
    const {generation:active}=await api('/slots?doctorId=D-07&serviceId=SV-01')
    if(generation!==active){
      selected='S-17';selectedDay=22
      if(location.hash==='#book')await refresh()
      else go('book')
    }
  }catch(e){report(e)}
})
async function start(){
  if(!demo&&!auth)await login('P-01')
  await refresh()
  setInterval(async()=>{
    if(busy||modal.open||document.hidden)return
    if(demo||auth?.role==='SUP-01'||(/^#B-\d+$/.test(location.hash)&&current)){
      try{await refresh(false)}catch(e){report(e)}
    }
  },demo?1000:2000)
}
start().catch(report)
