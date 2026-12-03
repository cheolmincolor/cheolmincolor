# G-Care v0.3 — 앱 삭제, NAS 용량, 아이콘, 메뉴 막대 기본값

사용자가 0.2.0을 맥에서 확인한 뒤 요청한 네 가지. 결정은 모두 사용자 확인 완료.

## 1. 아이콘 (게이지/다이얼 모티프)
- 앱 아이콘: G-Copy와 같은 틀(1024 캔버스, 어두운 둥근 사각형 `#2a2a2e→#141416` 바탕, 밝은 형태 하나 `#f4f4f6→#d6d6da`, 그림자)에 **반원 게이지와 바늘**. 바늘은 어두운 색(#18181a), 게이지 눈금은 회색(#7a7a80). 색 없음(GRAYZONE 가족).
- 산출물: `desktop/build/icon.svg`(원본), `icon.png`(1024), `icon.icns`(16·32·64·128·256·512·1024, PNG 기반), `icon.ico`(16·32·48·256), `internal/server/web/icon.png`(앱 헤더용, 기존 크기 유지). 렌더는 Playwright Chromium 스크린샷(배경 투명), icns/ico는 Pillow.
- 메뉴 막대 템플릿 아이콘(검정 + 알파, 18×18 와 36×36 @2x, `desktop/assets/tray-<item>Template.png` / `@2x`): `storage`(디스크), `cpu`(칩), `memory`(메모리 막대), `network`(↑↓ 화살표), `diskio`(원판), `battery`(배터리), 그리고 기본 `trayTemplate.png`은 작은 게이지로 교체. 선 굵기 1.6, 18px 안에서 알아볼 것. 원본 SVG는 `desktop/build/tray-<item>.svg`.
- `desktop/main.js`의 `makeTray(item)`가 항목별 아이콘을 쓴다.

## 2. 메뉴 막대: 기본 전부 켜기
- `DefaultSettings().MenuBarItems`는 6개 모두 true.
- 기존 설정 파일 이행: `Settings.Rev int (json "rev")`. 불러온 파일의 rev < 1이면 MenuBarItems를 기본값(전부 true)으로 바꾸고 rev=1로 저장. 이후 사용자가 끈 것은 유지.
- 메뉴 막대 공간이 모자라면 macOS가 왼쪽 항목부터 숨기므로 순서는 유지(storage, cpu, memory, network, diskio, battery).

## 3. NAS(네트워크 볼륨) 용량
- `sys.KeepDarwinMount`: `smbfs`·`nfs`·`afpfs`·`webdav`를 **포함**하되 `/Volumes/*` 아래 것만. `Disk.Kind`에 `"network"`(`KindNetwork`) 추가. Linux twin: `cifs`·`nfs`·`nfs4`·`fuse.sshfs`도 network.
- **멈춤 방지**: 네트워크 볼륨은 `unix.Statfs(point)`를 부르지 않고 `Getfsstat(MNT_NOWAIT)` 버퍼의 `Blocks/Bavail/Bsize`를 그대로 쓴다(끊긴 SMB에서 statfs가 수십 초 멈출 수 있음). 이름은 마운트 지점 마지막 요소, 서버 주소는 `Mntfromname`(`//user@nas/share` → 표시용 `nas/share`, 사용자 이름은 제거)을 `Disk.Source`에.
- 기억: 엔진이 마지막으로 본 네트워크 볼륨을 `<config>/volumes.json`에 저장(name, path, source, total, free, lastSeen). 마운트가 끊기면 `/api/status.disks`에 `connected:false`로 계속 나오고(용량은 마지막 값, pct 유지, level "off"), 알림은 내지 않는다. 다시 마운트되면 갱신. 목록에서 지우기: `POST /api/volumes/forget {path}`.
- 감시: 같은 임계값 적용. 설정 `watchNetwork bool`(기본 true): 끄면 네트워크 볼륨은 표시만 하고 알림 없음.
- 정리 모듈은 네트워크 볼륨을 절대 건드리지 않는다(홈 아래만 스캔하므로 자동 충족; 테스트로 고정).
- 화면: 대시보드 볼륨 카드에 종류 표시 "NAS"(en "NAS", ko "NAS"), 연결 안 됨이면 카드가 흐리고 "연결 안 됨 · 마지막 확인 3일 전". 팝오버 볼륨 줄도 같은 표시. 메뉴 막대 storage 항목은 "가장 찬 볼륨"에 네트워크 볼륨도 포함(설정 `menuBar`가 disk일 때). 헬스 한 줄도 포함.
- `-probe`에 네트워크 마운트 전부(fstype, from, 유지 여부) 출력.
- README: Finder ⌘K로 NAS를 한 번 마운트하면 그때부터 보인다, 로그인 항목에 NAS 볼륨을 넣어 두면 자동 마운트된다.

## 4. 앱 삭제 (AppCleaner 방식) — 새 패키지 `internal/apps`
- 목록 `apps.List(opts)`: `/Applications`, `/Applications/*/`(한 단계, Utilities 제외), `~/Applications`의 `*.app`. `/System/Applications`는 **목록에 넣지 않는다**. 각 앱: `Info.plist`(XML·바이너리 — `howett.net/plist` v1.0.1, 순수 Go)에서 `CFBundleIdentifier`, `CFBundleName`/`CFBundleDisplayName`, `CFBundleShortVersionString`, `CFBundleExecutable`; 크기(bundle du, 캐시 60초); App Store 여부(`Contents/_MASReceipt` 존재); 마지막 사용은 생략(v0.4).
- 관련 파일 찾기 `apps.Related(home, app)` — 후보 위치(모두 `~/Library` 아래; `/Library`는 **표시만, 관리자 권한 필요라 제외**):
  `Application Support/<id|name>`, `Caches/<id>`, `Caches/<name>`, `Preferences/<id>.plist`, `Preferences/ByHost/<id>.*.plist`, `Containers/<id>`, `Group Containers/*<id>*`(팀 접두사), `Logs/<id|name>`, `Saved Application State/<id>.savedState`, `HTTPStorages/<id>`, `WebKit/<id>`, `Cookies/<id>.binarycookies`, `LaunchAgents/<id>*.plist`, `Application Scripts/<id>`, `Preferences/<id>.*`(sfl 등). 이름 비교는 대소문자 무시, 정확히 일치만(부분 일치 금지: "Mail"이 "MailMate"를 잡으면 안 됨). 번들 ID가 `com.apple.`로 시작하는 앱은 목록에 있어도 **삭제 불가**로 표시.
- 안전:
  - 실행 중이면 거부: `ps -axo pid=,comm=`에서 `<app>/Contents/MacOS/` 접두사 일치(Linux 테스트는 주입 훅). 메시지 "먼저 종료하세요".
  - 자기 자신(G-Care.app, `app.gcare.desktop`), `com.apple.*`, 번들 ID 없는 앱(이름으로만 찾기 → 관련 파일은 표시하되 기본 선택 해제), `/Volumes/*`의 앱은 거부.
  - 제거는 기존 `clean.Apply` 재사용: 앱 스캔을 `clean.ScanSnapshot`(module id `app`, 아이템은 `.app` 번들 + 관련 파일; id = `ItemID(scanID, path)`)로 만들어 `StartApply`에 넘긴다 → 스캔 밖 id 거부, 심링크 거부, `changedSinceScan`, 휴지통 rename + EXDEV/EACCES 시 Finder osascript 대체(루트 소유 앱은 Finder가 관리자 암호를 묻는다)가 그대로 적용. 영구 삭제 없음(항상 휴지통). 기록은 `Operation.Kind = "uninstall"`, `Modules = [<bundle id>]`, `App string` 필드 추가.
  - `.app`이 디렉터리라 trash rename은 디렉터리 단위로 1회.
- API: `GET /api/apps` → `{apps:[{path,name,id,version,bytes,store,removable,reason}], scannedAt}`(60초 캐시, `?refresh=1`); `POST /api/apps/scan {path}` → 기존 scan 작업 패턴(`GET /api/apps/scan`, `/cancel`, `/dismiss`)으로 `{app, scan:ScanSnapshot}`; `POST /api/apps/remove {scanId, items}` → 기존 `/api/clean` 작업과 같은 스냅샷(`GET /api/clean`로 폴링해도 되게 같은 Apply 슬롯을 쓴다). 정리 작업이 돌고 있으면 409.
- 화면: 사이드바 **Apps**(ko "앱 삭제") 탭을 Clean 다음에. 왼쪽 앱 목록(검색 상자, 이름·버전·크기, App Store 표시), 오른쪽에 고른 앱의 관련 파일 표(체크, 종류 — "앱", "지원 파일", "캐시", "환경설정", "컨테이너", "로그", "저장된 상태", "로그인 항목", "기타" — 경로, 크기). 기본 전부 선택(안전 항목). 버튼 **Uninstall**(ko "삭제") → 확인 대화상자("'Name'과 관련 파일 N개(X GB)를 휴지통으로 옮깁니다") → 진행 → 결과(실패는 Finder에서 보기). 실행 중이면 버튼 비활성 + "먼저 종료하세요". 모든 문구 en/ko.
- 기록 화면: "'Slack' 삭제 · 파일 7개 · 412 MB 휴지통으로".

## 비목표
- `/Library` 아래 시스템 전체 파일 삭제(관리자 권한), 앱 실행 기록 기반 "오래 안 쓴 앱", NAS 자동 마운트, SNMP/웹으로 NAS 직접 조회.

## 검증
- Linux: `internal/apps` 테스트(가짜 Applications 폴더 + 가짜 홈: 정확 일치만, 실행 중 거부, com.apple 거부, 심링크 거부, 스캔 밖 id 거부, 기록 kind), sys 마운트 필터 테스트(smbfs 포함, /Volumes 밖 제외, network는 statfs 안 부름 — 주입 훅), volumes.json 왕복, 서버 테스트(apps API, status에 connected:false, forget), Playwright 스크린샷 en/ko(Apps 화면, 대시보드 NAS 카드 연결됨/안 됨, 팝오버), 아이콘 PNG 크기·투명도·템플릿(검정만) 검사.
- CI macOS: 기존 검사 + `/api/apps` 200에 앱 1개 이상, `-probe`에 마운트 목록.
- 사용자 맥: NAS 마운트 후 카드 표시, 언마운트 후 "연결 안 됨", 앱 하나 삭제해 보기(루트 소유 앱은 관리자 암호 창), 메뉴 막대 6개 항목·아이콘.
