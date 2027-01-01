# vi-board-translate — 🎤 손님 말 → 한국어 번역 Worker (v3.4)

`다사랑 14개국 복약 보드`의 **🎤 손님 말 듣기** 버튼이 부르는 **완전 독립 · stateless · 무저장** Cloudflare Worker입니다.
Cloudflare Workers AI 무료 모델 **`@cf/meta/m2m100-1.2b`** 만 사용하며 외부 유료 API 키는 0개입니다.
`my-ai-team-mvp` 등 다른 프로젝트의 DB·env·바인딩과는 아무것도 공유하지 않습니다.

- 공개 주소: `https://vi-board-translate.dasarang3808.workers.dev/`
- 소스: `index.js` · 설정: `wrangler.toml` (`[ai] binding = "AI"`)

## API

```
POST /            (또는 /translate)
Content-Type: application/json
{ "text": "Uống 1 viên vào buổi sáng sau ăn", "sourceLang": "vi-VN", "targetLang": "ko" }

200 { "translatedText": "아침에 식사 후에 1 잔을 마신다." }
```

- **지원 sourceLang** (BCP-47 또는 2자리): `vi-VN` `en-US` `zh-CN` `zh-TW` `km-KH` `fil-PH` `th-TH` `hi-IN` `id-ID` `ru-RU` `bn-BD` `ur-PK` `uz-UZ` `tr-TR`
  → 내부에서 m2m100 언어 코드로 정규화 (`zh-TW`→`zh`, `fil-PH`→`tl` 등). `targetLang`은 `ko`만 허용.
- **최대 500자** (초과 시 `413 TEXT_TOO_LONG`), POST만 허용(`405`), JSON 오류는 `{ "error": "..." }`.
- **CORS**: `https://dasarang3808-glitch.github.io` (+ 로컬 테스트 `http://localhost:*`, `http://127.0.0.1:*`, `file://`의 `Origin: null`)만 허용. 그 외 Origin은 `403 ORIGIN_NOT_ALLOWED`.
- **프라이버시**: 요청 텍스트를 저장하지 않고, 로그(`console.*`)도 전혀 남기지 않습니다. 응답은 `Cache-Control: no-store`.

## 배포 (다시 올릴 때)

```bash
# 저장소 루트에서 (wrangler 4.x + Cloudflare 로그인/토큰 필요)
cd vi-board-build/worker
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=<계정 ID> npx wrangler deploy
```

- 이 계정의 Workers AI 무료 한도(10,000 neurons/일) 안에서 동작합니다. 유료 결제·카드 등록 없음.
- 배포 후 확인:
  ```bash
  curl -sS -X POST https://vi-board-translate.dasarang3808.workers.dev/ \
    -H 'Content-Type: application/json' -H 'Origin: https://dasarang3808-glitch.github.io' \
    -d '{"text":"Uống 1 viên vào buổi sáng sau ăn","sourceLang":"vi-VN","targetLang":"ko"}'
  ```
- 무료 모델 특성상 응답이 **5~7초** 걸리고 문장 품질은 번역기 수준(투박함)입니다. UI는 기다리는 동안 손님 원문을 먼저 보여 주고, 실패하면 `구글 번역 열기 ↗`로 바로 넘깁니다.
