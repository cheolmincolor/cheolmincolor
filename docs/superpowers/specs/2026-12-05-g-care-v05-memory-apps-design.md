# G-Care v0.5 — 메모리를 많이 쓰는 앱 정리

## 의도
사용자가 "메모리 청소" 기능을 원했다. `sudo purge` 방식은 디스크 캐시만 잠깐 비우고 곧 다시 차므로 효과가 작고 관리자 권한도 필요하다(사용자에게 설명함). 실제로 메모리를 돌려받는 유일한 방법은 **메모리를 많이 쓰는 앱을 끄는 것**이므로, 그 앱들을 앱 단위로 보여 주고 안전하게(저장 확인이 뜨는 일반 종료로) 끌 수 있게 한다. 사용자 승인: "다음 버전 만들자".

## 목표 / 비목표 / 반목표
- 목표: 앱 단위 메모리 순위(헬퍼 프로세스 합산), [종료] 버튼(일반 종료 = ⌘Q와 같음), 종료 후 돌려받은 메모리 표시, 메모리 압박 알림에 상위 앱 이름, Monitor·팝오버·대시보드에 노출, 영어·한국어.
- 비목표: `purge`, 강제 종료(응답 없는 앱은 활동 상태 보기 안내), 백그라운드 데몬·시스템 프로세스 종료, 자동 종료.
- 반목표: 사용자 확인 없이 앱을 끄는 것, 저장 안 된 문서를 잃게 하는 것(SIGTERM/SIGKILL 금지), 시스템 필수 앱 종료.

## 엔진 (`internal/memapps`, 새 패키지)
- 수집: darwin `ps -axo pid=,rss=,comm=`(comm은 실행 파일 전체 경로, rss는 KB). 경로에서 **가장 바깥 `.app` 번들**을 찾아 그 앱에 합산(예: `/Applications/Google Chrome.app/Contents/Frameworks/…/Google Chrome Helper (Renderer).app/Contents/MacOS/…` → `Google Chrome.app`). 번들 밖 프로세스는 제외(데몬·CLI). 번들 정보(이름, 번들 ID)는 `internal/apps`의 plist 읽기를 재사용, 경로별 캐시.
- 결과 `[]App{Name, ID, Path, PIDs []int, Bytes uint64, Procs int, Quittable bool, Reason string}`를 Bytes 내림차순, 상위 8개. RSS 합은 공유 메모리를 중복으로 셀 수 있으므로 화면에 "약"으로 표시(활동 상태 보기의 "메모리"와 다를 수 있음 — README에 명시).
- 종료 불가(Reason id): `self`(G-Care, `app.gcare.desktop`), `system`(Finder `com.apple.finder`, Dock, SystemUIServer, ControlCenter, NotificationCenter, loginwindow, WindowManager, Spotlight — 목록은 코드 상수 + 테스트), `noid`(번들 ID 없음).
- 캐시: 2초(같은 틱의 여러 요청이 ps를 한 번만).
- 종료: `osascript -e 'tell application id "<id>" to quit'`(id는 AppleScript 문자열로 이스케이프 — 기존 appleScriptString 재사용). 15초 동안 1초 간격으로 그 번들의 프로세스가 남았는지 확인. 결과 상태: `quit`(모두 종료), `waiting`(앱이 저장 확인 창 등으로 아직 실행 중 — 15초 후 `still-running`), `denied`(오류 -1743: 자동화 권한 거부 → 시스템 설정 > 개인정보 보호 및 보안 > 자동화 안내), `failed`(기타 오류, 메시지 포함). `freed` = 종료 직전 그 앱 Bytes(추정)와, 5초 뒤 시스템 사용 메모리 차이(`usedBefore − usedAfter`, 음수면 0) 둘 다.
- Linux: ps 대신 /proc(같은 그룹 규칙은 적용 불가하므로 comm 이름별 합산, Quittable false, Reason "unsupported"). 개발·UI 검증용으로 `GCARE_MEMAPPS_FIXTURE=<json 파일>`이 있으면 그 목록을 쓰고 종료는 가짜(1초 뒤 `quit`, 목록에서 제거)로 동작.
- 주입 훅(테스트): ps 출력, plist 읽기, osascript 실행기, 시계, 프로세스 생존 확인.

## API
- `GET /api/memory/apps` → `{at, total, used, pressure, apps:[{name,id,path,bytes,procs,quittable,reason}]}`(pids는 내보내지 않음).
- `POST /api/memory/quit {path}` → 현재 목록에 있는 path이고 quittable일 때만(아니면 400/403), 한 번에 하나(진행 중이면 409). 응답과 `GET /api/memory/quit` → `{status, name, path, freedApp, freedSystem, error}`; `POST /api/memory/quit/dismiss`. 인증·Origin 가드 동일.
- 감시 알림: 메모리 압박 알림(Alert kind "memory")에 `apps:[{name, bytes}]` 상위 3개를 추가(알림 발생 시점의 목록). 데스크톱 알림 문구: "메모리 압박 주의 · Chrome 3.2 GB, Slack 1.1 GB, Figma 0.9 GB" / en "Memory pressure is high · …".

## 화면
- Monitor 메모리 카드 아래 **"메모리를 많이 쓰는 앱"**(en "Apps using the most memory") 카드: 앱 아이콘 대신 회색 앱 글리프, 이름, 프로세스 수("프로세스 14개"), 막대(--g1, 1위 대비), "약 3.2 GB", [종료] 버튼(회색 보조 버튼). 종료 불가면 버튼 대신 사유("시스템 앱", "G-Care", "번들 ID 없음"). 클릭 → 확인 대화상자("'Slack'을 종료합니다. 저장하지 않은 문서가 있으면 앱이 먼저 물어봅니다." / en) → 진행("종료 중…", 15초) → 결과 한 줄("약 1.1 GB 확보" / "아직 실행 중 — 앱의 저장 확인 창을 확인하십시오" / "자동화 권한이 필요합니다 [설정 열기]"). 목록은 liveSec마다 갱신(Monitor가 보일 때만).
- 팝오버 메모리 섹션: 압박이 주의/위험이거나 사용률 ≥ 80%일 때 상위 3개 줄(이름, 약 GB, 작은 [종료]). 팝오버의 [종료]는 두 번 누르기(첫 클릭에 "확인"으로 바뀌고 3초 뒤 원래대로) — 대화상자 없음.
- 대시보드 메모리 카드: 압박이 주의/위험이면 한 줄 "Chrome 3.2 GB 외 2개 · 정리하기" → Monitor로 이동해 앱 카드로 스크롤.
- 자동화 권한 거부 시 [설정 열기]는 기존 `openPrivacySettings`를 Automation 패널(`x-apple.systempreferences:com.apple.preference.security?Privacy_Automation`)로 여는 새 preload 호출 `openAutomationSettings()`(trusted IPC, 고정 URL만).
- plist `NSAppleEventsUsageDescription`: "G-Care asks Finder to move items to the Trash and asks apps you choose to quit." 
- 모든 새 문구 en/ko(app.js, tray.js, desktop/strings.js), 한국어 ~합니다/명사형.

## 검증
- Go: 번들 그룹핑(헬퍼 .app 중첩, 공백 포함 경로, 번들 밖 제외, /System/Library/CoreServices의 Finder → system), 상위 8개 정렬, 종료 불가 사유, osascript 오류 -1743 → denied, 15초 대기 로직(가짜 시계), 동시 종료 409, 목록 밖 path 400, 알림 apps 필드.
- node --test: 알림 문구(strings.js).
- Playwright(Linux + fixture): Monitor 앱 카드 en/ko, 확인 대화상자, 결과 줄, 팝오버 두 번 누르기, 대시보드 줄; 콘솔 오류 0, 넘침 0, 색은 그래프·막대·상태 아이콘만.
- CI macOS: `/api/memory/apps` 200, 앱 1개 이상, 각 앱 bytes > 0(실제 맥에서 그룹핑 확인). 종료는 CI에서 실행하지 않는다.
- 사용자 맥: 앱 하나 종료해 보기(첫 회 자동화 허용 창), 저장 안 된 문서가 있는 앱에서 저장 확인 창, 활동 상태 보기와 순위 비교.
