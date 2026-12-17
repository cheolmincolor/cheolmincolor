# 2026-12-17: 존 칸 외곽선, 런치 화면 끝 숫자

2026-12-17에 정한 두 규칙을 반영한 뒤의 화면입니다(Linux, Chromium, 2배 해상도).

| 파일 | 확인한 것 |
|---|---|
| `launch-zone-x.png` | 존 X 칸 위에만 "X". 웨지 아래 오른쪽 끝 "X"는 숨김(자리는 남겨 상태 문구가 가운데에 있음) |
| `popover-cpu.png`, `popover-all.png` | 상위 프로세스 8px 웨지: X 칸 테두리 #333333(채워지면 제 회색), 흰 외곽선 없음 |
| `monitor-processes.png`, `monitor-memory-apps.png` | Monitor의 8px 행 웨지도 같음 |
| `popover-battery.png` | 14px 배터리 웨지는 X 칸 #E8E8E8 외곽선 유지 |

측정값: 8px 웨지 X 칸 = rgb(51,51,51) 또는 채움색, 14px·28px 웨지 X 칸 = rgb(232,232,232), 존 0 칸 = rgb(42,42,42).
