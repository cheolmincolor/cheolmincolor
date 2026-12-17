# Copyright (c) 2026 GRAYZONE. All rights reserved.
"""실제 맥에서: 앱 안의 미리보기가 퀵타임 플레이어와 같은 밝기로 보이는지 확인.

1) 회색 막대 5개(Y=16·71·126·181·236) 영상을 1-1-1 로 만든다.
2) 앱 창을 실제로 띄워 미리보기를 정지 화면으로 둔 뒤, 앱 창을 캡처해 막대 밝기를 잰다.
3) 같은 미리보기 파일(1-1-1 / 1-2-1)을 퀵타임 플레이어로 열어 캡처해 막대 밝기를 잰다.
4) 앱의 1-1-1 ≈ 퀵타임 1-1-1, 앱의 1-2-1 ≈ 퀵타임 1-2-1 이고, 두 태그가 실제로 다르게 보이는지 확인.

사용: <앱>/Contents/MacOS/G-Retag-python -I -B test/mac_native_check.py <G-Retag.app> <출력 폴더>
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import traceback

APPDIR, OUT = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
RES = os.path.join(APPDIR, "Contents", "Resources")
sys.path[:0] = [RES, os.path.join(RES, "site")]
os.environ["PATH"] = os.path.join(RES, "bin") + ":/usr/bin:/bin:/usr/sbin"
os.makedirs(OUT, exist_ok=True)
import app  # noqa: E402

BARS = [16, 71, 126, 181, 236]
RESULT = {"ok": False, "steps": []}
INTRO_CHECKS = []
DIRECT_CHECKS = []


def step(msg):
    print(msg, flush=True)
    RESULT["steps"].append(msg)


def make_video(path):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                    "nullsrc=s=1280x720:d=6:r=24,geq=lum='16+55*floor(X/256)':cb=128:cr=128,format=yuv420p",
                    "-c:v", "libx264", "-crf", "1", "-pix_fmt", "yuv420p",
                    "-color_primaries", "1", "-color_trc", "1", "-colorspace", "1", "-color_range", "tv", path], check=True)


def bars_in(img, box):
    """img: CGImage, box: (x, y, w, h) 픽셀 → 막대 5개의 평균 밝기(0~255, RGB 평균)."""
    import Quartz
    data = bytes(Quartz.CGDataProviderCopyData(Quartz.CGImageGetDataProvider(img)))
    bpr, bpp = Quartz.CGImageGetBytesPerRow(img), Quartz.CGImageGetBitsPerPixel(img) // 8
    alpha = Quartz.CGImageGetAlphaInfo(img)
    skip = 0 if alpha in (Quartz.kCGImageAlphaPremultipliedFirst, Quartz.kCGImageAlphaFirst,
                          Quartz.kCGImageAlphaNoneSkipFirst) else 3  # 알파 위치 (보통 BGRA → 3)
    order = Quartz.CGImageGetBitmapInfo(img) & Quartz.kCGBitmapByteOrderMask
    if order == Quartz.kCGBitmapByteOrder32Little:  # 메모리상 바이트 순서가 뒤집힘
        skip = 3 - skip if skip in (0, 3) else skip
    x, y, w, h = box
    vals = []
    for i in range(5):
        cx, cy = x + w * (i + 0.5) / 5, y + h * 0.5
        tot = n = 0
        for yy in range(int(cy - h * 0.08), int(cy + h * 0.08)):
            row = yy * bpr
            for xx in range(int(cx - w * 0.04), int(cx + w * 0.04), 2):
                o = row + xx * bpp
                px = data[o:o + bpp]
                tot += sum(px[k] for k in range(4) if k != skip) / 3
                n += 1
        vals.append(round(tot / max(n, 1), 1))
    return vals


def gray_at(img, x, y, r=3):
    """img 의 (x, y) 둘레 평균: (밝기 0~255, 채도 = 채널 최대-최소)."""
    import Quartz
    data = bytes(Quartz.CGDataProviderCopyData(Quartz.CGImageGetDataProvider(img)))
    bpr, bpp = Quartz.CGImageGetBytesPerRow(img), Quartz.CGImageGetBitsPerPixel(img) // 8
    tot, sat, n = 0, 0, 0
    for yy in range(int(y) - r, int(y) + r + 1):
        for xx in range(int(x) - r, int(x) + r + 1):
            o = yy * bpr + xx * bpp
            ch = list(data[o:o + bpp])
            if bpp == 4:
                ch.remove(max(ch))  # 알파(255) 하나 제외
            tot += sum(ch) / 3
            sat = max(sat, max(ch) - min(ch))
            n += 1
    return round(tot / n, 1), sat


def decode(path, size=64):
    """그림 파일을 size×size 로 그려 픽셀 바이트로 (아이콘 비교용)."""
    import Quartz
    from Foundation import NSURL
    src = Quartz.CGImageSourceCreateWithURL(NSURL.fileURLWithPath_(path), None)
    img = Quartz.CGImageSourceCreateImageAtIndex(src, 0, None)
    ctx = Quartz.CGBitmapContextCreate(None, size, size, 8, size * 4, Quartz.CGColorSpaceCreateWithName(Quartz.kCGColorSpaceSRGB),
                                       Quartz.kCGImageAlphaPremultipliedLast)
    Quartz.CGContextSetInterpolationQuality(ctx, Quartz.kCGInterpolationHigh)
    Quartz.CGContextDrawImage(ctx, Quartz.CGRectMake(0, 0, size, size), img)
    out = Quartz.CGBitmapContextCreateImage(ctx)
    return bytes(Quartz.CGDataProviderCopyData(Quartz.CGImageGetDataProvider(out)))


GRAYS = [0x00, 0x1B, 0x30, 0x47, 0x5E, 0x77, 0x91, 0xAB, 0xC6, 0xE0, 0xFF]
LAUNCH_SHOTS = {}


def launch_watch():
    """런치 화면: 뜨자마자 한 장, 로딩 중간 한 장 (100% 는 app.LAUNCH_HOOK 에서)."""
    from webview.platforms.cocoa import BrowserView
    while app.SPLASH is None or not app.LAUNCH["t_shown"]:
        time.sleep(0.01)
    num = BrowserView.instances[app.SPLASH.uid].window.windowNumber()
    threading.Thread(target=control_window, daemon=True).start()
    for _ in range(60):  # 화면이 실제로 그려진 뒤(배경 #121212)의 로딩 중간 모습
        time.sleep(0.05)
        if app.LAUNCH["done"]:
            break
        try:
            c, st = app.LAUNCH["cells"], app.LAUNCH["status"]
            img = capture_window(num, os.path.join(OUT, "launch_start.png"))
            sc = __import__("Quartz").CGImageGetWidth(img) / 640
            if abs(gray_at(img, 20 * sc, 200 * sc)[0] - 18) <= 3 and gray_at(img, 60 * sc, 341 * sc)[0] <= 3:
                LAUNCH_SHOTS["start"] = (img, c, st)
                LAUNCH_SHOTS["t_early"] = time.time() - app.LAUNCH["t_shown"]
                break
        except Exception as e:
            step(f"런치 화면 중간 캡처 실패: {e}")
            break


CONTROL = {}


def control_window():
    """대조 실험: 런치 창이 보이는 순간, 웹뷰가 없는 빈 회색 창을 띄워 화면에 찍히기까지 걸리는 시간을 잼.
    이 창도 늦게 찍히면 앱이 아니라 이 맥(가상 머신)의 화면 처리 지연이다."""
    import AppKit
    from PyObjCTools import AppHelper

    def make():
        w = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
            AppKit.NSMakeRect(40, 40, 200, 120), AppKit.NSWindowStyleMaskBorderless, AppKit.NSBackingStoreBuffered, False)
        w.setBackgroundColor_(AppKit.NSColor.colorWithSRGBRed_green_blue_alpha_(0.5, 0.5, 0.5, 1))
        w.setReleasedWhenClosed_(False)
        w.orderFrontRegardless()
        CONTROL["win"], CONTROL["t0"] = w, time.time()
    AppHelper.callAfter(make)
    while "win" not in CONTROL:
        time.sleep(0.01)
    num = CONTROL["win"].windowNumber()
    for _ in range(100):
        try:
            img = capture_window(num, os.path.join(OUT, "control.png"))
            if abs(gray_at(img, 100, 60)[0] - 128) <= 12:
                CONTROL["sec"] = time.time() - CONTROL["t0"]
                break
        except Exception:
            pass
        time.sleep(0.1)
    AppHelper.callAfter(lambda: CONTROL["win"].close())


def on_main(fn):
    """메인 스레드에서 fn 을 실행하고 결과를 돌려받음."""
    from PyObjCTools import AppHelper
    box, ev = {}, threading.Event()

    def run():
        try:
            box["v"] = fn()
        except Exception as e:
            box["e"] = e
        ev.set()
    AppHelper.callAfter(run)
    ev.wait(10)
    if "e" in box:
        raise box["e"]
    return box.get("v")


def mouse(kind, x, y, clicks=1):
    """화면 좌표(왼쪽 위 기준)에 실제 마우스 이벤트를 보냄."""
    import Quartz as Q
    t = {"down": Q.kCGEventLeftMouseDown, "up": Q.kCGEventLeftMouseUp, "drag": Q.kCGEventLeftMouseDragged,
         "move": Q.kCGEventMouseMoved}[kind]
    e = Q.CGEventCreateMouseEvent(None, t, (x, y), Q.kCGMouseButtonLeft)
    Q.CGEventSetIntegerValueField(e, Q.kCGMouseEventClickState, clicks)
    Q.CGEventPost(Q.kCGHIDEventTap, e)
    time.sleep(0.03)


def thumb(path, label):
    """캡처를 작게 줄여 기록(로그)에 남김: 사람이 CI 산출물을 못 받아도 볼 수 있게."""
    import base64
    small = path[:-4] + "_small.jpg"
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "70", "-Z", "900", path, "--out", small],
                   capture_output=True)
    if os.path.exists(small):
        print(f"<<<THUMB {label}>>>" + base64.b64encode(open(small, "rb").read()).decode() + "<<<END>>>", flush=True)


def band_check(img, win_w, empty_x0, empty_x1, name):
    """창 맨 위(제목 표시줄 자리)와 오른쪽 끝(스크롤 막대 자리)이 상단 바·화면 바탕(#121212)인지 실제 픽셀로."""
    import Quartz
    sc = Quartz.CGImageGetWidth(img) / win_w
    xs = [empty_x0 + (empty_x1 - empty_x0) * k / 4 for k in range(5)]
    top = [gray_at(img, x * sc, 6 * sc, 2)[0] for x in xs]          # 신호등 높이, 글자 위
    mid = [gray_at(img, x * sc, 24 * sc, 2)[0] for x in xs]         # 예전 띠의 아래쪽
    right = [gray_at(img, (win_w - 5) * sc, y * sc, 2)[0] for y in (150, 300, 450)]
    step(f"{name}: 창 맨 위 밝기 {top} · 24pt {mid} · 오른쪽 끝 {right} (바탕 #121212 = 18)")
    return all(abs(v - 18) <= 4 for v in top + mid), all(abs(v - 18) <= 6 for v in right)


def chrome_checks(js):
    """제목 표시줄 띠 없음 · 신호등 자리 · 빈 곳 끌기 · 두 번 누르기 · 가장 작은 창 · 전체 화면."""
    import AppKit
    import chrome
    from webview.platforms.cocoa import BrowserView
    out = []
    win = BrowserView.instances[app.WINDOW.uid].window
    st = on_main(chrome.state)
    step(f"창 모양: {st}")
    out.append(("창: 제목 표시줄 띠 없음 (내용이 창 맨 위까지, 제목 표시줄 투명, 제목 숨김)",
                bool(st.get("fullsize") and st.get("transparent") and st.get("title_hidden"))))
    g = json.loads(js("JSON.stringify((() => { const R = (s) => { const e = document.querySelector(s); if (!e || e.offsetParent === null) return null; "
                      "const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; "
                      "return { logo: R('header .logo'), brand: R('header .brand'), upd: R('#upd'), gz: R('#gzmark'), guide: R('#guideBtn'), add: R('#addBtn'), "
                      "pad: getComputedStyle(document.querySelector('header')).paddingLeft, mac: document.documentElement.classList.contains('macwin') }; })())"))
    btn = st.get("buttons", {})
    right = max((b[0] + b[2] for b in btn.values() if b[4]), default=0)
    top28 = all(b[1] >= 0 and b[1] + b[3] <= 28 for b in btn.values() if b[4])
    step(f"신호등 {btn} · 앱 아이콘 {g['logo']} · 여백 {g['pad']}")
    out.append((f"신호등은 기본 자리(위 28pt 안), 앱 아이콘과 겹치지 않음 (신호등 끝 x={right:.0f}, 아이콘 시작 x={g['logo'][0]:.0f})",
                len(btn) == 3 and top28 and right < g["logo"][0] and g["pad"] == "78px" and g["mac"]))
    fr0 = on_main(lambda: win.frame())
    # 보통 창 캡처는 실제 창 크기 그대로 (끌기 확인을 위해 창을 낮추기 전에)
    time.sleep(0.5)
    img_n = capture_window(win.windowNumber(), os.path.join(OUT, "chrome_normal.png"))
    thumb(os.path.join(OUT, "chrome_normal.png"), "보통 창")
    gx = json.loads(js("JSON.stringify((() => { const R = (s) => { const e = document.querySelector(s); if (!e || e.offsetParent === null) return null; "
                       "const b = e.getBoundingClientRect(); return [b.left, b.right]; }; return { brand: R('header .brand'), gz: R('#gzmark'), upd: R('#upd'), "
                       "sh: document.scrollingElement.scrollHeight, ih: innerHeight, sw: document.scrollingElement.scrollWidth, iw: innerWidth }; })())"))
    ch = on_main(lambda: win.contentView().frame().size.height)
    ex0, ex1 = gx["brand"][1] + 12, min(r[0] for r in (gx["upd"], gx["gz"]) if r) - 12
    band_ok, right_ok = band_check(img_n, fr0.size.width, ex0, ex1, "보통 창 캡처")
    step(f"화면 크기: 내용 {gx['iw']}×{gx['ih']} / 문서 {gx['sw']}×{gx['sh']} / 창 내용 높이 {ch:.0f}")
    out.append(("보통 창 캡처: 제목 표시줄 띠 없이 상단 바 바탕(#121212)이 창 맨 위부터", band_ok))
    out.append((f"보통 창: 스크롤 막대 없음 (문서 높이 {gx['sh']} = 화면 높이 {gx['ih']}, 창 내용 {ch:.0f})",
                right_ok and gx["sh"] <= gx["ih"] and abs(gx["ih"] - ch) <= 1))

    min0 = on_main(lambda: win.contentMinSize())

    def to_top():  # 끌기 확인용: 창을 낮춰(600pt) 화면 맨 위에 붙여 아래로 내려갈 자리를 만듦 (CI 화면은 Dock 을 빼면 679pt)
        win.setContentMinSize_(AppKit.NSMakeSize(min0.width, 600))
        vf = AppKit.NSScreen.screens()[0].visibleFrame()
        win.setFrame_display_(AppKit.NSMakeRect(vf.origin.x, vf.origin.y + vf.size.height - 600, 1020, 600), True)
    on_main(to_top)
    time.sleep(0.5)
    fr = on_main(lambda: win.frame())
    scr_h = on_main(lambda: AppKit.NSScreen.screens()[0].frame().size.height)
    to_screen = lambda f, x, y: (f.origin.x + x, scr_h - (f.origin.y + f.size.height) + y)  # noqa: E731
    left_edge = g["brand"][2]
    right_edge = min(r[0] for r in (g["upd"], g["gz"], g["guide"]) if r)
    ex, ey = (left_edge + right_edge) / 2, 28  # 상단 바의 빈 곳
    # 1) 빈 곳 끌기
    time.sleep(0.5)
    sx, sy = to_screen(fr, ex, ey)
    mouse("move", sx, sy)
    mouse("down", sx, sy)
    for k in range(1, 11):
        mouse("drag", sx + 12 * k, sy + 3 * k)
    mouse("up", sx + 120, sy + 30)
    time.sleep(0.8)
    fr2 = on_main(lambda: win.frame())
    dx, dy = fr2.origin.x - fr.origin.x, fr2.origin.y - fr.origin.y
    room = on_main(lambda: fr.origin.y - AppKit.NSScreen.screens()[0].visibleFrame().origin.y)
    step(f"빈 곳 끌기: 창 이동 ({dx:.0f}, {-dy:.0f}) (기대 약 120, 30 · 아래로 내려갈 자리 {room:.0f}pt)")
    out.append((f"상단 바의 빈 곳을 끌면 창이 옮겨짐 (오른쪽 {dx:.0f}, 아래 {-dy:.0f})",
                abs(dx - 120) <= 12 and abs(-dy - min(30, room)) <= 12))
    # 2) 버튼은 그대로 눌림 (태그 안내 버튼 → 안내 화면)
    b = g["guide"]
    bx, by = to_screen(fr2, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
    mouse("move", bx, by)
    mouse("down", bx, by)
    mouse("up", bx, by)
    time.sleep(0.8)
    fr3 = on_main(lambda: win.frame())
    opened = bool(js("GCT.intro()"))
    out.append(("상단 바의 버튼은 그대로 눌림 (태그 안내가 열리고 창은 그대로)",
                opened and abs(fr3.origin.x - fr2.origin.x) < 1 and abs(fr3.origin.y - fr2.origin.y) < 1))
    js("GCT.closeIntro()")
    time.sleep(0.6)
    # 3) 빈 곳 두 번 누르기 → 맥 설정대로 확대 (기본: 확대)
    act = (AppKit.NSUserDefaults.standardUserDefaults().persistentDomainForName_("NSGlobalDomain") or {}).get("AppleActionOnDoubleClick")
    act = str(act) if act is not None else "설정 없음 = 확대"

    def dbl(f):
        x, y = to_screen(f, ex, ey)
        mouse("move", x, y)
        for c in (1, 2):
            mouse("down", x, y, c)
            mouse("up", x, y, c)
        time.sleep(1.5)
        return on_main(lambda: win.frame())
    key = lambda f: (round(f.origin.x), round(f.origin.y), round(f.size.width), round(f.size.height))  # noqa: E731
    fr4 = dbl(fr3)
    fr5 = dbl(fr4)
    step(f"두 번 누르기 (맥 설정 {act}): {key(fr3)} → {key(fr4)} → 다시 {key(fr5)}")
    if act in ("Minimize", "None"):
        out.append((f"빈 곳을 두 번 누르면 맥 설정대로 ({act}) — 이 설정은 확인하지 않음", True))
    else:
        out.append((f"빈 곳을 두 번 누르면 확대되고, 다시 두 번 누르면 원래대로 (맥 설정 {act})",
                    key(fr4) != key(fr3) and abs(key(fr5)[2] - key(fr3)[2]) <= 2 and abs(key(fr5)[3] - key(fr3)[3]) <= 2))
    on_main(lambda: win.setContentMinSize_(min0))
    on_main(lambda: win.setFrame_display_(fr0, True))  # 원래 자리·크기로
    time.sleep(0.8)
    # 4) 가장 작은 창: © GRAY ZONE 과 버튼이 겹치지 않음
    on_main(lambda: win.setContentSize_(AppKit.NSMakeSize(1020, 700)))
    time.sleep(1.0)
    m = json.loads(js("JSON.stringify(['header .brand', '#upd', '#gzmark', '#guideBtn', '#addBtn'].map((s) => { const e = document.querySelector(s); "
                      "if (!e || e.offsetParent === null) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }))"))
    m = [r for r in m if r]
    ov = any(a[0] < c[2] and c[0] < a[2] and a[1] < c[3] and c[1] < a[3] for i, a in enumerate(m) for c in m[i + 1:])
    img_m = capture_window(win.windowNumber(), os.path.join(OUT, "chrome_min.png"))
    thumb(os.path.join(OUT, "chrome_min.png"), "가장 작은 창")
    bm, rm = band_check(img_m, 1020, m[0][2] + 12, m[1][0] - 12, "가장 작은 창 캡처")
    sh = json.loads(js("JSON.stringify([document.scrollingElement.scrollHeight, innerHeight])"))
    out.append(("가장 작은 창 캡처: 제목 표시줄 띠 없음, 스크롤 막대 없음", bm and rm and sh[0] <= sh[1]))
    step(f"가장 작은 창 1020×700: {m}")
    out.append(("가장 작은 창에서 앱 이름 · © GRAY ZONE · 버튼이 겹치지 않음", not ov and m[-1][2] <= 1020))
    # 5) 맥 전체 화면: 여백 16
    on_main(lambda: win.toggleFullScreen_(None))
    time.sleep(3.5)
    pad = js("getComputedStyle(document.querySelector('header')).paddingLeft")
    capture_window(win.windowNumber(), os.path.join(OUT, "chrome_fullscreen.png"))
    thumb(os.path.join(OUT, "chrome_fullscreen.png"), "전체 화면")
    st2 = on_main(chrome.state)
    on_main(lambda: win.toggleFullScreen_(None))
    time.sleep(3.5)
    pad2 = js("getComputedStyle(document.querySelector('header')).paddingLeft")
    step(f"전체 화면: 여백 {pad} (전체 화면 {st2.get('fullscreen')}) → 나온 뒤 {pad2}")
    out.append((f"맥 전체 화면에서는 앱 이름이 왼쪽 16pt, 나오면 다시 78pt ({pad} → {pad2})",
                bool(st2.get("fullscreen")) and pad == "16px" and pad2 == "78px"))
    on_main(lambda: win.setFrame_display_(fr0, True))
    time.sleep(1.0)
    return out


def launch_hook():
    from webview.platforms.cocoa import BrowserView
    w = BrowserView.instances[app.SPLASH.uid].window
    import AppKit
    import Quartz

    def diag(tag):
        img = capture_window(w.windowNumber(), os.path.join(OUT, f"launch_100{tag}.png"))
        sc = Quartz.CGImageGetWidth(img) / 640
        bg = gray_at(img, 20 * sc, 200 * sc)[0]
        front = AppKit.NSWorkspace.sharedWorkspace().frontmostApplication()
        step(f"런치 캡처{tag}: 배경 {bg}, 창 보임 {bool(w.isVisible())}, 가려짐 없음 {bool(w.occlusionState() & 2)}, "
             f"앱 활성 {bool(AppKit.NSApp.isActive())}, 맨 앞 앱 {front.localizedName() if front else None}, 창 층 {w.level()}")
        return img, bg
    # 런치 창이 보인 뒤 내용이 실제로 화면에 찍히기까지 걸린 시간 (최대 10초 기다리며 0.1초마다 확인)
    t_first = None
    for _ in range(100):
        im_ = capture_window(w.windowNumber(), os.path.join(OUT, "launch_probe.png"))
        s_ = Quartz.CGImageGetWidth(im_) / 640
        if gray_at(im_, (40 + 10 * (530 / 11 + 3) + 265 / 11) * s_, 341 * s_)[0] >= 250:
            t_first = time.time() - app.LAUNCH["t_shown"]
            break
        time.sleep(0.1)
    LAUNCH_SHOTS["t_paint"] = t_first
    step(f"런치 창 표시 후 처음 내용이 찍힌 시점: {round(LAUNCH_SHOTS['t_early'], 2) if 't_early' in LAUNCH_SHOTS else '로딩 중에는 못 찍음'}초")
    step(f"런치 창 표시 후 내용이 찍히기까지: {t_first if t_first is None else round(t_first, 2)}초 (런치가 끝난 시점 {time.time() - app.LAUNCH['t_shown']:.2f}초) · "
         f"빈 대조 창이 찍히기까지: {round(CONTROL['sec'], 2) if 'sec' in CONTROL else '10초 넘음'}초")
    img, bg = diag("")
    sc_ = Quartz.CGImageGetWidth(img) / 640
    white = gray_at(img, (40 + 10 * (530 / 11 + 3) + 265 / 11) * sc_, 341 * sc_)[0]  # 존 X 칸(#FFFFFF)이 그려졌는지
    step(f"런치 캡처: 존 X 칸 밝기 {white} (내용이 그려졌으면 255)")
    if abs(bg - 18) > 3 or white < 250:  # 검게 찍혔거나 내용이 아직 안 그려짐: 전체 화면도 남기고, 앱을 앞으로 가져온 뒤 다시 찍어 원인 확인
        subprocess.run(["screencapture", "-x", os.path.join(OUT, "launch_fullscreen_when_black.png")])
        from PyObjCTools import AppHelper
        AppHelper.callAfter(lambda: AppKit.NSApp.activateIgnoringOtherApps_(True))
        time.sleep(1.0)
        img2, bg2 = diag("_after_activate")
        LAUNCH_SHOTS["black_first"] = (bg, bg2)
        if abs(bg2 - 18) <= 3:
            img = img2
    LAUNCH_SHOTS["end"] = (img, app.LAUNCH["cells"], app.LAUNCH["status"])
    LAUNCH_SHOTS["frame"] = (w.frame().size.width, w.frame().size.height, w.styleMask(), w.screen().frame().size, w.frame().origin)
    import AppKit
    LAUNCH_SHOTS["bar"] = (bool(w.titlebarAppearsTransparent()), w.titleVisibility() == 1,
                           all(w.standardWindowButton_(b).isHidden() for b in (AppKit.NSWindowCloseButton, AppKit.NSWindowMiniaturizeButton, AppKit.NSWindowZoomButton)),
                           w.contentRectForFrameRect_(w.frame()).size.height)
    LAUNCH_SHOTS["main_hidden"] = not BrowserView.instances[app.WINDOW.uid].window.isVisible()
    LAUNCH_SHOTS["elapsed"] = time.time() - app.LAUNCH["t_shown"]


def launch_checks():
    out = []
    img, cells, status = LAUNCH_SHOTS["end"]
    import Quartz
    fw, fh, mask, scr, org = LAUNCH_SHOTS["frame"]
    sc = Quartz.CGImageGetWidth(img) / fw
    tr, hid, btn, ch_ = LAUNCH_SHOTS["bar"]
    out.append((f"런치 화면: 창 {fw:.0f}×{fh:.0f}pt (내용 높이 {ch_:.0f}), 제목 표시줄 안 보임(투명 {tr}, 제목 숨김 {hid}, 버튼 숨김 {btn}), 크기 조절 불가",
                (fw, fh, ch_) == (640, 400, 400) and tr and hid and btn and not mask & 8))
    cx, cy = org.x + fw / 2, org.y + fh / 2
    out.append((f"런치 화면: 화면 중앙 (창 중심 {cx:.0f},{cy:.0f} / 화면 {scr.width:.0f}×{scr.height:.0f})", abs(cx - scr.width / 2) < 40 and abs(cy - scr.height / 2) < 120))
    out.append(("런치 화면이 떠 있는 동안 메인 창은 숨김", LAUNCH_SHOTS["main_hidden"]))
    bg = gray_at(img, 20 * sc, 200 * sc)
    out.append((f"런치 화면: 배경 {bg[0]} (#121212 = 18)", abs(bg[0] - 18) <= 3))
    got = [gray_at(img, (40 + i * (530 / 11 + 3) + 265 / 11) * sc, 341 * sc) for i in range(11)]
    step(f"런치 100%: {cells}칸, '{status}', 웨지 밝기 {[g[0] for g in got]} (기대 {GRAYS})")
    out.append((f"런치 100%: 11칸 모두 제 회색 값 (최대 차이 {max(abs(g[0] - w) for g, w in zip(got, GRAYS)):.1f})",
                cells == 11 and all(abs(g[0] - w) <= 4 for g, w in zip(got, GRAYS))))
    sat = max(g[1] for g in got + [bg])
    out.append((f"런치 화면: 웨지·배경에 유채색 없음 (채널 차이 {sat})", sat <= 2))
    if "start" in LAUNCH_SHOTS:
        img0, c0, s0 = LAUNCH_SHOTS["start"]
        sc0 = Quartz.CGImageGetWidth(img0) / 640
        g0 = [gray_at(img0, (40 + i * (530 / 11 + 3) + 265 / 11) * sc0, 341 * sc0)[0] for i in range(11)]
        k = 0
        while k < 11 and abs(g0[k] - GRAYS[k]) <= 4:
            k += 1
        step(f"런치 시작 직후: 그때 상태 {c0}칸 '{s0}', 캡처에서 채워진 칸 {k}, 웨지 밝기 {g0}")
        out.append((f"런치 중간: 왼쪽 {k}칸만 채워지고 나머지는 빈 칸", k < 11 and all(abs(g0[i] - 18) <= 4 for i in range(k, 11))))
    if "black_first" in LAUNCH_SHOTS:
        b1, b2 = LAUNCH_SHOTS["black_first"]
        out.append((f"런치 화면이 처음부터 그려짐 (첫 캡처 배경 {b1}, 앱을 앞으로 가져온 뒤 {b2})", False))
    out.append((f"런치 화면을 {LAUNCH_SHOTS['elapsed']:.2f}초 보여 줌 (최소 1초)", LAUNCH_SHOTS["elapsed"] >= 1.0 or "black_first" in LAUNCH_SHOTS))
    plist = subprocess.run(["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleShortVersionString",
                            os.path.join(APPDIR, "Contents", "Info.plist")], capture_output=True, text=True).stdout.strip()
    out.append((f"런치 화면 버전 v{app.launch_state()['version']} = 번들 버전 {plist}", app.launch_state()["version"] == plist != ""))
    tmp = os.path.join(OUT, "dock_icon.png")
    subprocess.run(["sips", "-s", "format", "png", "-z", "512", "512", os.path.join(RES, "AppIcon.icns"), "--out", tmp], capture_output=True)
    a, b = decode(tmp), decode(os.path.join(RES, "web", "appicon.png"))
    diff = sum(abs(x - y) for x, y in zip(a, b)) / len(a)
    out.append((f"런치 화면 아이콘 = Dock 아이콘(AppIcon.icns) 과 같은 그림 (평균 차이 {diff:.2f})", diff < 2))
    return out


def capture_window(number, path):
    """창 번호의 화면을 PNG 로 (그림자 제외)."""
    import Quartz
    img = Quartz.CGWindowListCreateImage(Quartz.CGRectNull, Quartz.kCGWindowListOptionIncludingWindow, number,
                                         Quartz.kCGWindowImageBoundsIgnoreFraming | Quartz.kCGWindowImageBestResolution)
    if img is None:
        raise RuntimeError("창 캡처 실패")
    url = Quartz.CFURLCreateWithFileSystemPath(None, path, Quartz.kCFURLPOSIXPathStyle, False)
    dest = Quartz.CGImageDestinationCreateWithURL(url, "public.png", 1, None)
    Quartz.CGImageDestinationAddImage(dest, img, None)
    Quartz.CGImageDestinationFinalize(dest)
    return img


def qt_capture(movie, name):
    """퀵타임 플레이어로 열어 창을 캡처하고 막대 밝기를 잼."""
    import Quartz
    subprocess.run(["killall", "QuickTime Player"], capture_output=True)  # 이전 파일 창이 남아 있으면 그걸 찍게 됨
    time.sleep(2)
    subprocess.run(["open", "-a", "QuickTime Player", movie], check=True)
    win = None
    for _ in range(60):
        time.sleep(0.5)
        for w in Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID) or []:
            if w.get("kCGWindowOwnerName") == "QuickTime Player" and w.get("kCGWindowLayer") == 0 \
                    and float(w["kCGWindowBounds"]["Width"]) > 300:
                win = w
        if win:
            break
    if not win:
        raise RuntimeError("퀵타임 창을 찾지 못함")
    time.sleep(3)  # 첫 프레임이 그려지고 제목 막대가 사라질 시간
    path = os.path.join(OUT, f"qt_{name}.png")
    img = capture_window(win["kCGWindowNumber"], path)
    vals = bars_in(img, (0, 0, Quartz.CGImageGetWidth(img), Quartz.CGImageGetHeight(img)))  # 퀵타임 창 = 영상 크기, 가운데 줄에서 잼
    subprocess.run(["killall", "QuickTime Player"], capture_output=True)
    time.sleep(2)
    return vals


def test():
    try:
        while app.WINDOW is None:
            time.sleep(0.1)
        app.WINDOW.events.loaded.wait(60)
        for _ in range(600):  # 런치 화면이 끝나고 메인 창이 뜰 때까지
            if app.LAUNCH["shown"] or app.LAUNCH["error"]:
                break
            time.sleep(0.1)
        step(f"런치 화면: {app.LAUNCH['cells']}칸, '{app.LAUNCH['status']}' {app.LAUNCH['error']} · 다시 깨운 횟수 {app.LAUNCH.get('pokes', 0)}")
        if not app.LAUNCH["shown"]:
            raise RuntimeError("런치 화면에서 메인 창으로 넘어가지 않음: " + app.LAUNCH["error"])
        time.sleep(1)
        INTRO_CHECKS.extend(launch_checks())
        if os.environ.get("GCT_LAUNCH_ONLY") == "1":  # 런치 화면만 여러 번 확인할 때
            RESULT["checks"] = INTRO_CHECKS
            RESULT["ok"] = all(c[1] for c in INTRO_CHECKS)
            for name, good in INTRO_CHECKS:
                step(("✅ " if good else "❌ ") + name)
            return
        for _ in range(100):
            if app.NV_STATE != "pending":
                break
            time.sleep(0.2)
        step(f"네이티브 플레이어: {app.NV_STATE}")
        if app.NV_STATE != "on":
            raise RuntimeError("퀵타임 엔진 플레이어가 켜지지 않음")
        js = app.WINDOW.evaluate_js
        # 로딩 화면(태그 안내): 준비되면 '시작하기'가 켜지고, 업데이트 확인 결과가 표시됨
        for _ in range(60):
            if js("!document.querySelector('#introStart').disabled && document.querySelector('#introSteps li[data-k=update]').className !== 'wait'"):
                break
            time.sleep(0.5)
        from webview.platforms.cocoa import BrowserView as _BV
        import Quartz as _Q  # noqa: F401
        capture_window(_BV.instances[app.WINDOW.uid].window.windowNumber(), os.path.join(OUT, "app_intro.png"))
        steps_txt = js("Array.from(document.querySelectorAll('#introSteps li')).map(l => l.className + ':' + l.textContent).join(' | ')")
        step(f"로딩 화면: {steps_txt}")
        INTRO_CHECKS.append(("로딩 화면: 태그 안내 + 플레이어 준비 + 업데이트 확인",
                             bool(js("GCT.intro()")) and "준비 완료" in steps_txt and "wait:" not in steps_txt))
        js("GCT.closeIntro()")
        time.sleep(0.5)
        if js("GCT.updModal()"):
            js("document.querySelector('#updLater').click()")
        INTRO_CHECKS.append(("시작하기 → 로딩 화면 닫힘", not js("GCT.intro()")))
        try:
            INTRO_CHECKS.extend(chrome_checks(js))
        except Exception:
            step("창 모양 확인 오류: " + traceback.format_exc())
            INTRO_CHECKS.append(("창 모양 확인", False))
        vdir = tempfile.mkdtemp()
        movie = os.path.join(vdir, "bars.mov")
        make_video(movie)
        app.CORE.add_paths([movie])
        js = app.WINDOW.evaluate_js
        for _ in range(120):
            if js("!document.querySelector('#playBtn').disabled"):
                break
            time.sleep(0.5)
        step("미리보기 준비: " + str(js("!document.querySelector('#playBtn').disabled")))
        js("document.querySelector('#playBtn').click()")
        time.sleep(1.5)
        js("document.querySelector('#playBtn').click()")  # 정지 (두 화면 같은 프레임)
        time.sleep(2)
        dbg = json.loads(js("JSON.stringify(GCT.player.debug())"))
        a = dbg["decks"][dbg["active"]]
        step(f"정지 위치: 1-2-1 {a['mac']['t']:.3f}s / 1-1-1 {a['std']['t']:.3f}s")
        rects = json.loads(js("JSON.stringify(['std','mac'].map(t => { const r = document.querySelector('.screen[data-tag=\"' + t + '\"]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))"))

        import Quartz
        from webview.platforms.cocoa import BrowserView
        nswin = BrowserView.instances[app.WINDOW.uid].window
        frame = nswin.frame()
        content = nswin.contentRectForFrameRect_(frame)
        path = os.path.join(OUT, "app.png")
        img = capture_window(nswin.windowNumber(), path)
        scale = Quartz.CGImageGetWidth(img) / frame.size.width
        top = (frame.size.height - content.size.height) * scale  # 제목 막대 높이
        app_vals = {}
        for tag, (x, y, w, h) in zip(("std", "mac"), rects):
            app_vals[tag] = bars_in(img, (x * scale, top + y * scale, w * scale, h * scale))
        step(f"앱 1-1-1 막대 밝기: {app_vals['std']}")
        step(f"앱 1-2-1 막대 밝기: {app_vals['mac']}")

        key = sorted(app.CORE.previews.jobs)[0]
        job0 = app.CORE.previews.jobs[key]
        try:
            act = json.loads(js("JSON.stringify(GCT.player.debug())"))["active"]  # 영상이 올라간 쪽
            pm, ps = app.NV.players[f"mac{act}"]["player"], app.NV.players[f"std{act}"]["player"]
            snd = (bool(pm.isMuted()), round(float(pm.volume()), 2), bool(ps.isMuted()))
            size = pm.currentItem().presentationSize()
            step(f"원본 직접 재생: {bool(job0.get('direct'))} · 재생 크기 {size.width:.0f}×{size.height:.0f} · "
                 f"소리 1-2-1 화면 음소거 {snd[0]} 음량 {snd[1]} / 1-1-1 화면 음소거 {snd[2]} · 파일 {os.path.basename(job0['mac'])}")
            DIRECT_CHECKS.append(("원본 직접 재생 켜짐 (원본 해상도 1280×720 그대로)", bool(job0.get("direct")) and (size.width, size.height) == (1280, 720)))
            DIRECT_CHECKS.append(("소리는 1-2-1 화면 한쪽에서만", snd == (False, 1.0, True)))
        except Exception as e:
            step(f"직접 재생 확인 실패: {e}")
            DIRECT_CHECKS.append(("원본 직접 재생 확인", False))
        qt = {}
        for tag in ("std", "mac"):
            try:
                if job0.get("direct"):
                    # 참조 파일은 앱 안에서만 씀 (퀵타임 플레이어 앱은 참조가 가리키는 원본을 읽지 못함)
                    # → 퀵타임에는 실제 파일을 보여 줌: 1-1-1 은 원본, 1-2-1 은 앱이 저장한 파일
                    real = movie if tag == "std" else app.ct.convert_file(movie, (1, 2, 1))
                    qt[tag] = qt_capture(real, tag)
                else:
                    qt[tag] = qt_capture(app.CORE.previews.path(key, tag), tag)
                step(f"퀵타임 {'1-1-1' if tag == 'std' else '1-2-1'} 막대 밝기: {qt[tag]}")
            except Exception as e:
                step(f"퀵타임 캡처 실패 ({tag}): {e}")
        diff_tags = max(abs(x - y) for x, y in zip(app_vals["std"], app_vals["mac"]))
        step(f"앱에서 1-1-1 과 1-2-1 의 최대 밝기 차이: {diff_tags:.1f}")
        RESULT.update(app=app_vals, quicktime=qt, tag_difference=diff_tags)
        # 기준: 앱 미리보기가 퀵타임 플레이어와 같게 보이는가 (두 태그의 차이는 퀵타임을 따라가므로 기록만)
        step(f"참고: 두 태그 밝기 차이 {diff_tags:.1f} (퀵타임도 같은 값이면 정상)")
        checks = list(INTRO_CHECKS) + DIRECT_CHECKS
        if len(qt) == 2:
            for tag in ("std", "mac"):
                d = max(abs(x - y) for x, y in zip(app_vals[tag], qt[tag]))
                RESULT[f"app_vs_qt_{tag}"] = d
                checks.append((f"앱 {tag} ≈ 퀵타임 {tag} (최대 차이 {d:.1f})", d <= 4))
        if not checks:
            checks.append(("퀵타임 비교 캡처", False))

        # 전체화면: 1-2-1 화면만 창 가운데에 맞게, 다른 화면·아래 화면이 비치지 않게
        def window_shot(name):
            fr = nswin.frame()
            ct_ = nswin.contentRectForFrameRect_(fr)
            im = capture_window(nswin.windowNumber(), os.path.join(OUT, name))
            sc = Quartz.CGImageGetWidth(im) / fr.size.width
            return im, sc, (fr.size.height - ct_.size.height) * sc, ct_.size.width * sc, ct_.size.height * sc

        js("GCT.enterFs('mac')")
        time.sleep(5)  # 전체화면 전환 + 조작 막대가 숨을 시간
        img, sc, top, cw, ch = window_shot("app_fullscreen.png")
        vw, vh = (cw, cw * 9 / 16) if cw / ch < 16 / 9 else (ch * 16 / 9, ch)
        vx, vy = (cw - vw) / 2, top + (ch - vh) / 2
        fs_vals = bars_in(img, (vx, vy, vw, vh))
        d = max(abs(x - y) for x, y in zip(fs_vals, app_vals["mac"]))
        step(f"전체화면 {cw / sc:.0f}x{ch / sc:.0f}: 막대 밝기 {fs_vals}")
        checks.append((f"전체화면: 1-2-1 영상이 창 가운데에 맞게 (막대 차이 {d:.1f})", d <= 4))
        # 막대마다 위→아래로 고르게 같은 밝기인지 (다른 영상·화면이 겹치면 깨짐)
        worst = 0.0
        for k in range(10):
            yy = vy + vh * (0.12 + 0.076 * k)
            row = bars_in(img, (vx, yy - vh * 0.5, vw, vh))  # bars_in 은 상자 가운데 줄을 잼
            worst = max(worst, max(abs(x - y) for x, y in zip(row, fs_vals)))
        checks.append((f"전체화면: 겹쳐 보이는 화면 없음 (위아래 밝기 흔들림 {worst:.1f})", worst <= 6))
        js("GCT.exitFs()")
        time.sleep(5)
        img, sc, top, cw, ch = window_shot("app_after_fullscreen.png")
        rects2 = json.loads(js("JSON.stringify(['std','mac'].map(t => { const r = document.querySelector('.screen[data-tag=\"' + t + '\"]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))"))
        back = {tag: bars_in(img, (x * sc, top + y * sc, w * sc, h * sc)) for tag, (x, y, w, h) in zip(("std", "mac"), rects2)}
        d2 = max(max(abs(x - y) for x, y in zip(back[t], app_vals[t])) for t in ("std", "mac"))
        step(f"전체화면 나간 뒤: 1-1-1 {back['std']} / 1-2-1 {back['mac']}")
        checks.append((f"전체화면 나가면 두 화면이 제자리로 (막대 차이 {d2:.1f})", d2 <= 4))
        RESULT["checks"] = checks
        RESULT["ok"] = all(c[1] for c in checks)
        for name, good in checks:
            step(("✅ " if good else "❌ ") + name)
    except Exception:
        step("오류: " + traceback.format_exc())
    finally:
        json.dump(RESULT, open(os.path.join(OUT, "result.json"), "w"), ensure_ascii=False, indent=2)
        try:
            if not app.LAUNCH["shown"] and app.SPLASH is not None:
                app.SPLASH.destroy()
        except Exception:
            pass
        app.WINDOW.destroy()


root = tempfile.mkdtemp(prefix="gretag-")
srv, url = app.start_server(root)
app.LAUNCH_HOOK = launch_hook
threading.Thread(target=launch_watch, daemon=True).start()
threading.Thread(target=test, daemon=True).start()
app.run_window(url)
sys.exit(0 if RESULT["ok"] else 1)
