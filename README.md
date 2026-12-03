# 김상욱TV 요약 자동판

[자동판](https://ulsan9thtv-auto.netlify.app/)은 GitHub Actions가 한국시간 매일 오전 10시에 실행을 요청합니다. GitHub 대기열에 따라 시작이 늦어질 수 있습니다. 실행 결과는 [갱신 기록](https://github.com/khbang9/ulsan9thtv-auto/actions/workflows/archive.yml)에서 확인할 수 있습니다.

공식 채널의 종료 방송을 확인해 `data/archive.json`을 갱신합니다. Netlify는 이 저장소의 공개 JSON을 읽습니다. 방송 데이터 갱신에는 재배포가 필요 없고, 브라우저에 반영되기까지 캐시 시간만큼 지연될 수 있습니다. 화면 배포 시점의 스냅숏은 연결 장애 때 사용합니다.

## 자막과 요약

공개 한국어 자막의 시각과 원문을 보관합니다. YouTube가 실행 서버를 차단하거나 자막이 없으면 방송을 대기 상태로 게시하고 다음 확인 때 재시도합니다. 방송 시작 시각을 확보하지 못한 회차는 공식 라이브 목록의 종료 표시와 공식 피드를 대조해 확인하고 공개일 기준임을 표시합니다.

추가 결제 없이 기본 실행할 수 있습니다. 자막이 확보되면 기본 요약은 자막 발췌를 사용합니다. 선택 연결은 [저장소의 Actions 설정](https://github.com/khbang9/ulsan9thtv-auto/settings/secrets/actions)에서 관리합니다.

| 설정 | 용도 |
| --- | --- |
| Secret `SUPADATA_API_KEY` | YouTube 직접 수집 실패 시 기존 한국어 자막만 요청합니다. Supadata의 무료 한도에서 사용할 수 있습니다. |
| Secret `YOUTUBE_API_KEY` | 공식 YouTube Data API로 방송 종료와 실제 시작 시각을 보완합니다. |
| Variable `SUMMARY_PROVIDER`, `SUMMARY_MODEL` | 요약에 사용할 공급자와 계정에서 이용 가능한 모델 ID를 지정합니다. |
| Secret `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | 선택한 공급자(`openai`, `anthropic`, `gemini`)의 키 하나를 등록합니다. 기본값은 외부 모델 호출 없이 동작합니다. |

구독 혜택으로 요약할 때는 해당 API 조직의 크레딧 활성화 여부와 유상 잔액·자동충전 설정을 먼저 확인합니다. 자막 확보 실패 시 모델 요약을 생성하지 않습니다.

## 실행

- 로컬 수집은 Python 3.12에서 `python -m pip install -r requirements.txt`, `python scripts/update.py`, `python scripts/validate.py data/archive.json` 순서로 실행합니다.
- 프런트엔드 빌드는 `npm ci`, `npm run build` 순서입니다. Netlify에는 `dist`의 정적 파일과 경로 규칙을 게시합니다.
