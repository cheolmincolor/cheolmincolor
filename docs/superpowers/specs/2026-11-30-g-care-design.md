# G-Care — 맥 관리 앱 구현 계획

## Context
사용자는 "내 맥을 항상 최적화해서 관리하는 앱"을 원한다. 레퍼런스(CleanMyMac, Mole, OnyX, Stats, iStat Menus, Macharsis)를 조사한 뒤 사용자가 정한 것:

- **올인원**(정리 + 모니터 + 유지보수), **일반 맥 관리**(DI실 특화 없음)
- **이름 G-Care**, 저장소 폴더 `g-care/`, GRAYZONE 앱 라인업의 하나. 런치 화면 **존 I**
- **Go 엔진 + Electron**, G-Copy의 틀을 그대로 재사용
- **v0.1 범위**: 대시보드 + 메뉴바 감시·알림 + **iStat Menus 같은 상단바 메뉴** + 정리 5개 모듈 + 기록. 앱 삭제·큰 파일·유지보수 명령은 v0.2
- 설계 원칙(레퍼런스 공통): ① 삭제 전 미리보기와 확인, 기본은 휴지통으로, 작업 기록 남김 ② 정리 대상은 켜고 끌 수 있는 모듈 ③ "항상 관리" = 메뉴바 상주 + 임계값 알림 ④ v0.1은 sudo 없음, 권한 오류는 안내만

개발은 이 Linux 컨테이너(Go 1.24.7, Node 22 있음)에서 하고, 맥 전용 동작은 CI(macOS)와 사용자 맥에서 확인한다.

## 템플릿: G-Copy에서 가져오는 것
| G-Copy 파일 | 처리 |
|---|---|
| `desktop/splash.js`, `splash-preload.js`, `assets/fonts/*`, `internal/server/web/fonts/*`, `desktop/.gitignore` | 그대로 복사 |
| `desktop/splash.html` | `<title>`만 변경 |
| `desktop/launch.js` | `ZONE = 1`만 변경 (`launch.js:10`) |
| `desktop/updater.js`, `make-release.mjs`, `package.sh` | 이름·환경변수 치환만 (`GCOPY_*`→`GCARE_*`, `G-Copy`→`G-Care`, `gcopy-engine`→`gcare-engine`, 번들 id `app.gcare.desktop`) |
| `desktop/package.json` | `gcare-desktop`, productName `G-Care`, version `0.1.0`, updateFeed `…/g-care-updates`. lock 파일은 `npm install`로 재생성 |
| `desktop/preload.js` | 전역 `window.gcareNative`. `pathForFile`/`setProgress`/`setScheduleInfo` 제거, `openPrivacySettings()` 추가 |
| `desktop/main.js` | 엔진 spawn/stop(37–92), 창 생성(94–137), 메뉴(180–196), 업데이트(198–251), `trusted` IPC, 런치 11단계(344–422), 생명주기 유지. 백업 전용(busy/schedule/progress) 제거. 트레이는 새로 작성(아래) |
| `desktop/build/mac-info.plist` | Downloads 등 사용 설명 유지 + `NSAppleEventsUsageDescription` 추가(Finder로 휴지통 비우기) |
| `main.go` | `GCARE_CONFIG_DIR`, 설정 폴더 `G-Care`, 기본 포트 **47810**, `-volumes` 제거, 스케줄러 대신 `monitor.Run` |
| `internal/server/server.go` 26–192행 | 토큰·쿠키(`gcare_session`)·loopback·Origin·CSP·JSON 헬퍼 그대로. 라우트만 교체 |
| `internal/server/history.go` 설정 부분, `server_test.go` 인증 테스트(21–106, 198–235) | 그대로 |
| `internal/engine/disk_unix.go`(statfs), `plat_darwin.go:41`(renameNoReplace), `volumes_darwin.go` | `internal/sys`, `internal/clean`으로 이동 |
| `web/app.js` 1–127(헬퍼, api, store), 1526–1673(업데이트 알약·대화상자); `style.css` `:root`·버튼·dialog·배너; `index.html` 헤더(`© GRAY ZONE`)·업데이트 대화상자 | 복사 후 화면 본문만 새로 |
| `.github/workflows/g-copy-release.yml` | `g-care-release.yml`: 경로·이름·시크릿 `GCARE_UPDATE_KEY`·태그 `g-care-v*`/`g-care-updates`·버전 grep 대상 `internal/server/version.go`·포트 47910·`pgrep gcare-engine`. **Linux 잡 추가**(`go vet`, `go test`) |
| 아이콘(`build/icon.*`, `trayTrayTemplate*.png`) | 새 그림 필요. 우선 G-Copy 것을 자리표시자로 쓰고 배포 전 교체 (아이콘은 디자인 규칙 범위 밖) |
| 업데이트 서명 키 | 새 Ed25519 쌍. 사용자가 맥에서 `openssl genpkey -algorithm ed25519`로 생성, 공개키 → `desktop/update-key.pem`, 개인키 → 저장소 시크릿 `GCARE_UPDATE_KEY` |

## 패키지 구조 (`g-care/`)
```
go.mod (module gcare, golang.org/x/sys만)   main.go   README.md   .gitignore
internal/server/   version.go(Version="0.1.0")  server.go  status.go  scan.go  clean.go
                   history.go(설정+기록)  reveal.go  server_test.go  web/{index.html,style.css,app.js,tray.html,fonts/}
internal/sys/      types.go  sampler_darwin.go  sampler_linux.go  parse.go(+test)  monitor.go(+test)
internal/clean/    module.go  modules_darwin.go  modules_linux.go  protect.go  scan.go  trash.go
                   trash_darwin.go  trash_other.go  rename_{darwin,linux}.go  apply.go  oplog.go (+tests)
desktop/           main.js preload.js launch.js splash.* updater.js make-release.mjs package.sh package.json
                   RELEASE_NOTES.md update-key.pem assets/ build/
.github/workflows/g-care-release.yml
```

## 지표 수집: `golang.org/x/sys/unix` + 작은 exec (gopsutil 안 씀)
`CGO_ENABLED=0`로 Linux에서 darwin 크로스 빌드하는 게 제약. x/sys는 이미 G-Copy 의존성이고 cgo 없이 됨.

| 지표 | darwin 소스 |
|---|---|
| 디스크 총량/여유 | `unix.Statfs` + `unix.Getfsstat`로 마운트 목록(`/`, `/Volumes/*`, `/System/Volumes/*`·devfs·autofs 제외) |
| 메모리 총량 | `sysctl hw.memsize`, 페이지 크기 `hw.pagesize` |
| 메모리 사용 | `vm_stat` 실행 결과 파싱 (wired + anonymous + compressed = 활성 상태 보기의 "사용 중") |
| 메모리 압박 | `sysctl kern.memorystatus_vm_pressure_level` (1 정상, 2 주의, 4 위험) |
| CPU | `sysctl vm.loadavg` → 1/5/15분 부하, `load1 / hw.ncpu`를 %로 ("CPU 부하(1분)"이라고 표기) |
| 가동 시간 | `sysctl kern.boottime` |

Linux용 twin(`/proc/meminfo`, `/proc/loadavg`, `/proc/self/mounts`)을 두어 개발 중 대시보드가 여기서도 돌아가게 한다. `gcare-engine -probe` 플래그로 원시값을 출력해 맥 터미널에서 바로 확인한다. 퍼지 가능 용량(purgeable)은 Obj-C가 필요해 v0.3.

## HTTP API (G-Copy와 같은 쿠키·Origin·JSON 가드, 작업은 `/api/job` 패턴: POST 시작, GET 폴링, dismiss까지 유지)
```
GET  /api/status   { version, at, disks:[{name,path,kind,total,free,used,pct,level}], memory:{total,used,free,pct,pressure},
                     cpu:{load1,load5,load15,cores,pct}, uptimeSec, lastClean|null, health:{level,text},
                     alerts:[{id,level,text,since}], fullDiskAccess:"unknown|missing|ok" }
GET  /api/modules  { modules:[{id,name,description,defaultOn,permanentAllowed,permanent,roots}] }
POST /api/scan {modules}  GET /api/scan  POST /api/scan/cancel  POST /api/scan/dismiss
     스캔 스냅샷: status, id, progress, modules:[{id,bytes,items:[{id,path,name,bytes,files,modified,kind,safe,note}],denied}], denied
POST /api/clean {scanId, items:[id…]}  GET /api/clean  POST /api/clean/dismiss
     적용 스냅샷: progress, results:[{path,bytes,action:"trashed|deleted|failed",error}], summary, opId
POST /api/trash/empty   GET /api/history   GET/POST /api/settings   POST /api/reveal {path}
```
**안전 불변식(테스트로 고정)**: `/api/clean`은 현재 스캔 결과에 있는 item id만 받는다. 엔진은 스스로 나열하지 않은 경로를 절대 지우지 않는다. id = hash(scanId, path).

## 정리 모듈 (v0.1, 모두 `~` 아래라 rename으로 휴지통 이동 가능)
| id | 대상 | 비고 |
|---|---|---|
| caches | `~/Library/Caches/*` | 앱별 폴더의 **내용**만 비우고 폴더는 유지. 보호 목록(`com.apple.bird`, `CloudKit`, `com.apple.Safari*`, `com.apple.HomeKit`, `com.apple.akd` 등) 제외 |
| logs | `~/Library/Logs/*` | |
| installers | `~/Downloads`의 `.dmg/.pkg/.zip`, N일(기본 30) 이상 | |
| devcaches | Xcode DerivedData, CoreSimulator Caches, Homebrew cache, npm/yarn/pnpm/pip/go/cargo 캐시 | 존재하는 것만 |
| trash | `~/.Trash` 크기 표시 + 비우기 | darwin은 Finder osascript |

휴지통 이동: `renamex_np(RENAME_EXCL)`로 `~/.Trash`에 넣고 충돌 시 Finder식 " 12.34.56" 접미사. EXDEV면 Finder 경로. 모듈별 "영구 삭제" 옵션(기본 꺼짐). 모든 결과는 `operations.json`(최신 500건, 원자적 저장)에 기록.

## 감시·알림 (`internal/sys/monitor.go`, 주입 가능한 시계·Sampler로 테스트)
- 샘플 주기 기본 60초(최소 15). 디스크 ≥80% 주의, ≥90% 위험. 해제는 임계값 −3포인트(히스테리시스). 메모리 압박 warn/critical에 알림.
- 교차할 때마다 새 alert id 발급. Electron main이 `seenAlerts`로 한 번만 시스템 알림(클릭 → 창 열기).

## 상단바 메뉴 (iStat Menus 방식) — Electron `desktop/main.js` + `web/tray.html`
- main 프로세스가 엔진 토큰 쿠키로 `GET /api/status`를 주기 폴링(창이 숨겨져도 동작).
- 트레이 아이콘 옆 글자: 설정에 따라 `83%`(가장 찬 볼륨) 또는 CPU/메모리 중 선택(`tray.setTitle`).
- 아이콘 클릭 → **팝오버 창**(frameless `BrowserWindow`, 트레이 아이콘 아래 위치, 포커스 잃으면 닫힘). 내용은 엔진이 서빙하는 `tray.html`: CPU 부하, 메모리 사용/압박, 볼륨별 디스크 막대, 가동 시간, 최근 정리, 버튼 [지금 스캔] [G-Care 열기] [종료]. 스타일은 메인 화면과 같은 무채색 토큰, `© GRAY ZONE` 표기 하단.
- 우클릭 → 네이티브 컨텍스트 메뉴(열기/스캔/종료)로 같은 기능.
- 창 닫기는 항상 숨김(첫 번째만 "메뉴바에서 계속 실행 중" 알림). 로그인 시 열면 창 없이 조용히 시작(G-Copy `main.js:346`). `window-all-closed`에서 종료 안 함. 정리 적용 중 Cmd+Q는 확인.

## 화면 (GRAY ZONE 규칙: 무채색, Pretendard, `© GRAY ZONE` 우상단 11px/500/0.14em/#8A8A8A, 색은 12–18px 상태 아이콘만)
상단바 56px, 사이드바 260px, 하단 상태줄 32px, 최소 폭 860. 헤더: 아이콘 + **G-Care** / 우측 `© GRAY ZONE`, 업데이트 알약, [지금 스캔].
- **대시보드**: 건강 한 줄(아이콘 + "Macintosh HD가 91% 찼습니다"). 카드: 볼륨별(6px 막대, 사용/전체·여유), 메모리(사용/전체, 압박), CPU(부하/코어), 가동 시간, 마지막 정리. [쓸모없는 파일 찾기] → 정리 화면. 권한 부족 시 전체 디스크 접근 안내 배너.
- **정리**: 왼쪽 모듈 스위치 목록(스캔 후 모듈별 용량), 결과는 모듈별 표(체크, 이름, 경로, 크기, 수정일). "안전 항목 선택" 기본. [휴지통으로 이동](영구 삭제 모듈만 선택 시 "N개 영구 삭제" + 경고 아이콘). 확인 대화상자 → 진행 막대 → 결과(실패는 Finder에서 보기).
- **기록**: G-Copy `.hist` 방식. "모듈 5개 정리 · 3.2 GB 휴지통으로", 펼치면 상세.
- **설정**: 임계값 2개, 메모리 알림, 샘플 주기, 메뉴바 표시 항목(디스크/CPU/메모리/없음), 로그인 시 열기, 설치파일 기준 일수, 모듈별 영구 삭제, 자동 업데이트 확인.
- 상태줄: 좌 "감시 중 · 12초 전 샘플" / "~/Library/Caches 스캔 중…", 우 "디스크 71% · 메모리 63%".

## 구현 순서 (각 단계가 테스트 가능한 증분)
1. **엔진 뼈대**: `go.mod`, `main.go`, `server/{version,server,history}.go`, `web/`(헤더·사이드바·빈 대시보드·`© GRAY ZONE`), `server_test.go` 인증 테스트. 완료 기준: `go test ./...` 통과, `go run .`으로 페이지 열림.
2. **데스크톱 셸**: `desktop/*` 복사·치환, `ZONE=1`, 다듬은 `preload.js`/`main.js`, plist, `g-care-release.yml`. 키 쌍은 사용자가 생성(그 전까지 release 잡은 실패해도 mac 잡은 통과). 완료 기준: CI에서 `11/11 Ready`.
3. **지표**: `internal/sys` 샘플러(darwin+linux), 파서+테스트, `/api/status`, 대시보드 카드 5초 폴링. 완료 기준: Linux에서 실제 숫자 표시, CI 엔진 체크가 `/api/status` 200.
4. **감시 + 상단바 메뉴**: `monitor.go`+테스트, 알림, 설정 화면, main.js 폴링·트레이 타이틀·팝오버(`tray.html`)·숨김·로그인 항목. 완료 기준: 가짜 시계 테스트 통과, 맥에서 임계값 낮춰 알림 한 번만 옴.
5. **스캔**: `clean/module.go`, `modules_*.go`, `protect.go`, `scan.go`+테스트(가짜 홈 `t.TempDir`), `/api/modules`, `/api/scan`, 정리 화면 미리보기·권한 배너.
6. **적용 + 기록**: `trash.go`, `rename_*.go`, `apply.go`, `oplog.go`+테스트, `/api/clean`, `/api/history`, 확인 대화상자, 진행, 결과, 기록 화면, 대시보드 "마지막 정리".
7. **휴지통 모듈·Finder 대체 경로·영구 삭제 옵션**: `trash_darwin.go`(osascript), `/api/trash/empty`, plist 문구, 설정 연동.
8. **마무리·배포**: README(한국어, Gatekeeper 안내는 g-copy README:23 방식), RELEASE_NOTES, `::selection`/`accent-color`, 양쪽 버전 0.1.0, 푸시 → CI 릴리스 → 맥 확인 목록. 디자인 스킬의 앱 표에 G-Care(존 I) 행 추가는 사용자에게 요청(스킬은 저장소 밖).
9. **v0.2**: 앱 삭제(`internal/apps`, `howett.net/plist`), 큰 파일(G-Copy 폴더 선택 대화상자 재사용), 유지보수(`dscacheutil -flushcache`, `qlmanage -r cache`, `lsregister`), 브라우저·메일 캐시(실행 중이면 거부).

## 검증
**Linux(여기서)**: `go vet ./... && go test -race ./...`. 테스트 대상: vm_stat·loadavg 파서(실제 출력 픽스처), 마운트 필터, 모니터 히스테리시스(79→81→89→91→88→76%에서 alert id 정확히 2개), 스캔(가짜 홈, 설치파일 일수, 보호 목록, 권한 오류는 `denied`로 집계, 취소), 휴지통 rename·충돌 접미사·EXDEV 분류, apply(스캔 밖 id 거부, 부분 실패 계속, 기록), 서버 httptest(인증, status 모양, scan→clean 왕복, settings, history). 컨테이너가 root라 chmod 기반 권한 테스트는 주입 훅 사용.
**CI(macOS)**: 버전 일치, `go test -race`, `package.sh`, codesign 검증, 엔진 HTTP 200(47910), 앱 `11/11 Ready` + `self-test passed`, `gcare-engine` 잔류 없음, 런치 화면 PNG 아티팩트.
**사용자 맥에서만 가능**: sysctl 이름·`vm_stat` 형식(`-probe`로 확인), 전체 디스크 접근 없이 `~/.Trash`로 rename이 되는지(**가장 먼저 확인**, 안 되면 Finder 경로를 기본으로), Finder 자동화 프롬프트, Downloads 접근 동의, `tray.setTitle`, 팝오버 위치, 알림, 로그인 항목, Gatekeeper "그래도 열기", GRAY ZONE 스크린샷 점검(일반·대화상자·오류·최소 창·글자 선택).

## 위험
- TCC/전체 디스크 접근: EPERM은 "읽지 못한 폴더 N개"로 집계하고 절대 실패시키지 않음.
- 실행 중인 앱의 캐시: 폴더는 두고 내용만, 보호 목록 유지.
- Electron 상주 메모리 150–250MB(엔진 ~15MB). v0.3에서 N분 숨김 후 창 파괴.
- 공증 없음: 임시 서명 + README 안내.
- 새 아이콘·트레이 그림은 배포 전 교체 필요.
