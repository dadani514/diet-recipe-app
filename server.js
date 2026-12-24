// 다이어트 레시피 서버 - 외부 패키지 없이 Node.js만으로 동작합니다.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const SEED_FILE = path.join(__dirname, 'seed.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function loadRecipes() {
  try {
    if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) { console.error('data.json 읽기 실패', e.message); }
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  saveRecipes(seed);
  return seed;
}
function saveRecipes(list) {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2)); }
  catch (e) { console.error('저장 실패(호스팅이 읽기전용일 수 있음)', e.message); }
}
let recipes = loadRecipes();

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// ---------- 링크에서 레시피 가져오기 ----------
function decodeEntities(s) {
  return String(s || '')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n,16)))
    .replace(/&amp;/g, '&');
}
function metaContent(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
  const m = html.match(re) || html.match(re2);
  return m ? decodeEntities(m[1]) : '';
}
function stripTags(s) { return decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); }

// 캡션/본문 텍스트에서 재료·순서를 어림잡아 나눕니다. 완벽하지 않으니 저장 전 수정 화면에서 확인하세요.
function parseTextRecipe(text) {
  const lines = String(text || '').split(/\n|•|·/).map(s => s.trim()).filter(Boolean);
  const ingredients = [], steps = [];
  let mode = '';
  for (const line of lines) {
    if (/재료/.test(line) && line.length < 20) { mode = 'ing'; continue; }
    if (/만드는|조리|순서|방법/.test(line) && line.length < 20) { mode = 'step'; continue; }
    if (/^#/.test(line)) continue;
    if (mode === 'ing') ingredients.push(line.replace(/^[-*]\s*/, ''));
    else if (mode === 'step') steps.push(line.replace(/^\d+[.)]\s*/, ''));
    else if (line.length > 4 && !/^\d+[KM]? likes/i.test(line)) steps.push(line.replace(/^[-*]\s*/, ''));
  }
  return { ingredients, steps };
}

async function fetchRecipeFromUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw Object.assign(new Error('링크 형식이 올바르지 않아요.'), { code: 'bad_url' }); }
  if (!/^https?:$/.test(parsed.protocol)) throw Object.assign(new Error('http/https 링크만 가능해요.'), { code: 'bad_url' });
  const isInstagram = /(^|\.)instagram\.com$/i.test(parsed.hostname);

  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RecipeBot/1.0)', 'Accept-Language': 'ko-KR,ko;q=0.9' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw Object.assign(new Error('링크를 불러오지 못했어요. 직접 입력으로 추가해주세요.'), { code: 'fetch_failed' });
  }
  const html = await res.text();

  // 1) JSON-LD Recipe 구조화 데이터가 있으면 가장 정확합니다 (블로그·레시피 사이트 다수)
  const ldBlocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, block] of ldBlocks) {
    try {
      const json = JSON.parse(block);
      const items = Array.isArray(json) ? json : (json['@graph'] || [json]);
      const r = items.find(x => x && String(x['@type']).includes('Recipe'));
      if (r) {
        const stepsRaw = Array.isArray(r.recipeInstructions) ? r.recipeInstructions : [];
        return {
          title: stripTags(r.name) || '제목 없음',
          ingredients: (r.recipeIngredient || []).map(stripTags).filter(Boolean),
          steps: stepsRaw.map(s => stripTags(typeof s === 'string' ? s : s.text)).filter(Boolean),
          sauce: '', minutes: null, calories: null, tags: ['다이어트'],
          source: parsed.hostname, sourceUrl: url,
          photo: Array.isArray(r.image) ? r.image[0] : (r.image?.url || r.image || ''),
          note: '사이트의 레시피 정보에서 자동으로 정리했어요. 저장 전에 한 번 확인해주세요.',
        };
      }
    } catch { /* 다음 블록 시도 */ }
  }

  // 2) og 태그(제목/설명/사진)로 정리
  const title = metaContent(html, 'og:title');
  const desc = metaContent(html, 'og:description');
  const photo = metaContent(html, 'og:image');

  if (isInstagram && (!desc || /로그인|login/i.test(title))) {
    throw Object.assign(new Error('인스타그램은 로그인 없이 캡션을 가져오기 어려워요. 캡션을 복사해서 직접 입력에 붙여넣어 주세요.'), { code: 'instagram_blocked' });
  }
  if (!title && !desc) {
    throw Object.assign(new Error('이 링크에서는 레시피 내용을 찾지 못했어요. 직접 입력으로 추가해주세요.'), { code: 'not_found' });
  }
  const { ingredients, steps } = parseTextRecipe(desc);
  return {
    title: stripTags(title).slice(0, 80) || '제목 없음',
    ingredients, steps, sauce: '', minutes: null, calories: null, tags: ['다이어트'],
    source: isInstagram ? 'Instagram' : parsed.hostname, sourceUrl: url, photo: photo || '',
    description: desc,
    note: ingredients.length || steps.length
      ? '설명 글에서 재료·순서를 어림잡아 나눴어요. 저장 전에 확인·수정해주세요.'
      : '제목과 사진만 가져왔어요. 재료와 순서를 직접 채워주세요.',
  };
}

// ---------- 서버 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/recipes' && req.method === 'GET') return sendJson(res, 200, { recipes });
    if (url.pathname === '/api/recipes' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.title?.trim()) return sendJson(res, 400, { error: '제목을 입력해주세요.' });
      if (b.sourceUrl && recipes.some(r => r.sourceUrl && r.sourceUrl.split('?')[0] === b.sourceUrl.split('?')[0])) {
        return sendJson(res, 409, { error: '이미 저장된 링크예요.' });
      }
      const recipe = {
        id: 'r' + Date.now().toString(36),
        title: b.title.trim(),
        ingredients: (b.ingredients || []).map(s => String(s).trim()).filter(Boolean),
        steps: (b.steps || []).map(s => String(s).trim()).filter(Boolean),
        sauce: b.sauce || '', minutes: b.minutes || null, calories: b.calories || null,
        tags: b.tags?.length ? b.tags : ['다이어트'],
        source: b.source || '', sourceUrl: b.sourceUrl || '', photo: b.photo || '',
      };
      recipes.unshift(recipe); saveRecipes(recipes);
      return sendJson(res, 201, { recipe });
    }
    const del = url.pathname.match(/^\/api\/recipes\/(.+)$/);
    if (del && req.method === 'DELETE') {
      recipes = recipes.filter(r => r.id !== decodeURIComponent(del[1]));
      saveRecipes(recipes);
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/import' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.url) return sendJson(res, 400, { error: '링크를 붙여넣어 주세요.' });
      try {
        const draft = await fetchRecipeFromUrl(b.url.trim());
        return sendJson(res, 200, { draft });
      } catch (e) {
        return sendJson(res, 422, { error: e.message, code: e.code || 'failed' });
      }
    }
    // 정적 파일
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const filePath = path.join(PUBLIC_DIR, path.normalize(file));
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('페이지를 찾을 수 없어요.');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (e) {
    sendJson(res, 500, { error: '서버 오류가 났어요: ' + e.message });
  }
});

server.listen(PORT, () => console.log(`레시피 앱 실행 중: http://localhost:${PORT}`));
