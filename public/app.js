const SEASONINGS = ['소금','간장','식초','설탕','알룰로스','고춧가루','다진마늘','후추','참기름','들기름','식용유','올리브오일','깨','굴소스','액젓','맛술','고추장'];
// 비슷한 이름은 같은 재료로 봅니다
const GROUPS = [
  ['액젓','참치액젓','멸치액젓','까나리액젓'],
  ['굴소스','저당굴소스','저당 굴소스'],
  ['맛술','미림','청주','저당 맛술'],
  ['참치','참치캔'], ['계란','달걀'], ['새우','냉동새우'],
  ['간장','맛간장','저당 맛간장','저당맛간장'],
  ['설탕','알룰로스','스테비아'], ['식초','애사비','사과식초'],
];
function canon(name) {
  const n = String(name).replace(/\s*\d.*$/, '').trim();
  for (const g of GROUPS) if (g.some(x => n.includes(x) || x.includes(n))) return g[0];
  return n;
}
let recipes = [];
let fridge = JSON.parse(localStorage.getItem('fridge') || '[]'); // [{name,on}]
let view = localStorage.getItem('view') || 'grid';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function saveFridge(){ localStorage.setItem('fridge', JSON.stringify(fridge)); }
function haveSet(){ return new Set(fridge.filter(f=>f.on).map(f=>canon(f.name))); }
function missingOf(r){
  const have = haveSet();
  return (r.ingredients||[]).filter(i => !have.has(canon(i)));
}

function renderFridge(){
  const render = (el, items) => {
    el.innerHTML = items.map(f => `
      <span class="chip ${f.on?'':'off'}">${esc(f.name)}
        <button class="switch ${f.on?'on':''}" data-toggle="${esc(f.name)}" aria-label="${esc(f.name)} 켜기/끄기"></button>
      </span>`).join('');
  };
  render($('seasonings'), SEASONINGS.map(name => fridge.find(f=>f.name===name) || {name,on:false}));
  render($('fridgeItems'), fridge.filter(f=>!SEASONINGS.includes(f.name)));
  document.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => {
    const name = b.dataset.toggle;
    const f = fridge.find(x=>x.name===name);
    if (f) f.on = !f.on; else fridge.push({name,on:true});
    saveFridge(); renderFridge(); renderList();
  });
}

function renderList(){
  const q = $('search').value.trim();
  let list = recipes.filter(r => !q || r.title.includes(q) || (r.ingredients||[]).join(' ').includes(q));
  list = list.map(r => ({r, miss: missingOf(r)}))
             .sort((a,b) => a.miss.length - b.miss.length);
  $('count').textContent = `레시피 ${list.length}개 · 재료 다 있음 ${list.filter(x=>!x.miss.length).length}개`;
  $('list').className = view === 'list' ? 'list' : 'grid';
  $('viewBtn').textContent = view === 'list' ? '카드보기' : '목록보기';
  $('list').innerHTML = list.map(({r,miss}) => `
    <article class="card ${miss.length?'':'ready'}" data-id="${r.id}">
      ${r.photo ? `<img src="${esc(r.photo)}" alt="">` : `<div class="thumb">${esc(r.title[0]||'🍳')}</div>`}
      <div class="body">
        <h3>${esc(r.title)}</h3>
        <div>${esc((r.ingredients||[]).join(' · '))}</div>
        ${miss.length ? `<div class="miss">부족: ${esc(miss.join(', '))}</div>` : `<div class="ok">✓ 재료 다 있음</div>`}
        <small>${r.minutes?r.minutes+'분 ':''}${r.calories?r.calories+'kcal ':''}${r.source?esc(r.source):''}</small>
      </div>
    </article>`).join('') || '<p>레시피가 없어요. 추가해보세요.</p>';
  document.querySelectorAll('.card').forEach(c => c.onclick = () => showDetail(c.dataset.id));
}

function showDetail(id){
  const r = recipes.find(x=>x.id===id); if(!r) return;
  const miss = missingOf(r);
  const similar = recipes.filter(x=>x.id!==id)
    .map(x=>({x, same:(x.ingredients||[]).map(canon).filter(i=>(r.ingredients||[]).map(canon).includes(i))}))
    .filter(s=>s.same.length).sort((a,b)=>b.same.length-a.same.length).slice(0,3);
  $('detail').innerHTML = `
    ${r.photo?`<img src="${esc(r.photo)}" alt="">`:''}
    <h2>${esc(r.title)}</h2>
    ${miss.length?`<p class="miss">부족한 재료: ${esc(miss.join(', '))}</p>`:`<p class="ok">✓ 재료 다 있음</p>`}
    <h3>재료</h3><ul>${(r.ingredients||[]).map(i=>`<li>${esc(i)}</li>`).join('')}</ul>
    ${r.sauce?`<h3>소스</h3><p>${esc(r.sauce)}</p>`:''}
    <h3>만드는 순서</h3><ol>${(r.steps||[]).map(s=>`<li>${esc(s)}</li>`).join('')}</ol>
    ${r.sourceUrl?`<p>출처: <a href="${esc(r.sourceUrl)}" target="_blank" rel="noopener">${esc(r.source||r.sourceUrl)}</a></p>`:''}
    ${similar.length?`<h3>비슷한 레시피</h3>${similar.map(s=>`<p><a href="#" data-sim="${s.x.id}">${esc(s.x.title)}</a> <small>같은 재료: ${esc([...new Set(s.same)].join('·'))}</small></p>`).join('')}`:''}
    <button onclick="document.getElementById('detail').close()">닫기</button>
    <button id="delBtn">삭제</button>`;
  $('detail').showModal();
  $('delBtn').onclick = async () => {
    if (!confirm('이 레시피를 삭제할까요?')) return;
    await fetch('/api/recipes/'+encodeURIComponent(id), {method:'DELETE'});
    $('detail').close(); load();
  };
  document.querySelectorAll('[data-sim]').forEach(a => a.onclick = e => { e.preventDefault(); $('detail').close(); showDetail(a.dataset.sim); });
}

async function load(){
  const res = await fetch('/api/recipes');
  recipes = (await res.json()).recipes || [];
  renderFridge(); renderList();
}

$('search').oninput = renderList;
$('viewBtn').onclick = () => { view = view==='list'?'grid':'list'; localStorage.setItem('view',view); renderList(); };
$('fridgeForm').onsubmit = e => {
  e.preventDefault();
  const name = $('fridgeInput').value.trim(); if(!name) return;
  if (!fridge.some(f=>f.name===name)) fridge.push({name,on:true});
  $('fridgeInput').value=''; saveFridge(); renderFridge(); renderList();
};

// 추가: 링크 / 직접 입력
$('addBtn').onclick = () => $('addDialog').showModal();
$('closeAdd').onclick = () => $('addDialog').close();
function setTab(link){
  $('linkPane').hidden = !link; $('manualForm').hidden = link;
  $('tabLink').classList.toggle('on', link); $('tabManual').classList.toggle('on', !link);
}
$('tabLink').onclick = () => setTab(true);
$('tabManual').onclick = () => setTab(false);

$('importBtn').onclick = async () => {
  const url = $('linkInput').value.trim();
  $('importMsg').textContent = '불러오는 중…';
  const res = await fetch('/api/import', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({url})});
  const data = await res.json();
  if (!res.ok) {
    $('importMsg').textContent = data.error + ' 직접 입력 탭에서 채워주세요.';
    setTab(false);
    const f = $('manualForm');
    f.sourceUrl.value = url;
    return;
  }
  const d = data.draft, f = $('manualForm');
  f.title.value = d.title || '';
  f.ingredients.value = (d.ingredients||[]).join('\n');
  f.steps.value = (d.steps||[]).join('\n');
  f.sauce.value = d.sauce || ''; f.source.value = d.source || '';
  f.sourceUrl.value = d.sourceUrl || url; f.photo.value = d.photo || '';
  $('importMsg').textContent = d.note || '';
  setTab(false);
  alert((d.note||'불러왔어요.') + '\n내용을 확인하고 저장 버튼을 눌러주세요.');
};

$('manualForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, lines = v => v.split('\n').map(s=>s.trim()).filter(Boolean);
  const res = await fetch('/api/recipes', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
    title: f.title.value, ingredients: lines(f.ingredients.value), steps: lines(f.steps.value),
    sauce: f.sauce.value, minutes: +f.minutes.value || null, calories: +f.calories.value || null,
    source: f.source.value, sourceUrl: f.sourceUrl.value, photo: f.photo.value,
  })});
  const data = await res.json();
  if (!res.ok) return alert(data.error || '저장 실패');
  f.reset(); $('addDialog').close(); load();
};

load();
