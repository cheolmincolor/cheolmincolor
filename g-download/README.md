# G-Download

0.3.0까지의 이름은 G-Save였습니다. 설치된 G-Save는 자동 업데이트로 G-Download가 되고, 처음 열릴 때 앱 이름도 G-Download.app으로 바뀝니다.

YouTube 영상을 **원하는 화질로** 저장하는 GRAY ZONE 앱입니다.

주소 붙여 넣기 → 화질 고르기 → **저장**

- 받을 수 있는 화질(2160p, 1080p, 720p …)을 영상마다 보여 줍니다.
- 여러 영상을 넣으면 저장 목록에서 차례로 받습니다. 진행률, 취소, 다시 시도를 할 수 있습니다.
- 다운로드 도구(yt-dlp)와 영상·소리를 합치는 도구(ffmpeg)가 앱 안에 들어 있어서 따로 설치할 것이 없습니다.
- 시작할 때마다 업데이트를 확인하고, 새 버전이 있으면 알려 줍니다.

## 설치

zip을 풀고 `G-Download.app`을 응용 프로그램 폴더로 옮긴 뒤 실행합니다.

| Mac 종류 | 받을 파일 |
|---|---|
| Apple Silicon (M1 이후) | `G-Download-버전-mac-arm64.zip` |
| Intel | `G-Download-버전-mac-x64.zip` |

처음 열 때 "확인되지 않은 개발자" 경고가 나오면 **시스템 설정 > 개인정보 보호 및 보안 > 그래도 열기**를 누릅니다.
Apple 개발자 계정으로 공증하지 않은 앱이라서 나오는 경고입니다.

## 받지 못할 때

YouTube는 자주 바뀝니다. 영상을 받지 못하면 먼저 G-Download를 최신 버전으로 업데이트하세요.
새 버전에는 그때의 최신 yt-dlp가 들어갑니다.

## 직접 만들기

Node.js, curl, zip이 필요합니다. Linux와 macOS에서 됩니다.

```sh
cd g-download/desktop
npm ci
npm test               # 단위 테스트
npm start              # 개발 실행 (시스템의 yt-dlp, ffmpeg 사용)
bash package.sh        # dist/ 에 Mac용 zip 두 개 (Apple Silicon, Intel)
```

`npm start`로 실행할 때는 PATH에 `yt-dlp`가 있어야 합니다(`ffmpeg`는 있으면 씀).

## 릴리스

`g-download/desktop/package.json`의 버전을 올리고 `RELEASE_NOTES.md`에 바뀐 점을 적은 뒤 커밋·푸시합니다.
GitHub Actions가 Mac에서 빌드·테스트하고 릴리스를 올립니다. 업데이트 서명에는 저장소 시크릿 `GSAVE_UPDATE_KEY`(`desktop/update-key.pem`과 짝인 개인 키)가 필요합니다.

## 구성

| 파일 | 하는 일 |
|---|---|
| `desktop/main.js` | 앱 본체: 런치 화면 단계, 저장 목록(한 번에 하나씩), 업데이트 |
| `desktop/downloader.js` | yt-dlp 실행: 화질 목록, 저장, 진행률, 오류 문구 |
| `desktop/index.html`, `app.js`, `app.css` | 메인 화면 (GRAY ZONE 디자인 규칙) |
| `desktop/launch.js`, `splash.*` | GRAY ZONE 런치 화면 (존 I) |
| `desktop/updater.js`, `make-release.mjs` | 서명된 자동 업데이트 (G-Copy와 같은 방식) |

## 주의

본인 영상, 저작권이 없는 영상, 허락받은 영상처럼 정당한 용도로만 사용하세요.
