# G-Care v0.6 — GPU 사용량

## 의도
사용자 요청: "GPU 사용량도 나오게 해줘". iStat Menus처럼 GPU 사용률을 메뉴 막대·팝오버·Monitor에서 본다. 영상 작업(DI실) 맥에서 GPU가 얼마나 바쁜지 바로 알고 싶다는 것.

## 목표 / 비목표
- 목표: GPU 전체 사용률(%)과 그래프, 렌더러·타일러 사용률, GPU 메모리, GPU 이름·코어 수. 메뉴 막대 7번째 항목 `gpu`(기본 켜짐), GPU 항목 팝오버, Monitor GPU 카드.
- 비목표: 앱별 GPU 사용량(공개 API 없음), GPU 온도·클럭(sudo `powermetrics` 필요), 외부 요청.
- 반목표: sudo 요구, 엔진 CPU 사용 눈에 띄게 증가, GPU를 못 읽는 맥에서 빈 카드·0% 같은 거짓 값.

## 접근
- 채택: `ioreg -r -d 1 -w 0 -c IOAccelerator` 출력의 `"PerformanceStatistics" = {…}`를 파싱. sudo 불필요, Apple Silicon·Intel·AMD 공통 키 `"Device Utilization %"`. iStat·Stats가 같은 방식.
- 버림: `powermetrics`(sudo), Metal/IOKit cgo(크로스 빌드 `CGO_ENABLED=0` 제약), `system_profiler`(느림, 사용률 없음).

## 엔진
- `internal/sys`: `ParseIoregGPU(text) []GPU` — 블록마다 PerformanceStatistics의 `Device Utilization %`(없으면 `GPU Activity(%)`), `Renderer Utilization %`, `Tiler Utilization %`, 사용 중 메모리(`In use system memory` → 없으면 `vramUsedBytes`), 전체(`VRAM,totalMB`×MiB 있으면), 이름(`"model"` 키; 없으면 IOClass로 추정: `AGX…`→"Apple GPU", `Intel…`→"Intel Graphics", `AMD…`→"AMD Radeon", 그 외 "GPU"), 코어 수(`"gpu-core-count"`, 없으면 0). Device Utilization을 못 찾은 블록은 버린다. 실제 출력 픽스처(Apple Silicon, Intel iGPU, AMD dGPU 각 1개, CRLF·잘린 출력·쓰레기 입력) 테스트.
- `/api/live`에 `"gpu": [{"name","cores","pct","renderer","tiler","memUsed","memTotal"}]`. GPU를 못 읽으면 `null`(배터리와 같은 규칙). 렌더러·타일러·메모리 중 못 읽은 필드는 0이 아니라 `null`로 보내고 UI는 그 줄을 숨긴다. `pct`·`name`은 항상 있다.
- darwin 샘플러: live 틱마다 ioreg 한 번(엔진의 다른 리더와 같은 타임아웃·WaitDelay·Stop 처리). 연속 실패하면 1분 동안 쉬었다 다시 시도하고 처음 실패만 로그. Linux: `null`(GPU 없음 취급).
- History: 시리즈 1개 추가 `gpu`(첫 GPU의 pct; 여러 GPU면 가장 높은 값). HistorySeries 13. `/api/live` ≤ 16 KB, `?history=0` ≤ 2 KB 상한 유지(넘으면 이유를 남기고 조정).
- 설정: `menuBarItems`에 `gpu` 추가(순서: storage, cpu, gpu, memory, network, diskio, battery). 옛 설정 파일에 키가 없으면 기본값 true(기존 규칙). rev 그대로.
- `-probe`가 GPU 원시값과 파싱 결과를 출력.

## 데스크톱 (메뉴 막대)
- 항목 `gpu`: 글자 `37%`, 미니 그래프는 CPU처럼 선/면(단색 g1). 템플릿 아이콘 `tray-gpuTemplate(@2x).png`(칩 모양, 기존 아이콘과 같은 선 굵기). GPU가 `null`이면 배터리처럼 항목을 숨긴다.
- popover-state·preload의 항목 목록, graph.js KINDS, strings에 gpu 추가. 기존 테스트의 목록 단언 갱신.

## 화면
- GPU 팝오버(`tray.html?item=gpu`): 머리글 = 아이콘 + "GPU" + 큰 % + 오른쪽 이름·코어("Apple M2 · 10코어"). 사용률 그래프(80px, 5분 눈금), 렌더러·타일러 %, GPU 메모리 사용(전체를 알면 "1.2 GB / 8 GB"). GPU가 둘 이상이면 GPU별 행(이름, % 막대). 높이 260–680.
- 전체(all) 팝오버: CPU 섹션 다음에 GPU 섹션(그래프 + 한 줄).
- Monitor: CPU 카드 다음에 GPU 카드(5분 그래프, 마우스 올리면 값, 렌더러·타일러·메모리). 대시보드는 그대로.
- 색은 그래프·막대·범례 점만(v0.4 팔레트). 모든 문구 en/ko. GPU가 없으면 카드·섹션을 숨긴다.

## 검증
- Go: 파서 픽스처, live JSON 모양, History 13 시리즈, 설정 기본값·옛 파일, 크기 상한, -race.
- node --test: 항목 목록, graph gpu 렌더.
- Playwright: gpu 팝오버 ko/en, all 팝오버, Monitor 카드, GPU 2개, GPU 없음(숨김), 색 감사, 콘솔 오류 0.
- Mac CI: `/api/live`의 gpu를 출력. 같은 러너에서 `ioreg -r -d 1 -c IOAccelerator`에 `Device Utilization %`가 있는데 엔진 gpu가 null이면 실패(가상 머신이라 GPU가 없으면 통과하고 그렇다고 로그).
- 사용자 맥: 활동 상태 보기 > 윈도우 > GPU 기록과 대략 같은지, 영상 재생 중 값이 오르는지.

## 빌더에게 맡김
- 아이콘 그림 세부, ioreg 블록 파서 구현 방식, 여러 GPU 표의 세부 배치.
