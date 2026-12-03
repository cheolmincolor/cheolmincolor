# G-Save

유튜브 영상을 **원하는 화질로** 받는 간단한 데스크톱 앱입니다.

주소 넣기 → **화질 불러오기** → 화질 고르기 → **다운로드**

## 준비 (Mac, 처음 한 번)

```sh
brew install python-tk ffmpeg deno
pip3 install "yt-dlp[default]"
```

- `yt-dlp`: 실제로 영상을 받는 도구
- `deno`: 요즘 유튜브는 이게 있어야 영상을 내려줍니다
- `ffmpeg`: 1080p 이상을 받을 때 영상과 음성을 합칩니다 (없으면 보통 720p 이하만 받을 수 있음)

## 실행

```sh
python3 g_save.py
```

파일은 기본으로 `다운로드` 폴더에 `제목 [1080p].mp4` 형식으로 저장됩니다.

## 문제가 생기면

유튜브가 바뀌어서 받지 못하면, 먼저 yt-dlp를 최신으로 올립니다.

```sh
pip3 install -U "yt-dlp[default]"
```

## 테스트

```sh
pip3 install pytest
python3 -m pytest
```

## 주의

본인 영상, 저작권이 없는 영상, 허락받은 영상처럼 정당한 용도로만 사용하세요.
