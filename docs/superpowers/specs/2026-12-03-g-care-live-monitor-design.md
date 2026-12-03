# G-Care v0.2 — 실시간 사용량 모니터 (iStat Menus 핵심)

## 의도
사용자가 iStat Menus를 쓰듯 **지금 이 순간** 맥이 무엇을 하고 있는지 보게 한다: CPU, 메모리, 네트워크, 디스크 I/O, 배터리, 상위 프로세스를 2초마다 갱신하고 최근 5분 그래프를 보여 준다. 메뉴 막대에는 항목별로 따로 켤 수 있는 값이 나온다. v0.1의 임계값 감시·정리 기능은 그대로 둔다.

## 목표 / 비목표
- 목표: 2초 갱신, 최근 5분 그래프, 메뉴 막대 다중 항목, 팝오버와 Monitor 화면, 영어·한국어, cgo 없음, sudo 없음, Linux에서도 같은 화면이 동작(개발·CI용).
- 비목표(v0.3): 온도·팬·전력(SMC/`powermetrics`는 관리자 권한 또는 Swift 보조 프로그램 필요), GPU, 코어별 CPU(macOS는 Mach API 필요; Linux만 /proc/stat로 제공해도 되지만 화면은 총합 기준), 메뉴 막대 안의 미니 그래프 이미지.
- 반(反)목표: 상주 CPU 비용이 눈에 띄는 것(엔진 + `top` 합쳐 2초당 1~2% 이내), 색으로 뜻을 전하는 그래프(GRAY ZONE 규칙 위반).

## 데이터 소스 (`internal/sys`, 새 파일 `live*.go`)
macOS(cgo 없이, 순수 Go + 짧은 명령):

| 지표 | 소스 |
|---|---|
| CPU 총 사용률(user/sys/idle) | 상주 `top -l 0 -s 2 -n 12 -o cpu -stats pid,command,cpu,mem` 한 프로세스의 스트림. 첫 샘플은 버린다 |
| 메모리(used, wired, compressor, app = used−wired−compressor, unused), 스왑(swapins/outs) | 같은 `top` 스트림의 `PhysMem:`·`VM:` 줄 + 총량은 기존 hw.memsize |
| 상위 프로세스(최대 12개: pid, 이름, CPU%, 메모리) | 같은 `top` 스트림의 프로세스 표 |
| 네트워크 바이트 in/out(인터페이스별 누적 → 초당 속도) | `golang.org/x/net/route` 로 `NET_RT_IFLIST2` sysctl 읽기(순수 Go). lo0·utun 제외, 합계와 인터페이스별 |
| 디스크 읽기·쓰기 속도 | 상주 `iostat -d -w 2 -c 0` 스트림(MB/s per disk)… 또는 `top`의 `Disks:` 누적값. 정밀한 쪽(`iostat`)을 쓴다 |
| 배터리 | 30초마다 `pmset -g batt` (퍼센트, 충전 중, 남은 시간) + `ioreg -rn AppleSmartBattery` (사이클, 설계/최대 용량 → 건강%) . 배터리 없으면 섹션 숨김 |

Linux twin: `/proc/stat`(cpu 총합), `/proc/meminfo`, `/proc/net/dev`, `/proc/diskstats`, `/proc/[pid]/stat`+`statm`(상위 프로세스, 두 샘플 차이로 CPU%), `/sys/class/power_supply/BAT*`. 파서는 모두 OS 독립 함수 + 실제 출력 픽스처 테스트.

실패 원칙: 한 소스가 죽어도 나머지는 계속. 상주 명령이 끝나면 5초 뒤 다시 띄운다(최대 무한, 로그 1줄). `-probe`에 라이브 값 한 샘플도 포함.

## 엔진 API
`GET /api/live` (2초 폴링용, 작게 유지):
```
{ at, interval: 2,
  cpu: { pct, user, sys, idle, cores, load1 },
  memory: { total, used, app, wired, compressed, free, pct, pressure, swapIn, swapOut },
  network: { down, up, totalDown, totalUp, ifaces:[{name, down, up}] },   // bytes/s, bytes
  diskIO: { read, write, disks:[{name, read, write}] },                      // bytes/s
  battery: null | { pct, charging, plugged, timeToEmptyMin, timeToFullMin, cycles, health, state },
  processes: [{ pid, name, cpu, mem }],                                     // 최대 12, CPU 순
  history: { cpu:[...], memory:[...], down:[...], up:[...], read:[...], write:[...] } } // 최근 150점(5분), 오래된 것부터
```
history는 `?history=0`이면 생략(팝오버·메뉴 막대용 경량 호출). 엔진은 라이브 샘플러를 **항상** 돌린다(메뉴 막대 값이 창 없이도 갱신돼야 하므로). 설정 키 추가: `liveSec` (1–10, 기본 2), `menuBarItems: { cpu, memory, network, diskio, battery, storage }` (bool, 기본 storage만 true = v0.1과 동일). 기존 `menuBar` 키는 `storage` 항목이 보여 주는 값("disk"|"cpu"|"memory"|"none")으로 의미를 유지한다.

## 화면
- 사이드바에 **Monitor**(한국어 "모니터") 탭을 Dashboard 다음에 추가.
- Monitor 화면: 카드 2열. CPU(큰 % + user/sys + 부하 + 5분 그래프), Memory(사용 % + app/wired/compressed 막대 + 스왑 + 그래프), Network(↓ ↑ 속도 + 그래프 2줄 + 세션 누적), Disk I/O(읽기/쓰기 + 그래프), Battery(있을 때만: %, 상태, 남은 시간, 사이클, 건강), Top processes 표(이름, CPU, 메모리; 2초 갱신, 정렬 유지).
- 그래프: 인라인 SVG 스파크라인, 선 #ABABAB, 채움 #303030, 축/격자 #333333. 색 없음. 높이 44px.
- 팝오버: 상단 헬스 줄 유지, 그 아래 CPU·메모리 2열(각각 % + 작은 스파크라인), 네트워크 ↓↑, 디스크 I/O, 배터리 한 줄, 기존 저장 공간 막대, 가동 시간·마지막 정리, 버튼. 높이는 내용에 맞춰 320×(420~560) 사이에서 조정.
- 대시보드: 기존 CPU 카드를 실제 사용률로 바꾸고(부하는 보조 숫자), 나머지 유지.
- 설정 > 감시: "메뉴 막대 항목" 체크 6개 + "갱신 주기(초)" 선택(1·2·3·5·10). 기존 "메뉴 막대 항목" 셀렉트는 "저장 공간 항목이 보여 주는 값"으로 이름만 바꾼다.
- 모든 새 문구는 app.js/tray.js/desktop/strings.js의 en·ko 사전에 추가(한국어 용어: 모니터, CPU 사용률, 앱 메모리, 와이어드, 압축됨, 스왑, 다운로드/업로드, 읽기/쓰기, 배터리, 충전 중, 남은 시간, 사이클, 건강, 상위 프로세스).

## 메뉴 막대 (Electron)
- 켜진 항목마다 `Tray` 인스턴스 하나(순서: storage, cpu, memory, network, diskio, battery). 글자만(템플릿 아이콘 + `setTitle`): cpu "23%", memory "63%", network "↓1.2M ↑80K"(초당, 단위 K/M/G 한 글자), diskio "R 2.1M W 0", battery "87%"(충전 중이면 "⚡87%"), storage 기존 로직. 모노스페이스 숫자(`setTitle(text, {fontType:'monospacedDigit'})`).
- 어느 항목을 눌러도 같은 팝오버가 그 항목 아래 열린다. 우클릭 메뉴는 공통.
- 메인 프로세스는 `/api/live?history=0`을 liveSec마다 읽어 제목을 갱신한다(항목이 하나도 안 켜져 있으면 `/api/status` 폴링만, v0.1과 같음).
- Linux에서는 Tray 다중 인스턴스가 안 될 수 있으므로 첫 항목만 만든다.

## 안전·성능
- 상주 `top`·`iostat`은 엔진 종료 시 함께 죽인다(프로세스 그룹). 엔진은 자식 stdin을 열어 두지 않는다.
- 파싱은 줄 단위, 실패한 줄은 건너뛴다. 메모리: history는 고정 크기 링(6×150 float32).
- `/api/live` 응답은 history 포함 ≤ 10 KB.

## 검증
- Linux: 파서 픽스처 테스트(macOS `top`·`iostat`·`pmset`·`ioreg` 실제 출력을 픽스처로), /proc 샘플러 테스트, 서버 테스트(`/api/live` 모양, settings 범위), Playwright로 Monitor·팝오버 영어/한국어 스크린샷과 콘솔 오류 없음, 2초 갱신 확인.
- CI macOS: 기존 런치 11단계 + `/api/live` 200 + `top` 자식 프로세스가 엔진 종료 후 남지 않음.
- 사용자 맥: 메뉴 막대 항목 여러 개 표시, 값이 활동 모니터와 대략 일치, 배터리 섹션, 상주 CPU 비용.
