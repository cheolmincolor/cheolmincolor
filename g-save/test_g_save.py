from g_save import BEST, build_format, list_heights, parse_quality


def test_list_heights_keeps_video_only_sorted_unique():
    info = {"formats": [
        {"height": 360, "vcodec": "avc1"},
        {"height": 1080, "vcodec": "vp9"},
        {"height": 1080, "vcodec": "avc1"},
        {"height": None, "vcodec": "none"},   # 음성만
        {"height": 720, "vcodec": "none"},    # 화질 표시가 있어도 영상 없음
    ]}
    assert list_heights(info) == [1080, 360]


def test_list_heights_empty():
    assert list_heights({}) == []


def test_build_format_with_ffmpeg():
    assert build_format(1080, True) == "bestvideo[height<=1080]+bestaudio/best[height<=1080]"
    assert build_format(None, True) == "bestvideo+bestaudio/best"


def test_build_format_without_ffmpeg_uses_single_file():
    assert build_format(720, False) == "best[height<=720][acodec!=none][vcodec!=none]/best[height<=720]"


def test_parse_quality():
    assert parse_quality("1080p") == 1080
    assert parse_quality(BEST) is None
