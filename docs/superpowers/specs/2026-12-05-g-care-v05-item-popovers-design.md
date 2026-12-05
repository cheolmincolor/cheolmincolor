# G-Care v0.5 — 메뉴 막대 항목별 팝오버

## 의도
사용자 요청: "메뉴바에서 메모리를 클릭하면 메모리만, 이더넷을 클릭하면 이더넷만 각각의 세부정보만 표시되게". iStat Menus처럼 항목마다 자기 드롭다운을 갖게 한다. 지금은 어느 항목을 눌러도 같은 전체 팝오버가 열린다.

## 동작
- 메뉴 막대 항목(storage, cpu, memory, network, diskio, battery)을 누르면 **그 항목의 세부 팝오버**가 그 항목 아래 열린다. 같은 항목을 다시 누르면 닫히고, 열린 상태에서 다른 항목을 누르면 그 항목 내용으로 바뀌고 그 아래로 옮겨진다.
- 창은 하나(기존 popover BrowserWindow)를 재사용한다. 메인 → 팝오버로 `tray-item` IPC(값은 6개 id 중 하나만; preload `onTrayItem(cb)`), 첫 로드는 `tray.html?item=<id>`. 팝오버는 그 모드만 그리고 높이를 보고한다(기존 reportHeight, 최소 260 · 최대 680).
- 오른쪽 클릭 메뉴는 그대로. Linux(트레이 1개, 클릭 없음)는 변화 없음.
- 설정 `popoverMode`: `"item"`(기본, 항목별) | `"all"`(v0.4의 전체 팝오버). Settings > 메뉴 막대에 선택 상자 "항목을 누르면 보여 줄 내용: 그 항목만 / 전체".

## 모드별 내용 (공통: 위 머리글 = 항목 아이콘 + 이름 + 큰 현재값, 아래 바닥글 = [G-Care 열기] [종료] + `© GRAY ZONE`)
- **cpu**: 사용률 큰 숫자 + 사용자/시스템/유휴, 사용자·시스템 적층 그래프(80px, 5분 눈금), 부하 1/5/15 · 코어 수, CPU 상위 프로세스 8개(이름, CPU% 막대).
- **memory**: 사용률 + 압박 상태, 앱/와이어드/압축/사용 가능 적층 막대와 범례 값, 사용률 그래프(80px), 스왑 인/아웃, **메모리를 많이 쓰는 앱 5개 + [종료]**(v0.5 기능; 압박과 상관없이 항상, 두 번 누르기 확인).
- **network**: ↓/↑ 큰 숫자, 두 선 그래프(80px), **인터페이스 표**: 친숙한 이름(Wi-Fi, 이더넷, Thunderbolt Bridge…)·장치 이름(en0)·IPv4 주소·↓·↑, 세션 누적. 공인 IP는 조회하지 않는다(외부 요청 금지).
- **diskio**: 읽기/쓰기 큰 숫자, 두 선 그래프(80px), 디스크별 표(이름, R, W).
- **battery**: 수준 막대 + %, 상태(충전 중/전원 연결됨/배터리 사용), 남은 시간, 사이클, 건강, 수준 그래프(80px). 배터리가 없으면 "배터리 없음".
- **storage**: 볼륨별 막대(NAS 포함, 연결 안 됨 표시), 마지막 정리, [지금 스캔] 버튼(기존 동작), 알림 목록.
- 그래프·막대 색은 v0.4 팔레트, 나머지 무채색. 모든 문구 en/ko.

## 엔진 추가 (network 모드용)
- `/api/live`의 `network.ifaces[]`에 `label`(친숙한 이름)과 `addr`(첫 IPv4, 없으면 "")을 추가. `addr`는 Go `net.Interfaces()`/`Addrs()`(순수 Go). `label`은 darwin에서 `networksetup -listallhardwareports`를 5분마다 실행해 "Hardware Port: Wi-Fi / Device: en0"를 파싱(실패 시 장치 이름 그대로). Linux는 장치 이름. 파서는 픽스처 테스트.
- `/api/live?history=0` 크기 상한 테스트 유지(≤ 2 KB → 필요하면 3 KB로 조정하고 이유를 남김).

## 검증
- Go: networksetup 파서, ifaces label/addr, 설정 popoverMode 기본값·검증.
- node --test: main.js에서 떼어 낸 순수 함수(어느 항목 클릭 → 열기/닫기/전환 결정)를 strings.js 또는 새 popover-state.js로 빼서 테스트.
- Playwright: `tray.html?item=` 6개 모드 en/ko 스크린샷, 각 높이(≤ 680), 콘솔 오류 0, 색 감사, `all` 모드가 v0.4와 같음.
- 사용자 맥: 항목별로 눌러 그 항목만 보이는지, 다른 항목으로 전환 시 위치 이동, 인터페이스 이름·IP.
