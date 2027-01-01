/**
 * 다사랑 14개국 복약 보드 v3.4 — 🎤 손님 말 → 한국어 번역 Worker (`vi-board-translate`)
 * ---------------------------------------------------------------------------------------------
 * · 완전 독립 · stateless · 무저장: 환자 음성/텍스트를 저장하지 않고, console 로그에도 남기지 않는다.
 * · Cloudflare Workers AI 무료 모델 `@cf/meta/m2m100-1.2b` 만 사용 (외부 유료 API 키 0개).
 * · POST /  { text, sourceLang, targetLang: "ko" }  →  200 { translatedText }
 * · CORS: https://dasarang3808-glitch.github.io (+ 로컬 테스트 localhost·127.0.0.1·file://)
 * · 텍스트 최대 500자 · 요청 방식 POST만 허용
 *
 * 다른 프로젝트(my-ai-team-mvp 등)와는 DB·env·바인딩을 전혀 공유하지 않는 새 Worker다.
 */

const ALLOWED_ORIGINS = new Set(['https://dasarang3808-glitch.github.io']);
const MAX_TEXT = 500;
const MODEL = '@cf/meta/m2m100-1.2b';

/** 소스 언어(BCP-47 또는 2자리) → m2m100 언어 코드 */
const LANG_MAP = {
  vi: 'vi', 'vi-vn': 'vi',
  en: 'en', 'en-us': 'en', 'en-gb': 'en',
  zh: 'zh', 'zh-cn': 'zh', 'zh-tw': 'zh', 'zh-hans': 'zh', 'zh-hant': 'zh',
  km: 'km', 'km-kh': 'km',
  tl: 'tl', fil: 'tl', 'fil-ph': 'tl', 'tl-ph': 'tl',
  th: 'th', 'th-th': 'th',
  hi: 'hi', 'hi-in': 'hi',
  id: 'id', 'id-id': 'id', in: 'id',
  ru: 'ru', 'ru-ru': 'ru',
  bn: 'bn', 'bn-bd': 'bn', 'bn-in': 'bn',
  ur: 'ur', 'ur-pk': 'ur', 'ur-in': 'ur',
  uz: 'uz', 'uz-uz': 'uz',
  tr: 'tr', 'tr-tr': 'tr'
};

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (origin === 'null') return true; // 로컬 file:// 테스트
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (e) {
    return false;
  }
}

function corsHeaders(origin) {
  const h = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign(
      { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      corsHeaders(origin)
    )
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      if (!isAllowedOrigin(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (url.pathname !== '/' && url.pathname !== '/translate') {
      return json({ error: 'NOT_FOUND' }, 404, origin);
    }
    if (request.method !== 'POST') {
      return json({ error: 'METHOD_NOT_ALLOWED' }, 405, origin);
    }
    if (origin && !isAllowedOrigin(origin)) {
      return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403, origin);
    }

    let data;
    try {
      data = await request.json();
    } catch (e) {
      return json({ error: 'BAD_JSON' }, 400, origin);
    }

    const text = data && typeof data.text === 'string' ? data.text.trim() : '';
    if (!text) return json({ error: 'EMPTY_TEXT' }, 400, origin);
    if (text.length > MAX_TEXT) return json({ error: 'TEXT_TOO_LONG', max: MAX_TEXT }, 413, origin);

    const sourceRaw = String((data && data.sourceLang) || '').trim().toLowerCase();
    const source = LANG_MAP[sourceRaw] || LANG_MAP[sourceRaw.split('-')[0]];
    if (!source) return json({ error: 'UNSUPPORTED_LANGUAGE' }, 400, origin);

    const targetRaw = String((data && data.targetLang) || 'ko').trim().toLowerCase();
    const target = LANG_MAP[targetRaw] || LANG_MAP[targetRaw.split('-')[0]] || 'ko';
    if (target !== 'ko') return json({ error: 'UNSUPPORTED_TARGET' }, 400, origin);

    try {
      const result = await env.AI.run(MODEL, { text, source_lang: source, target_lang: target });
      const translated = result && typeof result.translated_text === 'string' ? result.translated_text.trim() : '';
      if (!translated) return json({ error: 'EMPTY_TRANSLATION' }, 502, origin);
      return json({ translatedText: translated }, 200, origin);
    } catch (e) {
      // 환자 텍스트는 절대 로그로 남기지 않는다 — 아무것도 기록하지 않고 오류 코드만 돌려준다.
      return json({ error: 'UPSTREAM_FAILED' }, 502, origin);
    }
  }
};
