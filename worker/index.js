/**
 * 다사랑 14개국 복약 보드 v3.6 — 🎤 손님 말 → 한국어 번역 Worker (`vi-board-translate`)
 * ---------------------------------------------------------------------------------------------
 * · 완전 독립 · stateless · 무저장: 환자 음성/텍스트를 저장하지 않고, console 로그에도 남기지 않는다.
 *   observability OFF (wrangler.toml) · Workers AI 모델은 Zero data retention.
 * · Cloudflare Workers AI 무료 모델만 사용 (외부 유료 API 키 0개):
 *     - 1단계 STT  : @cf/openai/whisper-large-v3-turbo  (약 99개 언어 자동 인식)
 *     - 2단계 번역 : @cf/meta/m2m100-1.2b              (한국어)
 * · POST /  { text, sourceLang, targetLang: "ko" }  →  200 { translatedText }   (v3.4 텍스트 번역)
 * · POST /transcribe-and-translate  (Content-Type: audio/mp4 | audio/webm | video/mp4, 1KB~2MB)
 *     →  200 { detectedLang, originalText, translatedText }
 *        (한국어로 감지되면 번역을 건너뛰고 translatedText = originalText,
 *         번역 실패·m2m100 미지원 언어는 translatedText = null → 프론트에서 구글 번역 폴백)
 * · CORS: https://dasarang3808-glitch.github.io (+ 로컬 테스트 localhost·127.0.0.1·file://)
 * · 텍스트 최대 500자 · 오디오 최대 2MB · 최소 1KB(무음) · 요청 방식 POST만 허용
 *
 * 다른 프로젝트(my-ai-team-mvp 등)와는 DB·env·바인딩을 전혀 공유하지 않는 새 Worker다.
 */

const ALLOWED_ORIGINS = new Set(['https://dasarang3808-glitch.github.io']);
const MAX_TEXT = 500;
const MODEL_TRANSLATE = '@cf/meta/m2m100-1.2b';
const MODEL_WHISPER = '@cf/openai/whisper-large-v3-turbo';
const MAX_AUDIO_BYTES = 2 * 1024 * 1024; /* 2MB */
const MIN_AUDIO_BYTES = 1024;            /* 1KB — 이보다 작으면 무음으로 본다 */
const AUDIO_TYPES = new Set(['audio/mp4', 'audio/webm', 'video/mp4']);
const MAX_AUDIO_SECONDS = 12;            /* 프론트 녹음 상한(안내용) */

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

/** Whisper 언어 코드 중 m2m100 표기와 다른 것만 (나머지는 그대로 통용) */
const M2M_LANG_MAP = {
  jw: 'jv',   /* 자와어 */
  yue: 'zh',  /* 광둥어 → 중국어 */
  nn: 'no'    /* 뉘노르스크 → 노르웨이어 */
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
    'Cache-Control': 'no-store',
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

/** ArrayBuffer → base64 (청크 단위로 이어 붙여 큰 버퍼에서도 인자 한도에 걸리지 않게) */
function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** POST / , POST /translate — 텍스트 번역 (v3.4) */
async function handleTranslate(request, env, origin) {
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
    const result = await env.AI.run(MODEL_TRANSLATE, { text, source_lang: source, target_lang: target });
    const translated = result && typeof result.translated_text === 'string' ? result.translated_text.trim() : '';
    if (!translated) return json({ error: 'EMPTY_TRANSLATION' }, 502, origin);
    return json({ translatedText: translated }, 200, origin);
  } catch (e) {
    // 환자 텍스트는 절대 로그로 남기지 않는다 — 아무것도 기록하지 않고 오류 코드만 돌려준다.
    return json({ error: 'UPSTREAM_FAILED' }, 502, origin);
  }
}

/** POST /transcribe-and-translate — 음성(약 99개 언어 자동 인식) → 한국어 번역 (v3.6) */
async function handleTranscribe(request, env, origin) {
  const ctRaw = request.headers.get('Content-Type') || '';
  const ct = ctRaw.split(';')[0].trim().toLowerCase();
  if (!AUDIO_TYPES.has(ct)) {
    return json({ error: 'UNSUPPORTED_MEDIA_TYPE', accept: ['audio/mp4', 'audio/webm', 'video/mp4'] }, 415, origin);
  }

  const declared = parseInt(request.headers.get('Content-Length') || '0', 10);
  if (declared > MAX_AUDIO_BYTES) {
    return json({ error: 'AUDIO_TOO_LARGE', max: MAX_AUDIO_BYTES }, 413, origin);
  }

  let buf;
  try {
    buf = await request.arrayBuffer();
  } catch (e) {
    return json({ error: 'BAD_BODY' }, 400, origin);
  }
  if (buf.byteLength > MAX_AUDIO_BYTES) {
    return json({ error: 'AUDIO_TOO_LARGE', max: MAX_AUDIO_BYTES }, 413, origin);
  }
  if (buf.byteLength < MIN_AUDIO_BYTES) {
    return json({ error: 'NO_SPEECH' }, 422, origin);
  }

  /* 1단계: Whisper-large-v3-turbo — 99개 언어 자동 인식 (task: transcribe, VAD로 무음 제거) */
  let tr;
  try {
    tr = await env.AI.run(MODEL_WHISPER, {
      audio: bytesToBase64(new Uint8Array(buf)),
      task: 'transcribe',
      vad_filter: true
    });
  } catch (e) {
    return json({ error: 'UPSTREAM_FAILED' }, 502, origin);
  }

  const originalText = tr && typeof tr.text === 'string' ? tr.text.replace(/\s+/g, ' ').trim() : '';
  const detectedRaw = tr && tr.transcription_info && typeof tr.transcription_info.language === 'string'
    ? tr.transcription_info.language.trim().toLowerCase()
    : '';
  const detectedLang = detectedRaw || 'unknown';

  if (!originalText) {
    return json({ error: 'NO_SPEECH', detectedLang }, 422, origin);
  }

  /* 2단계: 한국어면 번역 생략, 아니면 m2m100으로 한국어 번역 (실패·미지원 → null) */
  let translatedText = null;
  if (detectedLang === 'ko') {
    translatedText = originalText;
  } else if (detectedLang !== 'unknown') {
    const src = M2M_LANG_MAP[detectedLang] || detectedLang;
    try {
      const result = await env.AI.run(MODEL_TRANSLATE, { text: originalText, source_lang: src, target_lang: 'ko' });
      const tt = result && typeof result.translated_text === 'string' ? result.translated_text.trim() : '';
      if (tt) translatedText = tt;
    } catch (e) {
      translatedText = null;
    }
  }

  return json({
    detectedLang,
    originalText,
    translatedText,
    maxSeconds: MAX_AUDIO_SECONDS
  }, 200, origin);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      if (!isAllowedOrigin(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const isTranslate = path === '/' || path === '/translate';
    const isTranscribe = path === '/transcribe-and-translate';
    if (!isTranslate && !isTranscribe) {
      return json({ error: 'NOT_FOUND' }, 404, origin);
    }
    if (request.method !== 'POST') {
      return json({ error: 'METHOD_NOT_ALLOWED' }, 405, origin);
    }
    if (origin && !isAllowedOrigin(origin)) {
      return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403, origin);
    }

    if (isTranscribe) return handleTranscribe(request, env, origin);
    return handleTranslate(request, env, origin);
  }
};
