# vi-board-translate — 🎤 손님 말 → 한국어 번역 Worker (v3.6)

`다사랑 14개국 복약 보드`의 **🎤 손님 말 듣기** 버튼이 부르는 **완전 독립 · stateless · 무저장** Cloudflare Worker입니다.
Cloudflare Workers AI 무료 모델만 사용하며 외부 유료 API 키는 0개입니다.

- STT(음성 인식, 약 99개 언어 자동 감지): **`@cf/openai/whisper-large-v3-turbo`** (Zero data retention · `task: 'transcribe'` · `vad_filter: true`)
- 번역: **`@cf/meta/m2m100-1.2b`**
- `my-ai-team-mvp` 등 다른 프로젝트의 DB·env·바인딩과는 아무것도 공유하지 않습니다.

- 공개 주소: `https://vi-board-translate.dasarang3808.workers.dev/`
- 소스: `index.js` · 설정: `wrangler.toml` (`[ai] binding = "AI"`, `[observability] enabled = false`)
- **v3.6 실배포 버전 ID**: `6cc03f73-99b1-4e0f-9799-5e8765f9c73d` (2027-01-01)

## API 1) 음성 → 자동 언어 감지 → 한국어 번역 (v3.6)

```
POST /transcribe-and-translate
Content-Type: audio/mp4 | audio/webm | video/mp4   (codec 파라미터 포함 가능: audio/webm;codecs=opus)
Body: 녹음한 오디오 원본 바이트 (1KB 이상 ~ 2MB 이하, 프론트 녹음 상한 12초)

200 {
  "detectedLang": "vi",                 // Whisper가 감지한 언어 코드 (ko면 번역 생략)
  "originalText": "Tôi bị đau đầu và sốt.",
  "translatedText": "나는 두통과 열이 있습니다.",   // 번역 실패·m2m100 미지원 언어면 null
  "maxSeconds": 12
}
```

- 1단계 `@cf/openai/whisper-large-v3-turbo` (`audio: base64`, `task: 'transcribe'`, `vad_filter: true`) → `text`, `transcription_info.language`.
- 2단계: 감지 언어가 `ko`면 번역 생략(`translatedText = originalText`), 아니면 `jw→jv` · `yue→zh` · `nn→no` 매핑 후 `@cf/meta/m2m100-1.2b`로 한국어 번역. 번역 실패·미지원 언어는 **200 + `translatedText: null`** (프론트가 원문 + 구글 번역 링크로 폴백).
- 오류: `415 UNSUPPORTED_MEDIA_TYPE` · `413 AUDIO_TOO_LARGE`(>2MB) · `422 NO_SPEECH`(<1KB 또는 Whisper가 빈 텍스트) · `405 METHOD_NOT_ALLOWED` · `403 ORIGIN_NOT_ALLOWED` · `502 UPSTREAM_FAILED`.

## API 2) 텍스트 번역 (v3.4 — 기존 유지)

```
POST /            (또는 /translate)
Content-Type: application/json
{ "text": "Uống 1 viên vào buổi sáng sau ăn", "sourceLang": "vi-VN", "targetLang": "ko" }

200 { "translatedText": "아침에 식사 후에 1 잔을 마신다." }
```

- **지원 sourceLang** (BCP-47 또는 2자리): `vi-VN` `en-US` `zh-CN` `zh-TW` `km-KH` `fil-PH` `th-TH` `hi-IN` `id-ID` `ru-RU` `bn-BD` `ur-PK` `uz-UZ` `tr-TR`
  → 내부에서 m2m100 언어 코드로 정규화 (`zh-TW`→`zh`, `fil-PH`→`tl` 등). `targetLang`은 `ko`만 허용.
- **최대 500자** (초과 시 `413 TEXT_TOO_LONG`), POST만 허용(`405`), JSON 오류는 `{ "error": "..." }`.

## 공통

- **CORS**: `https://dasarang3808-glitch.github.io` (+ 로컬 테스트 `http://localhost:*`, `http://127.0.0.1:*`, `file://`의 `Origin: null`)만 허용. 그 외 Origin은 `403 ORIGIN_NOT_ALLOWED`. `OPTIONS` 프리플라이트 `204`.
- **프라이버시**: 요청 음성·텍스트를 저장하지 않고, 로그(`console.*`)도 전혀 남기지 않습니다. 응답은 모두 `Cache-Control: no-store`.
  `wrangler.toml`의 `[observability] enabled = false`로 관측(로그·추적·이슈)도 끄고, Whisper-large-v3-turbo는 Cloudflare **Zero data retention** 모델입니다.

## 배포 (다시 올릴 때)

```bash
# 저장소 루트에서 (wrangler 4.x + Cloudflare 로그인/토큰 필요)
cd vi-board-build/worker
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=<계정 ID> npx wrangler deploy
```

- v3.6 배포도 브라우저에서 만든 7일 임시 토큰(Edit Cloudflare Workers 템플릿, zone 정책 제거)으로 배포한 뒤 **대시보드에서 즉시 삭제(401 확인)** 했습니다. `my-ai-team-mvp` 토큰·Worker는 건드리지 않습니다.
- 이 계정의 Workers AI 무료 한도(10,000 neurons/일) 안에서 동작합니다. 유료 결제·카드 등록 없음.
- 배포 후 확인:
  ```bash
  curl -sS -X POST https://vi-board-translate.dasarang3808.workers.dev/transcribe-and-translate \
    -H 'Content-Type: audio/webm' -H 'Origin: https://dasarang3808-glitch.github.io' \
    --data-binary @sample.webm
  ```
- 실측: 베트남어 3~5초 음성 왕복 약 3~5.5초 (m2m100 번역 포함), 한국어 감지 시 번역 생략으로 약 0.6초.
